import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate, openDatabase } from '@omac/base/db.ts';
import { LATER_SECONDS, dismiss, dismissals } from './proposals.ts';

const base = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

test('"later" hides a card for 30 days, then it is forgotten', () => {
  const db = base();
  dismiss(db, '/p#5', 'later', 'r1', 1000);
  assert.deepEqual(dismissals(db, 1000 + LATER_SECONDS - 1).map((one) => one.key), ['/p#5']);
  assert.deepEqual(dismissals(db, 1000 + LATER_SECONDS), []);
});

test('a refusal has no end and keeps the revision it was made on; deciding again replaces it', () => {
  const db = base();
  dismiss(db, '/p#5', 'refuse', 'r1', 1000);
  assert.deepEqual(dismissals(db, 1e12), [{ key: '/p#5', kind: 'refuse', revision: 'r1', until: 0 }]);
  dismiss(db, '/p#5', 'later', 'r2', 2000);
  assert.deepEqual(dismissals(db, 2001), [{ key: '/p#5', kind: 'later', revision: 'r2', until: 2000 + LATER_SECONDS }]);
});

test('what was decided survives a restart: the database read again', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-proposals-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'omac.db');
  const first = openDatabase(file);
  dismiss(first, '/p#5', 'refuse', 'r1', 10);
  dismiss(first, '/p#6', 'later', 'r1', 10);
  first.close();
  const second = openDatabase(file);
  t.after(() => second.close());
  assert.deepEqual(dismissals(second, 20).map((one) => one.key), ['/p#5', '/p#6']);
});

test('an unknown kind is refused', () => {
  assert.throws(() => dismiss(base(), '/p#5', 'never', '', 1), RangeError);
});
