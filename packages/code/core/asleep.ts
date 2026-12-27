// omac — what sleeps for being idle (#924): a task whose agent and front were stopped after a day
// without activity, or a project's main stack stopped for having no active task in that time. A row of the domain
// asleep in omac.db (path, root, branch, kind task|stack, since, the activity it was measured from), written here
// only; the state file `asleep` is its projection, which the bash reads (state_tasks gives a task held=asleep:SINCE).
// The deciding is here, the bash only measures (git, transcripts, docker) and executes (packages/code/lib/idle.sh):
//   node packages/code/core/asleep.ts STATE_DIR tasks NOW IDLE   < TSV of candidates → the paths due
//   node packages/code/core/asleep.ts STATE_DIR stacks NOW IDLE  < TSV of projects   → the roots due
//   node packages/code/core/asleep.ts STATE_DIR put PATH ROOT BRANCH KIND ACTIVITY | forget PATH

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { applyRows, tableRows, type Row } from '@omac/base/store.ts';

export type Sleeping = { db: DatabaseSync; dir: string; action?: string | null };

export const asleepRows = (db: DatabaseSync): Row[] => tableRows(db, 'asleep');

export const asleepOf = (db: DatabaseSync, key: string): Row | undefined => asleepRows(db).find((row) => row.path === key);

function keep({ db, dir, action = null }: Sleeping, rows: Row[]) {
  applyRows(db, 'asleep', rows, Date.now() / 1000, 'cockpit', action);
}

export function sleepRow(sleeping: Sleeping, row: { path: string; root: string; branch: string; kind: 'task' | 'stack'; activity: number }) {
  const rows = asleepRows(sleeping.db);
  const was = rows.find((one) => one.path === row.path);
  const kept: Row = { ...row, activity: String(row.activity), since: was?.since ?? String(Math.trunc(Date.now() / 1000)) };
  keep(sleeping, [...rows.filter((one) => one.path !== row.path), kept]);
}

export function wakeRow(sleeping: Sleeping, key: string) {
  const rows = asleepRows(sleeping.db);
  if (rows.some((one) => one.path === key)) keep(sleeping, rows.filter((one) => one.path !== key));
}

// What the bash measured of a task: its stage, its held, its CI, whether its agent runs, its front is up, it is a main
// checkout, a loop follows it, and the latest of its activity (agent status, seen, transcript, commit), in seconds.
export type TaskIdle = { path: string; stage: string; held: string; ci: string; agent: string; dev: string; main: string; looped: string; activity: number };

const quiet = (value: string) => value === '' || value === '-';

export function taskDue(task: TaskIdle, now: number, idle: number): boolean {
  if (idle <= 0 || task.main === '1') return false;
  if (task.stage === 'toi' || task.stage === 'working') return false;
  if (!quiet(task.held) || task.ci === 'pending' || task.looped === '1') return false;
  if (quiet(task.agent) && task.dev !== 'up') return false;
  return task.activity > 0 && now - task.activity >= idle;
}

export const tasksDue = (tasks: TaskIdle[], now: number, idle: number): string[] => tasks.filter((task) => taskDue(task, now, idle)).map((task) => task.path);

// What the bash measured of a project's main stack: whether it runs, how many worktree WordPress (or the shared one)
// still use its database, volume or Redis, whether a task of the project works, waits on you or is followed by a loop,
// and the latest activity of the project.
export type StackIdle = { root: string; running: string; consumers: number; busy: string; activity: number };

export function stackDue(stack: StackIdle, now: number, idle: number): boolean {
  if (idle <= 0 || stack.running !== '1' || stack.consumers > 0 || stack.busy === '1') return false;
  return stack.activity > 0 && now - stack.activity >= idle;
}

export const stacksDue = (stacks: StackIdle[], now: number, idle: number): string[] => stacks.filter((stack) => stackDue(stack, now, idle)).map((stack) => stack.root);

const fields = (text: string) => text.split('\n').filter(Boolean).map((line) => line.split('\t'));
const count = (value: string | undefined) => Number(value) || 0;

export const parseTasks = (text: string): TaskIdle[] =>
  fields(text).map(([path, stage, held, ci, agent, dev, main, looped, activity]) => ({ path, stage, held, ci, agent, dev, main, looped, activity: count(activity) }));

export const parseStacks = (text: string): StackIdle[] =>
  fields(text).map(([root, running, consumers, busy, activity]) => ({ root, running, consumers: count(consumers), busy, activity: count(activity) }));

if (runAsCommand(import.meta)) {
  const [dir, command, ...args] = process.argv.slice(2);
  const usage = () => {
    console.error('usage: asleep.ts STATE_DIR tasks|stacks NOW IDLE | put PATH ROOT BRANCH KIND ACTIVITY | forget PATH');
    process.exitCode = 2;
  };
  if (!dir || !command) usage();
  else if (command === 'tasks' || command === 'stacks') {
    const [now, idle] = args.map(Number);
    const input = fs.readFileSync(0, 'utf8');
    const due = command === 'tasks' ? tasksDue(parseTasks(input), now, idle) : stacksDue(parseStacks(input), now, idle);
    if (due.length) process.stdout.write(due.join('\n') + '\n');
  } else if (command === 'put' || command === 'forget') {
    const db = openDatabase(path.join(dir, 'omac.db'));
    try {
      if (command === 'forget' && args[0]) wakeRow({ db, dir }, args[0]);
      else if (command === 'put' && args.length >= 5 && (args[3] === 'task' || args[3] === 'stack'))
        sleepRow({ db, dir }, { path: args[0], root: args[1], branch: args[2], kind: args[3], activity: Number(args[4]) || 0 });
      else usage();
    } finally {
      db.close();
    }
  } else usage();
}
