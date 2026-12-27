import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '@omac/base/db.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { prMerged } from './prMerged.ts';

const ROOT = '/w/shop';

function seeded(file = ':memory:') {
  const db = openDatabase(file);
  const pr = db.prepare('INSERT INTO prs (root, number, state, branch, fork, head, seen_at) VALUES (?, ?, ?, ?, ?, ?, 0)');
  pr.run(ROOT, 7, 'merged', '7-cart', 0, 'aaa');
  pr.run(ROOT, 8, 'merged', '8-fork', 1, 'bbb');
  pr.run(ROOT, 9, 'closed', '9-gone', 0, 'ccc');
  pr.run(ROOT, 10, 'merged', '10-nohead', 0, '');
  return db;
}

test('merged is GitHub\'s word in prs (#1844): the branch at its commit, never a fork\'s homonym nor a PR closed unmerged', () => {
  const db = seeded();
  assert.equal(prMerged(db, ROOT, { branch: '7-cart', head: 'aaa' }), true);
  assert.equal(prMerged(db, ROOT, { branch: '7-cart', head: 'zzz' }), false, 'merged at another commit: work added since');
  assert.equal(prMerged(db, ROOT, { branch: '7-cart', head: '-' }), true);
  assert.equal(prMerged(db, ROOT, { branch: '10-nohead', head: 'ddd' }), true);
  assert.equal(prMerged(db, ROOT, { branch: '8-fork', head: 'bbb' }), false);
  assert.equal(prMerged(db, ROOT, { branch: '9-gone' }), false);
  assert.equal(prMerged(db, '/w/other', { branch: '7-cart' }), false);
  assert.equal(prMerged(db, ROOT, { number: 7 }), true, 'a task gone: its PR by number');
  assert.equal(prMerged(db, ROOT, { number: 8 }), false);
  assert.equal(prMerged(db, ROOT, {}), false);
});

test('the bash asks the same rule (loop_do_merged): exit 0 merged, 1 not', () => {
  const file = path.join(tempDir('omac-merged-'), 'omac.db');
  seeded(file).close();
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prMerged.ts');
  const ask = (...args: string[]) => spawnSync(process.execPath, [script, file, ROOT, ...args]).status;
  assert.equal(ask('7-cart', 'aaa'), 0);
  assert.equal(ask('7-cart', 'zzz'), 1);
});
