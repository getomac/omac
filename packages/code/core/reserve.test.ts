import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { BUSY_EXIT, heldOf, release, reserve, resourcesOf } from './reserve.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const run = promisify(execFile);
const task = { path: '/w/shop/12-fix', root: '/p/shop', pr: '12', issue: '12' };

test('a merge and a feedback on the same task cannot both run; clean and push meet on the worktree', () => {
  const db = openDatabase(':memory:');
  assert.deepEqual(resourcesOf(task), ['wt:/w/shop/12-fix', 'pr:/p/shop#12', 'task:/p/shop#12']);
  assert.deepEqual(reserve(db, resourcesOf(task), 'job-merge', 'merge', 100, 600), { ok: true });
  const feedback = reserve(db, ['wt:/w/shop/12-fix'], 'job-feedback', 'feedback', 101, 600);
  assert.equal(feedback.ok, false);
  assert.equal(!feedback.ok && feedback.by.verb, 'merge');
  assert.equal(release(db, 'job-merge', 102), 3);
  assert.deepEqual(reserve(db, ['wt:/w/shop/12-fix'], 'job-clean', 'clean', 103, 600), { ok: true });
  const push = reserve(db, ['wt:/w/shop/12-fix', 'pr:/p/shop#12'], 'job-push', 'push', 104, 600);
  assert.equal(push.ok, false);
  assert.equal(heldOf(db).some((row) => row.resource === 'pr:/p/shop#12'), false, 'a refused take holds nothing');
  assert.deepEqual(reserve(db, ['wt:/w/shop/12-fix'], 'job-clean', 'clean', 105, 600), { ok: true }, 'the holder takes again what it holds');
});

test('a reservation is void when its time is up or its holder is gone', () => {
  const db = openDatabase(':memory:');
  assert.deepEqual(reserve(db, ['wt:/w/a'], 'one', 'push', 100, 10), { ok: true });
  assert.deepEqual(reserve(db, ['wt:/w/a'], 'two', 'merge', 111, 600), { ok: true });
  const gone = spawnSync(process.execPath, ['-e', '0']).pid!;
  assert.deepEqual(reserve(db, ['wt:/w/b'], 'dead', 'push', 120, 600, gone), { ok: true });
  assert.deepEqual(reserve(db, ['wt:/w/b'], 'alive', 'merge', 121, 600), { ok: true });
  assert.deepEqual(heldOf(db).map((row) => row.holder).sort(), ['alive', 'two']);
});

test('two processes asking at once for the same worktree: one takes it, the other is told who has it', async () => {
  const dir = tempDir('omac-reserve-');
  openDatabase(path.join(dir, 'omac.db')).close();
  const take = (holder: string, verb: string, ...resources: string[]) =>
    run(process.execPath, [path.join(import.meta.dirname, 'reserve.ts'), 'take', dir, holder, verb, '600', String(process.pid), ...resources]).then(() => 0, (error) => (error as { code: number }).code);
  const codes = await Promise.all([
    take('merge-1', 'merge', 'pr:/p/shop#12', 'wt:/w/shop/12-fix'),
    take('feedback-1', 'feedback', 'wt:/w/shop/12-fix'),
  ]);
  assert.deepEqual([...codes].sort(), [0, BUSY_EXIT]);
  const db = openDatabase(path.join(dir, 'omac.db'));
  const trace = db.prepare("SELECT reason FROM transitions WHERE domain = 'reservation' ORDER BY id").all() as { reason: string }[];
  db.close();
  assert.equal(trace.length, 2);
  assert.ok(trace.some((row) => row.reason.startsWith('refused')));
  assert.ok(fs.existsSync(path.join(dir, 'omac.db')));
});
