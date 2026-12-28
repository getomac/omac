// omac — how a start on a worker ended once no flow waits for its answer (#2119): the worker updated its omac first or was
// offline, this server restarted meanwhile, or the time ran out. Run at each answer to a task-start and at each pass of the
// events, so at the start of the server too; it changes nothing twice. A start made is forgotten; one that failed ends as one
// that fails at once: the branch made for it deleted when nobody committed on it (its lease is gone already, `complete`),
// a batch never begun released, then told, once: as an end of task (endings.ts), by its row of the loop, or by the question
// of its item when the batch goes on in its worktree. The card that launched it says what came of it.

import type { DatabaseSync } from 'node:sqlite';
import { STATE, db, now } from '@omac/base/state.ts';
import { waitsOver } from '@omac/conversation/agentProposals.ts';
import { leaseOf } from '@omac/workers/workers.ts';
import { applyTransition, doingAt, projectBatches } from './batches.ts';
import { OMAC_OPTIONS, step } from './flows.ts';
import { releaseUnstartedGroup } from './issueGroups.ts';
import { release, reserve } from './reserve.ts';
import { taskNotStarted, taskStarted } from './taskProposal.ts';
import { awaited, forgetStart, listStarts, outcomeOf, startFailed, type WorkerStart } from './workerStarts.ts';

export type SettleHands = {
  db: () => DatabaseSync;
  dir: string;
  now: () => number;
  // The branch of a start that failed, deleted from GitHub unless a commit is only there.
  deleteBranch: (root: string, branch: string) => Promise<unknown>;
  // Runs once more a little later: the task was held by another action.
  later: (run: () => void) => void;
};
const BRANCH_SECONDS = 60;
const HOLD_SECONDS = 300;
const AGAIN_MS = 5000;
const HANDS: SettleHands = {
  db, dir: STATE, now,
  deleteBranch: (root, branch) => step('branch-delete', [root, branch, 'empty'], { id: `settle-${branch}`, verb: 'start', args: [], key: `${root}#${branch}`, timeout: BRANCH_SECONDS }),
  later: (run) => void setTimeout(run, AGAIN_MS).unref(),
};

const numberOf = (start: WorkerStart) => start.task.slice(start.task.lastIndexOf('#') + 1);
const rootOf = (start: WorkerStart) => start.task.slice(0, start.task.lastIndexOf('#'));

// The starts being settled: an answer heard while a branch is deleted changes nothing.
const SETTLING = new Set<string>();

// Whether a start failed that is still to tell.
export async function settleStarts(hands: SettleHands = HANDS): Promise<boolean> {
  let failed = false;
  for (const start of listStarts(hands.db())) {
    if (start.failedAt !== null || awaited(start) || SETTLING.has(start.action)) continue;
    const end = outcomeOf(hands.db(), start);
    if (!end || end.state === 'pending') continue;
    if (end.state === 'failed') {
      SETTLING.add(start.action);
      try {
        failed = (await settleFailed(start, end.why, hands)) || failed;
      } finally {
        SETTLING.delete(start.action);
      }
      continue;
    }
    forgetStart(hands.db(), start.task, start.action);
    waitsOver(hands.db(), start.task, ({ fields }) => (end.state === 'started'
      ? { ok: true, result: `${taskStarted(fields, numberOf(start))}: Started ${start.branch} on ${start.worker}` }
      : { ok: false, result: taskNotStarted(fields, numberOf(start), end.why) }));
  }
  return failed;
}

async function settleFailed(start: WorkerStart, why: string, hands: SettleHands): Promise<boolean> {
  const base = hands.db();
  const [root, number] = [rootOf(start), numberOf(start)];
  const holder = `settle-${start.action}`;
  if (!reserve(base, [`task:${start.task}`], holder, 'start', hands.now(), HOLD_SECONDS).ok) {
    hands.later(() => void settleStarts(hands).catch((error) => console.error(`omac serve: starts: ${error}`)));
    return false;
  }
  try {
    const item = doingAt(base, leaseOf(base, start.task)?.path ?? '');
    if (item) {
      forgetStart(base, start.task, start.action);
      applyTransition(base, hands.dir, item.root, item.primary, item.number, { kind: 'blocked', question: { text: `The agent of #${item.number} did not start on ${start.worker}: ${why}`, options: OMAC_OPTIONS, by: 'omac' } }, hands.now());
      return false;
    }
    if (start.fresh) await hands.deleteBranch(root, start.branch).catch((error: Error) => console.error(`omac serve: the branch ${start.branch} of a start that failed: ${error.message}`));
    if (start.verb === 'batch-start') {
      releaseUnstartedGroup(base, start.action);
      projectBatches(base, hands.dir, 'batch-start', start.action);
    }
    const kept = startFailed(base, start, why, hands.now());
    if (kept) waitsOver(base, start.task, ({ fields }) => ({ ok: false, result: taskNotStarted(fields, number, why) }));
    return kept;
  } finally {
    release(base, holder, hands.now());
  }
}
