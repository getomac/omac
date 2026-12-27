import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { domainText } from '@omac/base/store.ts';
import { openDatabase } from '@omac/base/db.ts';
import { parkTask, parkedDrafted, parkedOf, parkedRows } from './parked.ts';

test('a parked row keeps what park knew, its file follows omac.db, and a removed worktree forgets it', () => {
  const dir = tempDir('omac-parked-');
  const db = openDatabase(path.join(dir, 'omac.db'));
  parkTask({ db, dir }, { path: '/w/a', root: '/w', branch: '7-a', pr: '12' });
  parkedDrafted({ db, dir }, '/w/a');
  const since = parkedOf(db, '/w/a')!.since;
  parkTask({ db, dir }, { path: '/w/a', root: '/w', branch: '7-a', pr: '12' });
  parkTask({ db, dir }, { path: '/w/b', root: '/w', branch: '8-b', pr: '-' });
  assert.deepEqual(parkedOf(db, '/w/a'), { path: '/w/a', root: '/w', branch: '7-a', pr: '12', drafted: '1', since });
  assert.equal(domainText(dir, 'parked'), `/w/a\t/w\t7-a\t12\t1\t${since}\n/w/b\t/w\t8-b\t-\t0\t${parkedOf(db, '/w/b')!.since}\n`);
  db.close();
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(import.meta.dirname, 'parked.ts'), dir, 'forget', '/w/a']);
  const again = openDatabase(path.join(dir, 'omac.db'));
  assert.deepEqual(parkedRows(again).map((row) => row.path), ['/w/b']);
  assert.match(domainText(dir, 'parked'), /^\/w\/b\t/);
  again.close();
});
