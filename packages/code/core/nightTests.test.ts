import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import type { PrimAnswer } from '@omac/base/prim.ts';
import { decideNight, issueBody, nightOf, nightPass, nightSetting, nightView, parseFailures } from './nightTests.ts';

const ROOT = '/srv/omac';
const texts = { title: (date: string) => `Repair the tests of ${date}`, intro: (night: string, failed: number) => `${night}: ${failed} failed` };

function fixture(t: { after: (fn: () => void) => void }, refuse = false) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-night-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const calls: string[][] = [];
  let issue = 41;
  const run = async (args: string[]): Promise<PrimAnswer> => {
    calls.push(args);
    if (args[0] === 'start') return { outcome: 'done', result: {}, error: '' };
    if (refuse) return { outcome: 'failed', result: {}, error: 'GitHub did not create the issue' };
    return { outcome: 'done', result: { number: args[4] ? Number(args[4]) : ++issue, created: !args[4] }, error: '' };
  };
  const ends = (night: string, code: number, log: string) => {
    fs.mkdirSync(path.join(state, 'night-tests'), { recursive: true });
    fs.writeFileSync(path.join(state, 'night-tests', `${night}.log`), log);
    fs.writeFileSync(path.join(state, 'night-tests', `${night}.code`), `${code}\n`);
  };
  const pass = (now: Date) => nightPass({ db, state, root: ROOT, config: 'OMAC_NIGHT_TESTS=04:00\n', now, run, texts });
  return { db, calls, ends, pass };
}

const RED_LOG = 'ok   loop/a.txt\n--- expected\n+++ actual\n-merged\n+ready\nFAIL loop/b.txt\nok   qa/c.txt\nFAIL locals: x is not local\n2 passed, 2 failed\n';

test('the setting: HH:MM as config.sh sets it last, anything else off', () => {
  assert.equal(nightSetting('OMAC_NIGHT_TESTS=4:00\n'), '04:00');
  assert.equal(nightSetting('export OMAC_NIGHT_TESTS="23:30"  # late\n'), '23:30');
  assert.equal(nightSetting('OMAC_NIGHT_TESTS=04:00\n# OMAC_NIGHT_TESTS=05:00\nOMAC_NIGHT_TESTS=\n'), '');
  assert.equal(nightSetting('OMAC_NIGHT_TESTS=25:00\n'), '');
  assert.equal(nightSetting(''), '');
});

test('the night opens at its hour for three hours, past midnight too; never with the setting off', () => {
  assert.equal(nightOf(new Date(2026, 11, 1, 3, 59), '04:00'), null);
  assert.equal(nightOf(new Date(2026, 11, 1, 4, 0), '04:00'), '2026-12-01');
  assert.equal(nightOf(new Date(2026, 11, 1, 6, 59), '04:00'), '2026-12-01');
  assert.equal(nightOf(new Date(2026, 11, 1, 7, 0), '04:00'), null);
  assert.equal(nightOf(new Date(2026, 11, 2, 1, 0), '23:30'), '2026-12-01');
  assert.equal(nightOf(new Date(2026, 11, 1, 4, 0), ''), null);
});

test('a running night ends with its code, or is lost after hours without one', () => {
  const running = { night: '2026-12-01', root: ROOT, started: new Date(2026, 11, 1, 4).getTime() / 1000, ended: null, code: null, failed: 0, issue: null, tries: 0, error: '' };
  const at = (hours: number) => new Date(2026, 11, 1, hours);
  assert.equal(decideNight({ at: '04:00', now: at(5), last: running, code: undefined, previousIssue: null }), null);
  assert.deepEqual(decideNight({ at: '04:00', now: at(5), last: running, code: 1, previousIssue: null }), { op: 'end', night: '2026-12-01', code: 1 });
  assert.deepEqual(decideNight({ at: '04:00', now: at(13), last: running, code: undefined, previousIssue: null }), { op: 'end', night: '2026-12-01', code: null });
  const lost = { ...running, ended: 1, code: null };
  assert.equal(decideNight({ at: '04:00', now: at(14), last: lost, code: undefined, previousIssue: null }), null, 'a lost night opens no repair task');
  const noCopy = { ...running, ended: 1, code: 125 };
  assert.equal(decideNight({ at: '04:00', now: at(14), last: noCopy, code: undefined, previousIssue: null }), null, 'nor a night with no copy of main');
});

test('the night starts once, not twice; a green night opens nothing', async (t) => {
  const { db, calls, ends, pass } = fixture(t);
  await pass(new Date(2026, 11, 1, 3, 59));
  assert.deepEqual(calls, []);
  await pass(new Date(2026, 11, 1, 4, 0));
  await pass(new Date(2026, 11, 1, 4, 5));
  assert.deepEqual(calls, [['start', ROOT, '2026-12-01']]);
  ends('2026-12-01', 0, '120 passed, 0 failed\n');
  await pass(new Date(2026, 11, 1, 5, 0));
  await pass(new Date(2026, 11, 1, 6, 0));
  assert.deepEqual(calls.length, 1);
  assert.deepEqual(nightView(db, ROOT), { night: '2026-12-01', running: false, green: true, code: 0, failed: 0, issue: null, url: '', error: '' });
});

test('a red night opens the repair issue once, the next red night rewrites it', async (t) => {
  const { db, calls, ends, pass } = fixture(t);
  db.prepare('INSERT INTO repos (root, slug, label, repo) VALUES (?, ?, ?, ?)').run(ROOT, 'omac', 'omac', 'o/omac');
  await pass(new Date(2026, 11, 1, 4, 0));
  ends('2026-12-01', 1, RED_LOG);
  await pass(new Date(2026, 11, 1, 5, 0));
  await pass(new Date(2026, 11, 1, 5, 5));
  const reports = () => calls.filter((call) => call[0] === 'report');
  assert.equal(reports().length, 1);
  assert.deepEqual([reports()[0][2], reports()[0][4]], ['Repair the tests of 01/12', '']);
  assert.deepEqual(nightView(db, ROOT), { night: '2026-12-01', running: false, green: false, code: 1, failed: 2, issue: 42, url: 'https://github.com/o/omac/issues/42', error: '' });
  await pass(new Date(2026, 11, 2, 4, 0));
  ends('2026-12-02', 1, RED_LOG);
  await pass(new Date(2026, 11, 2, 5, 0));
  assert.equal(reports().length, 2);
  assert.deepEqual([reports()[1][2], reports()[1][4]], ['Repair the tests of 02/12', '42']);
  assert.equal(nightView(db, ROOT)?.issue, 42);
});

test('a report GitHub refused is tried again, three times at most', async (t) => {
  const { db, calls, ends, pass } = fixture(t, true);
  await pass(new Date(2026, 11, 1, 4, 0));
  ends('2026-12-01', 1, RED_LOG);
  for (let minute = 0; minute < 5; minute++) await pass(new Date(2026, 11, 1, 5, minute));
  assert.equal(calls.filter((call) => call[0] === 'report').length, 3);
  assert.equal(nightView(db, ROOT)?.error, 'GitHub did not create the issue');
});

test('the failures and their output, as tests/run.sh prints them, make the issue', () => {
  const failures = parseFailures(RED_LOG);
  assert.deepEqual(failures.map((failure) => failure.name), ['loop/b.txt', 'locals']);
  assert.equal(failures[0].output, '--- expected\n+++ actual\n-merged\n+ready\nFAIL loop/b.txt');
  const body = issueBody('Red', failures, RED_LOG);
  assert.match(body, /^Red\n\n### loop\/b\.txt\n\n```text\n--- expected/);
  assert.match(issueBody('Red', [], 'npm ERR! no lockfile\n'), /```text\nnpm ERR! no lockfile\n```/);
});

// The night runs node --test and tests/serve_test.py after tests/run.sh (#1847): each failure they print is one of the issue.
const NODE_AND_SERVE_LOG = [
  '486 passed, 0 failed',
  '== node --test',
  '✔ a test that passes (1ms)',
  'ℹ fail 2',
  '✖ failing tests:',
  '',
  'test at packages/code/core/mcp.test.ts:88:1',
  '✖ each description stays within 700 characters (17.7ms)',
  '  AssertionError [ERR_ASSERTION]: orchestrator propose: 1128',
  '',
  'test at /srv/night/checkout/packages/code/web/src/projectFeedback.test.ts:36:1',
  '✖ no action is silent (2ms)',
  '  AssertionError: silent on success',
  '== python3 tests/serve_test.py',
  '..F.E',
  '======================================================================',
  "FAIL: test_verb_worker_lost (__main__.ContractTest.test_verb_worker_lost) (verb='worker-lost')",
  '----------------------------------------------------------------------',
  'Traceback (most recent call last):',
  'AssertionError: 1 != 2',
  '',
  '======================================================================',
  'ERROR: test_tailnet (__main__.TailnetTest.test_tailnet)',
  '----------------------------------------------------------------------',
  'KeyError: OMAC_WORKERS',
  '',
  '----------------------------------------------------------------------',
  'Ran 246 tests in 309.054s',
  '',
  'FAILED (failures=1, errors=1)',
].join('\n');

test('the failures node --test and serve_test.py print make the issue too, each with its own output', () => {
  const failures = parseFailures(NODE_AND_SERVE_LOG);
  assert.deepEqual(failures.map((failure) => failure.name), [
    'packages/code/core/mcp.test.ts:88', 'packages/code/web/src/projectFeedback.test.ts:36',
    'serve_test.py:ContractTest.test_verb_worker_lost', 'serve_test.py:TailnetTest.test_tailnet',
  ]);
  assert.equal(failures[0].output, 'test at packages/code/core/mcp.test.ts:88:1\n✖ each description stays within 700 characters (17.7ms)\n  AssertionError [ERR_ASSERTION]: orchestrator propose: 1128');
  assert.equal(failures[2].output, "FAIL: test_verb_worker_lost (__main__.ContractTest.test_verb_worker_lost) (verb='worker-lost')\n" +
    '----------------------------------------------------------------------\nTraceback (most recent call last):\nAssertionError: 1 != 2');
  assert.equal(failures[3].output, 'ERROR: test_tailnet (__main__.TailnetTest.test_tailnet)\n----------------------------------------------------------------------\nKeyError: OMAC_WORKERS');
});
