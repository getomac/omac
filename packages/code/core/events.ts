// omac — the main events of the tasks (#1340): a PR opened by a task (or a batch), a PR that goes in conflict with its
// base, a CI really red (a CI GitHub refused to run for billing is none, #1318), a task stopped without delivering nor
// asking (its agent gone, a `blocked` report with no question). One detection, between two states of the tasks
// (taskEvents, pure), two readers: the project's companion, told in one message (eventsPass, run by passEvents in
// packages/base/core/scheduler.ts on each change of the tasks), and the cockpit's list (the `events` domain). An event is said once:
// its id is the PR (opened), the PR's head (conflict, CI) or the agent's run (stopped). A question or a plan that waits
// on the user is decisions-waiting's (core/decisions.ts), never an event. The only writer of `task_events`.

import type { DatabaseSync } from 'node:sqlite';
import type { Row } from '@omac/base/state.ts';
import { HELD_LIST_MAX, atMost } from '@omac/agents/held.ts';
import { undelivered } from './settled.ts';

export type EventKind = 'pr' | 'conflict' | 'ci' | 'stopped';
export type TaskEvent = { id: string; root: string; path: string; number: number | null; kind: EventKind; pr: number | null; title: string; ci: string };

const KEEP_SECONDS = 7 * 86400;
const LIST_LIMIT = 30;
const present = (value: string | undefined) => !!value && value !== '-';

const isTask = (row: Row) => row.main !== '1' && row.orchestrator !== '1' && present(row.path) && present(row.root);

// Whether the agent of a task stopped without delivering nor asking: gone while its work was not shipped, or a
// `blocked` report with no question (with one, it waits on the user: decisions-waiting).
function stopped(before: Row, after: Row): boolean {
  if (after.report === 'blocked' && before.report !== 'blocked' && !present(after.asks)) return true;
  const gone = present(before.agent) && !present(after.agent);
  return gone && undelivered(after);
}

// The events between two states of the tasks. `unstarted`: the `root#pr` whose failed CI GitHub never started.
// `projectOf`: the project of a task's checkout, under which its events go (#1522). A task absent from `before` is new: only its PR counts (a task started with an open PR, a batch's PR).
export function taskEvents(before: Row[], after: Row[], unstarted: Set<string> = new Set(), projectOf: (root: string) => string = (root) => root): TaskEvent[] {
  const previous = new Map(before.map((row) => [row.path, row]));
  const events: TaskEvent[] = [];
  for (const row of after) {
    if (!isTask(row)) continue;
    const old = previous.get(row.path) ?? {};
    const pr = present(row.pr) ? Number(row.pr) || null : null;
    const head = present(row.pr_head) ? row.pr_head : present(row.head) ? row.head : '';
    const refused = row.ci === 'fail' && unstarted.has(`${row.root}#${pr}`);
    const ci = refused ? 'unstarted' : present(row.ci) ? row.ci : '';
    const event = (kind: EventKind, key: string): TaskEvent => ({ id: `${kind}:${key}`, root: projectOf(row.root), path: row.path, number: Number(row.issue) || null, kind, pr, title: present(row.title) ? row.title : '', ci });
    if (pr && old.pr !== row.pr) events.push(event('pr', `${row.root}#${pr}`));
    if (pr && row.mergeable === 'conflicting' && old.mergeable !== 'conflicting') events.push(event('conflict', `${row.root}#${pr}@${head}`));
    if (pr && row.ci === 'fail' && old.ci !== 'fail' && !refused) events.push(event('ci', `${row.root}#${pr}@${head}`));
    if (previous.has(row.path) && stopped(old, row)) events.push(event('stopped', `${row.path}@${old.since ?? ''}@${row.report ?? ''}`));
  }
  return events;
}

// The PRs whose failed CI GitHub never started (checks.unstarted, packages/code/core/github.ts).
export function unstartedPrs(db: DatabaseSync): Set<string> {
  const rows = db.prepare('SELECT root, number FROM checks WHERE unstarted = 1').all() as { root: string; number: number }[];
  return new Set(rows.map((row) => `${row.root}#${row.number}`));
}

// One line of an event, for the companion: short, the task first.
export function eventLine(event: { id?: string; number: number | null; kind: string; pr: number | null; title: string; ci: string }): string {
  const task = event.number ? `#${event.number}` : 'a task';
  const pr = event.pr ? `PR #${event.pr}` : 'its PR';
  const ci = event.ci === 'unstarted' ? ', CI not started (GitHub refused the jobs)' : event.ci ? `, CI ${event.ci}` : '';
  if (event.kind === 'pr') return `${task} opened ${pr}${event.title ? ` “${event.title}”` : ''}${ci}`;
  if (event.kind === 'conflict') return `${task} ${pr} conflicts with its base`;
  if (event.kind === 'ci') return `${task} ${pr} CI failed`;
  return `${task} stopped without delivering nor asking`;
}

export type EventsSummary = { root: string; path: string; lines: string; ids: string[]; thread: string };

// The pass: the new events are recorded (an id already there is not said again); DELAY seconds after the first untold
// event of a project, one message tells its companion all of them, then they are marked told. Off: recorded for the
// cockpit, never told. `next`: when to pass again for an event still in its delay. `covered`: an event a watch answers
// (packages/code/core/watches.ts), marked told without being said: it goes to the companion by its watch (#1638).
// `threadOf`: the thread a task's news go to, by its path, a message for each (taskThreads, taskPilots.ts), '' the main conversation.
export function eventsPass(db: DatabaseSync, events: TaskEvent[], tasks: Row[], at: number, options: { enabled: boolean; delay: number; covered?: (event: { id: string; path: string; kind: string }) => boolean; threadOf?: (path: string) => string }): { summaries: EventsSummary[]; next: number | null } {
  db.prepare('DELETE FROM task_events WHERE at < ?').run(at - KEEP_SECONDS);
  const insert = db.prepare('INSERT OR IGNORE INTO task_events (id, root, path, number, kind, pr, title, ci, at, told_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const event of events) insert.run(event.id, event.root, event.path, event.number, event.kind, event.pr, event.title, event.ci, at, options.enabled ? null : at);
  if (!options.enabled) return { summaries: [], next: null };
  const companions = new Map(tasks.filter((task) => task.orchestrator === '1').map((task) => [task.root, task.path]));
  const mark = db.prepare('UPDATE task_events SET told_at = ? WHERE id = ?');
  const waiting = db.prepare('SELECT id, root, path, number, kind, pr, title, ci, at FROM task_events WHERE told_at IS NULL ORDER BY at, rowid').all() as { id: string; root: string; path: string; number: number | null; kind: string; pr: number | null; title: string; ci: string; at: number }[];
  const covered = waiting.filter((row) => options.covered?.(row));
  for (const row of covered) mark.run(at, row.id);
  const untold = waiting.filter((row) => !covered.includes(row));
  const byTarget = new Map<string, { root: string; path: string; thread: string; rows: typeof untold }>();
  for (const row of untold) {
    const target = companions.get(row.root);
    if (!target) continue;
    const thread = options.threadOf?.(row.path) ?? '';
    const key = `${target}\n${thread}`;
    const group = byTarget.get(key) ?? { root: row.root, path: target, thread, rows: [] };
    group.rows.push(row);
    byTarget.set(key, group);
  }
  const summaries: EventsSummary[] = [];
  let next: number | null = null;
  for (const { root, path: companion, thread, rows } of byTarget.values()) {
    const due = Math.min(...rows.map((row) => row.at)) + options.delay;
    if (due > at) {
      next = next === null ? due : Math.min(next, due);
      continue;
    }
    for (const row of rows) mark.run(at, row.id);
    summaries.push({ root, path: companion, lines: atMost(rows.map((row) => `- ${eventLine(row)}`), HELD_LIST_MAX, (left) => `- and ${left} more: call \`tasks\``).join('\n'), ids: rows.map((row) => row.id), thread });
  }
  return { summaries, next };
}

export const eventsText = (template: string, summary: EventsSummary) => template.replaceAll('{events}', summary.lines).trim();

// The cockpit's list: the latest first.
const hasTable = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_events'").get();

export const listEvents = (db: DatabaseSync, limit = LIST_LIMIT) =>
  hasTable(db) ? (db.prepare('SELECT id, root, path, number, kind, pr, title, ci, at FROM task_events ORDER BY at DESC, rowid DESC LIMIT ?').all(limit) as Record<string, unknown>[]) : [];

export function eventsStamp(db: DatabaseSync): string {
  if (!hasTable(db)) return '';
  const row = db.prepare('SELECT COUNT(*) AS n, MAX(at) AS at FROM task_events').get() as { n: number; at: number | null };
  return `${row.n}|${row.at ?? 0}`;
}
