import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { addTokenCredential } from '@omac/conversation/credentials.ts';
import { SourceError } from '@omac/conversation/sourceCards.ts';
import { getLine, handOutside, lineDone, outsideLines } from './checklist.ts';
import { closeFailure, closeTask, handTask, myTasks } from './taskSources.ts';

const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-task-sources-'));
after(() => fs.rmSync(STATE, { recursive: true, force: true }));
const ROOT = '/w/acme';

// The Asana of the user, its tasks open or not, and what it answers a write.
const world = { open: { 1: true, 2: true, 3: true } as Record<string, boolean>, refuses: 0, writes: [] as string[] };
const fetcher = (async (given: string, init: RequestInit = {}) => {
  const url = new URL(given);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  if (url.pathname.endsWith('/users/me')) return json(200, { data: { gid: 'me', workspaces: [{ gid: 'w' }] } });
  if (init.method === 'PUT') {
    if (world.refuses) return json(world.refuses, { errors: [{ message: 'no' }] });
    const [gid, done] = [url.pathname.split('/').pop()!, JSON.parse(String(init.body)).data.completed as boolean];
    world.writes.push(`${gid}:${done}`);
    world.open[gid] = !done;
    return json(200, { data: { completed: done } });
  }
  return json(200, { data: Object.entries(world.open).map(([gid, open]) => ({ gid, name: `Task ${gid}`, notes: 'As asked', completed: !open, projects: [gid === '3' ? { gid: '900', name: 'Elsewhere' } : { gid: '100', name: 'Shop' }] })) });
}) as unknown as typeof fetch;

const db = new DatabaseSync(':memory:');
migrate(db);
db.prepare("INSERT INTO project_settings (label, root, settings, position) VALUES ('Acme', ?, '{}', 0)").run(ROOT);
db.prepare("INSERT INTO project_resources (root, kind, ref, position) VALUES (?, 'asana', '100', 0)").run(ROOT);
addTokenCredential({ db, stateDir: STATE }, { name: 'Me', type: 'asana', root: '', token: 'k' });
const vault = { db, stateDir: STATE, fetcher };
const task = (id: string) => ({ source: 'asana', id });
const line = (id: string) => outsideLines(db).find((one) => one.outsideId === id);

test('a task is handed in the project its Asana project is linked to, else in the one picked with it', async () => {
  const { tasks, sources } = await myTasks(vault, 1000);
  assert.deepEqual(tasks.map((one) => [one.id, one.root, one.place]), [['1', ROOT, 'Shop'], ['2', ROOT, 'Shop'], ['3', '', 'Elsewhere']]);
  assert.deepEqual(sources, [{ source: 'asana', state: 'ok', at: 1000, more: false, error: '' }]);
  const handed = await handTask(vault, { ...task('1'), to: 'agent', root: '/w/other' }, 1001);
  assert.deepEqual([handed.root, handed.title, handed.note, handed.outsideLink], [ROOT, 'Task 1', 'As asked', 'https://app.asana.com/0/0/1']);
  await assert.rejects(handTask(vault, { ...task('3'), to: 'agent' }, 1001), /root/);
  assert.equal((await handTask(vault, { ...task('3'), to: 'user' }, 1001)).root, '');
  await assert.rejects(handTask(vault, { ...task('9'), to: 'user' }, 1001), /not one of yours/);
  await assert.rejects(handTask(vault, { source: 'jira', id: '1', to: 'user' }, 1001), /source/);
});

test('the click closes the task in Asana first: refused there, nothing is done here; held by an agent, it is not asked', async () => {
  await assert.rejects(closeTask(vault, { ...task('1'), done: true }, () => 1010), /take it back first/);
  world.refuses = 403;
  await assert.rejects(closeTask(vault, { ...task('3'), done: true }, () => 1010), (error) => closeFailure(error) === 'denied');
  assert.deepEqual([line('3')!.state, world.writes], ['running', []]);
  world.refuses = 0;
  assert.equal((await closeTask(vault, { ...task('3'), done: true }, () => 1011))!.closedAt, 1011);
  assert.equal(await closeTask(vault, { ...task('2'), done: true }, () => 1011), null, 'never handed: no line');
  assert.deepEqual((await myTasks(vault, 1012)).tasks.map((one) => one.done), [false, true, true]);
  assert.equal((await closeTask(vault, { ...task('3'), done: false }, () => 1013))!.state, 'todo');
  assert.deepEqual(world.writes, ['3:true', '2:true', '3:false']);
  assert.deepEqual([new SourceError('x', 401), new SourceError('x', 429), new TypeError('fetch failed')].map(closeFailure), ['refused', 'quota', 'unreachable']);
});

test('a task closed in Asana itself, or gone from the user\'s, waits for nothing more; one an agent works on stays with it', async () => {
  lineDone(db, line('1')!, 'Compared', null, 1020);
  assert.equal(line('1')!.closedAt, null);
  world.open[1] = false;
  await myTasks(vault, 1400);
  assert.equal(line('1')!.closedAt, 1400);
  world.open[2] = true;
  const kept = await myTasks(vault, 1800);
  assert.equal(kept.tasks.find((one) => one.id === '2')!.done, false);
  await handTask(vault, { ...task('2'), to: 'agent' }, 1801);
  await handTask(vault, { ...task('3'), to: 'user' }, 1801);
  delete world.open[2];
  delete world.open[3];
  await myTasks(vault, 2200);
  assert.deepEqual([line('2')!.state, getLine(db, line('3')!.id)!.state], ['running', 'done']);
});

test('a source that could not be read ends no line', async () => {
  handOutside(db, { ...task('5'), title: 'x', note: '', due: '', link: '', root: '' }, 'user', 2300);
  const found = { tasks: [], at: null, more: false, error: 'down' };
  await myTasks(vault, 2400, false, { asana: { read: async () => ({ ...found, state: 'error' as const }), setDone: async () => {} } });
  await myTasks(vault, 2400, false, { asana: { read: async () => ({ ...found, state: 'ok' as const, more: true }), setDone: async () => {} } });
  assert.equal(line('5')!.state, 'running');
});
