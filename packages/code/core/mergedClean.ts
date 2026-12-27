// omac — whether a merged task's worktree goes by itself (#2046): the one rule, read by the pass that cleans up
// (mergedCleanPass.ts), by the loop's own clean up (loopPass.ts) and by the line a kept worktree shows on its task's page
// (`kept`, taskLook.ts). Only a merge GitHub confirmed counts (`after_merge`, observe.ts), wherever it came from: a PR closed
// without a merge, a merge only asked for and a project without GitHub are none of its business. It waits while the agent
// works or asks, while a message is on its way to it, while the loop holds the task and while its worker does not answer.
// It keeps a worktree that holds anything the merge has not: changes not committed, commits made since, an agent that went
// on, or a clean up that failed.
// The only writer of `merged_cleanups`.

import type { DatabaseSync } from 'node:sqlite';
import type { Row } from '@omac/base/store.ts';
import { isStarting } from './settled.ts';
import { readMessages, type Messages } from './watches.ts';

export type Failure = { key: string; reason: string };
export type CleanContext = { messages: Messages; loop: Row[]; failures: Map<string, Failure> };
export type CleanVerdict =
  | { act: 'none' }
  | { act: 'clean' }
  | { act: 'wait'; why: 'stale' | 'offline' | 'agent' | 'message' | 'loop' }
  | { act: 'keep'; why: 'dirty' | 'commits' | 'resumed' }
  | { act: 'keep'; why: 'failed'; reason: string };

const present = (value: string | undefined) => !!value && value !== '-';

export const loopRowOf = (task: Row, loop: Row[]): Row | undefined =>
  loop.find((row) => (present(row.path) ? row.path === task.path : row.root === task.root && present(task.issue) && row.number === task.issue));

// The loop reads the worktree until its row is done (recap, checks, handoff) and cleans it up itself. A row whose clean up
// failed under an older omac, or that waits on you for a PR not merged, leaves it.
function loopHolds(task: Row, loop: Row[]): boolean {
  const row = loopRowOf(task, loop);
  if (!row || row.step === 'done') return false;
  if (row.step === 'queued') return row.stopped !== '1';
  return !(row.step === 'needs' && (row.need === 'clean' || row.need === 'unmerged'));
}

// What a failed clean up is remembered by: another merge or another head is another clean up.
export const cleanKey = (task: Row) => `${task.merged_at ?? '-'}|${task.head ?? '-'}`;

export function cleanVerdict(task: Row, ctx: CleanContext): CleanVerdict {
  if (!present(task.after_merge) || task.main === '1' || task.orchestrator === '1') return { act: 'none' };
  if (task.stale === '1') return { act: 'wait', why: 'stale' };
  if ((task.held ?? '').startsWith('worker-')) return { act: 'wait', why: 'offline' };
  if (task.agent_status === 'working' || task.agent_status === 'blocked' || isStarting(task.held)) return { act: 'wait', why: 'agent' };
  if (ctx.messages.get(task.path)?.pending) return { act: 'wait', why: 'message' };
  if (loopHolds(task, ctx.loop)) return { act: 'wait', why: 'loop' };
  if (task.after_merge === 'dirty' || task.after_merge === 'commits' || task.after_merge === 'resumed') return { act: 'keep', why: task.after_merge };
  const failed = ctx.failures.get(task.path);
  return failed?.key === cleanKey(task) ? { act: 'keep', why: 'failed', reason: failed.reason } : { act: 'clean' };
}

// Why the worktree of a merged task is still there, as its page says it: dirty, commits, resumed, offline, failed:REASON;
// '' when it goes by itself or is not merged.
export function keptWhy(task: Row, ctx: CleanContext): string {
  const verdict = cleanVerdict(task, ctx);
  if (verdict.act === 'wait') return verdict.why === 'offline' ? 'offline' : '';
  if (verdict.act !== 'keep') return '';
  return verdict.why === 'failed' ? `failed:${verdict.reason}` : verdict.why;
}

const hasTable = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'merged_cleanups'").get();

export function failuresOf(db: DatabaseSync): Map<string, Failure> {
  if (!hasTable(db)) return new Map();
  const rows = db.prepare('SELECT path, key, reason FROM merged_cleanups').all() as ({ path: string } & Failure)[];
  return new Map(rows.map((row) => [row.path, { key: row.key, reason: row.reason }]));
}

export const failuresStamp = (db: DatabaseSync): string =>
  (hasTable(db) ? (db.prepare("SELECT COUNT(*) || ':' || COALESCE(MAX(at), 0) AS stamp FROM merged_cleanups").get() as { stamp: string }).stamp : '-');

export const cleanContext = (db: DatabaseSync, loop: Row[]): CleanContext => ({ messages: readMessages(db), loop, failures: failuresOf(db) });

export function recordFailure(db: DatabaseSync, task: Row, reason: string, at: number) {
  db.prepare('INSERT INTO merged_cleanups (path, key, reason, at) VALUES (?, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET key = excluded.key, reason = excluded.reason, at = excluded.at')
    .run(task.path, cleanKey(task), reason.replace(/\s+/g, ' ').trim(), at);
}

// The failures of the tasks no longer there: a new task at the same path starts afresh.
export function forgetFailures(db: DatabaseSync, tasks: Row[]) {
  const paths = new Set(tasks.map((task) => task.path));
  for (const path of failuresOf(db).keys()) if (!paths.has(path)) db.prepare('DELETE FROM merged_cleanups WHERE path = ?').run(path);
}
