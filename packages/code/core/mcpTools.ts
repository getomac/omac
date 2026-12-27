// omac — omac's own tools for the agents that steer it (#866), registered on the conversation brick's MCP server
// (registerTool, packages/conversation/core/mcp.ts): the tasks, the backlog, the queue and the loop, starting and moving
// issues, editing and closing them, the loop and the batches, the report, the notebook, and the review of a task. `omac
// mcp` gives this module to the server (OMAC_MCP_TOOLS, packages/code/lib/project.sh); it fills the Core's registries first.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { boardValue } from '@omac/base/actions.ts';
import { Refused, db, omac, statePath } from '@omac/base/state.ts';
import { heldOf, holdMessage } from '@omac/agents/held.ts';
import { anomalyRows, project, projectRoot, registerTool, rowsOf, worktree, type McpOptions } from '@omac/conversation/mcp.ts';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import { settingsMapText } from './settingsMap.ts';
import { taskSummary } from './summary.ts';
import { taskLaunching } from './taskPilots.ts';
import { runVerb } from './taskProposal.ts';
import { addWatch, listWatches, parseDuration, parseWhen, removeWatch, WATCH_ACTIONS, WATCH_CHANNELS, WATCH_EVENTS, WATCH_TARGETS, watchSaid } from './watches.ts';
import { addLine, doneLines, editLine, getLine, handLine, isProject, openLines, outsideLines, removeLine, tickLine, type Line } from './checklist.ts';
import { lineAnswered, lineReported } from './checklistRuns.ts';
import './register.ts';

// Asks `omac serve` to send the held messages due now (packages/cockpit/core/server.ts), as github.request asks a sync.
export const HELD_REQUEST = 'held.request';
const MKDIR_PREFIX = 'omac-mcp-';
const ISSUE_SYNC_WAIT_MS = 30_000;
const ISSUE_SYNC_POLL_MS = 1_000;
const CLAUDE_MODEL = /^[A-Za-z0-9._:@-]+$/;
const root = z.string().describe('The project root, as the root column of omac_tasks says');
const number = z.number().int().positive().describe('The issue number');

const inBacklog = async (rootPath: string, issue: number) => (await rowsOf('backlog')).some((row) => row.root === rootPath && row.number === String(issue));

// An issue created a moment ago is not in the backlog until the GitHub sync of `omac serve` runs: ask it for one now.
async function openIssue(rootPath: string, issue: number) {
  if (await inBacklog(rootPath, issue)) return;
  fs.writeFileSync(statePath('github.request'), '');
  for (let waited = 0; waited < ISSUE_SYNC_WAIT_MS; waited += ISSUE_SYNC_POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, ISSUE_SYNC_POLL_MS));
    if (await inBacklog(rootPath, issue)) return;
  }
  throw new Refused(`no open issue #${issue} in ${rootPath} (not on GitHub's list after a sync)`);
}

const verb = runVerb;

// `omac batch …`: a verb of the batch posted to the Core, its job followed to its end; what it did, or the Core's reason.
async function batch(args: string[]): Promise<string> {
  const { code, out } = await omac(['batch', ...args]);
  if (code !== 0) throw new Error(out || 'the batch failed');
  return out || 'done';
}

// A task a worker runs has its worktree on the worker alone: run omac from its project root, or from anywhere.
const localCwd = async (target: string): Promise<string | undefined> => {
  const task = (await rowsOf('tasks')).find((row) => row.path === target);
  return [target, task?.root].find((dir): dir is string => Boolean(dir) && fs.existsSync(String(dir)));
};

const sameTask = (given: string, context: McpOptions) => {
  if (context.role === 'review' && given !== context.task) throw new Refused(`this review is of ${context.task}: it cannot act on ${given}`);
};

// Work for a worktree's agent: to a running one, queued until its turn ends (the held messages), else the cockpit's verb starts it.
export async function sendFeedback(target: string, text: string): Promise<unknown> {
  await boardValue('feedback', [target, text]);
  const task = (await rowsOf('tasks')).find((row) => row.path === target);
  if (!task?.agent || task.agent === '-') return verb('feedback', [target, text]);
  const held = holdMessage(db(), target, text, Date.now() / 1000);
  fs.writeFileSync(statePath(HELD_REQUEST), '');
  const queued = heldOf(db(), target).filter((one) => one.id !== held.id).length;
  const waits = task.asks && task.asks !== '-' ? 'its agent waits on the user: it stays queued until they answer' : 'it goes once its agent ends its turn';
  return { id: held.id, state: held.state, note: `${waits}${queued ? `, after ${queued} message${queued === 1 ? '' : 's'} before it` : ''}` };
}

// The settings map (#1898): where a setting lives and the link that opens it, the agent's project named in its page's links.
registerTool('settings_map', ['orchestrator', 'read'], {
  description: "Find a setting of omac: its path « Settings › group › section › row » in the user's language, its one-line help, its config.sh key and the cockpit link that opens it, scrolled to and lit. To guide the user to a setting, give that link; never write a path from memory. Search by a word (voice, model, merge, computer use…); empty for the whole map.",
  input: { query: z.string().optional().describe('A word or two of the setting, in any language; empty for the whole map') },
  run: ({ query }, context) => {
    const root = projectOf(db(), projectRoot(context));
    const label = root ? declaredProjects(db()).find((one) => one.root === root)?.label ?? '' : '';
    return settingsMapText(query ?? '', label);
  },
});
// A resource of the companion's own project (#1915): the one source Settings › Projects shows and the agents' brief
// tells (projectResources.ts, through `omac project resource`), never a file edited by hand.
registerTool('project_resource', ['orchestrator'], {
  description: "Your project's resources, the ones Settings › Projects shows: list them, add one (kind gmail: a Gmail label whose mails the triage hands you, e.g. Clients/Acme; slack: a channel id; asana: a project's gid; client; url; files: a folder's path), or remove one by its id from the list. Never edit project.yml or another file for them.",
  input: {
    action: z.enum(['list', 'add', 'remove']),
    kind: z.enum(['gmail', 'slack', 'asana', 'client', 'url', 'files']).optional(),
    ref: z.string().min(1).max(1000).optional().describe("add: the label's name, the channel's id, the gid, the client, the address or the path"),
    name: z.string().max(200).optional().describe('add: a readable name, optional'),
    id: z.number().int().positive().optional().describe('remove: its id in the list'),
  },
  run: async ({ action, kind, ref, name, id }, context) => {
    const root = projectOf(db(), projectRoot(context));
    const label = root ? declaredProjects(db()).find((one) => one.root === root)?.label ?? '' : '';
    if (!label) throw new Refused(`no declared project at ${projectRoot(context) || '?'}`);
    if (action === 'add' && (!kind || !ref)) throw new Refused('add: kind and ref');
    if (action === 'remove' && !id) throw new Refused('remove: the id the list gives');
    const args = action === 'add' ? [kind!, ref!, ...(name ? [name] : [])] : action === 'remove' ? [String(id)] : [];
    const { code, out } = await omac(['project', 'resource', action, label, ...args]);
    if (code !== 0) throw new Refused(out || `project resource ${action} failed`);
    return out || 'done';
  },
});
registerTool('tasks', ['orchestrator', 'read'], { description: 'The tasks (one worktree each) with their step, agent, PR and CI, as `omac state tasks` has them.', input: { project }, run: ({ project }) => rowsOf('tasks', project) });
registerTool('task_summary', ['orchestrator', 'read'], {
  description: "Where one task stands, compact, from omac's own state (no GitHub, no model): stage, agent status, last report (status and summary), question, PR, CI and the checks it failed, commits ahead, unpushed, modified, your messages to its agent and their state (queued, sending, delivered, failed), who acts next (next.attention, next.actor), the tasks that change the same files, and the facts its agent left you. Read it before transcript.",
  input: { path: worktree },
  run: async ({ path: target }) => {
    const summary = taskSummary(db(), await rowsOf('tasks'), target);
    if (!summary) throw new Refused(`no such worktree: ${target}`);
    return summary;
  },
});
registerTool('backlog', ['orchestrator', 'read'], { description: 'The open issues, with their rank in Next, as `omac state backlog` has them.', input: { project }, run: ({ project }) => rowsOf('backlog', project) });
registerTool('queue', ['orchestrator', 'read'], { description: 'How many agents run out of the limit, and the next issue, as `omac state queue` has them.', input: { project }, run: ({ project }) => rowsOf('queue', project) });
registerTool('loop_status', ['orchestrator', 'read'], { description: 'The issues of the loop and their step, as `omac state loop` has them.', input: { project }, run: ({ project }) => rowsOf('loop', project) });
// What the start's machine had before it (#1203): « mac 3/3 agents » at its limit, « full » short of memory, '' when it had room
// or nothing is known. A start is never refused for it; only the loop waits for room.
async function roomSaid(root: string, number: string, named = ''): Promise<string> {
  const [{ imposedMachine }, { machinePlaces }, { maxAgents }, { HERE, leaseOf }] = await Promise.all([import('./flows.ts'), import('./machinePlaces.ts'), import('@omac/base/healthSampler.ts'), import('@omac/workers/workers.ts')]);
  const machine = (await imposedMachine(root, number, named)) ?? leaseOf(db(), `${root}#${number}`)?.worker ?? HERE;
  const tasks = (await rowsOf('tasks')) as Record<string, string>[];
  const place = (await machinePlaces(db(), Math.trunc(Date.now() / 1000), tasks.filter((task) => !(task.root === root && task.issue === number)), [], await maxAgents()))[machine];
  const name = machine === 'local' ? 'this server' : machine;
  if (place?.full) return `Note: ${name} is short of memory (${place.why}); the loop starts nothing more there until it has room.`;
  if (place?.limit && place.agents >= place.limit) return `Note: ${name} was at its limit of agents (${place.agents}/${place.limit}): this start goes over it; the loop starts nothing more there until one ends.`;
  return '';
}

registerTool('start', ['orchestrator'], {
  description: "Start an issue in a new worktree, on its project's PROJECT_WORKER, else where omac places it (this server while it has room, else the roomiest worker). Before starting a task on files another task changes (same_files in task_summary), tell the user: a PR conflict is coming.",
  input: {
    root,
    number,
    mode: z.enum(['code', 'plan', 'plan-code']).optional().describe("Chosen once: code when the need is specified and the approach verified against the current code, no unknown left; plan-code when unknowns remain (a technical choice, an assumption not read in the code, an impact elsewhere); empty when unsure, for the project default (never change `omac modes default`). An issue's length proves none of this; the user's explicit mode wins."),
    agent: z.string().optional().describe('Agent to run locally or on a paired worker (claude or codex).'),
    model: z.string().optional().describe("The Claude model for the task (e.g. claude-opus-5-6, opus), in place of its mode's planner and coder; leave empty for the mode's model."),
    autopilot: z.boolean().optional().describe("true: the task's plan is approved as it arrives and the loop reviews and merges it; false: a normal task, its plan waits for the user's Approve and the user merges. Default false: only set true when the user asked for autopilot on this task."),
    machine: z.string().optional().describe("The machine the user chose for this task (vps: this server, else a paired worker's name; an @machine in their message, said by an [omac] line), in place of the project's; leave empty when the user chose none."),
  },
  run: async ({ root, number, mode, agent, model, autopilot, machine }, context) => {
    if (agent === 'codex' && model) throw new Refused('Leave the Claude model empty for Codex');
    if (model && !CLAUDE_MODEL.test(model)) throw new Refused(`model: letters, digits and . _ : @ - only, not ${model}`);
    const { knownMachine, machineNames } = await import('@omac/workers/workers.ts');
    const named = knownMachine(machine ?? '', machineNames(db()));
    await openIssue(root, number);
    taskLaunching(db(), { root: projectRoot(context), checkout: root, number: String(number), thread: context.thread ?? '' }, Date.now() / 1000);
    const out = await verb('start', [root, number, '-', agent ?? '-', '-', mode ?? '-', '-', autopilot ? 'on' : 'off', '-', '-', '-', '-', model || '-', named || '-']);
    const room = await roomSaid(root, String(number), named).catch(() => '');
    return room ? `${out}\n${room}` : out;
  },
});
registerTool('agent_switch', ['orchestrator'], {
  description: 'Hand this task and its recent conversation to Claude or Codex on the same machine. Only interrupt a working turn when the user explicitly requested it.',
  input: { path: worktree, agent: z.enum(['claude', 'codex']), interrupt: z.boolean().optional() },
  run: ({ path, agent, interrupt }) => verb('agent-switch', [path, agent, ...(interrupt ? ['interrupt'] : [])]),
});
registerTool('pin', ['orchestrator'], { description: 'Put an issue in Next, or take it out.', input: { root, number }, run: async ({ root, number }) => { await openIssue(root, number); return verb('pin', [root, number]); } });
registerTool('move', ['orchestrator'], {
  description: 'Move an issue of Next up (-1) or down (1).',
  input: { root, number, direction: z.enum(['-1', '1']) },
  run: async ({ root, number, direction }) => { await openIssue(root, number); return verb('move', [root, number, direction]); },
});
registerTool('feedback', ['orchestrator'], {
  description: "Send work back to a worktree's agent (started if there is none), with what its PR needs. To a running agent it is queued, never typed in the middle of its turn: it goes once the turn ends, and stays queued while the agent waits on the user. Returns the message's id; its state (queued, sending, delivered, failed) is in task_summary's messages. A worktree does not get the base branch's new commits by itself: for a conflict with the base, ask its agent for `git fetch origin` then `git merge origin/<base>`, never a rebase (the Supervisor refuses the force-push it needs).",
  input: { path: worktree, text: z.string().min(1) },
  run: async ({ path: target, text }, context) => {
    sameTask(target, context);
    return sendFeedback(target, text);
  },
});
// The companion of another project (its name or its root): what a companion tells it goes through omac's queue, never
// Claude Code's messaging between sessions (crossSessionInbound refused, #1140).
type Row = Record<string, unknown>;
export function companionOf(rows: Row[], project: string, own: string): Row {
  const wanted = project.trim();
  const companion = rows.find((row) => row.orchestrator === '1' && (row.project === wanted || row.root === wanted));
  if (!companion) throw new Refused(`no companion for the project ${wanted}: give its name or its root, as the tasks list them`);
  if (companion.root === own) throw new Refused('that is your own project');
  return companion;
}
registerTool('companion_tell', ['orchestrator'], {
  description: "Tell the companion of another project something (a brief, a request, a result): queued like feedback, it goes once its turn ends, kept by omac and seen in the cockpit. project: its name or its root, as the tasks list them. Claude Code's messages between sessions are refused: use this.",
  input: { project: z.string().trim().min(1), text: z.string().min(1) },
  run: async ({ project: other, text }, context) => {
    const rows = await rowsOf('tasks');
    const own = projectRoot(context);
    const target = companionOf(rows, other, own);
    const from = rows.find((row) => row.orchestrator === '1' && row.root === own)?.project || own;
    return sendFeedback(String(target.path), `[omac] From the companion of ${from}:\n\n${text}`);
  },
});
registerTool('issue_edit', ['orchestrator'], {
  description: "Rewrite an issue's title and body (Markdown).",
  input: { root, number, title: z.string().min(1), body: z.string().min(1) },
  run: async ({ root, number, title, body }) => {
    await openIssue(root, number);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), MKDIR_PREFIX));
    try {
      const file = path.join(folder, 'body.md');
      fs.writeFileSync(file, body);
      return await verb('edit', [root, number, title, file]);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  },
});
registerTool('issue_close', ['orchestrator'], {
  description: 'Close an issue.',
  input: { root, number, reason: z.enum(['completed', 'not planned']).optional() },
  run: async ({ root, number, reason }) => { await openIssue(root, number); return verb('close', [root, number, reason ?? 'completed']); },
});
registerTool('loop_start', ['orchestrator'], {
  description: "Start the loop on issues (or the next ones with next=true): omac starts, ships, reviews each task in a fresh context, reads CI and merges, nothing by hand; loop_status says where each is. merge=true and autopilot=true only when the user asked for them. profile, chosen once within what the user authorized: serial for independent tasks one at a time, dependent when a task needs the previous one merged (a functional dependency; sharing a file is no proof). A profile never gives the right to merge nor to answer a plan, a permission or a question.",
  input: {
    root, numbers: z.array(number).min(1).max(50).optional(), next: z.boolean().optional(), parallel: z.number().int().min(1).max(8).optional(),
    merge: z.boolean().optional(), profile: z.enum(['auto', 'serial', 'dependent']).optional(), review: z.enum(['ai', 'off']).optional(), name: z.string().optional(),
    autopilot: z.boolean().optional().describe("true: the loop's tasks are in autopilot (plans approved as they arrive, merged under the guard rails, merge=auto); default false: the loop keeps merge as asked."),
  },
  run: async ({ root, numbers, next, parallel, merge, profile, review, name, autopilot }) => {
    if (!numbers === !next) throw new Refused('loop_start: give numbers, or next=true');
    for (const issue of numbers ?? []) await openIssue(root, issue);
    return verb('loop-start', [root, numbers ? numbers.join(' ') : '-', parallel ?? '-', merge ? '1' : '0', name ?? '-', profile ?? '-', review ?? '-', '-', '-', '-', '-', autopilot ? '1' : '0']);
  },
});
registerTool('batch_start', ['orchestrator'], {
  description: "Start a batch, only on the user's yes: the issues run one by one in a single worktree and branch, each in a fresh session with its own commit, and the last one opens a single PR. Propose it rather than loop_start when the issues touch the same files or follow on from one another. numbers in the order to run them; after lists the dependencies as \"N:M\" (N waits for M done), none by default.",
  input: {
    root, numbers: z.array(number).min(2).max(50),
    after: z.array(z.string().regex(/^[0-9]+:[0-9]+$/)).max(100).optional().describe('Pairs "N:M": issue N starts only once issue M is done; both in numbers.'),
  },
  run: async ({ root, numbers, after }) => {
    for (const issue of numbers) await openIssue(root, issue);
    return batch([root, ...numbers.map(String), ...(after ?? []).flatMap((pair: string) => ['--after', pair])]);
  },
});
registerTool('batch_item', ['orchestrator'], {
  description: "Skip, retry or answer one issue of a batch, as the user decided: op skip, retry (a blocked or skipped issue to do again) or answer (value: the user's answer, kept for the issue's next session). No agent session is needed, the batch goes on by itself. primary: the batch's first issue.",
  input: {
    root, primary: number.describe("The batch's first issue"), number, op: z.enum(['skip', 'retry', 'answer']),
    value: z.string().optional().describe('The answer, for op answer'),
  },
  run: async ({ root, primary, number, op, value }) => {
    return batch(['item', root, String(primary), String(number), op, ...(value ? [value] : [])]);
  },
});
registerTool('report', ['orchestrator'], {
  description: 'Report to the user, as `omac report` does: done, needs_review or blocked (with a question and its options, so it lands in Needs you). A question for the user, never an answer to an agent.',
  input: { status: z.enum(['done', 'needs_review', 'blocked']), summary: z.string().min(1), question: z.string().optional(), options: z.array(z.string()).optional().describe('One per possible answer, two or three in general, each written "Short choice: what it entails": the choice in 2 to 5 words, a verb, clear alone; the detail, one short sentence, optional. The one you recommend first, "(recommended)" ending its choice. The context goes in the question.') },
  run: async ({ status, summary, question, options }, context) => {
    if (status === 'blocked' && !question) throw new Refused('report: blocked needs a question');
    const args = ['report', '--status', status, '--summary', summary];
    if (question) args.push('--question', question);
    for (const option of options ?? []) args.push('--option', option);
    if (context.thread) args.push('--thread', context.thread);
    const { code, out } = await omac(args, { cwd: context.cwd });
    if (code !== 0) throw new Error(out);
    return out || 'reported';
  },
});
registerTool('anomaly_link', ['orchestrator'], {
  description: 'Link an anomaly to the issue that covers it (N, or OWNER/REPO#N).',
  input: { kind: z.string().regex(/^[A-Za-z0-9_.-]+$/), key: z.string().min(1), issue: z.string().regex(/^([0-9]+|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[0-9]+)$/) },
  run: async ({ kind, key, issue }) => {
    if (!anomalyRows(true).some((row) => row.kind === kind && row.key === key)) throw new Refused(`no anomaly ${kind} ${key}`);
    const { code, out } = await omac(['anomalies', 'link', kind, key, issue]);
    if (code !== 0) throw new Error(out);
    return out || 'linked';
  },
});
registerTool('notes_write', ['orchestrator'], {
  description: "Replace one section of your notebook, the only memory that survives a /clear, a compaction or a fresh start: progress (tasks, PRs, issues followed and what each waits for), decisions (the user's choices and why), promises (made to the user), next (what you were about to do). Write it as soon as one of these changes; an empty text clears the section. A wait on an event of a task or a PR is no text: set it with `watch`, omac keeps it and the notebook shows it. Short Markdown, what is done removed. The companion's sections are capped at 5000 bytes together; a thread writes its own section, which always has 2000 bytes at least. The answer says when to shorten.",
  input: { section: z.enum(['progress', 'decisions', 'promises', 'next']), text: z.string() },
  run: async ({ section, text }, context) => {
    const { code, out } = await omac(['orchestrator', '--notes', section, text], { cwd: context.cwd });
    if (code !== 0) throw new Refused(out);
    return out || 'noted';
  },
});
registerTool('watch', ['orchestrator'], {
  description: "What omac watches for you and the user (your notebook keeps none). No target nor remove: the list. target_kind, target, event: a watch, fired once. A reminder at a date (at or in), the same actions, fired once at the first pass past it (late if omac was off): no event, target_kind and target optional (what it is about), what to remind in instruction (wake) or label (alert); fired, a reminder is a card in the user's To do (propose no other), a wake one also wakes you: close its card with proposal_report once done. The end of each task of your project wakes you without a watch: no done or ready watch for its card. remove: a watch's id.",
  input: {
    target_kind: z.enum(WATCH_TARGETS).optional(), target: z.union([z.string(), z.number()]).optional().describe("A task's path, or a PR's or issue's number"),
    event: z.enum(WATCH_EVENTS).optional().describe('plan, question, pr (opened), ready (mergeable, CI green), conflict, done (a report after the watch, or merged, or cleaned up), blocked, failed; done and ready wait for the turn that follows the delivery of a message you sent the task, so set the watch right after your feedback'),
    action: z.enum(WATCH_ACTIONS).optional().describe('alert: omac tells the user itself on channels (cockpit, phone, slack, telegram; default cockpit, phone), without you. wake: omac wakes you with your instruction alone ("review the PR then propose the merge"); the events it answers leave the generic notice'),
    channels: z.array(z.enum(WATCH_CHANNELS)).optional(), instruction: z.string().optional(), remove: z.number().int().positive().optional(),
    at: z.string().optional().describe('An ISO date ("2026-12-16", 9:00 local time) or date-time ("2026-12-16T14:30")'),
    in: z.string().optional().describe('A duration from now ("3h", "2d", "1w")'),
    after: z.string().optional().describe('A duration on an event watch ("7d" with target_kind pr, target 1738, event done): the event, when it comes, sets the reminder that long after instead of telling'),
    label: z.string().max(400).optional(),
  },
  run: async ({ target_kind, target, event, action, channels, instruction, remove, at, in: within, after, label }, context) => {
    const own = projectRoot(context);
    const now = Date.now() / 1000;
    if (remove) return `removed: ${watchSaid(removeWatch(db(), remove, now))}`;
    if (at || within) {
      const dueAt = parseWhen({ at, in: within }, now);
      return `watching: ${watchSaid(addWatch(db(), { root: own, targetKind: target_kind ?? 'none', target: String(target ?? ''), event: 'time', action, channels, instruction, label, dueAt, delay: after ? parseDuration(after) : null, author: 'companion', thread: context.thread ?? '' }, now))}`;
    }
    if (target_kind === undefined && target === undefined && event === undefined) {
      const watches = listWatches(db(), own);
      return watches.length ? watches.map(watchSaid).join('\n') : 'no watch';
    }
    if (!target_kind || target === undefined || !event) throw new Refused('a watch needs target_kind, target and event');
    return `watching: ${watchSaid(addWatch(db(), { root: own, targetKind: target_kind, target: String(target), event, action, channels, instruction, label, delay: after ? parseDuration(after) : null, author: 'companion', thread: context.thread ?? '' }, now))}`;
  },
});
// One line of the checklist as the companion reads it, its id first.
const LINE_BACK: Record<string, string> = { start: 'its agent did not start', cut: 'its start was cut', stopped: 'its agent stopped', gone: 'its session was removed', silent: 'its agent ended without saying it was done', failed: 'not done', unsent: 'the companion was never told' };
function lineSaid(line: Line): string {
  const state = line.state === 'running' ? `under way, ${line.hands === 'user' ? 'the user has it' : line.hands === 'companion' ? 'handed to you' : 'an agent has it'}`
    : line.state === 'done' ? `done${line.result ? `: ${line.result}` : ''}${line.source && line.closedAt === null ? `, the user is asked whether to close it in ${line.source}` : ''}` : line.back ? `to do again: ${[LINE_BACK[line.back], line.backText].filter(Boolean).join(', ')}` : 'to do';
  return `line ${line.id}${line.source ? ` (a task of ${line.source}, ${line.outsideLink})` : ''}: ${line.title}${line.due ? ` (for ${line.due})` : ''} — ${state}${line.note ? `\n   note: ${line.note.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`;
}
registerTool('checklist', ['orchestrator'], {
  description: "The user's checklist in your project: what THEY have to do later (To do is what waits on their answer; tasks are agents'; work on a repo's code is an issue, never a line). « Remind me to call Paul on Friday »: add, with title and due; omac reminds them at 9:00 that day (set no watch) and your chat shows the line with Undo: answer in one short sentence. list (default). add: title, due, note. edit: id and what changes (due empty: no date). done: id; for a line handed to you, text (one sentence) and artifact (its document's id). failed: id, text, for one handed to you. undone: id. Only if the user asked in writing: remove (id); hand (id): an agent apart does it and gives back a document.",
  input: {
    action: z.enum(['list', 'add', 'edit', 'done', 'failed', 'undone', 'remove', 'hand']).optional(),
    id: z.number().int().positive().optional().describe('The line, as list or your brief gives it'),
    title: z.string().optional(), note: z.string().optional(), due: z.string().optional().describe('The day, YYYY-MM-DD: work it out from the date of today'),
    text: z.string().optional(), artifact: z.number().int().positive().optional(),
  },
  run: async ({ action = 'list', id, title, note, due, text = '', artifact }, context) => {
    const own = projectRoot(context);
    const at = Date.now() / 1000;
    const base = db();
    if (!isProject(base, own)) throw new Refused('no project here, so no checklist');
    if (action === 'list') return [...openLines(base, own), ...outsideLines(base).filter((line) => line.root === own && line.state === 'running'), ...doneLines(base, own, 10)].map(lineSaid).join('\n') || 'the checklist is empty';
    if (action === 'add') return `added, ${lineSaid(addLine(base, { root: own, title: title ?? '', note, due, author: 'companion' }, at))}`;
    const line = id === undefined ? null : getLine(base, id);
    if (!line || line.deleted || line.root !== own) throw new Refused(`${action} needs the id of a line of your checklist`);
    const handed = line.state === 'running' && line.hands === 'companion';
    const change = {
      edit: () => editLine(base, line.id, { title, note, due }, at),
      done: () => (handed ? lineAnswered(base, own, line.id, { done: true, text, artifact }, at) : tickLine(base, line.id, true, at)),
      failed: () => lineAnswered(base, own, line.id, { done: false, text, artifact }, at),
      undone: () => tickLine(base, line.id, false, at),
      remove: () => removeLine(base, line.id, at),
      hand: () => handLine(base, line.id, 'agent', at),
    }[action as 'edit'];
    return `${action === 'remove' ? 'removed, ' : ''}${lineSaid(change())}`;
  },
});
registerTool('line_report', ['specialist'], {
  description: "Say how the line of the user's checklist you were handed ended; only for a session started from such a line. done=true, with one sentence on what you did, once its document is published with artifact: the line becomes done. done=false with why, when you cannot do it: the line goes back to the user. Call it once, last. A question to the user is no end: ask it with `omac report --status blocked`.",
  input: { done: z.boolean(), text: z.string().trim().min(1).describe('One sentence, in the language of the line') },
  run: async ({ done, text }, context) => {
    const line = lineReported(db(), context.task!, { done, text }, Date.now() / 1000);
    return `line ${line.id}: ${line.state === 'done' ? 'done, the user sees it with its document' : 'back to the user with your reason'}`;
  },
});
registerTool('task', ['review'], {
  description: 'The task under review, as the tasks table has it.',
  run: async (_, context) => (await rowsOf('tasks')).find((row) => row.path === context.task) ?? null,
});
registerTool('diff', ['review'], {
  description: 'The diff of the task under review.',
  run: async (_, context) => {
    if (!fs.existsSync(context.task!)) return `${context.task} is on the worker that runs it: run git diff against the base branch in your working directory, a checkout of its pushed branch`;
    return verb('diff', [context.task!]);
  },
});
registerTool('approve', ['review'], {
  description: 'Approve the task under review: its work answers the issue.',
  input: { path: worktree },
  run: async ({ path: target }, context) => {
    sameTask(target, context);
    const { code, out } = await omac(['loop', 'approve', target], { cwd: await localCwd(target) });
    if (code !== 0) throw new Error(out);
    return out || 'approved';
  },
});

// Review's feedback is `omac loop feedback`, not the cockpit's verb: the loop counts it as a fix.
registerTool('feedback', ['review'], {
  description: 'Send the task under review back to its agent, with what to change in one short message.',
  input: { path: worktree, text: z.string().min(1) },
  run: async ({ path: target, text }, context) => {
    sameTask(target, context);
    const { code, out } = await omac(['loop', 'feedback', target, text], { cwd: await localCwd(target) });
    if (code !== 0) throw new Error(out);
    return out || 'sent back';
  },
});

// hold exists for the review only: it is what keeps an autopilot task from merging by itself.
registerTool('hold', ['review'], {
  description: 'Flag a risk of security, data or deployment in the task under review: it will not merge by itself. reason: what you saw, in one short message.',
  input: { path: worktree, reason: z.string().min(1) },
  run: async ({ path: target, reason }, context) => {
    sameTask(target, context);
    const { code, out } = await omac(['loop', 'hold', target, reason], { cwd: await localCwd(target) });
    if (code !== 0) throw new Error(out);
    return out || 'held';
  },
});
