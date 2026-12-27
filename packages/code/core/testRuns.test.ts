import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { latestTest, testFailed, testFinished, testStarted } from './testRuns.ts';

function fixture(t: { after: (fn: () => void) => void }) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-test-runs-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return { state, db };
}

const write = (state: string, id: string, text: string) => {
  fs.mkdirSync(path.join(state, 'tests', id), { recursive: true });
  fs.writeFileSync(path.join(state, 'tests', id, 'output'), text);
};

test('a run is a fact of the task: its command, code, duration and the commit tested, stale once HEAD moved', (t) => {
  const { state, db } = fixture(t);
  assert.equal(latestTest(db, state, '/w/shop', 'abc1234'), null);
  testStarted(db, 'run1', '/w/shop');
  write(state, 'run1', 'ok\x1b[0m\n');
  testFinished(db, 'run1', { command: 'pnpm test', sha: 'abc1234def', code: 0, seconds: 3 });
  const run = latestTest(db, state, '/w/shop', 'abc1234');
  assert.deepEqual([run?.command, run?.code, run?.seconds, run?.passed, run?.stale, run?.output], ['pnpm test', 0, 3, true, false, 'ok\n']);
  assert.equal(latestTest(db, state, '/w/shop', '9999999')?.stale, true);
  assert.equal(latestTest(db, state, '/w/other', 'abc1234'), null);
});

test('the last run is the one shown; a failure, a timeout and a lost run say so', (t) => {
  const { state, db } = fixture(t);
  testStarted(db, 'run1', '/w/shop');
  testFinished(db, 'run1', { command: 'make test', sha: 'abc', code: 124, seconds: 300 });
  const timed = latestTest(db, state, '/w/shop', 'abc');
  assert.deepEqual([timed?.timedOut, timed?.passed], [true, false]);
  db.prepare('UPDATE test_runs SET started = started - 100').run();
  testStarted(db, 'run2', '/w/shop');
  testFailed(db, 'run2', 'no test command: save one');
  assert.equal(latestTest(db, state, '/w/shop', 'abc')?.error, 'no test command: save one');
  testStarted(db, 'run3', '/w/shop');
  const lost = latestTest(db, state, '/w/shop', 'abc');
  assert.deepEqual([lost?.id, lost?.running, lost?.error], ['run3', false, 'The run was interrupted before it ended']);
});
