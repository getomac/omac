import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { addTokenCredential } from './credentials.ts';
import { AGAIN_SECONDS, FAILED_SECONDS, READ_SECONDS, asanaTasksReader } from './asanaTasks.ts';

const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-asana-tasks-'));
after(() => fs.rmSync(STATE, { recursive: true, force: true }));

// An Asana whose tasks are OPEN's, by key; FAILS: the status it answers each key; HOLD: what a read waits for once its answer is taken.
function asana(open: Record<string, Record<string, boolean>>) {
  const world = { open, fails: {} as Record<string, number>, reads: 0, writes: [] as string[], hold: null as Promise<void> | null, silent: false };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetcher = (async (given: string, init: RequestInit = {}) => {
    const url = new URL(given);
    const key = String((init.headers as Record<string, string>).Authorization).replace('Bearer ', '');
    if (world.fails[key]) return json(world.fails[key], { errors: [{ message: 'refused' }] });
    if (url.pathname.endsWith('/users/me')) return json(200, { data: { gid: 'me', workspaces: [{ gid: 'w' }] } });
    if (init.method === 'PUT') {
      const gid = url.pathname.split('/').pop()!;
      if (!(gid in open[key])) return json(404, { errors: [{ message: 'unknown' }] });
      const done = JSON.parse(String(init.body)).data.completed as boolean;
      world.writes.push(`${key}:${gid}:${done}`);
      open[key][gid] = !done;
      if (world.silent) throw new TypeError('fetch failed');
      return json(200, { data: { completed: done } });
    }
    world.reads += 1;
    const answer = json(200, { data: Object.entries(open[key]).map(([gid, isOpen]) => ({ gid, name: `t${gid}`, completed: !isOpen })) });
    await world.hold;
    return answer;
  }) as unknown as typeof fetch;
  return { world, fetcher };
}

const vaultWith = (fetcher: typeof fetch, keys: [string, string][]) => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  for (const [root, token] of keys) addTokenCredential({ db, stateDir: STATE }, { name: token, type: 'asana', root, token });
  return { db, stateDir: STATE, fetcher };
};
const said = (read: { tasks: { gid: string; done: boolean }[] }) => read.tasks.map((task) => `${task.gid}${task.done ? ' done' : ''}`).sort();

test('no key: absent; a failure keeps the last read and its hour, and is asked again only later', async () => {
  const { world, fetcher } = asana({ common: { 1: true } });
  assert.equal((await asanaTasksReader().read(vaultWith(fetcher, []), 0)).state, 'absent');
  const reader = asanaTasksReader();
  const vault = vaultWith(fetcher, [['', 'common']]);
  await reader.read(vault, 1000);
  await reader.read(vault, 1000 + READ_SECONDS - 1);
  assert.equal(world.reads, 1);
  world.fails.common = 401;
  const at = 1000 + READ_SECONDS;
  const failed = await reader.read(vault, at);
  assert.deepEqual([failed.state, failed.cause, failed.at, said(failed)], ['error', 'refused', 1000, ['1']]);
  delete world.fails.common;
  assert.equal((await reader.read(vault, at + AGAIN_SECONDS - 1, true)).state, 'error');
  assert.equal((await reader.read(vault, at + AGAIN_SECONDS, true)).state, 'ok');
  world.fails.common = 503;
  const never = asanaTasksReader();
  assert.deepEqual([(await never.read(vault, 0)).at, (await never.read(vault, FAILED_SECONDS - 1)).cause], [null, 'unreachable']);
});

test('two keys: a task both see shows once, one key failing hides nothing of the other', async () => {
  const { world, fetcher } = asana({ common: { 1: true, 2: true }, own: { 2: true, 3: true } });
  const reader = asanaTasksReader();
  const vault = vaultWith(fetcher, [['', 'common'], ['/w/acme', 'own']]);
  assert.deepEqual(said(await reader.read(vault, 0)), ['1', '2', '3']);
  world.fails.own = 429;
  const read = await reader.read(vault, READ_SECONDS);
  assert.deepEqual([read.state, read.cause, read.at, said(read)], ['error', 'quota', 0, ['1', '2', '3']]);
  delete world.fails.own;
  await reader.setDone(vault, '3', true, () => READ_SECONDS);
  assert.deepEqual(world.writes, ['own:3:true'], 'with the key that sees it');
});

test('a read begun before a task was closed does not open it again', async () => {
  const { world, fetcher } = asana({ common: { 1: true } });
  const reader = asanaTasksReader();
  const vault = vaultWith(fetcher, [['', 'common']]);
  let release = () => {};
  world.hold = new Promise((resolve) => { release = resolve; });
  const reading = reader.read(vault, 1000);
  while (!world.reads) await new Promise(setImmediate);
  await reader.setDone(vault, '1', true, () => 1001);
  release();
  assert.deepEqual(said(await reading), ['1 done']);
  world.open.common[1] = true;
  assert.deepEqual(said(await reader.read(vault, 1000 + READ_SECONDS)), ['1'], 'open again there since');
});

test('two clicks of one task go in their order; one without an answer is asked at the next read', async () => {
  const { world, fetcher } = asana({ common: { 1: true } });
  const reader = asanaTasksReader();
  const vault = vaultWith(fetcher, [['', 'common']]);
  await reader.read(vault, 0);
  await Promise.all([reader.setDone(vault, '1', true, () => 1), reader.setDone(vault, '1', false, () => 2)]);
  assert.deepEqual([world.writes, said(await reader.read(vault, 3))], [['common:1:true', 'common:1:false'], ['1']]);
  world.silent = true;
  await assert.rejects(reader.setDone(vault, '1', true, () => 100));
  assert.deepEqual(said(await reader.read(vault, 101)), ['1 done'], 'Asana had done it');
  world.fails.common = 500;
  await assert.rejects(reader.setDone(vault, '1', false, () => 200), { status: 500 });
  world.fails = {};
  await assert.rejects(reader.setDone(vault, '9', true, () => 300), { status: 404 });
});

test('Asana slow to answer: the last read is given, the next finds the new one', async () => {
  const { world, fetcher } = asana({ common: { 1: true } });
  const reader = asanaTasksReader(0);
  const vault = vaultWith(fetcher, [['', 'common']]);
  let release = () => {};
  world.hold = new Promise((resolve) => { release = resolve; });
  const slow = await reader.read(vault, 1000);
  assert.deepEqual([slow.state, slow.cause, slow.at, slow.tasks], ['error', 'unreachable', null, []]);
  release();
  let read = slow;
  while (read.state === 'error') read = await reader.read(vault, 1001);
  assert.deepEqual([said(read), world.reads], [['1'], 1]);
});
