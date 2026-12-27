// omac — the clean up of the merged tasks, run by the Core itself (#2046): the rule is mergedClean.ts's, the clean up the
// cockpit's own flow (`clean`, flows.ts), never with force. cleanMerged is the one way in, for the pass below and for the
// loop (loopPass.ts): two asks for the same worktree are one clean up, the reservations (reserve.ts) keep out the
// cockpit's, the CLI's and the loop's other actions, and a clean up that failed is noted, not tried again. It says nothing:
// no job, no notification. omac's stop waits for it (JOBS.during).

import { randomUUID } from 'node:crypto';
import { JOBS } from '@omac/base/jobs.ts';
import { SCHEDULER } from '@omac/base/scheduler.ts';
import { db, now } from '@omac/base/state.ts';
import { tableRows, type Row } from '@omac/base/store.ts';
import { runBare } from './flows.ts';
import { cleanContext, cleanKey, cleanVerdict, forgetFailures, recordFailure } from './mergedClean.ts';
import { release, reserve, resourcesOf } from './reserve.ts';

// cleaned; kept, its reason on its task's page; wait, to ask again later; none, not a merged task; failed, with no task to
// note it on.
export type Cleaned = 'cleaned' | 'kept' | 'wait' | 'none' | 'failed';

const RESERVED_SECONDS = 900;
export const RETRY_SECONDS = 60;
// Its worker went away while asked: it is cleaned up when it comes back.
const AWAY = /^Kept .*: the worker \S+ (is offline|did not answer in time)/;
const present = (value: string | undefined) => !!value && value !== '-';
const running = new Map<string, Promise<Cleaned>>();
// The worktrees removed whose row is still there, until the tasks are observed again.
const removed = new Map<string, string>();

const taskAt = (worktree: string): Row | undefined => tableRows(db(), 'tasks').find((row) => row.path === worktree);

export function cleanMerged(worktree: string, { byLoop = false }: { byLoop?: boolean } = {}): Promise<Cleaned> {
  const under = running.get(worktree);
  if (under) return under;
  const cleaning = cleanOne(worktree, byLoop).finally(() => running.delete(worktree));
  running.set(worktree, cleaning);
  return cleaning;
}

// The loop has seen the merge itself: its task may be gone from the state, or not read again since (its PR still open there:
// it waits), and its own hold on it does not count.
function asLoop(task: Row): Row {
  return present(task.after_merge) || present(task.pr) ? task : { ...task, after_merge: 'clean' };
}

async function cleanOne(worktree: string, byLoop: boolean): Promise<Cleaned> {
  const found = taskAt(worktree);
  if (!found && !byLoop) return 'none';
  const task = found && byLoop ? asLoop(found) : found;
  if (task) {
    if (removed.get(worktree) === cleanKey(task)) return 'cleaned';
    const verdict = cleanVerdict(task, cleanContext(db(), byLoop ? [] : tableRows(db(), 'loop')));
    if (verdict.act === 'none') return byLoop ? 'wait' : 'none';
    if (verdict.act !== 'clean') return verdict.act === 'keep' ? 'kept' : 'wait';
  }
  const holder = `clean-${process.pid}-${randomUUID().slice(0, 8)}`;
  if (JOBS.stopping || !reserve(db(), resourcesOf(task ?? { path: worktree }), holder, 'clean', now(), RESERVED_SECONDS).ok) return 'wait';
  try {
    const end = await JOBS.during(() => runBare('clean', [worktree], worktree, { quiet: true }));
    if (end.code === 0) {
      if (task) removed.set(worktree, cleanKey(task));
      return 'cleaned';
    }
    if (AWAY.test(end.reason)) return 'wait';
    if (!task) return 'failed';
    recordFailure(db(), task, end.reason.replace(/^Kept .*?: /, ''), now());
    return 'kept';
  } finally {
    release(db(), holder, now());
  }
}

let passing: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

// The merged tasks that may go, one after the other: run at each change of the tasks, the first one after a start included.
// What no change of the tasks announces (the loop's row done, a message cancelled, a reservation let go) is asked again
// after RETRY_SECONDS.
export function mergedCleanPass(): Promise<void> {
  if (passing) {
    again = true;
    return passing;
  }
  passing = pass().finally(() => (passing = null));
  return passing;
}

async function pass() {
  let retry = false;
  do {
    again = false;
    retry = false;
    const tasks = tableRows(db(), 'tasks');
    if (!tasks.length) return;
    forgetFailures(db(), tasks);
    const paths = new Set(tasks.map((task) => task.path));
    for (const path of removed.keys()) if (!paths.has(path)) removed.delete(path);
    for (const { path } of tasks) {
      const task = taskAt(path);
      if (!task || removed.get(path) === cleanKey(task)) continue;
      const verdict = cleanVerdict(task, cleanContext(db(), tableRows(db(), 'loop')));
      if (verdict.act === 'wait' && (verdict.why === 'message' || verdict.why === 'loop')) retry = true;
      if (verdict.act !== 'clean') continue;
      const cleaned = await cleanMerged(path);
      if (cleaned === 'cleaned') SCHEDULER.stateMoved('clean');
      if (cleaned === 'wait') retry = true;
    }
  } while (again);
  if (timer) clearTimeout(timer);
  timer = retry ? setTimeout(() => void mergedCleanPass().catch((error) => console.error(`omac serve: merged tasks: ${error}`)), RETRY_SECONDS * 1000) : null;
  timer?.unref();
}
