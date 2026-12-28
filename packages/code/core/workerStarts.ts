// omac — the starts given to a worker (#2119): what was asked, kept from before the order task-start until somebody said how
// it ended. The flow that asked says it when the answer comes while it waits; one answered later (the worker updated first
// or was offline, this server restarted, the time ran out) is settled by startSettle.ts. A start that failed so stays here
// as an end of task to tell, until it is asked again or dismissed. The only writer of `worker_starts`.

import type { DatabaseSync } from 'node:sqlite';
import type { Row } from '@omac/base/state.ts';
import { orderId, startOutcome, type StartOutcome } from '@omac/workers/workers.ts';

export type WorkerStart = { task: string; action: string; worker: string; verb: string; args: string[]; branch: string; fresh: boolean; title: string; askedAt: number; failedAt: number | null; reason: string };

const startOf = (row: Record<string, any>): WorkerStart => ({
  task: row.task, action: row.action, worker: row.worker, verb: row.verb, args: JSON.parse(row.args) as string[], branch: row.branch, fresh: row.fresh === 1,
  title: row.title, askedAt: row.asked_at, failedAt: row.failed_at, reason: row.reason,
});
export const listStarts = (db: DatabaseSync): WorkerStart[] => (db.prepare('SELECT * FROM worker_starts ORDER BY asked_at, task').all() as Record<string, any>[]).map(startOf);
export const failedStart = (db: DatabaseSync, task: string): WorkerStart | null => listStarts(db).find((one) => one.task === task && one.failedAt !== null) ?? null;

// The starts whose answer a flow of this process waits for: it says it itself.
const AWAITED = new Set<string>();
export const awaited = (start: WorkerStart): boolean => AWAITED.has(start.action);

export function noteStart(db: DatabaseSync, start: Omit<WorkerStart, 'askedAt' | 'failedAt' | 'reason'>, at: number): void {
  AWAITED.add(start.action);
  db.prepare('INSERT OR REPLACE INTO worker_starts (task, action, worker, verb, args, branch, fresh, title, asked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(start.task, start.action, start.worker, start.verb, JSON.stringify(start.args), start.branch, start.fresh ? 1 : 0, start.title, at);
}

export const outcomeOf = (db: DatabaseSync, start: Pick<WorkerStart, 'action'>): StartOutcome | null => startOutcome(db, orderId(start.action, 'task-start', []));

// The flow waits no more: it had the answer (nothing is kept), or leaves with the order still to be answered.
export function startLeft(db: DatabaseSync, { task, action }: Pick<WorkerStart, 'task' | 'action'>, answered: boolean): void {
  AWAITED.delete(action);
  if (answered) forgetStart(db, task, action);
}

// Nothing more to say of TASK's start (ACTION: that one only).
export const forgetStart = (db: DatabaseSync, task: string, action = ''): boolean =>
  Number(db.prepare("DELETE FROM worker_starts WHERE task = ? AND (? = '' OR action = ?)").run(task, action, action).changes) > 0;

// A failed start asked again that did not even go: it stays as it was, to be asked again.
export const keepFailedStart = (db: DatabaseSync, start: WorkerStart): void =>
  void db.prepare('INSERT OR IGNORE INTO worker_starts (task, action, worker, verb, args, branch, fresh, title, asked_at, failed_at, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(start.task, start.action, start.worker, start.verb, JSON.stringify(start.args), start.branch, start.fresh ? 1 : 0, start.title, start.askedAt, start.failedAt, start.reason);

export const startFailed = (db: DatabaseSync, { task, action }: WorkerStart, reason: string, at: number): boolean =>
  Number(db.prepare('UPDATE worker_starts SET failed_at = ?, reason = ? WHERE task = ? AND action = ?').run(at, reason.replace(/[\t\n\r]+/g, ' ').trim(), task, action).changes) > 0;

// A task seen this long after its start failed was started again some other way.
const STARTED_SINCE_SECONDS = 120;
const LOOP_STARTS = ['working', 'fixing'];

// The failed starts to tell, as rows of tasks (endings.ts): no worktree, so their path is the task itself, ROOT#issue. Not one
// whose task is there, nor one the loop started: its row says it (loopPass.ts).
export function failedStartRows(db: DatabaseSync, tasks: Row[], loop: Row[], at: number): Row[] {
  return listStarts(db).filter((one) => one.failedAt !== null).flatMap((start) => {
    const cut = start.task.lastIndexOf('#');
    const [root, issue] = [start.task.slice(0, cut), start.task.slice(cut + 1)];
    if (tasks.some((row) => row.root === root && String(row.issue) === issue && row.main !== '1')) {
      if (at - start.failedAt! > STARTED_SINCE_SECONDS) forgetStart(db, start.task, start.action);
      return [];
    }
    if (loop.some((row) => row.root === root && String(row.number) === issue && LOOP_STARTS.includes(row.step))) return [];
    return [{ path: start.task, root, issue, title: start.title, main: '0', since: String(start.failedAt), start_failed: `it did not start on ${start.worker}: ${start.reason}` } as Row];
  });
}

// The daily purge (#1846).
const STARTS_KEPT_DAYS = 30;
export const pruneStarts = (db: DatabaseSync, at: number): number =>
  Number(db.prepare('DELETE FROM worker_starts WHERE asked_at < ?').run(at - STARTS_KEPT_DAYS * 86400).changes);
