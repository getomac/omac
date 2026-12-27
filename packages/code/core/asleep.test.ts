import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { domainText } from '@omac/base/store.ts';
import { asleepOf, asleepRows, parseStacks, parseTasks, sleepRow, stackDue, taskDue, wakeRow, type StackIdle, type TaskIdle } from './asleep.ts';
import { openDatabase } from '@omac/base/db.ts';

const DAY = 86400;
const NOW = 10 * DAY;
const task = (more: Partial<TaskIdle> = {}): TaskIdle => ({ path: '/w/a', stage: 'ship', held: '-', ci: 'pass', agent: 'idle', dev: 'up', main: '0', looped: '0', activity: NOW - DAY, ...more });
const stack = (more: Partial<StackIdle> = {}): StackIdle => ({ root: '/p', running: '1', consumers: 0, busy: '0', activity: NOW - DAY, ...more });

test('a task idle for the threshold is due, and never one that waits on you, works, has CI running, is held, followed by a loop or a main checkout', () => {
  assert.equal(taskDue(task(), NOW, DAY), true);
  assert.equal(taskDue(task({ activity: NOW - DAY + 1 }), NOW, DAY), false);
  for (const more of [{ stage: 'toi' }, { stage: 'working' }, { ci: 'pending' }, { held: 'parked' }, { held: 'starting' }, { looped: '1' }, { main: '1' }])
    assert.equal(taskDue(task(more), NOW, DAY), false, JSON.stringify(more));
});

test('a task with nothing running is not due, and 0 never puts to sleep', () => {
  assert.equal(taskDue(task({ agent: '-', dev: 'down' }), NOW, DAY), false);
  assert.equal(taskDue(task({ agent: '-', dev: 'up' }), NOW, DAY), true);
  assert.equal(taskDue(task(), NOW, 0), false);
  assert.equal(taskDue(task({ activity: 0 }), NOW, DAY), false);
});

test('a main stack is due once idle with no consumer and no active task', () => {
  assert.equal(stackDue(stack(), NOW, DAY), true);
  for (const more of [{ consumers: 1 }, { busy: '1' }, { running: '0' }, { activity: NOW - 10 }])
    assert.equal(stackDue(stack(more), NOW, DAY), false, JSON.stringify(more));
  assert.equal(stackDue(stack(), NOW, 0), false);
});

test('the bash rows are read by position', () => {
  assert.deepEqual(parseTasks('/w/a\tship\t-\tpass\tidle\tup\t0\t0\t5\n')[0], { path: '/w/a', stage: 'ship', held: '-', ci: 'pass', agent: 'idle', dev: 'up', main: '0', looped: '0', activity: 5 });
  assert.deepEqual(parseStacks('/p\t1\t2\t0\t7\n')[0], { root: '/p', running: '1', consumers: 2, busy: '0', activity: 7 });
});

test('a sleeping row keeps its since, its file follows omac.db, and the CLI decides and forgets', () => {
  const dir = tempDir('omac-asleep-');
  const db = openDatabase(path.join(dir, 'omac.db'));
  sleepRow({ db, dir }, { path: '/w/a', root: '/w', branch: '7-a', kind: 'task', activity: 100 });
  const since = asleepOf(db, '/w/a')!.since;
  sleepRow({ db, dir }, { path: '/w/a', root: '/w', branch: '7-a', kind: 'task', activity: 200 });
  sleepRow({ db, dir }, { path: '/p', root: '/p', branch: '-', kind: 'stack', activity: 50 });
  assert.equal(asleepOf(db, '/w/a')!.since, since);
  assert.equal(domainText(dir, 'asleep'), `/w/a\t/w\t7-a\ttask\t${since}\t200\n/p\t/p\t-\tstack\t${asleepOf(db, '/p')!.since}\t50\n`);
  wakeRow({ db, dir }, '/w/a');
  assert.deepEqual(asleepRows(db).map((row) => row.path), ['/p']);
  db.close();
  const script = path.join(import.meta.dirname, 'asleep.ts');
  const run = (args: string[], input = '') => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, dir, ...args], { input, encoding: 'utf8' });
  assert.equal(run(['tasks', String(NOW), String(DAY)], `/w/a\tship\t-\tpass\tidle\tup\t0\t0\t${NOW - DAY}\n/w/b\ttoi\t-\tpass\tidle\tup\t0\t0\t1\n`), '/w/a\n');
  assert.equal(run(['stacks', String(NOW), String(DAY)], `/p\t1\t0\t0\t${NOW - DAY}\n`), '/p\n');
  run(['forget', '/p']);
  assert.equal(domainText(dir, 'asleep'), '');
});
