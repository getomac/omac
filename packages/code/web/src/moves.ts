// When a move (shipping…, merging…, then where the action left it) is forgotten, in one place (#1010): a move is
// kept while the job it is bound to runs, whatever stage the state passes through meanwhile (a `toi` between two
// states is not the answer to the action); it ends by the job failing or being cancelled, or, its job done, by the
// state confirming it (the card reached a stage the action leads to, or is gone). A move whose job the page has not
// seen yet (a worker slow to answer, #1622) waits for the state the same way; a move nothing confirms ends after OPTIMISTIC_MS.
import { pendingPush, prBehind } from './delivery.ts';
import { isMoving, lookKept } from '@omac/cockpit/web/model.ts';
import type { Job, Task } from '@omac/cockpit/web/types.ts';
import type { Move } from '@omac/cockpit/web/ui.ts';

export const OPTIMISTIC_MS = 10 * 60 * 1000;

// Where the action leaves a card: shown from the click on (#1041), while its job runs and until the state catches up (#547).
export const SETTLED: Record<string, string> = { ship: 'review', draft: 'review', merge: 'cleanup' };

// The actions whose card leaves the list at the click (a clean, a discard) and the ones that show its branch pushed.
export const HIDES = ['clean', 'discard', 'close'];
// The front launched again: the Browser tab beside the task shows its start step by step, not the task's bar.
export const IN_TAB = ['restart-front'];
export const PUSHES = ['push'];
export const COMMITS = ['commit'];

// A card hidden or shown pushed ahead of the state: since when, and the job that does it once the page has seen it.
export type Mark = { at: number; job?: string };

// A mark is kept while its job runs; it ends at once when the job failed (the card comes back as it was), and, its job
// done or not seen yet, when the state confirms it (CONFIRMED) or after OPTIMISTIC_MS.
export function markEnded(mark: Mark, confirmed: boolean, jobs: Job[], now: number): boolean {
  const job = mark.job ? jobs.find((known) => known.id === mark.job) : undefined;
  if (job?.state === 'running') return false;
  if (job?.state === 'failed') return true;
  return confirmed || now - mark.at >= OPTIMISTIC_MS;
}

// The state says a push went through when the card has nothing left to push and its PR, if any, has the pushed head (read
// from GitHub after the push): until then the card would offer Update PR for a PR the push already updated.
export const pushConfirmed = (task: Task | undefined) => !task || (!pendingPush(task) && !prBehind(task));

// A card whose push was asked shows its commits pushed, and its PR on them.
export const pushedView = (task: Task): Task => {
  const pushed = pendingPush(task) ? { ...task, upstream: '0' } : task;
  return prBehind(pushed) ? { ...pushed, unpushed: '0', pr_head: pushed.head } : pushed;
};

// The state says a commit went through when nothing is left uncommitted; a card whose commit was asked shows its tree clean.
export const commitConfirmed = (task: Task | undefined) => !task || task.dirty !== '1';
export const committedView = (task: Task): Task => (task.dirty === '1' ? { ...task, dirty: '0' } : task);

// The cards of a list as the page shows them: the hidden ones out, the pushed ones pushed, the committed ones clean.
export const shownTasks = (tasks: Task[], hidden: string[], pushing: string[], committing: string[] = []) =>
  tasks.filter((task) => !hidden.includes(task.path)).map((task) => shownTask(task, pushing, committing));

export const shownTask = (task: Task, pushing: string[], committing: string[] = []): Task => {
  const pushed = pushing.includes(task.path) ? pushedView(task) : task;
  return committing.includes(task.path) ? committedView(pushed) : pushed;
};

// The card says what the job does only when the page has not already shown where it leads.
export const showsJob = (job: Job | null) => !!job && !SETTLED[job.verb ?? ''] && !HIDES.includes(job.verb ?? '') && !IN_TAB.includes(job.verb ?? '') && !PUSHES.includes(job.verb ?? '') && !COMMITS.includes(job.verb ?? '');

// The stages that say the state caught up with what the job did.
const CONFIRMING: Record<string, string[]> = { review: ['review', 'ci', 'merge', 'cleanup'], cleanup: ['cleanup'] };

export function moveEnded(move: Move, task: Task | undefined, jobs: Job[], now: number): boolean {
  if (move.look) return lookKept(move, task, now) === false;
  if (!task) return true;
  const job = move.job ? jobs.find((known) => known.id === move.job) : undefined;
  if (job?.state === 'running') return false;
  if (job?.state === 'failed') return true;
  if (!move.job || move.done || job?.state === 'done') return (CONFIRMING[move.to] ?? [move.to]).includes(task.stage) || now - move.at >= OPTIMISTIC_MS;
  return now - move.at >= OPTIMISTIC_MS;
}

// Whether a card awaits an action asked (#1622), from the click until the state shows what it did: a job that says what it
// does, a move (its job done or not), a push or a commit asked. Meanwhile its buttons say so, and none of the old state comes back.
export const awaitsAction = (task: Task, { moves, pushing = [], committing = [], job = null }: { moves: Record<string, Move>; pushing?: string[]; committing?: string[]; job?: Job | null }) =>
  showsJob(job) || isMoving(task, moves) || pushing.includes(task.path) || committing.includes(task.path);
