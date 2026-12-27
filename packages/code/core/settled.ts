// omac — whether a task's agent stopped without delivering (#1844): one rule for the task's events (events.ts, `stopped`)
// and the orchestrator's `failed` watch (watches.ts). A task that has a PR, a report that settles it (done, needs_review),
// a stage that rests (cleanup, parked, idle, the main checkout) or a hold that rests (asleep, parked) has not stopped short,
// nor has one whose agent is still to come (#1944): starting, or held until its environment is up (stack:REASON). A start
// that failed says start-stalled:CAUSE or stack-failed:REASON instead.

const present = (value: string | undefined) => !!value && value !== '-';

export const SETTLED_REPORTS = new Set(['done', 'needs_review']);
export const RESTING_STAGES = new Set(['cleanup', 'parked', 'idle', 'main']);
export const RESTING_HOLD = /^(asleep|parked)/;

// The hold of a start under way, on a worker or here (#1935): its agent asked to start, or its first status just written.
export const isStarting = (held: string | undefined) => held === 'starting' || held === 'started';
const agentToCome = (held: string | undefined) => isStarting(held) || (held ?? '').startsWith('stack:');

// ROW's work is not delivered and nothing explains its agent's absence.
export const undelivered = (row: { pr?: string; report?: string; stage?: string; held?: string }) =>
  !present(row.pr) && !SETTLED_REPORTS.has(row.report ?? '') && !RESTING_STAGES.has(row.stage ?? '') && !RESTING_HOLD.test(row.held ?? '') && !agentToCome(row.held);
