// omac — the agent's trail through its task (#1056): its steps, each with what happened under it, and the delivery omac holds at
// the end. Pure, no model, no I/O: the route of the server (GET /api/activity) gathers the inputs. A step is a line of the agent's
// work list (TodoWrite, TaskCreate/TaskUpdate, update_plan) with its short form when it wrote one; without a work list the steps are
// deduced from the tool calls (explore, edit, test, commit). The facts of core/activity.ts hang under the step that was current when
// they happened.

import { isEdit, matches, type Activity } from './activity.ts';
import type { Message } from './conversation/transcript.ts';
import { planSteps, shortenAt, type PlanStep } from './conversation/planSteps.ts';

export type Derived = { kind: 'edit' | 'tests' | 'lint' | 'commit' | 'explore'; count: number; file?: string };
export type Fact =
  | { kind: 'edit'; file: string; added?: number; removed?: number }
  | { kind: 'tests' | 'lint'; command: string; ok: boolean; stale: boolean; seconds: number | null }
  | { kind: 'commit'; sha: string; subject: string }
  | { kind: 'question'; text: string };
export type Step = {
  id: string; text?: string; short?: string; count?: string; derived?: Derived;
  status: 'done' | 'now' | 'wait' | 'todo';
  started: number | null; ended: number | null; message: string | null; facts: Fact[];
};
export type Wait = '' | 'merge' | 'sensitive' | 'question' | 'permission';
export type Delivery = {
  state: 'todo' | 'active' | 'wait' | 'failed' | 'done'; wait: Wait; reason: string;
  tests: { ok: boolean; stale: boolean; seconds: number | null } | null;
  pr: string; pushed: boolean; ci: { state: 'pass' | 'fail' | 'pending' | 'none'; checks: string };
};
// The command the agent runs in its turn under way (#1785): its last one, gone once the turn ends.
export type Command = { text: string; started: number | null; ended: number | null };
export type Trail = { steps: Step[]; derived: boolean; rewritten?: boolean; command?: Command; delivery: Delivery };
export type Undelivered = { kind: string; reason: string } | null;

type Todo = { text: string; status: string; short?: string };
type Draft = { text: string; short?: string; count?: string; status: string; started: number | null; ended: number | null; message: string | null };

const MAX_DERIVED = 8;
const known = (value: unknown): string => (typeof value === 'string' && value !== '-' ? value : '');
const timeOf = (message: Message): number | null => (typeof message.time === 'number' ? message.time : null);

/** The title a step shows on one line: its short form when it has one, else the long one, cut on a word. */
export const stepTitle = (step: { text?: string; short?: string }, limit = 48): string => shortenAt(step.short || step.text || '', limit);

// A counter the agent wrote at the end of a step (#1785): « 36 / 40 », or « 40 URL » set apart (a dash, a colon, brackets),
// so that « Fix 2 bugs » keeps its words.
const RATIO_AT_END = /(?:\s*[-–—:·,]\s*|\s+)[([]?(\d+\s*\/\s*\d+)[)\]]?\s*$/u;
const UNITS_AT_END = /(?:\s*[-–—:·,]\s*[([]?|\s*[([])(\d+(?:[.,]\d+)?\s+[\p{L}%]{1,12})[)\]]?\s*$/u;

/** A step's text without the counter it ends with, and that counter (« 36 / 40 », « 40 URL ») when it has one. */
export function stepCount(text: string): { text: string; count?: string } {
  const found = RATIO_AT_END.exec(text) ?? UNITS_AT_END.exec(text);
  const rest = found ? text.slice(0, found.index).trim() : '';
  if (!found || !rest) return { text };
  return { text: rest, count: found[1].replace(/\s*\/\s*/, ' / ').replace(/\s+/g, ' ') };
}

/** The agent's declared steps, in the order of its last list, each with when it began and ended (the transcript's times). */
export function declaredSteps(messages: Message[]): Draft[] {
  const seen = new Map<string, Draft>();
  let last: Todo[] | null = null;
  let finished: number | null = null;
  for (const message of messages) {
    const todos: Todo[] | undefined = message.todos;
    if (!todos) continue;
    const at = timeOf(message);
    last = todos;
    for (const todo of todos) {
      const long = stepCount(todo.text);
      const short = todo.short ? stepCount(todo.short) : null;
      const draft = seen.get(long.text) ?? { text: long.text, status: 'pending', started: null, ended: null, message: null };
      seen.set(long.text, draft);
      draft.short = short?.text ?? draft.short;
      draft.count = short?.count ?? long.count;
      draft.status = todo.status;
      if (todo.status !== 'pending' && draft.started === null) {
        draft.started = todo.status === 'completed' && finished !== null ? finished : at;
        draft.message = message.id ?? null;
      }
      if (todo.status === 'completed' && draft.ended === null) {
        draft.ended = at;
        if (at !== null) finished = Math.max(finished ?? 0, at);
      }
    }
  }
  return (last ?? []).map((todo) => seen.get(stepCount(todo.text).text)!);
}

const COMMIT = /\bgit\s+commit\b/;
const SKIPPED = ['taskcreate', 'taskupdate', 'taskget', 'tasklist', 'todowrite', 'update_plan', 'askuserquestion', 'exitplanmode'];

function classify(message: Message, projectTest: string): Derived | null {
  const name = String(message.text).toLowerCase();
  const detail = String(message.detail ?? '');
  if (message.todos || typeof message.question === 'string' || SKIPPED.includes(name)) return null;
  if (isEdit(message)) return { kind: 'edit', count: 1, file: detail || undefined };
  if (matches('tests', detail, projectTest)) return { kind: 'tests', count: 1 };
  if (matches('lint', detail, projectTest)) return { kind: 'lint', count: 1 };
  if (COMMIT.test(detail)) return { kind: 'commit', count: 1 };
  return { kind: 'explore', count: 1 };
}

const joined = (one: Derived, other: Derived): Derived => ({
  kind: one.kind, count: one.count + other.count,
  ...(one.kind === 'edit' ? { file: one.file === other.file ? one.file : undefined } : {}),
});

type Group = Draft & { derived: Derived };

/** Without a work list: the tool calls grouped by kind in runs (edit a file, run the tests), the last MAX_DERIVED. Reading and looking around
 * are one step, « explore », only while the agent is at it: gone once it moves on. */
export function derivedSteps(messages: Message[], projectTest: string, working: boolean): Draft[] {
  const groups: Group[] = [];
  for (const message of messages) {
    if (message.role !== 'tool') continue;
    const derived = classify(message, projectTest);
    if (!derived) continue;
    const at = timeOf(message);
    if (groups.at(-1)?.derived.kind === 'explore' && derived.kind !== 'explore') groups.pop();
    const tail = groups.at(-1);
    if (tail && tail.derived.kind === derived.kind) {
      tail.derived = joined(tail.derived, derived);
      tail.ended = at ?? tail.ended;
    } else groups.push({ derived, text: '', status: 'completed', started: at, ended: at, message: message.id ?? null });
  }
  if (!working && groups.at(-1)?.derived.kind === 'explore') groups.pop();
  if (groups.length && working) {
    const tail = groups[groups.length - 1];
    tail.status = 'in_progress';
    tail.ended = null;
  }
  return groups.slice(-MAX_DERIVED);
}

const SHELL_TOOLS = ['bash', 'shell', 'exec_command', 'local_shell', 'shell_command'];

/** The last command the agent ran in its turn under way (since your last message), while it works; none once its turn ends. */
export function runningCommand(messages: Message[], working: boolean): Command | null {
  if (!working) return null;
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message.role === 'user') return null;
    if (message.role !== 'tool' || !SHELL_TOOLS.includes(String(message.text).toLowerCase())) continue;
    const text = String(message.detail ?? '').trim();
    if (!text) continue;
    return { text, started: timeOf(message), ended: typeof message.ended === 'number' ? message.ended : null };
  }
  return null;
}

export type ApprovedPlan = { index: number; steps: PlanStep[] };

/** The plan the agent went on with (#1057): the last ExitPlanMode you approved, as Claude Code says it stood (edited or not), cut into steps. */
export function approvedPlan(messages: Message[]): ApprovedPlan | null {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message.text !== 'ExitPlanMode' || message.status !== 'ok' || message.failed) continue;
    const text = typeof message.approvedPlan === 'string' ? message.approvedPlan : typeof message.plan === 'string' ? message.plan : '';
    const outline = text ? planSteps(text) : null;
    return outline?.steps.length ? { index: at, steps: outline.steps } : null;
  }
  return null;
}

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Whether a step of the agent's list is a step of the plan: same words, one inside the other, or most of the words in common. */
export function sameStep(planned: string, written: string): boolean {
  const one = words(planned);
  const other = words(written);
  if (!one || !other) return false;
  if (one === other) return true;
  if (Math.min(one.length, other.length) >= 8 && (one.includes(other) || other.includes(one))) return true;
  const left = new Set(one.split(' ').filter((word) => word.length > 2));
  const right = new Set(other.split(' ').filter((word) => word.length > 2));
  if (!left.size || !right.size) return false;
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared / Math.min(left.size, right.size) >= 0.6 && shared / Math.max(left.size, right.size) >= 0.4;
}

/** The agent's list read against the plan you approved: its steps that are the plan's, the ones it added; the plan's it gave up are left out. */
export function reconcile(plan: PlanStep[], written: Draft[]): { drafts: Draft[]; rewritten: boolean } {
  const matched = new Map<number, number>();
  const taken = new Set<number>();
  plan.forEach((step, at) => {
    const found = written.findIndex((draft, index) => !taken.has(index) && (sameStep(step.title, draft.text) || (!!draft.short && sameStep(step.title, draft.short))));
    if (found >= 0) {
      matched.set(at, found);
      taken.add(found);
    }
  });
  if (!matched.size) return { drafts: written, rewritten: true };
  const drafts: Draft[] = [];
  const placed = new Set<number>();
  const place = (upTo: number) => {
    for (let index = 0; index < upTo; index += 1) {
      if (taken.has(index) || placed.has(index)) continue;
      placed.add(index);
      drafts.push(written[index]);
    }
  };
  plan.forEach((_, at) => {
    const index = matched.get(at);
    if (index === undefined) return;
    place(index);
    placed.add(index);
    drafts.push(written[index]);
  });
  place(written.length);
  return { drafts, rewritten: false };
}

const pathMatches = (file: string, path: string) => file === path || file.endsWith(`/${path}`) || path.endsWith(`/${file}`);

const stepAt = (steps: Step[], time: number | null): Step | undefined => {
  if (!steps.length) return undefined;
  if (time === null) return steps.find((step) => step.status === 'now' || step.status === 'wait') ?? steps[steps.length - 1];
  let best: Step | undefined;
  for (const step of steps) if (step.started !== null && step.started <= time && (!best || step.started >= (best.started ?? 0))) best = step;
  return best ?? steps[0];
};

export type Inputs = {
  messages: Message[]; activity: Activity; task: Record<string, string | undefined>;
  undelivered: Undelivered; need: string; projectTest?: string; working?: boolean;
};

function deliveryOf({ activity, task, undelivered, need }: Pick<Inputs, 'activity' | 'task' | 'undelivered' | 'need'>): Delivery {
  const own = activity.tests.runs.find((run) => run.by === 'omac') ?? activity.tests.runs[0] ?? null;
  const pr = known(task.pr);
  const upstream = task.upstream;
  const pushed = !!pr || (upstream !== undefined && /^[0-9]+$/.test(upstream) && Number(upstream) === 0);
  const wait: Wait = need === 'merge' || need === 'sensitive' ? need : task.stage === 'merge' ? 'merge'
    : task.attention === 'permission' ? 'permission' : activity.question || task.agent_status === 'blocked' ? 'question' : '';
  const shipping = ['ship', 'shipping', 'ci', 'review', 'merge', 'merging'].includes(task.stage ?? '') || !!pr;
  const state: Delivery['state'] = undelivered ? 'failed' : ['cleanup', 'cleaning'].includes(task.stage ?? '') ? 'done' : wait ? 'wait' : shipping ? 'active' : 'todo';
  return {
    state, wait: state === 'wait' ? wait : '', reason: undelivered?.reason ?? '',
    tests: own ? { ok: own.ok, stale: own.stale, seconds: own.seconds ?? null } : null,
    pr, pushed, ci: activity.ci,
  };
}

export function trailOf(inputs: Inputs): Trail {
  const { messages, activity, task, projectTest = '', working = false } = inputs;
  const approved = approvedPlan(messages);
  const written = declaredSteps(approved ? messages.slice(approved.index + 1) : messages);
  const fromPlan: Draft[] = approved ? approved.steps.map((step) => ({ text: step.title, status: 'pending', started: null, ended: null, message: null })) : [];
  const reconciled = approved && written.length ? reconcile(approved.steps, written) : null;
  const declared = reconciled ? reconciled.drafts : approved ? fromPlan : written;
  const drafts = declared.length ? declared : derivedSteps(messages, projectTest, working);
  const asking = !!activity.question;
  const steps: Step[] = drafts.map((draft, at) => {
    const status = draft.status === 'completed' ? 'done' : draft.status === 'in_progress' ? (asking ? 'wait' : 'now') : 'todo';
    const { derived } = draft as Partial<Group>;
    return {
      id: `${declared.length ? 's' : 'd'}${at}`,
      ...(declared.length ? { text: draft.text, ...(draft.short ? { short: draft.short } : {}), ...(draft.count ? { count: draft.count } : {}) } : { derived }),
      status, started: draft.started, ended: draft.ended, message: draft.message, facts: [],
    } as Step;
  });
  const put = (time: number | null, fact: Fact) => stepAt(steps, time)?.facts.push(fact);
  const edited = new Map<string, Step>();
  for (const message of messages) {
    if (message.role !== 'tool' || !isEdit(message) || !message.detail) continue;
    const step = stepAt(steps, timeOf(message));
    if (!step) continue;
    edited.set(String(message.detail), step);
    if (!step.facts.some((fact) => fact.kind === 'edit' && fact.file === message.detail)) step.facts.push({ kind: 'edit', file: String(message.detail) });
  }
  for (const [file, step] of edited) {
    const found = activity.files.find((each) => pathMatches(file, each.path));
    const fact = step.facts.find((each) => each.kind === 'edit' && each.file === file);
    if (found && fact && fact.kind === 'edit') Object.assign(fact, { added: found.added, removed: found.removed });
  }
  for (const run of [...activity.tests.runs, ...activity.lint.runs].sort((a, b) => (a.time ?? 0) - (b.time ?? 0))) {
    put(run.time, { kind: run.kind, command: run.command, ok: run.ok, stale: run.stale, seconds: run.seconds ?? null });
  }
  for (const commit of [...activity.commits].sort((a, b) => a.time - b.time)) put(commit.time, { kind: 'commit', sha: commit.sha, subject: commit.subject });
  if (activity.question) put(null, { kind: 'question', text: activity.question.text });
  const command = runningCommand(messages, working);
  return { steps, derived: !declared.length, ...(reconciled?.rewritten ? { rewritten: true } : {}), ...(command ? { command } : {}), delivery: deliveryOf({ activity, task, undelivered: inputs.undelivered, need: inputs.need }) };
}
