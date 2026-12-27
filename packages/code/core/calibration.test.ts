import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { agreementOf, calibrationExamples, qaStats, recordOutcome } from './calibration.ts';
import { migrate } from '@omac/base/db.ts';

function database() {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
}

const verdictOf = (route: string, criterion: string) => JSON.stringify({
  number: 7, verdict: route === 'pass' ? 'fixed' : 'not fixed', confidence: 'high',
  criteria: [{ criterion, status: route === 'pass' ? 'ok' : 'ko', proof: 'seen' }], proofs: [], question: '', summary: `${route} summary`,
});

function verdict(db: DatabaseSync, root: string, worktree: string, number: number, route: string, ts: number, criterion = 'the button saves') {
  db.prepare('INSERT INTO qa_verdicts (root, number, path, head, verdict, route, reason, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(root, number, worktree, 'abc', verdictOf(route, criterion), route, 'why', ts);
}

test('each verdict and decision is classified', () => {
  assert.equal(agreementOf('pass', 'merged', 'user'), 'agreed');
  assert.equal(agreementOf('pass', 'approved', 'user'), 'agreed');
  assert.equal(agreementOf('pass', 'sent_back', 'user'), 'overruled_pass');
  assert.equal(agreementOf('back', 'sent_back', 'user'), 'agreed');
  assert.equal(agreementOf('back', 'approved', 'user'), 'overruled_back');
  assert.equal(agreementOf('back', 'merged', 'user'), 'overruled_back');
  assert.equal(agreementOf('unclear', 'approved', 'user'), 'resolved');
  assert.equal(agreementOf('ignore', 'sent_back', 'user'), 'resolved');
  assert.equal(agreementOf('pass', 'merged', 'loop'), 'uncounted');
  assert.equal(agreementOf('back', 'sent_back', 'loop'), 'uncounted');
});

test('an outcome goes on the last verdict of the worktree, the first decision kept', () => {
  const db = database();
  assert.equal(recordOutcome(db, '/w/a', 'merged', 'user', '', 10), false);
  verdict(db, '/p', '/w/a', 7, 'back', 1);
  verdict(db, '/p', '/w/a', 7, 'pass', 2);
  assert.equal(recordOutcome(db, '/w/a', 'sent_back', 'user', '  the  modal\n still opens  ', 10), true);
  assert.equal(recordOutcome(db, '/w/a', 'merged', 'user', '', 11), false);
  const rows = db.prepare('SELECT v.route, o.outcome, o.note FROM qa_outcomes o JOIN qa_verdicts v ON v.id = o.verdict_id').all().map((row: any) => ({ ...row }));
  assert.deepEqual(rows, [{ route: 'pass', outcome: 'sent_back', note: 'the modal still opens' }]);
});

test('the stats count only what the user decided, on the project and the window asked', () => {
  const db = database();
  const day = 86400;
  const now = 100 * day;
  const cases: [string, string, string, 'approved' | 'sent_back' | 'merged', 'user' | 'loop', number][] = [
    ['/p', '/w/1', 'pass', 'merged', 'user', now - day],
    ['/p', '/w/2', 'pass', 'sent_back', 'user', now - day],
    ['/p', '/w/3', 'back', 'approved', 'user', now - day],
    ['/p', '/w/4', 'back', 'sent_back', 'user', now - day],
    ['/p', '/w/5', 'unclear', 'approved', 'user', now - day],
    ['/p', '/w/6', 'pass', 'merged', 'loop', now - day],
    ['/p', '/w/7', 'pass', 'sent_back', 'user', now - 40 * day],
    ['/other', '/w/8', 'pass', 'sent_back', 'user', now - day],
  ];
  cases.forEach(([root, worktree, route, outcome, by, ts], i) => {
    verdict(db, root, worktree, i + 1, route, ts - 1);
    recordOutcome(db, worktree, outcome, by, '', ts);
  });
  const stats = qaStats(db, '/p', now);
  assert.deepEqual({ ...stats, overruled: stats.overruled.map((one) => one.number) },
    { days: 30, agreed: 2, overruled_pass: 1, overruled_back: 1, resolved: 1, rate: 0.5, overruled: [3, 2] });
  assert.equal(qaStats(db, '/nothing', now).rate, null);
});

test('the prompt gets the latest overruled verdicts of the project only, none at 0', () => {
  const db = database();
  verdict(db, '/p', '/w/a', 11, 'pass', 1, 'the list filters');
  recordOutcome(db, '/w/a', 'sent_back', 'user', 'the filter resets on reload', 2);
  verdict(db, '/p', '/w/b', 12, 'back', 3, 'the badge is red');
  recordOutcome(db, '/w/b', 'approved', 'user', '', 4);
  verdict(db, '/p', '/w/c', 13, 'pass', 5);
  recordOutcome(db, '/w/c', 'merged', 'user', '', 6);
  verdict(db, '/other', '/w/d', 14, 'pass', 7, 'elsewhere');
  recordOutcome(db, '/w/d', 'sent_back', 'user', 'other project', 8);
  const text = calibrationExamples(db, '/p', 3);
  assert.equal(text.split('\n').length, 3);
  assert.match(text, /^Your past verdicts the user overruled/);
  assert.match(text.split('\n')[1], /^- #12: you said not fixed on the badge is red \(ko\)\. The user approved it\.$/);
  assert.match(text.split('\n')[2], /^- #11: you said fixed on the list filters \(ok\)\. The user sent it back to its agent: "the filter resets on reload"$/);
  assert.doesNotMatch(text, /other project|elsewhere/);
  assert.equal(calibrationExamples(db, '/p', 1).split('\n').length, 2);
  assert.equal(calibrationExamples(db, '/p', 0), '');
  assert.equal(calibrationExamples(db, '/nothing', 3), '');
});

test('the command records an outcome and prints the examples and the stats', () => {
  const dir = tempDir('omac-calibration-');
  const run = (...args: string[]) => spawnSync(process.execPath, [path.join(import.meta.dirname, 'calibration.ts'), dir, ...args], { encoding: 'utf8' });
  assert.equal(run('outcome', '/w/a', 'merged', 'user').status, 0);
  const db = new DatabaseSync(path.join(dir, 'omac.db'));
  verdict(db, '/p', '/w/a', 7, 'pass', 1);
  db.close();
  assert.equal(run('outcome', '/w/a', 'sent_back', 'user', 'still broken').status, 0);
  assert.equal(run('outcome', '/w/a', 'kept', 'user').status, 2);
  assert.match(run('examples', '/p', '3').stdout, /"still broken"/);
  assert.equal(run('examples', '/p', '0').stdout, '');
  assert.equal(JSON.parse(run('stats', '/p').stdout).overruled_pass, 1);
});
