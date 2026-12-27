import { tempDir } from './tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { actionBegan, actionEnded, newActionId, once } from './timings.ts';

test('an action is kept with its start, its end and its code, then exported for omac journal', () => {
  const db = openDatabase(':memory:');
  const dir = tempDir('omac-timings-');
  const id = newActionId();
  assert.match(id, /^[0-9a-f]{12}$/);
  actionBegan(db, id, 'merge', '/work/shop#12', 100);
  actionBegan(db, 'other', 'ship', '/work/shop/worktrees/a\tb', 101);
  actionEnded(db, dir, id, 0, 104.25);
  assert.equal(fs.readFileSync(path.join(dir, 'actions.tsv'), 'utf-8'), `100.000\t104.250\t${id}\tmerge\t/work/shop#12\t0\n`);
  actionEnded(db, dir, 'other', 1, 110);
  assert.equal(fs.readFileSync(path.join(dir, 'actions.tsv'), 'utf-8').split('\n')[1], '101.000\t110.000\tother\tship\t/work/shop/worktrees/a b\t1');
});

test('omac.db keeps the actions of 30 days, actions.tsv only the latest 500', () => {
  const db = openDatabase(':memory:');
  const dir = tempDir('omac-timings-');
  const day = 86400;
  const now = 100 * day;
  actionBegan(db, 'old', 'push', '/w', now - 31 * day);
  for (let i = 0; i < 505; i++) actionBegan(db, `a${i}`, 'push', '/w', now - 100 + i);
  for (let i = 0; i < 505; i++) actionEnded(db, dir, `a${i}`, 0, now + i);
  assert.equal((db.prepare('SELECT count(*) AS n FROM actions').get() as { n: number }).n, 505);
  assert.equal(db.prepare("SELECT id FROM actions WHERE id = 'old'").get(), undefined);
  const lines = fs.readFileSync(path.join(dir, 'actions.tsv'), 'utf-8').trim().split('\n');
  assert.equal(lines.length, 500);
  assert.equal(lines[0].split('\t')[2], 'a5');
});

test('the same key runs the action once: a second ask waits for the first, a later one gets its answer', async () => {
  const db = openDatabase(':memory:');
  let runs = 0;
  const work = async () => {
    runs += 1;
    await new Promise((resolve) => setImmediate(resolve));
    return { ok: true, output: `run ${runs}` };
  };
  const [first, second] = await Promise.all([once(db, 'key-0001', 100, work), once(db, 'key-0001', 100, work)]);
  assert.deepEqual([first, second, runs], [{ ok: true, output: 'run 1' }, { ok: true, output: 'run 1' }, 1]);
  assert.deepEqual(await once(db, 'key-0001', 200, work), { ok: true, output: 'run 1' });
  assert.deepEqual(await once(db, 'key-0002', 200, work), { ok: true, output: 'run 2' });
  assert.deepEqual(await once(db, 'key-0001', 100 + 86401, work), { ok: true, output: 'run 3' });
});

test('a refused action is not kept: asked again with its key, it is checked again', async () => {
  const db = openDatabase(':memory:');
  await assert.rejects(once(db, 'key-0003', 100, async () => { throw new Error('busy'); }));
  assert.deepEqual(await once(db, 'key-0003', 100, async () => ({ ok: true })), { ok: true });
});

test('a journal that cannot be written (#1844) never makes a done action run again: its answer is kept, the failure said apart', async (t) => {
  const db = openDatabase(':memory:');
  const dir = tempDir('omac-timings-');
  fs.mkdirSync(path.join(dir, 'actions.tsv'));
  const said: string[] = [];
  t.mock.method(console, 'error', (text: string) => void said.push(text));
  let runs = 0;
  const merge = async () => {
    runs += 1;
    actionBegan(db, `merge-${runs}`, 'merge', '/work/shop#12', 100);
    actionEnded(db, dir, `merge-${runs}`, 0, 104);
    return { ok: true, output: 'merged' };
  };
  assert.deepEqual(await once(db, 'key-0004', 100, merge), { ok: true, output: 'merged' });
  assert.deepEqual(await once(db, 'key-0004', 110, merge), { ok: true, output: 'merged' });
  assert.equal(runs, 1);
  assert.equal((db.prepare("SELECT code FROM actions WHERE id = 'merge-1'").get() as { code: number }).code, 0);
  assert.match(said.join('\n'), /actions\.tsv could not be written/);
});
