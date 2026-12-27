// omac — an agent's conversation, read from its own transcript (Claude Code
// writes one per session, as JSON lines) for the cockpit's chat,
// Proof and `omac transcript --read`. A TranscriptReader keeps, per file, the
// inode, the offset already read and the parser's state (tool calls waiting for
// their result, the last 400 messages): a change parses only the lines appended.
// A file replaced or truncated, or grown by more than its window since the last
// read, is read again from its tail.
//
// The messages: an id, a role (user, agent, tool, omac, note), its text, a detail
// (a tool's command or file), its time (epoch seconds, null when unknown) and
// failed (a tool call that errored). A plan (Claude Code's plan mode) is the
// Markdown of an ExitPlanMode call: its plan input, else its file, else the plan its
// session wrote (its last Write then Edit of a plan file, #1722), else it is
// planUnreadable; the Write and
// Edit of a plan file carry planRef, the id of the message showing their last
// version. Only a file of the plans folder of the transcript's Claude account is
// ever read.
//
// The work list (#735): a tool call that sets or changes the agent's list (TodoWrite, TaskCreate and
// TaskUpdate) carries todos, the whole list after it, each {text, status}
// (pending, in_progress, completed); the cockpit shows the last one. A Claude transcript read again from
// its tail first replays the TaskCreate and TaskUpdate calls written before what it reads.
//
// A tool card (#1058): each tool message also carries its arguments (args, bounded) and, once its result is
// read, ended (epoch seconds, null when unknown), status (ok, failed) and result, the start and the end of
// what it returned (core/conversation/secrets.ts: bounded, secrets masked). A tool without ended is still running.
// thought: when the thinking just before the call ended (epoch seconds); its words are never read into the chat.
//
// A held agent has no transcript yet: its worktree's environment coming up (packages/code/lib/stack.sh) writes
// one of kind `stack`, each line {timestamp, type: step|log|fail, text}: a step is a note with the
// time elapsed since the first line, a log the lines a command wrote, a fail the cause.

import fs from 'node:fs';
import path from 'node:path';
import { planOpenPoints } from './openPoints.ts';
import { planSteps } from './planSteps.ts';
import { argsText, envValues, namesEnvFile, resultExcerpt, maskSecrets } from './secrets.ts';

export type Message = Record<string, any>;
// model: the one the agent's last turn ran on (Claude Code's own), when its transcript says it.
export type Transcript = { source: string; file: string; messages: Message[]; model?: string };

type Todo = { text: string; status: string; short?: string };
type Task = Todo & { call: string; id: string | null };
type Context = { kind: string; root: string; plans: string; began?: number | null; tasks: Task[]; drafts: unknown; sidechain?: boolean; secrets: string[]; model?: string };
type Event = Message | { fail: unknown; output?: string; ended?: number | null; result?: string } | { answered: unknown; ended?: number | null; result?: string; approvedPlan?: string } | { thoughtAt: number | null };

const OUTPUT_TAIL = 1200;
const outputTail = (output: string) => (output.length > OUTPUT_TAIL ? '[…]' + output.slice(-OUTPUT_TAIL) : output).trim();

const MESSAGE_LIMIT = 400;
const CLAUDE_WINDOW_BYTES = 32_000_000;
const CLAUDE_LINES_BYTES = 2_000_000;
const OTHER_WINDOW_BYTES = 3_000_000;
const TASK_CHUNK_BYTES = 4_000_000;
const TASK_MARKERS = ['"TaskCreate"', '"TaskUpdate"', '"toolUseResult":{"task":{', '/plans/'];
const TASK_MARKER_BYTES = TASK_MARKERS.map((marker) => Buffer.from(marker));
const SUMMARY_KEYS = ['command', 'cmd', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt', 'skill'];
const INJECTED_PREFIXES = ['<local-command', '<system-reminder', '<environment_context', '<user_instructions', '<permissions',
  '# AGENTS.md', 'Caveat: The messages below were generated', '<user-prompt-submit-hook'];
const ISO_PREFIX = /^([0-9-]+T[0-9:]+)(\.[0-9]+)?/;
const ISO_BASE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;
const IMAGE_SOURCE = /^\[Image: source: [^\]]*\]$/;
// The CLI may open it with « Another Claude session sent a message: » on a line of its own (seen 2026-12-11).
const HANDBACK = /^(?:Another Claude session sent a message:\s*)?<agent-message from="([^"]*)">/;
const HANDBACK_START = 'The report follows:';
const REJECTED_SAYING = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n";
const REJECTED_NOTE = /\n\nNote: The user's next message may contain a correction[\s\S]*$/;
const REMINDER = /^(When you stop, update your report|Quand tu t.arrêtes, mets ton bilan)/;

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
const orElse = (value: unknown, fallback: unknown) => (value === null || value === undefined || value === false ? fallback : value);
let hiddenAgentText: (text: unknown) => boolean = () => false;

// The host app's rule for an agent's text shown nowhere (OMAC: its `[rien]`, packages/agents/core/silent.ts).
export function hideAgentText(hidden: (text: unknown) => boolean) {
  hiddenAgentText = hidden;
}

// The host app's reading of the plan an agent wrote before an ExitPlanMode without its text (OMAC:
// packages/agents/core/planDraft.ts): drafts started per transcript, each tool call recorded, the plan they hold. None by default.
export type PlanDrafter = { start: () => unknown; record: (drafts: unknown, name: unknown, input: unknown) => void; drafted: (drafts: unknown, planFile?: unknown) => string };
let planDrafts: PlanDrafter = { start: () => null, record: () => {}, drafted: () => '' };
export function planDrafter(drafter: PlanDrafter) {
  planDrafts = drafter;
}

const trim = (text: string) => text.replace(/^\s+/, '').replace(/\s+$/, '');

// undefined: a timestamp text that is no date, its line says nothing.
function when(value: unknown): number | null | undefined {
  if (typeof value === 'string') {
    const prefix = ISO_PREFIX.exec(value);
    if (!prefix) return undefined;
    const base = ISO_BASE.exec(prefix[1]);
    if (!base) return null;
    const [year, month, day, hour, minute, second] = base.slice(1).map(Number);
    return Date.UTC(year, month - 1, day, hour, minute, second) / 1000 + Number(prefix[2] ?? '0');
  }
  if (typeof value === 'number') return value > 1e12 ? value / 1000 : value;
  return null;
}

function clip(text: string, root: string) {
  const squeezed = text.replaceAll(root + '/', '').split('\n').map(trim).filter((part) => part.length > 0).join(' ↵ ');
  if (squeezed.length <= 160) return squeezed;
  const points = Array.from(squeezed);
  return points.length > 160 ? points.slice(0, 160).join('') + '…' : squeezed;
}

function summary(input: unknown, root: string) {
  let args = input;
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      if (isObject(parsed)) args = parsed;
    } catch {}
  }
  if (typeof args === 'string') return clip(args, root);
  if (!isObject(args)) return '';
  for (const key of SUMMARY_KEYS) {
    const value = args[key];
    if (typeof value === 'string' && value.length > 0) return clip(value, root);
    if (Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === 'string')) {
      return clip(value.length >= 3 && value[1] === '-lc' ? value[2] : value.join(' '), root);
    }
  }
  return '';
}

const tagPatterns = new Map<string, RegExp>();
function tag(text: string, name: string): string | null {
  let pattern = tagPatterns.get(name);
  if (!pattern) {
    pattern = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`);
    tagPatterns.set(name, pattern);
  }
  const match = pattern.exec(text);
  return match ? trim(match[1]) : null;
}

// A Claude Code tool result's content as text: its text parts, an image as [image].
function resultOfContent(content: unknown): string {
  if (!Array.isArray(content)) return texts(content).join('\n');
  return content.flatMap((part) => (isObject(part) && part.type === 'image' ? ['[image]'] : texts([part]))).join('\n');
}

function texts(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((part) => isObject(part) && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text);
}

function planned(file: unknown, plans: string): string | null {
  if (typeof file !== 'string' || !file.startsWith(plans + '/') || !file.endsWith('.md')) return null;
  return file.slice(plans.length + 1).includes('/') ? null : file;
}

function planOf(name: unknown, input: unknown, ctx: Context): Message {
  if (!isObject(input)) return {};
  if (name === 'ExitPlanMode') {
    const out: Message = {};
    if (typeof input.plan === 'string' && trim(input.plan) !== '') {
      out.plan = input.plan;
      const points = planOpenPoints(input.plan);
      if (points?.length) out.openPoints = points;
    }
    const file = planned(input.planFilePath, ctx.plans);
    if (file !== null) out.planFile = file;
    const drafted = 'plan' in out ? '' : planDrafts.drafted(ctx.drafts, input.planFilePath);
    if (drafted) out.planDraft = drafted;
    return out;
  }
  if ((name === 'Write' || name === 'Edit' || name === 'MultiEdit') && planned(input.file_path, ctx.plans) !== null) {
    return name === 'Write' && typeof input.content === 'string' ? { planFile: input.file_path, plan: input.content } : { planFile: input.file_path };
  }
  return {};
}

const todoStatus = (status: unknown) => (status === 'in_progress' || status === 'completed' ? status : 'pending');

const shortOf = (form: unknown): { short?: string } => (typeof form === 'string' && trim(form) !== '' ? { short: trim(form) } : {});

function listed(items: unknown, textKey: string): Todo[] {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => isObject(item) && typeof item[textKey] === 'string' && trim(item[textKey]) !== '')
    .map((item) => ({ text: trim(item[textKey]), status: todoStatus(item.status), ...shortOf(item.activeForm) }));
}

function updateTasks(name: unknown, input: unknown, call: unknown, ctx: Context) {
  if (!isObject(input)) return;
  if (name === 'TaskCreate' && typeof input.subject === 'string') {
    if (ctx.tasks.length > 0 && ctx.tasks.every((each) => each.status === 'completed')) ctx.tasks = [];
    ctx.tasks.push({ call: String(call), id: null, text: trim(input.subject), status: 'pending', ...shortOf(input.activeForm) });
    return;
  }
  const task = ctx.tasks.find((each) => each.id !== null && each.id === String(input.taskId));
  if (name !== 'TaskUpdate' || !task) return;
  if (input.status === 'deleted') ctx.tasks.splice(ctx.tasks.indexOf(task), 1);
  else if (typeof input.status === 'string') task.status = todoStatus(input.status);
  if (typeof input.subject === 'string' && trim(input.subject) !== '') task.text = trim(input.subject);
  if (typeof input.activeForm === 'string' && trim(input.activeForm) !== '') task.short = trim(input.activeForm);
}

// The agent's work list after this call: TodoWrite carries the whole list, TaskCreate and
// TaskUpdate (Claude Code's newer tools) one change of it, the list kept in ctx.tasks.
function todosOf(name: unknown, input: unknown, call: unknown, ctx: Context): Message {
  const args = typeof input === 'string' ? (() => { try { return JSON.parse(input); } catch { return null; } })() : input;
  if (!isObject(args)) return {};
  if (name === 'TodoWrite') return { todos: listed(args.todos, 'content') };
  if (name !== 'TaskCreate' && name !== 'TaskUpdate') return {};
  updateTasks(name, args, call, ctx);
  return { todos: ctx.tasks.map(({ text, status, short }) => ({ text, status, ...(short ? { short } : {}) })) };
}

// A sub-agent launched by Claude Code's Agent tool (Task before it): its call links it to the
// transcript Claude Code keeps beside the session's (core/subagents.ts).
function spawnOf(name: unknown, input: unknown, call: unknown): Message {
  if ((name !== 'Agent' && name !== 'Task') || !isObject(input) || typeof call !== 'string') return {};
  return { spawn: call, spawnType: typeof input.subagent_type === 'string' ? input.subagent_type : '' };
}

// The agent proposing its acceptance contract (#810): the cockpit shows the contract in place of the command's JSON.
const CONTRACT_CALL = /\bomac\s+report\b[^\n]*--status[ =]contract\b/;
const contractOf = (input: unknown): Message => (isObject(input) && typeof input.command === 'string' && CONTRACT_CALL.test(input.command) ? { contract: true } : {});

// The files an omac report call hands over (--file X, once each): their names, for the cockpit to show its images under it.
const REPORT_CALL = /\bomac\s+report\b/;
const REPORT_FILE = /--file(?:\s+|=)(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g;
function reportFilesOf(input: unknown): Message {
  if (!isObject(input) || typeof input.command !== 'string' || !REPORT_CALL.test(input.command)) return {};
  const files = [...input.command.slice(input.command.search(REPORT_CALL)).matchAll(REPORT_FILE)].map((match) => path.basename(match[1] ?? match[2] ?? match[3]));
  return files.length ? { reportFiles: files } : {};
}

// The companion writing an artifact (#1335, the omac MCP tool `artifact`): its name, for the cockpit to show its card.
// A demo (#1642), written by that tool with kind demo or by omac report --demo NAME[:VARIANTS], is drawn live in the chat.
const REPORT_DEMO = /--demo(?:\s+|=)(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/;
function artifactOf(name: unknown, input: unknown): Message {
  if (name === 'mcp__omac__artifact' && isObject(input) && typeof input.name === 'string' && input.name.trim()) return { artifact: input.name.trim(), ...(input.kind === 'demo' ? { artifactKind: 'demo' } : {}) };
  if (!isObject(input) || typeof input.command !== 'string' || !REPORT_CALL.test(input.command)) return {};
  const demo = REPORT_DEMO.exec(input.command.slice(input.command.search(REPORT_CALL)));
  const component = (demo?.[1] ?? demo?.[2] ?? demo?.[3] ?? '').split(':')[0].trim();
  return component ? { artifact: `Demo ${component}`, artifactKind: 'demo' } : {};
}

// The companion writing a line in the project's checklist (#2108, the omac MCP tool `checklist`): its title, for the cockpit to
// show the line under it, with Undo.
const lineOf = (name: unknown, input: unknown): Message =>
  (name === 'mcp__omac__checklist' && isObject(input) && input.action === 'add' && typeof input.title === 'string' && input.title.trim() ? { line: input.title.trim() } : {});

// An agent's proposal (#1469, the omac MCP tool `propose`), or the companion's POST to the cockpit's API (#1421, `cockpit_action`):
// the cockpit shows its card, Accept / Edit / Refuse.
const proposalOf = (name: unknown, input: unknown): Message => ((name === 'mcp__omac__propose' && isObject(input) && typeof input.kind === 'string' && input.kinds !== true)
  || (name === 'mcp__omac__cockpit_action' && isObject(input) && input.method === 'POST') ? { proposal: true } : {});

// An AskUserQuestion call: its first question and options, for the cockpit to show while it waits for an answer.
function questionOf(name: unknown, input: unknown): Message {
  if (name !== 'AskUserQuestion' || !isObject(input) || !Array.isArray(input.questions)) return {};
  const first = input.questions.find(isObject);
  if (!first || typeof first.question !== 'string') return {};
  const options = Array.isArray(first.options) ? first.options.flatMap((option) => (isObject(option) && typeof option.label === 'string' ? [option.label] : [])) : [];
  return { question: trim(first.question), options };
}

function tool(name: unknown, input: unknown, call: unknown, id: string, time: number | null, ctx: Context): Message {
  const args = argsText(input, ctx.secrets);
  const plan = planOf(name, input, ctx);
  planDrafts.record(ctx.drafts, name, input);
  return {
    id, role: 'tool', text: trim(String(orElse(name, 'tool'))), detail: maskSecrets(summary(input, ctx.root), ctx.secrets), time, call, ...(args ? { args } : {}),
    ...plan, ...todosOf(name, input, call, ctx), ...spawnOf(name, input, call),
    ...contractOf(input), ...reportFilesOf(input), ...artifactOf(name, input), ...lineOf(name, input), ...proposalOf(name, input), ...questionOf(name, input),
  };
}

// A sub-agent's report the CLI hands back as a meta line of the user (seen 2026-12-11): kept, the other meta lines are not.
function metaHandback(entry: Message): boolean {
  const content = isObject(entry.message) ? entry.message.content : undefined;
  return entry.type === 'user' && typeof content === 'string' && HANDBACK.test(content);
}

// A background sub-agent's report handed back into the conversation (<agent-message from="…">): its words without the CLI's frame, de-indented.
function handback(text: string, id: string, time: number | null): Message {
  const from = HANDBACK.exec(text)?.[1] ?? '';
  // What the CLI adds after </agent-message> (a note on who sent it) is not the report.
  let body = text.replace(HANDBACK, '').replace(/<\/agent-message>[\s\S]*$/, '');
  const start = body.indexOf(HANDBACK_START);
  if (start >= 0) body = body.slice(start + HANDBACK_START.length);
  const lines = body.split('\n');
  const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length));
  return { id, role: 'handback', text: lines.map((line) => line.slice(Number.isFinite(indent) ? indent : 0)).join('\n').trim(), detail: from, time };
}

// The background task a notice of the CLI's says is OVER: its id, how it ended and what it returned, for a sub-agent that hands
// no report back (launched.ts).
function taskOver(text: string): { over?: { task: string; status: string; result: string } } {
  const task = tag(text, 'task-id');
  return task ? { over: { task, status: tag(text, 'status') ?? '', result: tag(text, 'result') ?? '' } } : {};
}

// What the user wrote to a companion's Slack or Telegram bot (packages/conversation/core/slackBot.ts SLACK_MARK,
// telegramBot.ts TELEGRAM_MARK): theirs, marked with the app.
const FROM_BOTS: [string, string][] = [['[Slack] ', 'slack'], ['[Telegram] ', 'telegram']];

function yours(text: string, id: string, time: number | null, ctx: Context): Message[] {
  const framed = trim(text);
  const commandName = framed.startsWith('<command-') ? tag(text, 'command-name') : null;
  if (commandName !== null) {
    return [{ id, role: 'user', text: [commandName, tag(text, 'command-args') ?? ''].filter((part) => part !== '').join(' '), time }];
  }
  if (text.startsWith('[Request interrupted')) return [{ id, role: 'note', text: 'Interrupted', time }];
  const bashInput = framed.startsWith('<bash-input>') ? tag(text, 'bash-input') : null;
  if (bashInput !== null) return [{ id, role: 'user', text: `! ${bashInput}`, time }];
  if (text.startsWith('<bash-stdout>')) {
    const output = [tag(text, 'bash-stdout') ?? '', tag(text, 'bash-stderr') ?? ''].filter((part) => part !== '').join('\n');
    return [tool('Shell', output, null, id, time, ctx)];
  }
  if (IMAGE_SOURCE.test(text)) return [];
  if (HANDBACK.test(text)) return [handback(text, id, time)];
  if (text.startsWith('<task-notification')) return [{ id, role: 'note', text: tag(text, 'summary') ?? 'A background task finished', time, ...taskOver(text) }];
  const trimmed = trim(text);
  if (trimmed === '' || INJECTED_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) return [];
  if (/(^|\n)## Report for omac\n/.test(text)) return [{ id, role: 'omac', text, time }];
  const bot = FROM_BOTS.find(([mark]) => text.startsWith(mark));
  if (bot) return [{ id, role: 'user', text: text.slice(bot[0].length), time, via: bot[1] }];
  return [{ id, role: 'user', text, time }];
}

// What omac says in a message: each line "[omac] …" starts a block of omac, up
// to the next one; the first block is the user.
function omacBlocks(text: string) {
  const blocks = [{ omac: false, lines: [] as string[] }];
  for (const line of text.split('\n')) {
    if (line.startsWith('[omac] ')) blocks.push({ omac: true, lines: [line.slice(7)] });
    else blocks.at(-1)!.lines.push(line);
  }
  return blocks.map((block) => trim(block.lines.join('\n')));
}

function said(text: unknown, id: string, time: number | null, ctx: Context): Message[] {
  if (typeof text !== 'string') return [];
  const clean = text.replace(/<\/?pasted_content[^>]*>/g, '').replace(/\[Image #[0-9]+\]/g, '').replace(/^Image:[ \t]*$/gm, '(image)');
  const [yourText, ...omacTexts] = omacBlocks(clean);
  const imageAlone = /^(\[Image #[0-9]+\]\s*)+$/.test(omacBlocks(text)[0]);
  const out = yours(imageAlone ? '(image)' : yourText, id, time, ctx);
  omacTexts.forEach((omacText, key) => {
    if (omacText !== '' && !REMINDER.test(omacText)) out.push({ id: `${id}.omac${key}`, role: 'omac', text: omacText, time });
  });
  return out;
}

function wrote(role: string, text: unknown, id: string, time: number | null): Message[] {
  if (typeof text !== 'string') return [];
  const trimmed = trim(text);
  return trimmed === '' ? [] : [{ id, role, text: trimmed, time }];
}

// What you typed into a dialog the agent waited on (#1015): Claude Code writes it into the tool's result, not
// as a message of yours. A permission or plan refused with a text carries it after REJECTED_SAYING; an
// AskUserQuestion answered (a choice or the text of Other) carries each answer in its toolUseResult.
function rejectedSaying(content: unknown, id: string, time: number | null): Message[] {
  const text = texts(content).join('\n');
  if (!text.startsWith(REJECTED_SAYING)) return [];
  return wrote('user', text.slice(REJECTED_SAYING.length).replace(REJECTED_NOTE, ''), id, time);
}

function questionsAnswered(result: unknown, id: string, time: number | null): Message[] {
  if (!isObject(result) || !Array.isArray(result.questions) || !isObject(result.answers)) return [];
  const answers = result.answers;
  const typed = result.questions.flatMap((question) => {
    const answer = isObject(question) && typeof question.question === 'string' ? answers[question.question] : undefined;
    if (Array.isArray(answer)) return [answer.filter((each) => typeof each === 'string').join(', ')];
    return typeof answer === 'string' ? [answer] : [];
  });
  if (typeof result.response === 'string') typed.push(result.response);
  return typed.flatMap((text, at) => wrote('user', text, `${id}.answer${at}`, time));
}

// The plan Claude Code went on with when you approved ExitPlanMode (#1057): as it stood, edited or not, in the call's result.
function approvedOf(result: unknown): { approvedPlan?: string } {
  return isObject(result) && typeof result.plan === 'string' && trim(result.plan) !== '' ? { approvedPlan: result.plan } : {};
}

function nameTask(ctx: Context, call: unknown, result: unknown) {
  const id = isObject(result) && isObject(result.task) ? result.task.id : null;
  const task = ctx.tasks.find((each) => each.call === call);
  if (task && (typeof id === 'string' || typeof id === 'number')) task.id = String(id);
}

// A Claude Code line read before the window only for the work list it changes (#1015): TaskCreate and
// TaskUpdate carry one change each, so a list rebuilt from the tail alone would miss its first steps.
function replayTasks(entry: Message, ctx: Context) {
  if ((entry.type !== 'user' && entry.type !== 'assistant') || (entry.isSidechain === true && !ctx.sidechain) || entry.isMeta === true) return;
  const content = isObject(entry.message) ? entry.message.content : undefined;
  if (!Array.isArray(content)) return;
  for (const part of content) {
    if (!isObject(part)) continue;
    if (entry.type === 'assistant' && part.type === 'tool_use') {
      updateTasks(part.name, part.input, part.id, ctx);
      planDrafts.record(ctx.drafts, part.name, part.input);
    }
    if (entry.type === 'user' && part.type === 'tool_result' && part.is_error !== true) nameTask(ctx, part.tool_use_id, entry.toolUseResult);
  }
}

const mentionsTasks = (line: string) => TASK_MARKERS.some((marker) => line.includes(marker));

function linesMentioningTasks(bytes: Buffer): string[] {
  const starts = new Set<number>();
  for (const marker of TASK_MARKER_BYTES) {
    for (let at = bytes.indexOf(marker); at >= 0; at = bytes.indexOf(marker, at + 1)) starts.add(at === 0 ? 0 : bytes.lastIndexOf(10, at - 1) + 1);
  }
  return [...starts].sort((a, b) => a - b).map((start) => {
    const end = bytes.indexOf(10, start);
    return bytes.toString('utf8', start, end < 0 ? bytes.length : end);
  });
}

function claudeEvents(entry: Message, n: number, time: number | null, ctx: Context): Event[] {
  if (entry.type === 'attachment') {
    const attachment = entry.attachment;
    if ((entry.isSidechain === true && !ctx.sidechain) || !isObject(attachment) || attachment.type !== 'queued_command' || typeof attachment.prompt !== 'string') return [];
    return said(attachment.prompt, String(orElse(entry.uuid, n)), time, ctx);
  }
  if ((entry.type !== 'user' && entry.type !== 'assistant') || (entry.isSidechain === true && !ctx.sidechain) || (entry.isMeta === true && !metaHandback(entry))) return [];
  const id = String(orElse(entry.uuid, n));
  const content = isObject(entry.message) ? entry.message.content : undefined;
  if (entry.type === 'user') {
    if (entry.isCompactSummary === true) return [{ id, role: 'note', text: 'Conversation compacted', time }];
    if (typeof content === 'string') return said(content, id, time, ctx);
    if (!Array.isArray(content)) return [];
    return content.flatMap((part, index): Event[] => {
      if (!isObject(part)) return [];
      if (part.type === 'text') return said(part.text ?? '', `${id}.${index}`, time, ctx);
      if (part.type === 'tool_result' && part.is_error === true) {
        const output = texts(part.content).join('\n');
        return [{ fail: part.tool_use_id, output: maskSecrets(outputTail(output), ctx.secrets), ended: time, result: resultExcerpt(output, ctx.secrets) }, ...rejectedSaying(part.content, `${id}.${index}`, time)];
      }
      if (part.type !== 'tool_result') return [];
      nameTask(ctx, part.tool_use_id, entry.toolUseResult);
      return [{ answered: part.tool_use_id, ended: time, result: resultExcerpt(resultOfContent(part.content), ctx.secrets), ...approvedOf(entry.toolUseResult) }, ...questionsAnswered(entry.toolUseResult, `${id}.${index}`, time)];
    });
  }
  if (!Array.isArray(content)) return [];
  const model = isObject(entry.message) ? entry.message.model : undefined;
  if (typeof model === 'string' && model && !model.startsWith('<') && entry.isSidechain !== true) ctx.model = model;
  const usage = isObject(entry.message) && isObject(entry.message.usage) ? entry.message.usage : {};
  const contextTokens = Number(usage.input_tokens ?? 0) + Number(usage.cache_read_input_tokens ?? 0) + Number(usage.cache_creation_input_tokens ?? 0);
  const measured = (message: Message) => (contextTokens > 0 ? { ...message, contextTokens } : message);
  return content.flatMap((part, index): Event[] => {
    if (!isObject(part)) return [];
    if (part.type === 'text') return hiddenAgentText(part.text) ? [] : wrote('agent', part.text ?? '', `${id}.${index}`, time).map(measured);
    if (part.type === 'tool_use' && part.name === 'SubagentHandback' && isObject(part.input) && typeof part.input.message === 'string') {
      return wrote('agent', part.input.message, `${id}.${index}`, time).map((text) => ({ ...text, handback: true }));
    }
    if (part.type === 'tool_use') return [tool(part.name, part.input, part.id, `${id}.${index}`, time, ctx)];
    if (part.type === 'thinking') return [{ thoughtAt: time }];
    return [];
  });
}

function stackEvents(entry: Message, n: number, time: number | null, ctx: Context): Event[] {
  const text = typeof entry.text === 'string' ? trim(entry.text) : '';
  if (text === '') return [];
  if (ctx.began === undefined) ctx.began = time;
  const id = `stack.${n}`;
  const fenced = '```\n' + text.replaceAll('```', "'''") + '\n```';
  if (entry.type === 'log') return [{ id, role: 'agent', text: fenced, time }];
  if (entry.type === 'fail') return [{ id, role: 'agent', text: `The environment did not come up: ${text}`, time }];
  const elapsed = time !== null && ctx.began !== null && ctx.began !== undefined ? ` · ${Math.max(0, Math.round(time - ctx.began))} s` : '';
  return [{ id, role: 'note', text: text + elapsed, time }];
}

function eventsOf(entry: Message, n: number, ctx: Context): Event[] {
  const time = when(entry.timestamp);
  if (time === undefined) return [];
  if (entry.type === 'omitted') return [{ id: String(orElse(entry.uuid, n)), role: 'note', text: 'Too large to relay, left out', time }];
  if (ctx.kind === 'claude' || ctx.kind === 'codex') return claudeEvents(entry, n, time, ctx);
  if (ctx.kind === 'stack') return stackEvents(entry, n, time, ctx);
  return [];
}

function linkPlans(messages: Message[]) {
  let next: string | null = null;
  let trailing: string | null = null;
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at];
    const isExit = message.text === 'ExitPlanMode';
    if (!isExit && !('planFile' in message)) continue;
    if (isExit) {
      next = message.id;
      if ('plan' in message) {
        const { planFile, ...rest } = message;
        messages[at] = rest;
      }
    } else if (next !== null || trailing !== null) {
      const { plan, planFile, ...rest } = message;
      messages[at] = { ...rest, planRef: next ?? trailing };
    } else {
      trailing = message.id;
    }
  }
}

// An ExitPlanMode's plan cut into steps (#1057), for the plan card and its review.
function withOutlines(messages: Message[]): Message[] {
  return messages.map((message) => {
    if (message.text !== 'ExitPlanMode' || typeof message.plan !== 'string') return message;
    const outline = planSteps(message.plan);
    return outline ? { ...message, planSteps: outline } : message;
  });
}

// An ExitPlanMode without a plan of its own nor a file read here (#1722): the plan its session wrote, else unreadable.
function settleExitPlan(message: Message): Message {
  if (message.text !== 'ExitPlanMode') return message;
  const { planDraft, ...rest } = message;
  if ('plan' in rest) return rest;
  return planDraft ? { ...rest, plan: planDraft } : { ...rest, planUnreadable: true };
}

function readPlanFiles(messages: Message[], plansDir: string): Message[] {
  const read = new Map<string, string>();
  let plans = '';
  try {
    plans = fs.realpathSync(plansDir);
  } catch {}
  for (const file of new Set(messages.flatMap((message) => (typeof message.planFile === 'string' ? [message.planFile] : [])))) {
    if (!plans) break;
    try {
      const real = fs.realpathSync(file);
      if (!fs.statSync(real).isFile()) continue;
      if (real.startsWith(plans + '/') && real.endsWith('.md')) read.set(file, fs.readFileSync(real, 'utf8'));
    } catch {}
  }
  const withPlans = messages.map((message) => {
    if (!('planFile' in message)) return message;
    const { planFile, ...rest } = message;
    const content = read.get(planFile);
    return content === undefined ? rest : { ...rest, plan: content };
  }).map((message) => {
    if (!('plan' in message) || (typeof message.plan === 'string' && !/^\s*$/.test(message.plan))) return message;
    const { plan, ...rest } = message;
    return rest;
  }).map(settleExitPlan);
  const shown = new Set(withPlans.filter((message) => 'plan' in message).map((message) => message.id));
  return withPlans.map((message) => {
    if (!('planRef' in message) || shown.has(message.planRef)) return message;
    const { planRef, ...rest } = message;
    return rest;
  });
}

export function plansFolder(file: string, fallback: string) {
  const at = file.lastIndexOf('/projects/');
  return at >= 0 ? `${file.slice(0, at)}/plans` : fallback;
}

// The lines of a Claude Code transcript the chat can show: without the
// attachments but a queued message, the tool results but a failed one, a
// task's or an AskUserQuestion's (it holds your answers), and the thinking.
// Those are most of a transcript's bytes, a screenshot alone several
// megabytes. A line is dropped only on its own markers: one written otherwise
// is kept.
export function showsInChat(line: string) {
  if (line.startsWith('{"parentUuid":')) {
    const attachment = /^\{"parentUuid":[^,]*,"isSidechain":(?:true|false),"attachment":\{"type":"([^"]*)"/.exec(line);
    if (attachment && attachment[1] !== 'queued_command') return false;
  }
  if (line.includes('"content":[{"tool_use_id":"') && line.includes('"type":"tool_result"') && !line.includes('"is_error":true')
    && !line.includes('"toolUseResult":{"task":{') && !line.includes('"toolUseResult":{"plan":') && !line.includes('"toolUseResult":{"questions":[')) return false;
  if (line.includes('"content":[{"type":"thinking"') && !line.includes('},{"type":"text"') && !line.includes('},{"type":"tool_use"')) return false;
  return true;
}

// A successful tool result dropped by showsInChat, kept thin (#1058): its id, time and the start and end of its
// text, an image as [image]. The tool card needs when it ended and what it returned, never the megabytes of it.
export function slimResult(line: string, secrets: string[]): string | null {
  let entry: unknown;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObject(entry) || entry.type !== 'user' || !isObject(entry.message) || !Array.isArray(entry.message.content)) return null;
  const parts = entry.message.content.filter((part: unknown) => isObject(part) && part.type === 'tool_result' && typeof part.tool_use_id === 'string');
  if (parts.length === 0) return null;
  const { uuid, timestamp, isSidechain } = entry;
  const content = parts.map((part: Message) => ({ type: 'tool_result', tool_use_id: part.tool_use_id, content: [{ type: 'text', text: resultExcerpt(resultOfContent(part.content), secrets) }] }));
  return JSON.stringify({ type: 'user', uuid, timestamp, isSidechain, message: { content } });
}

// A line of thinking dropped by showsInChat, kept as its moment alone: some tens of kilobytes each, never parsed.
export function slimThinking(line: string): string | null {
  if (!line.includes('"content":[{"type":"thinking"')) return null;
  const timestamp = /"timestamp":"([^"\\]+)"/.exec(line.slice(line.lastIndexOf('"timestamp":"')))?.[1];
  if (!timestamp) return null;
  return JSON.stringify({ type: 'assistant', timestamp, isSidechain: line.includes('"isSidechain":true'), message: { content: [{ type: 'thinking' }] } });
}

export function lastLines(lines: string[], budgetBytes: number) {
  let total = 0;
  let from = lines.length;
  while (from > 0) {
    const size = Buffer.byteLength(lines[from - 1]) + 1;
    if (total + size > budgetBytes && from < lines.length) break;
    total += size;
    from -= 1;
  }
  return lines.slice(from);
}

function wholeLines(buffer: Buffer, from: number) {
  const lines: string[] = [];
  let at = from;
  for (;;) {
    const end = buffer.indexOf(10, at);
    if (end < 0) break;
    lines.push(buffer.toString('utf8', at, end));
    at = end + 1;
  }
  if (at < buffer.length) {
    const rest = buffer.toString('utf8', at);
    try {
      if (isObject(JSON.parse(rest))) {
        lines.push(rest);
        at = buffer.length;
      }
    } catch {}
  }
  return { lines, consumed: at };
}

export class TranscriptReader {
  private ino = -1n;
  private offset = 0;
  private objects = 0;
  private started = false;
  private messages: Message[] = [];
  private calls = new Map<string, Message>();
  private thought: number | null = null;
  private ctx: Context;
  readonly file: string;
  readonly kind: string;

  // sidechain: the file is a sub-agent's own transcript, every line of it marked so.
  // plansFallback: the plans folder of the Claude account when the file is not under its projects/.
  constructor(file: string, kind: string, root: string, sidechain = false, plansFallback = '') {
    this.file = file;
    this.kind = kind;
    this.ctx = { kind, root, plans: plansFolder(file, plansFallback), tasks: [], drafts: planDrafts.start(), sidechain, secrets: [] };
  }

  // The transcript as it is now; reset tells it was read again from its tail.
  async read(): Promise<{ reset: boolean; data: Transcript }> {
    const handle = await fs.promises.open(this.file, 'r');
    this.ctx.secrets = envValues(this.ctx.root);
    let reset = false;
    try {
      const stat = await handle.stat({ bigint: true });
      const size = Number(stat.size);
      reset = !this.started || stat.ino !== this.ino || size < this.offset || size - this.offset > this.window();
      if (reset) {
        this.messages = [];
        this.calls.clear();
        this.thought = null;
        this.ctx.tasks = [];
        this.ctx.drafts = planDrafts.start();
        this.objects = 0;
        this.ino = stat.ino;
        this.started = true;
        await this.readFull(handle, size);
      } else if (size > this.offset) {
        const buffer = Buffer.alloc(size - this.offset);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, this.offset);
        const { lines, consumed } = wholeLines(buffer.subarray(0, bytesRead), 0);
        this.offset += consumed;
        this.consume(this.kind === 'claude' ? this.chatLines(lines) : lines);
      }
    } finally {
      await handle.close();
    }
    return { reset, data: this.snapshot() };
  }

  // A read starts again from the tail when more than this was appended since the last one.
  private window() {
    return this.kind === 'claude' ? CLAUDE_WINDOW_BYTES : OTHER_WINDOW_BYTES;
  }

  private async readFull(handle: fs.promises.FileHandle, size: number) {
    const window = this.window();
    const start = Math.max(0, size - window);
    const buffer = Buffer.alloc(size - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    const bytes = buffer.subarray(0, bytesRead);
    let from = 0;
    if (start > 0) {
      const firstEnd = bytes.indexOf(10);
      from = firstEnd < 0 ? bytes.length : firstEnd + 1;
    }
    const { lines, consumed } = wholeLines(bytes, from);
    this.offset = start + consumed;
    if (this.kind !== 'claude') {
      this.consume(lines);
      return;
    }
    const shown = this.chatLines(lines);
    const kept = lastLines(shown, CLAUDE_LINES_BYTES);
    await this.replayTasksBefore(handle, start + from);
    this.replayTaskLines(shown.slice(0, shown.length - kept.length).filter(mentionsTasks));
    this.consume(kept);
  }

  // The lines the chat reads: those showsInChat keeps, and the results and the thinking it drops in their thin form.
  private chatLines(lines: string[]): string[] {
    return lines.flatMap((line) => {
      if (showsInChat(line)) return [line];
      const slim = line.includes('"type":"tool_result"') ? slimResult(line, this.ctx.secrets) : slimThinking(line);
      return slim === null ? [] : [slim];
    });
  }

  // The work list as the lines before the window left it: only the lines naming a task tool are parsed.
  private async replayTasksBefore(handle: fs.promises.FileHandle, end: number) {
    let at = 0;
    let chunkBytes = TASK_CHUNK_BYTES;
    while (at < end) {
      const chunk = Buffer.alloc(Math.min(chunkBytes, end - at));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, at);
      const bytes = chunk.subarray(0, bytesRead);
      const lastEnd = at + bytesRead >= end ? bytesRead - 1 : bytes.lastIndexOf(10);
      if (lastEnd < 0) {
        if (bytesRead < chunk.length) break;
        chunkBytes *= 2;
        continue;
      }
      this.replayTaskLines(linesMentioningTasks(bytes.subarray(0, lastEnd + 1)));
      at += lastEnd + 1;
      chunkBytes = TASK_CHUNK_BYTES;
    }
  }

  private replayTaskLines(lines: string[]) {
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (isObject(entry)) replayTasks(entry, this.ctx);
      } catch {}
    }
  }

  private consume(lines: string[]) {
    for (const line of lines) {
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isObject(entry)) continue;
      const n = this.objects;
      this.objects += 1;
      for (const event of eventsOf(entry, n, this.ctx)) this.apply(event);
    }
    if (this.messages.length > MESSAGE_LIMIT * 2) {
      this.messages = this.messages.slice(-MESSAGE_LIMIT);
      const kept = new Set(this.messages);
      for (const [id, message] of this.calls) if (!kept.has(message)) this.calls.delete(id);
    }
  }

  private apply(event: Event) {
    if ('thoughtAt' in event) {
      this.thought = event.thoughtAt;
      return;
    }
    if ('fail' in event) {
      const message = this.calls.get(String(event.fail));
      if (message) {
        message.failed = true;
        if (event.output) message.output = event.output;
        this.finish(message, event, 'failed');
      }
      return;
    }
    if ('answered' in event) {
      const message = this.calls.get(String(event.answered));
      if (message?.question !== undefined) message.answered = true;
      if (message && message.text === 'ExitPlanMode' && event.approvedPlan) message.approvedPlan = event.approvedPlan;
      if (message) this.finish(message, event, message.failed ? 'failed' : 'ok');
      return;
    }
    const { call, ...rest } = event;
    const message: Message = { detail: '', failed: false, ...rest };
    if (call !== null && call !== undefined) this.calls.set(String(call), message);
    if (message.role === 'tool' && this.thought !== null) message.thought = this.thought;
    this.thought = null;
    this.messages.push(message);
  }

  // A tool's result read: when it ended, how, and the start and end of what it returned (nothing of an .env file).
  private finish(message: Message, event: { ended?: number | null; result?: string }, status: string) {
    message.status = status;
    message.ended = event.ended ?? null;
    const result = namesEnvFile(`${message.detail ?? ''} ${message.args ?? ''}`) ? '' : event.result ?? '';
    if (result) message.result = result;
  }

  private snapshot(): Transcript {
    const messages = this.messages.slice(-MESSAGE_LIMIT).map((message) => ({ ...message }));
    linkPlans(messages);
    return { source: this.kind, file: this.file, messages: withOutlines(readPlanFiles(messages, this.ctx.plans)), ...(this.ctx.model ? { model: this.ctx.model } : {}) };
  }
}

// The agent's work list as it stands, for the card: the last list its transcript set, null once every step is done.
export function openWorkList(messages: Message[]): Todo[] | null {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const todos: Todo[] | undefined = messages[at].todos;
    if (!todos) continue;
    return todos.length && todos.some((todo) => todo.status !== 'completed') ? todos : null;
  }
  return null;
}
