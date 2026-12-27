import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { boundOutput, KEPT_ROWS, KEPT_SECONDS, listCommands, pruneCommands, recordCommand, summarizeCommands } from './commands.ts';

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

test('a successful and a failed command are two rows with their exit codes', () => {
  const db = memory();
  recordCommand(db, { path: '/w/1', command: 'npm test', exitCode: 0, durationMs: 1200, output: 'ok' }, 100);
  recordCommand(db, { path: '/w/1', command: 'false', exitCode: 1 }, 101);
  recordCommand(db, { path: '/w/2', command: 'ls', exitCode: 0 }, 102);
  assert.deepEqual(listCommands(db, '/w/1').map((one) => [one.command, one.exitCode, one.failed]).reverse(), [['npm test', 0, false], ['false', 1, true]]);
  assert.deepEqual(listCommands(db, '/w/1', { failed: true }).map((one) => one.command), ['false']);
});

test('an interrupted command is a failure without exit code', () => {
  const db = memory();
  recordCommand(db, { path: '/w/1', command: 'sleep 99', exitCode: null, failed: true }, 100);
  assert.deepEqual([listCommands(db, '/w/1')[0].exitCode, listCommands(db, '/w/1')[0].failed], [null, true]);
});

test('the output is bounded to its start and its end', () => {
  const big = `START${'x'.repeat(50000)}END`;
  const bounded = boundOutput(big, 100);
  assert.ok(bounded.text.length < 160);
  assert.ok(bounded.text.startsWith('START') && bounded.text.endsWith('END'));
  assert.equal(bounded.cut, big.length - 100);
  const db = memory();
  recordCommand(db, { path: '/w/1', command: 'big', exitCode: 0, output: big }, 100, 100);
  assert.ok(listCommands(db, '/w/1')[0].output.length < 160);
});

test('only the last rows are kept, and nothing older than 30 days', () => {
  const db = memory();
  for (let i = 0; i < KEPT_ROWS + 5; i += 1) recordCommand(db, { path: '/w/1', command: `c${i}`, exitCode: 0 }, 1000 + i);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM task_commands').get() as { n: number }).n, KEPT_ROWS);
  recordCommand(db, { path: '/w/1', command: 'late', exitCode: 0 }, 1000 + 31 * 86400);
  assert.deepEqual(listCommands(db, '/w/1').map((one) => one.command), ['late']);
});

test('the summary names the tests run and the failures', () => {
  const db = memory();
  assert.match(summarizeCommands(db, '/w/1'), /no command recorded/);
  recordCommand(db, { path: '/w/1', command: 'git status', exitCode: 0 }, 100);
  assert.match(summarizeCommands(db, '/w/1'), /none run/);
  recordCommand(db, { path: '/w/1', command: 'npm test', exitCode: 1, output: 'FAIL a.test.ts' }, 101);
  const summary = summarizeCommands(db, '/w/1');
  assert.match(summary, /2 commands run, 1 failed/);
  assert.match(summary, /npm test → FAILED \(exit 1\): FAIL a\.test\.ts/);
});

test('the daily purge removes every command older than the kept time, of a task that runs no more too', () => {
  const db = memory();
  const at = 10 * KEPT_SECONDS;
  recordCommand(db, { path: '/w/ended', command: 'old', exitCode: 0 }, at - KEPT_SECONDS - 10);
  recordCommand(db, { path: '/w/other', command: 'old too', exitCode: 0 }, at - KEPT_SECONDS - 5);
  recordCommand(db, { path: '/w/other', command: 'recent', exitCode: 0 }, at - 60);
  assert.equal(pruneCommands(db, at), 2);
  assert.deepEqual([listCommands(db, '/w/ended').length, listCommands(db, '/w/other').map((one) => one.command)], [0, ['recent']]);
});
