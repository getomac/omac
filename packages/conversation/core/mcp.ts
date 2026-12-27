// omac — the tools of the agents that steer omac, an MCP server on stdio that Claude Code starts
// (--mcp-config) with `omac mcp --role ROLE` (#866). Each tool wraps what the command line and the
// cockpit already do, so that they stay in step; the role is the list of tools it gets: a tool outside it does not
// exist for the agent. The tools come from the bricks: this one registers the conversation's (the inbox, the artifacts,
// the routines, the lessons, the decisions relayed, the cockpit's API, the facts for the companion), and the product
// gives its own as modules registerTool fills (OMAC_MCP_TOOLS: packages/code/core/mcpTools.ts for omac's tasks, issues and loop).
// mcpServe.ts is the command. The role triage is the incoming triage's preparation (#1505, triage.ts): it reads the items
// to prepare, settles one or proposes its decision, and proposes a lesson; --root gives it its project. The role specialist (a contract: the name stays)
// is a free session's (--task its worktree): its artifacts. The role routine is a routine's without a handler (#1933,
// routineLaunch in routines.ts; --root its project): it proposes cards and reads the project's proposals.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { boardValue } from '@omac/base/actions.ts';
import { inProject, projectOf } from '@omac/base/projectResources.ts';
import { SAID_KEY, noteOpinion, notePoints, relayDecision, saidKey } from './decisions.ts';
import { READERS, projectPoints } from './decisionReaders.ts';
import { noteFact } from './facts.ts';
import { putArtifact } from './artifacts.ts';
import { bodyText, checkedRoute, cockpitCall } from './cockpitActions.ts';
import { getProposal, linkProposals, projectProposals, propose, proposalKind, proposalKinds, reportHanded } from './agentProposals.ts';
import { getRoutine, saveRoutine } from './routines.ts';
import { messageImportance, postMessage } from './inbox.ts';
import { BadImportance, dueAtOf, worthPushing } from './importance.ts';
import { proposeLesson } from './lessons.ts';
import { handItem, itemsToPrepare, proposeCompanion, proposeItem, settleHanded, settleItem, SETTLED_VERDICTS } from './triage.ts';
import { DOMAINS, REPO, Refused, STATE, db, omac, readTable, statePath, usage, type Row } from '@omac/base/state.ts';

export const ROLE_NAMES = ['orchestrator', 'review', 'supervisor', 'read', 'task', 'triage', 'specialist', 'routine'] as const;
export type Role = (typeof ROLE_NAMES)[number];
export const isRole = (value: unknown): value is Role => typeof value === 'string' && (ROLE_NAMES as readonly string[]).includes(value);

// task: the worktree of a task, of the task under review, or of a free session (role specialist).
// THREAD: the thread of the companion's chat whose fork calls (#2073); none in its main conversation.
export type McpOptions = { role: Role; task?: string; cwd?: string; thread?: string };
export type Tool = { description: string; input?: z.ZodRawShape; run: (args: any, context: McpOptions) => Promise<unknown> };

// The tools of each role, in the order they were registered; a name may have a tool of its own for one role (the
// review's feedback).
export const ROLES: Record<Role, string[]> = { orchestrator: [], review: [], supervisor: [], read: [], task: [], triage: [], specialist: [], routine: [] };
const TOOLS = new Map<string, Map<Role, Tool>>();
export function registerTool(name: string, roles: readonly Role[], tool: Tool) {
  const byRole = TOOLS.get(name) ?? new Map<Role, Tool>();
  TOOLS.set(name, byRole);
  for (const role of roles) {
    byRole.set(role, tool);
    if (!ROLES[role].includes(name)) ROLES[role].push(name);
  }
}

// The modules that register the product's tools (OMAC_MCP_TOOLS, apart by spaces), imported once before serving.
export async function loadTools(modules = process.env.OMAC_MCP_TOOLS ?? '') {
  for (const module of modules.split(/\s+/).filter(Boolean)) await import(pathToFileURL(path.resolve(module)).href);
}

export const project = z.string().optional().describe('Keep the rows of this project (its name or its root): give your own project, unless the user asks about the others');
export const worktree = z.string().describe('The worktree path, as the path column of the tasks says');

const reply = (value: unknown) => ({ content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value) }] });
const failure = (message: string) => ({ isError: true, content: [{ type: 'text' as const, text: message }] });

export const rowsOf = async (table: string, filter?: string): Promise<Row[]> => {
  const rows = (await DOMAINS[table].read()) as Row[];
  return filter ? rows.filter((row) => inProject(db(), row, filter)) : rows;
};

export const anomalyRows = (all: boolean) => readTable('anomalies').filter((row) => all || ['open', 'relayed'].includes(row.status));

// A verb for a task's agent (reply, keys, plan) posted to the Core as the cockpit posts it: the Core reaches that agent where
// it runs, its bridge here or its worker (#1336, #1382). Without omac serve, it says so.
async function agentVerb(name: string, args: string[]): Promise<string> {
  const value = await boardValue(name, args);
  const { code, out } = await omac(['dashboard', '--act', 'core', JSON.stringify({ verb: name, args }), value]);
  if (code !== 0) throw new Error(out || `${name} failed`);
  return out || 'done';
}

export const projectRoot = (context: McpOptions) => context.cwd ?? '';
const artifactOwner = async (context: McpOptions): Promise<{ root: string; path: string }> => {
  if (context.role === 'orchestrator') return { root: projectRoot(context), path: '' };
  const task = (await rowsOf('tasks')).find((row) => row.path === context.task);
  if (!task) throw new Refused(`no task at ${context.task}`);
  return { root: projectOf(db(), String(task.root)), path: String(task.path) };
};
const dueOf = (due: string | undefined): number | null => {
  try {
    return dueAtOf(due);
  } catch (error) {
    if (error instanceof BadImportance) throw new Refused(error.message);
    throw error;
  }
};
const importanceInput = z.number().int().min(0).max(3).optional().describe('How much it matters to the user: 0 noise, 1 normal (the default), 2 important, 3 critical; 2 or more notifies the phone');
const dueInput = z.string().optional().describe('When the user must have acted, an ISO date (2026-12-01, the end of that day) or date-time; leave out when nothing is due; within a day notifies the phone');
type Weight = { importance?: number; due?: string; item?: number };
// A proposal of the agent (agentProposals.ts): a task's own, or the companion's (its path left empty: the project's
// companion is told, in the thread that made it, #2073); grouped by the agent's turn, a routine's by the hour apart from its companion's. The phone is told when it is important or due within a day, and always for
// a kind that says its line (`push`: a task's end, #1852, with its verdict).
async function proposeFor(context: McpOptions, kind: string, fields: Record<string, unknown>, why: string, source = '', question = '', weight: Weight = {}): Promise<string> {
  const tasks = await rowsOf('tasks');
  const own = context.role === 'task' ? tasks.find((row) => row.path === context.task) : tasks.find((row) => row.orchestrator === '1' && row.root === projectRoot(context));
  if (context.role === 'task' && !own) throw new Refused(`no task at ${context.task}`);
  const at = Date.now() / 1000;
  const root = context.role === 'task' ? projectOf(db(), String(own!.root)) : projectRoot(context);
  const hour = Math.floor(at / 3600) * 3600;
  const turn = Number(own?.since) || hour;
  const dueAt = dueOf(weight.due);
  const importance = weight.importance ?? 1;
  const thread = context.role === 'orchestrator' ? context.thread ?? '' : null;
  const proposal = { kind, fields, why, source, question, importance, dueAt, thread, path: context.role === 'task' ? String(own!.path) : '', group: context.role === 'routine' ? `routine:${root}@${hour}` : `${own?.path ?? root}@${turn}` };
  if (weight.item !== undefined && context.role !== 'orchestrator') throw new Refused('item: only a companion answers an item the triage handed it');
  const id = context.role === 'orchestrator' ? proposeCompanion(db(), root, weight.item, proposal, at) : propose(db(), { ...proposal, root }, at);
  const pushed = proposalKind(kind)?.push?.(getProposal(db(), id)?.fields ?? {});
  if (pushed) await omac(['notify', '--phone', 'proposal', pushed, question || why, `inbox|proposal-${id}`]);
  else if (worthPushing(importance, dueAt, at)) await omac(['notify', '--phone', 'proposal', why, question || why, `inbox|proposal-${id}`]);
  return `proposal ${id}: a card waits for the user's answer in your chat and inbox; the answer comes to you as a message, do not wait for it`;
}
// The companion's own question to the user is no point it may see as another's, nor relay an answer to.
const pointsOf = async (context: McpOptions) =>
  (await projectPoints(await rowsOf('tasks'), await rowsOf('loop'), projectRoot(context))).filter((point) => point.path !== projectRoot(context));

registerTool('transcript', ['orchestrator', 'read'], {
  description: "Another agent's conversation, as messages.",
  input: { path: worktree },
  run: async ({ path: target }) => {
    if (!(await rowsOf('tasks')).some((row) => row.path === target)) throw new Refused(`no such worktree: ${target}`);
    const { code, out } = await omac(['transcript', target], { timeout: 60, data: true });
    if (code !== 0) throw new Error(out);
    return JSON.parse(out);
  },
});
registerTool('usage', ['orchestrator', 'read'], { description: 'Each AI subscription limits and tokens, as `omac usage` reads them.', run: () => usage() });
registerTool('anomalies', ['orchestrator', 'read'], {
  description: 'What omac found wrong by itself: the open ones, or every row with all=true.',
  input: { project, all: z.boolean().optional() },
  run: async ({ project, all }) => anomalyRows(all).filter((row) => !project || row.project === project),
});
registerTool('inbox_post', ['orchestrator'], {
  description: "Leave a message in the user's inbox (a loop summary, a finding to keep): read when they have time, it blocks nothing and is no question (a question goes to the chat). Markdown body; files: paths of files to join (a screenshot shows as an image), as omac inbox post --file; important (importance 2) or importance and due rank it; it rings the phone only if the user turned off « only for a card of To do » (then importance 2+ or due within a day): what needs the user is a card (propose). The cards you proposed this turn are linked to it: post the report after proposing its actions, never ask in its text.",
  input: { title: z.string().trim().min(1), body: z.string().optional(), files: z.array(z.string().min(1)).optional(), important: z.boolean().optional(), importance: importanceInput, due: dueInput },
  run: async ({ title, body, files, important, importance, due }, context) => {
    const joined = (files ?? []).map((file: string) => path.resolve(context.cwd ?? process.cwd(), file));
    for (const file of joined) if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Refused(`no such file: ${file}`);
    const at = Date.now() / 1000;
    const dueAt = dueOf(due);
    const id = postMessage(db(), { authorKind: 'orchestrator', author: 'orchestrator', root: context.cwd ?? '', path: context.cwd ?? '', title, body, important, importance, dueAt, files: joined }, at, STATE);
    const companion = (await rowsOf('tasks')).find((row) => row.orchestrator === '1' && row.root === projectRoot(context));
    if (companion) linkProposals(db(), id, projectRoot(context), Number(companion.since) || Math.floor(at / 3600) * 3600);
    if (worthPushing(messageImportance(importance, !!important), dueAt, at)) await omac(['notify', '--phone', 'inbox', title, body ?? title, `inbox|${id}`]);
    return `posted ${id}`;
  },
});
registerTool('artifact', ['orchestrator', 'task', 'specialist'], {
  description: "Publish in this chat and its Artifacts tab. Reuse name to add a version. Give content or a file path; kind: html (self-contained), markdown, csv, image, file (inferred from extension), or demo. For an interactive comparison use kind demo and JSON content { axes?: [{ name, options: [2 to 8] }], variants: [{ name, description (2 lines max), html | url }] }. Each html is standalone; url is a path on the task front (/demo#Button). Read choices from window.omacDemo or data-AXIS on <html> (lowercase ASCII, strip accents, separators become -). Keep this one sends the selected variant and options to chat.",
  input: { name: z.string().trim().min(1), kind: z.enum(['html', 'markdown', 'csv', 'image', 'file', 'demo']).optional(), content: z.string().optional(), path: z.string().min(1).optional() },
  run: async ({ name, kind, content, path: file }, context) => {
    if ((content === undefined) === (file === undefined)) throw new Refused('give the content or the path of a file, one of them');
    const source = file === undefined ? undefined : path.resolve(context.cwd ?? process.cwd(), file);
    const owner = await artifactOwner(context);
    const { id, version } = putArtifact(db(), STATE, { ...owner, name, kind, content, file: source }, Date.now() / 1000);
    return `artifact ${name} v${version} (id ${id})`;
  },
});
registerTool('routine', ['orchestrator'], {
  description: "Create a routine of your project, or change one (id): an agent omac runs at a fixed time, its result left in the user's inbox; the user pauses or deletes it in Settings › Routines. prompt: what the agent does, in full. cron: five fields (minute hour day month weekday), e.g. \"0 7 * * 1-5\". agent, model and active (true by default) are optional; changing a routine keeps its agent and model when left out.",
  input: {
    name: z.string().trim().min(1), prompt: z.string().trim().min(1), cron: z.string().trim().min(1),
    id: z.number().int().positive().optional().describe('The routine to change, as this tool returned it'),
    agent: z.string().optional(), model: z.string().optional().describe('The Claude model (e.g. claude-sonnet-5-6); empty for the default'), active: z.boolean().optional(),
  },
  run: async ({ id, name, prompt, cron, agent, model, active }, context) => {
    const root = projectRoot(context);
    const current = id === undefined ? null : getRoutine(db(), id);
    if (id !== undefined && current?.root !== root) throw new Refused(`no routine ${id} in your project`);
    const saved = saveRoutine(db(), { id, name, root, prompt, promptFile: '', cron, agent: agent ?? current?.agent, model: model ?? current?.model, active: active ?? true }, Date.now() / 1000);
    return `routine ${saved}`;
  },
});
registerTool('lesson_propose', ['orchestrator', 'review', 'triage'], {
  description: "Propose one lesson to the project: a single sentence (300 characters at most) that every agent of this project should know from now on. It stays a proposal until the user accepts it in the inbox. No client name, no figure, no secret. Propose nothing when there is nothing durable to say.",
  input: { text: z.string().trim().min(1).max(300) },
  run: async ({ text }, context) => {
    const task = context.role === 'review' ? (await rowsOf('tasks')).find((row) => row.path === context.task) : undefined;
    const lessonRoot = task ? projectOf(db(), String(task.root)) : (context.cwd ?? '');
    const triage = context.role === 'triage';
    const id = proposeLesson(db(), { root: lessonRoot, text, source: context.role === 'review' ? 'review' : triage ? 'triage' : 'agent', scope: triage ? 'triage' : '', path: task ? String(task.path) : '', number: task ? Number(task.number) || null : null }, Date.now() / 1000);
    return id === null ? 'already known' : `proposed ${id}`;
  },
});
registerTool('decisions', ['orchestrator'], {
  description: "What waits on the user in your project, one point each: a plan, a question, a permission, or the question of a blocked report. id, path, number, title, kind, text, choices (labels only), since, critical (why it is decided on the card only). Read the decisions page of the omac-companion skill for the message to write the user.",
  run: async (_, context) => notePoints(db(), await pointsOf(context), Date.now() / 1000),
});
registerTool('decision_opinion', ['orchestrator'], {
  description: "Your short opinion on ONE point that waits on the user (one sentence: what you would decide and why), shown on the point's card in your chat, where the user decides it with a click. feedback, for a plan you would correct: the whole text its agent gets, ready to send; the card then offers « Send back with the correction » first, the text open to change, and you are told once the user sent it. Give it whenever your opinion is to correct the plan, instead of asking in the chat whether to send it back. An empty opinion clears both. The id is the point's, as decisions gives it.",
  input: { id: z.string().min(1).describe('The point, as decisions gives it'), opinion: z.string().max(300), feedback: z.string().optional().describe('A plan only: what its agent must change, complete, in the language of the task') },
  run: async ({ id, opinion, feedback }, context) => `opinion on ${noteOpinion(db(), await pointsOf(context), id, opinion, Date.now() / 1000, feedback)} shown on its card${feedback?.trim() ? ', with its correction ready to send' : ''}`,
});
registerTool('relay_decision', ['orchestrator'], {
  description: "Relay ONE decision the user wrote in your chat, never one of yours: omac refuses unless quote is their exact words, written after the point arrived, less than a day ago, naming its number (#12 or 12), or answering straight away your message whose last question names that point alone. A point asked again keeps its old id and the words of the last hour. decision: approve or refuse (plan), answer (question), allow or deny (permission). choice: an option's label. text: what to change in the plan, the free answer, why it is refused. A critical point, or one that changed (read decisions again), is refused. One call per point; one sentence of the user may cover several.",
  input: {
    id: z.string().min(1).describe('The point, as decisions gives it'),
    decision: z.enum(['approve', 'refuse', 'answer', 'allow', 'deny']),
    choice: z.string().optional(),
    text: z.string().optional(),
    quote: z.string().min(1).describe("The user's words, copied exactly from their message in your chat"),
  },
  run: async (relay, context) => relayDecision(db(), projectRoot(context), await pointsOf(context), relay, READERS, agentVerb, Date.now() / 1000, { key: saidKey(statePath(SAID_KEY)), interventions: statePath('interventions.tsv') }),
});
registerTool('cockpit_action', ['orchestrator'], {
  description: "Call the cockpit's API (a route /api/… of omac serve) for what no other tool of yours does, never curl with the cockpit's token. GET is read at once: its code and body come back. POST runs nothing now: a card shows the user your why, the method, the path and the body in your chat, with Yes and No; this tool returns at once with the card's id, do not wait for the click. Yes runs it with the Core's token and its code and body come to you as a message; No comes as \"refused by the user\". A card left unanswered stays: do not propose it again. Prefer a dedicated tool (routine, artifact, start…) when there is one.",
  input: {
    method: z.enum(['GET', 'POST']),
    path: z.string().min(1).describe('The route, starting with /api/, with its query string if any'),
    body: z.unknown().optional().describe('The JSON body of a POST'),
    why: z.string().trim().min(1).describe('One sentence for the user: what this call does and why'),
  },
  run: async ({ method, path: route, body, why }, context) => {
    if (method === 'GET') {
      checkedRoute(route);
      if (bodyText(body)) throw new Refused('a GET has no body');
      return cockpitCall('GET', route);
    }
    return proposeFor(context, 'cockpit', { route, body: bodyText(body) }, why);
  },
});
registerTool('propose', ['orchestrator', 'task', 'routine'], {
  description: "Propose a write outside omac: nothing runs until the user accepts its card. Returns its id at once: the answer comes as a message. mail (Gmail draft, never sent), asana, slack, event (Google Calendar; start and end ISO with the time zone): omac does it once accepted, text final, no bracket nor variants. task: any start you would ask about, never asked in text; the user picks the mode. merge: a PR you reviewed and tested, its verdict in one line first, never asked in text. ending: a task failed, blocked or finished without a PR. A script's secret: secret (unseen). Other writes: external; by the user's hand: manual, with steps. To settle first: question. kinds=true lists their fields.",
  input: {
    kind: z.string().optional().describe('The kind of action, one of those kinds lists'),
    fields: z.record(z.string(), z.unknown()).optional().describe("The action's fields, as its kind names them"),
    why: z.string().optional().describe('One sentence for the user: what this does and why'),
    source: z.string().optional().describe('The text this comes from, if any (a mail, a message, a note), quoted as is'),
    question: z.string().optional().describe('A question the user settles before acting, if any; their reply comes back with the answer'),
    importance: importanceInput,
    due: dueInput,
    kinds: z.boolean().optional().describe('true to list the kinds and their fields instead of proposing'),
    item: z.number().int().positive().optional().describe('The item the incoming triage handed you (its <<<incoming block), when this card answers it: one card per item'),
  },
  run: async ({ kind, fields, why, source, question, importance, due, kinds, item }, context) => {
    if (kinds) return proposalKinds();
    if (!kind) throw new Refused(`kind: one of ${Object.keys(proposalKinds()).join(', ')}`);
    return proposeFor(context, kind, fields ?? {}, why ?? '', source, question, { importance, due, item });
  },
});
// The proposals of a routine's project (#1933): what waits on the user and what the user refused lately, not to be proposed again.
registerTool('proposals', ['routine'], {
  description: 'The proposals of your project waiting for the user, and those the user refused in the last 30 days (with their reply): read before proposing, never propose a refused one again; count the waiting ones.',
  run: async (_, context) => projectProposals(db(), projectRoot(context), Date.now() / 1000),
});
// An item the incoming triage handed to the companion (#1885) that needs no card: its verdict and short reason.
registerTool('triage_settle', ['orchestrator'], {
  description: 'Settle ONE item the incoming triage handed you without any card: inform or ignore, with a short reason (already handled, card 612 already waiting). A decision is a card instead: propose with item.',
  input: { item: z.number().int().positive(), verdict: z.enum(SETTLED_VERDICTS), reason: z.string().trim().min(1).max(500) },
  run: async ({ item, verdict, reason }, context) => {
    const settled = settleHanded(db(), projectRoot(context), item, verdict, reason, Date.now() / 1000);
    return `item ${settled.id} settled: ${settled.verdict}`;
  },
});
// An action for the user the user handed to you (#1857): done with what you did, or not with why; the card says it.
registerTool('proposal_report', ['orchestrator', 'task'], {
  description: "Report on an action for the user (manual card) the user handed to you: done=true with what you did, or done=false with why you cannot (a sign-in that needs the user, a 2FA code, a right you lack); the card goes back to the user with your reason. The same on the card of a reminder that woke you: done=true closes it with what you did, done=false leaves your text on it for the user. One sentence.",
  input: { id: z.number().int().positive().describe('The proposal handed to you'), done: z.boolean(), text: z.string().describe('What you did, or why you cannot') },
  run: async ({ id, done, text }, context) => {
    const tasks = await rowsOf('tasks');
    const own = context.role === 'task' ? tasks.find((row) => row.path === context.task) : null;
    if (context.role === 'task' && !own) throw new Refused(`no task at ${context.task}`);
    const root = own ? projectOf(db(), String(own.root)) : projectRoot(context);
    const reported = reportHanded(db(), id, root, { done, text }, Date.now() / 1000);
    return `proposal ${id}: ${reported.state === 'done' ? 'done by you, the card says it' : 'left to the user with your text'}`;
  },
});
registerTool('triage_items', ['triage'], {
  description: "The items of your project to prepare: each with its source, last message, the poll's verdict, confidence, importance and due, the other items of the same thread (same subject, any source) and the proposals that already cover them.",
  run: async (_, context) => itemsToPrepare(db(), projectRoot(context)),
});
registerTool('triage_settle', ['triage'], {
  description: 'The final verdict on ONE item to prepare when it needs no decision after all: ignore or inform, with one sentence of reason. No card is made; the item is prepared for its last message. A decision is proposed instead (propose with item).',
  input: { item: z.number().int().positive(), verdict: z.enum(SETTLED_VERDICTS), reason: z.string().trim().min(1).max(500) },
  run: async ({ item, verdict, reason }, context) => {
    const settled = settleItem(db(), projectRoot(context), item, verdict, reason, Date.now() / 1000);
    return `item ${settled.id} settled: ${settled.verdict}`;
  },
});
registerTool('triage_hand', ['triage'], {
  description: "Hand ONE item to prepare to the companion of the project it is for, when the message settles it and the brief's project companions list it (never your own project): that companion prepares its card with what it knows of the project. Internal matters (team, management, calendar, accounts) stay with you.",
  input: { item: z.number().int().positive(), project: z.string().trim().min(1).describe('The project, by its name or root as the brief lists it') },
  run: async ({ item, project }, context) => {
    const handed = handItem(db(), projectRoot(context), item, project, Date.now() / 1000);
    return handed.outcome === 'waiting' ? `item ${item}: a card of that project already waits on its thread, nothing more to do` : `item ${item} handed to the companion of ${project}`;
  },
});
registerTool('propose', ['triage'], {
  description: "The decision of ONE item, one proposal per item; nothing runs now. Once accepted, omac makes mail (Gmail draft, never sent; thread if it answers one), asana (update with changes {field: [before, after]}, create with project and name, complete), slack or event (Google Calendar; conflict when busy), text final, no bracket nor variants. Else external (action, target, content; a Slack reply adds thread: its gist, then its last 3 messages); manual (action, where, steps); task, for a code project your brief lists (never another); companion, for a project whose companion your brief lists (never another). To settle first: question. A new proposal replaces the item's waiting one.",
  input: {
    item: z.number().int().positive().describe('The item this decides, as triage_items gives it'),
    kind: z.enum(['mail', 'asana', 'slack', 'event', 'external', 'manual', 'task', 'companion']),
    fields: z.record(z.string(), z.unknown()).describe('mail: to, cc, subject, body, thread; asana: action, task, project, name, changes, comment; slack: channel, thread, text; event: action (create, update, respond, delete), event (its link, except create), title, start, end (ISO with the time zone), location, attendees, description, response (accepted, declined, tentative), conflict (what the calendar holds); external: action, target, content (and thread for a Slack reply); manual: action, where, steps; task: project, issue or title and body, repo (its role), mode (code, plan-code, plan), mode_why, source (the link); companion: project, request (written for that companion: what is asked, the constraints quoted, the links), source (the link)'),
    why: z.string().trim().min(1).describe('One sentence for the user: what this does and why'),
    source: z.string().optional().describe('The last message it answers, quoted as is'),
    question: z.string().optional().describe('A question the user settles before acting, if any'),
    importance: importanceInput,
    due: dueInput,
  },
  run: async ({ item, kind, fields, why, source, question, importance, due }, context) => {
    const root = projectRoot(context);
    const at = Date.now() / 1000;
    const dueAt = dueOf(due);
    const id = proposeItem(db(), root, item, { kind, fields, why, source: source ?? '', question: question ?? '', importance: importance ?? 1, dueAt, group: `triage:${root}@${Math.floor(at / 3600) * 3600}` }, at);
    if (worthPushing(importance ?? 1, dueAt, at)) await omac(['notify', '--phone', 'proposal', why, question || why, `inbox|proposal-${id}`]);
    return `proposal ${id} for item ${item}: a card waits for the user's answer`;
  },
});
registerTool('note_orchestrator', ['task'], {
  description: "Tell your project's orchestrator a fact about your task that it should know (a file you split, a shared module you changed, a dependency added, a finding another task needs). A fact only: a question, a plan or a permission goes to the user with `omac report`, and the orchestrator does not answer. It reads it after its turn, labelled as your fact. 500 characters at most, 3 per turn.",
  input: { text: z.string() },
  run: async ({ text }, context) => {
    const task = (await rowsOf('tasks')).find((row) => row.path === context.task);
    if (!task) throw new Refused(`no task at ${context.task}`);
    const id = noteFact(db(), { root: projectOf(db(), String(task.root)), path: String(task.path), text, turn: Number(task.since) || 0 }, Date.now() / 1000);
    return `noted ${id}: your orchestrator reads it after its turn, as your fact`;
  },
});

// Where a tool runs when not here (#1891): a relay a brick above registers (packages/workers/core/mcpRelay.ts: a task's agent on a
// worker acts on the Core), given the call first; it answers undefined when the call is not its own, and it runs here.
export type ToolRelay = (name: string, args: Record<string, unknown>, context: McpOptions) => Promise<unknown> | undefined;
const RELAYS: ToolRelay[] = [];
export const registerToolRelay = (relay: ToolRelay) => void RELAYS.push(relay);

// The tool NAME of ROLE run here, never relayed: the server's own call once no relay took it, and the Core's for a worker.
export async function runTool(role: Role, name: string, args: Record<string, unknown>, context: McpOptions): Promise<unknown> {
  const tool = ROLES[role].includes(name) ? TOOLS.get(name)?.get(role) : undefined;
  if (!tool) throw new Refused(`no tool ${name} for the role ${role}`);
  return tool.run(args, context);
}

export function createMcpServer(options: McpOptions) {
  const { role, task } = options;
  if (role === 'review' && !task) throw new Refused('the review role needs the task it reviews (--task PATH)');
  if (role === 'task' && !task) throw new Refused('the task role needs its task (--task PATH)');
  if (role === 'specialist' && !task) throw new Refused('the specialist role needs its session (--task PATH)');
  const server = new McpServer({ name: 'omac', version: '1.0.0' });
  for (const name of ROLES[role]) {
    const tool = TOOLS.get(name)!.get(role)!;
    server.registerTool(name, { description: tool.description, ...(tool.input ? { inputSchema: tool.input } : {}) }, (async (args: unknown) => {
      try {
        const given = (args ?? {}) as Record<string, unknown>;
        for (const relay of RELAYS) {
          const relayed = relay(name, given, options);
          if (relayed) return reply(await relayed);
        }
        return reply(await tool.run(given, options));
      } catch (error) {
        return failure(error instanceof Error ? error.message : String(error));
      }
    }) as any);
  }
  return server;
}
