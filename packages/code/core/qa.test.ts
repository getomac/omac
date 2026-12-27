import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { put } from '@omac/base/put.ts';
import { recordAnswer, writeContract } from './contract.ts';
import { execFileSync } from 'node:child_process';
import { decideQa, fingerprintOf, recordIgnore, recordVerdict, startRun } from './qa.ts';

const proofOk = { criterion: 'the button saves', status: 'ok', proof: 'saved, 200' };
const proofKo = { criterion: 'the button saves', status: 'ko', proof: 'clicked, nothing saved' };
const base = { number: 7, verdict: 'fixed', confidence: 'high', criteria: [proofOk], proofs: [], question: '', summary: 'ok' };
const route = (changes: object, number = 7) => decideQa({ ...base, ...changes }, number).route;

test('each row of the decision table', () => {
  assert.equal(decideQa(undefined, 7).route, 'ignore');
  assert.equal(decideQa('garbage', 7).route, 'ignore');
  assert.equal(decideQa({ ...base, confidence: 'certain' }, 7).route, 'ignore');
  assert.equal(route({}, 8), 'ignore');
  assert.equal(route({ criteria: [] }), 'unclear');
  assert.equal(route({ verdict: 'unclear' }), 'unclear');
  assert.equal(route({ confidence: 'low' }), 'unclear');
  assert.equal(route({}), 'pass');
  assert.equal(route({ confidence: 'medium' }), 'unclear');
  assert.equal(route({ verdict: 'not fixed', criteria: [{ ...proofKo, proof: '' }] }), 'unclear');
  assert.equal(route({ verdict: 'not fixed', criteria: [{ ...proofKo, proof: '' }], proofs: ['screenshot a.png'] }), 'back');
  assert.equal(route({ verdict: 'not fixed', criteria: [proofKo] }), 'back');
});

test('a login that stopped the QA asks for its keys by name (#842)', () => {
  const stopped = decideQa({ ...base, verdict: 'unclear', criteria: [], needs_account: ['QA_LOGIN', 'QA_PASSWORD'] }, 7);
  assert.deepEqual(stopped, { route: 'unclear', reason: "needs a test account: QA_LOGIN, QA_PASSWORD in the project's test account (Projects › QA), then run QA again" });
  assert.equal(decideQa({ ...base, needs_account: ['QA_LOGIN'] }, 7).route, 'unclear');
  assert.equal(route({ needs_account: [] }), 'pass');
  assert.equal(route({ needs_account: ['QA LOGIN'] }), 'ignore');
  assert.equal(route({ needs_account: ['QA_LOGIN'] }, 8), 'ignore');
});

test('an unknown field is refused', () => {
  assert.equal(decideQa({ ...base, extra: 1 }, 7).route, 'ignore');
  assert.equal(decideQa({ ...base, criteria: [{ ...proofOk, extra: 1 }] }, 7).route, 'ignore');
});

function setup() {
  const dir = tempDir('omac-qa-');
  put(dir, 'tasks', 'stage\troot\tpath\tissue\nreview\t/p\t/w/a\t7\nreview\t/p\t/w/b\t-\n', 100);
  const run = (worktree: string, input: string) =>
    spawnSync(process.execPath, [path.join(import.meta.dirname, 'qa.ts'), dir, worktree], { input, encoding: 'utf8' });
  const rows = () => {
    const db = openDatabase(path.join(dir, 'omac.db'));
    try {
      return db.prepare('SELECT root, number, path, route FROM qa_verdicts').all().map((row: any) => ({ ...row }));
    } finally {
      db.close();
    }
  };
  return { run, rows, dir };
}

test('a valid verdict writes one row, an invalid one none', () => {
  const { run, rows } = setup();
  assert.equal(run('/w/a', JSON.stringify(base)).status, 0);
  assert.deepEqual(rows(), [{ root: '/p', number: 7, path: '/w/a', route: 'pass' }]);
  const truncated = run('/w/a', JSON.stringify(base).slice(0, 30));
  assert.equal(truncated.status, 1);
  assert.match(truncated.stderr, /not JSON/);
  assert.equal(run('/w/a', 'garbage').status, 1);
  const extra = run('/w/a', JSON.stringify({ ...base, extra: 1 }));
  assert.equal(extra.status, 1);
  assert.match(extra.stderr, /extra/);
  assert.equal(rows().length, 1);
});

test('a verdict for another issue is stored as ignore, a path without an issue exits 2', () => {
  const { run, rows } = setup();
  assert.equal(run('/w/a', JSON.stringify({ ...base, number: 9 })).status, 0);
  assert.equal(rows()[0].route, 'ignore');
  assert.equal(run('/w/b', JSON.stringify(base)).status, 2);
  assert.equal(run('/w/none', JSON.stringify(base)).status, 2);
  assert.equal(rows().length, 1);
});

test('an ignore is stored only when no verdict came in since the run started', () => {
  const { run, rows, dir } = setup();
  const ignore = (since: number) => recordIgnore(dir, '/w/a', 'timeout after 1 s', since, 500);
  assert.deepEqual(ignore(400), { route: 'ignore', reason: 'timeout after 1 s', written: true });
  assert.deepEqual(ignore(400), { route: 'ignore', reason: 'timeout after 1 s', written: false });
  assert.equal(run('/w/a', JSON.stringify(base)).status, 0);
  assert.deepEqual(ignore(1), { route: 'pass', reason: 'fixed with high confidence', written: false });
  assert.equal(rows().length, 2);
  assert.throws(() => recordIgnore(dir, '/w/b', 'x', 0, 500), /no QA running/);
});

const contract = [
  { id: 'c1', criterion: 'the button saves', how: 'click it in the browser', passes: false },
  { id: 'c2', criterion: 'the list reloads', how: 'curl the list', passes: false },
];

function agreed() {
  const made = setup();
  const file = path.join(made.dir, 'acceptance.json');
  writeContract(made.dir, '/w/a', file, JSON.stringify(contract), 200);
  recordAnswer(made.dir, '/w/a', JSON.stringify({ answer: 'agree', missing: [], wrong: [], summary: 'ok' }), 210);
  return { ...made, file, passes: () => JSON.parse(fs.readFileSync(file, 'utf8')).map((one: any) => one.passes) };
}

test('only a verdict flips passes, from the status of each criterion', () => {
  const { run, passes } = agreed();
  assert.deepEqual(passes(), [false, false]);
  const criteria = [{ ...proofOk, id: 'c1' }, { ...proofKo, id: 'c2' }, { ...proofOk, criterion: 'an issue criterion the contract lacks' }];
  assert.equal(run('/w/a', JSON.stringify({ ...base, criteria })).status, 0);
  assert.deepEqual(passes(), [true, false]);
  assert.equal(run('/w/a', JSON.stringify({ ...base, criteria: [{ ...proofKo, id: 'c1' }, { ...proofOk, id: 'c2' }] })).status, 0);
  assert.deepEqual(passes(), [false, true]);
});

test('a verdict with an id that is not in the contract, or without one of its criteria, is refused', () => {
  const { run, rows, passes } = agreed();
  const unknown = run('/w/a', JSON.stringify({ ...base, criteria: [{ ...proofOk, id: 'c1' }, { ...proofOk, id: 'c2' }, { ...proofOk, id: 'c9' }] }));
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /not in the contract: c9/);
  const missing = run('/w/a', JSON.stringify({ ...base, criteria: [{ ...proofOk, id: 'c1' }] }));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /c2/);
  assert.equal(rows().length, 0);
  assert.deepEqual(passes(), [false, false]);
});

test('a contract edited by hand after the agreement is restored and the verdict refused', () => {
  const { run, rows, file, passes } = agreed();
  fs.writeFileSync(file, JSON.stringify(contract.map((one) => ({ ...one, passes: true }))));
  const refused = run('/w/a', JSON.stringify({ ...base, criteria: [{ ...proofOk, id: 'c1' }, { ...proofOk, id: 'c2' }] }));
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /edited after the agreement/);
  assert.deepEqual(passes(), [false, false]);
  assert.equal(rows().length, 0);
});

test('a verdict belongs to the QA run that tested A, however late it comes in, and never to B (#1009)', () => {
  const dir = tempDir('omac-qa-run-');
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const git = (...args: string[]) => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(tree, 'a.txt'), 'a');
  git('add', '.');
  git('commit', '-q', '-m', 'A');
  const headA = git('rev-parse', 'HEAD');
  const real = fs.realpathSync(tree);
  put(dir, 'tasks', `stage\troot\tpath\tissue\nreview\t/p\t${real}\t7\n`, 100);
  const stored = () => {
    const db = openDatabase(path.join(dir, 'omac.db'));
    try {
      return db.prepare('SELECT head, run_id, fingerprint FROM qa_verdicts ORDER BY id').all().map((row: any) => ({ ...row }));
    } finally {
      db.close();
    }
  };
  const fingerprintA = fingerprintOf(real);
  const run = startRun(dir, real, 200);
  fs.writeFileSync(path.join(tree, 'b.txt'), 'b');
  git('add', '.');
  git('commit', '-q', '-m', 'B');
  assert.notEqual(git('rev-parse', 'HEAD'), headA);
  assert.notEqual(fingerprintOf(real), fingerprintA);
  assert.equal(recordVerdict(dir, real, JSON.stringify(base), 300, run).route, 'pass');
  assert.deepEqual(stored(), [{ head: headA, run_id: run, fingerprint: fingerprintA }]);
  const second = startRun(dir, real, 400);
  assert.throws(() => recordVerdict(dir, real, JSON.stringify(base), 500, run), /superseded by run/);
  assert.throws(() => recordVerdict(dir, real, JSON.stringify(base), 500, 999), /no such QA run/);
  assert.equal(stored().length, 1);
  assert.equal(recordVerdict(dir, real, JSON.stringify(base), 600, second).route, 'pass');
  assert.equal(stored()[1].head, git('rev-parse', 'HEAD'));
});
