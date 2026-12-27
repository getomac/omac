// The agent's trail through its task (#1056), as the context's first section draws it: the steps of its work list (or the
// ones deduced from its actions), what happened under each, and the delivery omac holds at the end. The Core builds it
// (core/trail.ts, GET /api/activity); what is decided here is how it reads: the one-line title of a step, its counter, its
// duration, the step that is open, the tone of the delivery. Pure: AgentTrail draws what this says.

export type Run = {
  kind: 'tests' | 'lint'; command: string; ok: boolean; stale: boolean; time: number | null; by: 'agent' | 'omac';
  output?: string; seconds?: number | null;
};
export type Derived = { kind: 'edit' | 'tests' | 'lint' | 'commit' | 'explore'; count: number; file?: string };
export type Fact =
  | { kind: 'edit'; file: string; added?: number; removed?: number }
  | { kind: 'tests' | 'lint'; command: string; ok: boolean; stale: boolean; seconds: number | null }
  | { kind: 'commit'; sha: string; subject: string }
  | { kind: 'question'; text: string };
export type Step = {
  id: string; text?: string; short?: string; count?: string; derived?: Derived; status: 'done' | 'now' | 'wait' | 'todo';
  started: number | null; ended: number | null; message: string | null; facts: Fact[];
};
export type Wait = '' | 'merge' | 'sensitive' | 'question' | 'permission';
export type Delivery = {
  state: 'todo' | 'active' | 'wait' | 'failed' | 'done'; wait: Wait; reason: string;
  tests: { ok: boolean; stale: boolean; seconds: number | null } | null;
  pr: string; pushed: boolean; ci: { state: 'pass' | 'fail' | 'pending' | 'none'; checks: string };
};
export type Command = { text: string; started: number | null; ended: number | null };
export type Trail = { steps: Step[]; derived: boolean; rewritten?: boolean; command?: Command; delivery: Delivery };
export type Activity = { trail: Trail };

const TITLE_LIMIT = 48;

/** The title of a step on one line: its short form when it has one, else the long one, cut on a word. */
export function stepTitle(step: { text?: string; short?: string }, limit = TITLE_LIMIT): string {
  const title = (step.short || step.text || '').trim();
  if (title.length <= limit) return title;
  const cut = title.slice(0, limit - 1).replace(/\s+\S*$/, '');
  return `${cut || title.slice(0, limit - 1)}…`;
}

const words = (text: string): string[] => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
const sharedStart = (one: string, two: string): number => {
  let at = 0;
  while (at < one.length && at < two.length && one[at] === two[at]) at += 1;
  return at;
};

/** Whether TEXT only says SHORT again in another tense ("Explore the gate" under "Exploring the gate"): the same words but
 * the first, and a first word of the same root. */
export function restates(text: string, short: string): boolean {
  const [head, ...rest] = words(text);
  const [shortHead, ...shortRest] = words(short);
  if (!head || !shortHead || rest.join(' ') !== shortRest.join(' ')) return false;
  return sharedStart(head, shortHead) >= Math.min(3, head.length, shortHead.length);
}

/** The long form, shown on hover or unfolded, only when the line shows something shorter that says something else. */
export const longForm = (step: Step): string => (step.text && step.short && !restates(step.text, step.short) ? step.text : '');

/** The command the agent runs in its turn under way (#1785), with how long: ticking while it runs, held once it ended. */
export function commandNow(trail: Trail, now: number): { text: string; seconds: number | null } | null {
  const command = trail.command;
  if (!command?.text) return null;
  const seconds = command.started === null ? null : Math.max(0, Math.round((command.ended ?? now) - command.started));
  return { text: command.text, seconds };
}

/** How far a task is: steps done over steps in all, the delivery counting as the last one. */
export function progress(trail: Trail): { done: number; total: number } {
  const done = trail.steps.filter((step) => step.status === 'done').length + (trail.delivery.state === 'done' ? 1 : 0);
  return { done, total: trail.steps.length + 1 };
}

/** Where the agent is in its steps, the head of its trail: the step it is on, else the next one, the last one once all are
 * done; its place, out of how many when the agent keeps a list (deduced from its actions, nobody knows how many will come);
 * and how long the steps took in all. */
export function track(trail: Trail, now: number): { steps: Step[]; step: Step; n: number; total: number | null; done: boolean; seconds: number | null } | null {
  const { steps } = trail;
  if (!steps.length) return null;
  const at = [steps.findIndex((step) => step.status === 'now' || step.status === 'wait'), steps.findIndex((step) => step.status === 'todo')].find((index) => index >= 0) ?? -1;
  const n = at < 0 ? steps.length : at + 1;
  const times = steps.map((step) => stepSeconds(step, now)).filter((seconds) => seconds !== null);
  return { steps, step: steps[n - 1], n, total: trail.derived ? null : steps.length, done: at < 0, seconds: times.length > 1 ? times.reduce((sum, seconds) => sum + seconds, 0) : null };
}

const lastFailedRun = (step: Step): (Fact & { kind: 'tests' | 'lint' }) | null => {
  const runs = step.facts.filter((fact): fact is Fact & { kind: 'tests' | 'lint' } => fact.kind === 'tests' || fact.kind === 'lint');
  const last = runs[runs.length - 1];
  return last && !last.ok ? last : null;
};

/** A step the agent can start over from: one that failed (its last test or lint run). */
export const resumable = (step: Step): boolean => !!step.text && lastFailedRun(step) !== null;

/** What « Resume from here » sends the agent (#1057): start again from this step, with the steps after it. */
export function resumeText(steps: Step[], id: string): string {
  const at = steps.findIndex((step) => step.id === id);
  if (at < 0) return '';
  const step = steps[at];
  const failed = lastFailedRun(step);
  const why = failed ? `Its last ${failed.kind === 'tests' ? 'test' : 'lint'} run failed: ${failed.command}.` : '';
  const following = steps.slice(at + 1).filter((other) => other.text);
  const list = [step, ...following].map((each, index) => `${index + 1}. ${each.text}`).join('\n');
  return [`Start again from this step: "${step.text}".${why ? ` ${why}` : ''}`, '', 'The steps from here:', list, '',
    'Keep them in your work list, in this order, and carry on from the first one.'].join('\n');
}

/** Seconds a step took (done), or has taken so far (open, from NOW in epoch seconds); null before it began or when the transcript has no time. */
export function stepSeconds(step: Step, now: number): number | null {
  if (step.started === null) return null;
  if (step.status === 'done') return step.ended === null ? null : Math.max(0, step.ended - step.started);
  if (step.status === 'todo') return null;
  return Math.max(0, now - step.started);
}

/** "45 s", "6 min", "1 h 05" */
export function duration(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

/** The step unfolded: the one the reader picked (an empty pick folds all), else the one the agent is on (open, or waiting), else none. */
export function openStepId(steps: Step[], picked: string | null): string | null {
  if (picked === '') return null;
  if (picked !== null && steps.some((step) => step.id === picked)) return picked;
  return steps.find((step) => step.status === 'now' || step.status === 'wait')?.id ?? null;
}

export type DeliveryLine = { id: 'tests' | 'push' | 'ci' | 'wait' | 'failed'; tone: 'good' | 'bad' | 'warn' | 'dim'; value: string };

/** The sub-lines of the Delivery step: omac's tests, the push and PR, the CI, the decision awaited or the reason it failed. */
export function deliveryLines(delivery: Delivery): DeliveryLine[] {
  const lines: DeliveryLine[] = [];
  if (delivery.tests) lines.push({ id: 'tests', tone: !delivery.tests.ok ? 'bad' : delivery.tests.stale ? 'warn' : 'good', value: delivery.tests.seconds !== null && delivery.tests.ok ? duration(delivery.tests.seconds) : '' });
  if (delivery.pr) lines.push({ id: 'push', tone: 'dim', value: `#${delivery.pr}` });
  else if (delivery.pushed) lines.push({ id: 'push', tone: 'dim', value: '' });
  if (delivery.ci.state !== 'none') lines.push({ id: 'ci', tone: delivery.ci.state === 'pass' ? 'good' : delivery.ci.state === 'fail' ? 'bad' : 'warn', value: delivery.ci.checks });
  if (delivery.state === 'wait' && delivery.wait) lines.push({ id: 'wait', tone: 'warn', value: delivery.wait });
  if (delivery.state === 'failed' && delivery.reason) lines.push({ id: 'failed', tone: 'bad', value: delivery.reason });
  return lines;
}

/** What makes the trail read again from the Core: the last work list the agent wrote and how many tool calls it made, as the chat's messages show them. */
export function trailSignature(messages: { todos?: { text: string; status: string }[]; role?: string }[]): string {
  let list = '';
  let tools = 0;
  for (const message of messages) {
    if (message.todos) list = message.todos.map((todo) => `${todo.status[0]}${todo.text}`).join('|');
    if (message.role === 'tool') tools += 1;
  }
  return `${list}#${tools}`;
}
