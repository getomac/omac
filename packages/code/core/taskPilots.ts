// omac — which thread of a companion each task is of: the one it was launched in (task_launches, migration 140, #2073), and
// those you gave a thread by hand (#2040, task_pilots, migration 137), of which this is the only writer. A row per
// gesture; the last one of a task that you did not undo is its choice, which pilotRule.ts applies over what the threads
// launched. The rows are also the quiet lines each thread shows: a task given to it, gone to another, taken out.

import type { DatabaseSync } from 'node:sqlite';
import type { Row } from '@omac/base/state.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import { tableRows } from '@omac/base/store.ts';
import { threadName, type CompanionThread } from './companionThreads.ts';
import { taskKey } from './pilotRule.ts';

export type TaskPilot = { id: number; path: string; task: string; task_path: string; title: string; thread: string; born: number; from_thread: string; at: number; notice: string; quiet: string; undone_at: number | null };
const COLUMNS = 'id, path, task, task_path, title, thread, born, from_thread, at, notice, quiet, undone_at';

const rowsOf = (db: DatabaseSync, path: string) => db.prepare(`SELECT ${COLUMNS} FROM task_pilots WHERE path = ? ORDER BY id`).all(path) as TaskPilot[];

// The choice of each task given in the companion of PATH.
export const pilotsOf = (db: DatabaseSync, path: string): TaskPilot[] =>
  [...new Map(rowsOf(db, path).filter((row) => row.undone_at === null).map((row) => [row.task, row])).values()];

export const pilotOfTask = (db: DatabaseSync, path: string, task: string): TaskPilot | null => pilotsOf(db, path).find((row) => row.task === task) ?? null;

// The thread a task was launched in, '' the companion's main conversation (#2073, migration 140): written where it is
// launched, before it starts (taskLaunching), so that its first news already go there.
export type TaskLaunch = { task: string; task_path: string; thread: string; at: number };
export const launchesOf = (db: DatabaseSync, path: string): TaskLaunch[] =>
  db.prepare('SELECT task, task_path, thread, at FROM task_launches WHERE path = ? ORDER BY at, rowid').all(path) as TaskLaunch[];

const launched = (db: DatabaseSync, path: string, task: string, thread: string, at: number) =>
  db.prepare("INSERT INTO task_launches (path, task, thread, at) VALUES (?, ?, ?, ?) ON CONFLICT (path, task) DO UPDATE SET task_path = '', thread = excluded.thread, at = excluded.at").run(path, task, thread, at);

// A start asked this long ago without an end is a start lost, not one under way.
const STARTING_SECONDS = 600;
// Issue NUMBER of CHECKOUT about to start, asked by the companion of ROOT in THREAD: that thread's from now on. One that
// runs or starts already is only opened again, and stays where it is.
export function taskLaunching(db: DatabaseSync, { root, checkout, number, thread }: { root: string; checkout: string; number: string; thread: string }, at: number) {
  const tasks = tableRows(db, 'tasks');
  const companion = tasks.find((row) => row.orchestrator === '1' && row.root === root);
  if (!companion || tasks.some((row) => row.root === checkout && String(row.issue) === number && row.main !== '1')) return;
  const task = `${checkout}#${number}`;
  if (db.prepare("SELECT 1 FROM actions WHERE verb = 'start' AND key = ? AND code IS NULL AND started > ?").get(task, at - STARTING_SECONDS)) return;
  launched(db, companion.path, task, thread, at);
}

// The launches READ in the conversations of the companion of PATH, for those no launch wrote (a task from before, a thread
// whose tools are older): the first one of a task, never over one kept, but one made in another thread once the task had
// ENDED (null: it has not). The folder of each task under way is kept with it, for its news once it is gone.
export function launchesRead(db: DatabaseSync, path: string, read: Pick<TaskLaunch, 'task' | 'thread' | 'at'>[], tasks: Row[], ended: (task: string) => number | null) {
  const kept = new Map(launchesOf(db, path).map((one) => [one.task, one]));
  for (const one of [...read].sort((a, b) => a.at - b.at)) {
    const known = kept.get(one.task);
    const over = known && known.thread !== one.thread && one.at > known.at ? ended(one.task) : null;
    if (known && !(over !== null && over > known.at && over <= one.at)) continue;
    launched(db, path, one.task, one.thread, one.at);
    kept.set(one.task, { ...one, task_path: '' });
  }
  for (const row of tasks) {
    if (row.main === '1') continue;
    const one = kept.get(taskKey({ root: row.root, path: row.path, issue: String(row.issue ?? '') }));
    if (one && one.task_path !== row.path) db.prepare('UPDATE task_launches SET task_path = ? WHERE path = ? AND task = ?').run(row.path, path, one.task);
  }
}

// The thread the news of a task go to, by its path (#2040, #2073), '' for the companion's main conversation: the one you
// gave it to, else the one it was launched in. SET: a watch on it, which wakes the thread that set it unless you gave the
// task to one.
export type TaskThreads = (path: string, set?: { thread: string | null }) => string;
export function taskThreads(db: DatabaseSync, tasks: Row[]): TaskThreads {
  const companions = tasks.filter((row) => row.orchestrator === '1');
  const given = companions.flatMap((row) => pilotsOf(db, row.path).map((one) => ({ ...one, root: row.root })));
  const starts = companions.flatMap((row) => launchesOf(db, row.path).map((one) => ({ ...one, root: row.root })));
  return (path, set) => {
    const row = tasks.find((one) => one.path === path && one.main !== '1');
    const key = row && taskKey({ root: row.root, path, issue: String(row.issue ?? '') });
    // A task gone is known by its folder.
    const its = (one: { task: string; task_path: string; root: string }) => !!path && (row ? one.task === key && one.root === projectOf(db, row.root) : one.task_path === path);
    const chosen = given.find(its);
    if (chosen) return chosen.thread;
    return set?.thread ?? starts.findLast(its)?.thread ?? '';
  };
}

export const pilotById = (db: DatabaseSync, path: string, id: number): TaskPilot | null => rowsOf(db, path).find((row) => row.id === id) ?? null;

export function pilotGiven(db: DatabaseSync, { path, task, task_path, title, thread, born, from_thread, at }: Pick<TaskPilot, 'path' | 'task' | 'task_path' | 'title' | 'thread' | 'born' | 'from_thread' | 'at'>): number {
  return Number(db.prepare('INSERT INTO task_pilots (path, task, task_path, title, thread, born, from_thread, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(path, task, task_path, title, thread, born, from_thread, at).lastInsertRowid);
}

// The messages held for its two threads, '' for none (one called off before it went, too).
export const pilotNotice = (db: DatabaseSync, id: number, notice: string) => db.prepare('UPDATE task_pilots SET notice = ? WHERE id = ?').run(notice, id);
export const pilotQuiet = (db: DatabaseSync, id: number, quiet: string) => db.prepare('UPDATE task_pilots SET quiet = ? WHERE id = ?').run(quiet, id);

// Undone before its thread was told: as if never given. Told: its thread keeps the line, and the one that takes it out.
export const pilotForgotten = (db: DatabaseSync, id: number) => db.prepare('DELETE FROM task_pilots WHERE id = ?').run(id);
export const pilotUndone = (db: DatabaseSync, id: number, at: number) => db.prepare('UPDATE task_pilots SET undone_at = ? WHERE id = ?').run(at, id);

// A task's number as omac says it, its folder's name for a free session.
export const taskSaid = (key: string) => /#[0-9]+$/.exec(key)?.[0] ?? key.split('/').filter(Boolean).pop() ?? key;

// A line of a thread: SAID given (to it), moved (to the thread TO), out (of it). OPENS: the thread was born of it.
export type PilotLine = { id: string; role: 'note'; text: string; time: number; opens?: true; pilot: { said: 'given' | 'moved' | 'out'; number: string; title: string; to?: string } };
export const givenLineId = (id: number) => `given-${id}`;

// The lines of each of THREADS, by its id.
export function pilotLines(db: DatabaseSync, path: string, threads: CompanionThread[]): Map<string, PilotLine[]> {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const lines = new Map<string, PilotLine[]>();
  const add = (thread: string, id: string, time: number, row: TaskPilot, pilot: Omit<PilotLine['pilot'], 'number' | 'title'>, opens = false) => {
    if (!byId.has(thread)) return;
    const line: PilotLine = { id, role: 'note', text: row.title, time, ...(opens ? { opens: true as const } : {}), pilot: { ...pilot, number: /#[0-9]+$/.exec(row.task)?.[0] ?? '', title: row.title } };
    lines.set(thread, [...(lines.get(thread) ?? []), line]);
  };
  for (const row of rowsOf(db, path)) {
    const undone = row.undone_at !== null;
    if (row.thread) add(row.thread, givenLineId(row.id), row.at, row, { said: 'given' }, row.born === 1);
    if (row.thread && undone) add(row.thread, `${givenLineId(row.id)}-undone`, row.undone_at!, row, { said: 'out' });
    if (row.from_thread && !undone) {
      const to = byId.get(row.thread);
      add(row.from_thread, `${givenLineId(row.id)}-left`, row.at, row, to ? { said: 'moved', to: threadName(to) } : { said: 'out' });
    }
  }
  return lines;
}
