import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { recordAnswer, writeContract } from './contract.ts';
import { put } from '@omac/base/put.ts';

const draft = [
  { id: 'c1', criterion: 'the button saves', how: 'click it in the browser' },
  { id: 'c2', criterion: 'the list reloads', how: 'curl the list' },
];
const agree = JSON.stringify({ answer: 'agree', missing: [], wrong: [], summary: 'ok' });
const amend = (more: object) => JSON.stringify({ answer: 'amend', missing: [], wrong: [], summary: 'no', ...more });

function setup() {
  const dir = tempDir('omac-contract-');
  put(dir, 'tasks', 'stage\troot\tpath\tissue\nworking\t/p\t/w/a\t7\nworking\t/p\t/w/b\t-\n', 100);
  const file = path.join(dir, 'acceptance.json');
  const state = () => {
    const db = openDatabase(path.join(dir, 'omac.db'));
    try {
      const row = db.prepare('SELECT state, amends FROM qa_contracts').get() as any;
      return row && { ...row };
    } finally {
      db.close();
    }
  };
  const guard = (...args: string[]) => spawnSync(process.execPath, [path.join(import.meta.dirname, 'contract.ts'), dir, '/w/a', 'guard', ...args], { encoding: 'utf8' });
  return { dir, file, state, guard };
}

test('a written contract starts at passes false, whatever the agent says', () => {
  const { dir, file, state } = setup();
  writeContract(dir, '/w/a', file, JSON.stringify(draft), 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).map((one: any) => one.passes), [false, false]);
  assert.deepEqual(state(), { state: 'written', amends: 0 });
  assert.throws(() => writeContract(dir, '/w/a', file, JSON.stringify(draft.map((one) => ({ ...one, passes: true }))), 2), /passes/);
  assert.throws(() => writeContract(dir, '/w/a', file, JSON.stringify([{ ...draft[0], extra: 1 }]), 2), /extra/);
  assert.throws(() => writeContract(dir, '/w/a', file, '[]', 2), /contract/);
  assert.throws(() => writeContract(dir, '/w/b', file, JSON.stringify(draft), 2), /no task/);
});

test('agreed: the contract is frozen, rewriting it is refused', () => {
  const { dir, file, state } = setup();
  writeContract(dir, '/w/a', file, JSON.stringify(draft), 1);
  assert.equal(recordAnswer(dir, '/w/a', agree, 2).outcome, 'agreed');
  assert.deepEqual(state(), { state: 'agreed', amends: 0 });
  assert.throws(() => writeContract(dir, '/w/a', file, JSON.stringify(draft.slice(0, 1)), 3), /frozen/);
});

test('amended once then agreed: the QA adds criteria, never drops one', () => {
  const { dir, file, state } = setup();
  writeContract(dir, '/w/a', file, JSON.stringify(draft), 1);
  const first = recordAnswer(dir, '/w/a', amend({ missing: [{ criterion: 'an empty list shows a message', how: 'open /list' }], wrong: [{ id: 'c2', problem: 'not checkable' }] }), 2);
  assert.equal(first.outcome, 'amend');
  assert.match(first.words, /c2 is wrong: not checkable/);
  assert.match(first.words, /q3: an empty list shows a message/);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 3);
  assert.throws(() => writeContract(dir, '/w/a', file, JSON.stringify(draft), 3), /put back q3/);
  writeContract(dir, '/w/a', file, JSON.stringify([...draft, { id: 'q3', criterion: 'an empty list shows a message', how: 'open /list' }]), 3);
  assert.equal(recordAnswer(dir, '/w/a', agree, 4).outcome, 'agreed');
  assert.deepEqual(state(), { state: 'agreed', amends: 1 });
});

test('the last answer of the QA is kept for the cockpit, and cleared by the next proposal', () => {
  const { dir, file } = setup();
  const answer = () => {
    const db = openDatabase(path.join(dir, 'omac.db'));
    try {
      return (db.prepare('SELECT answer FROM qa_contracts').get() as { answer: string }).answer;
    } finally {
      db.close();
    }
  };
  writeContract(dir, '/w/a', file, JSON.stringify(draft), 1);
  assert.equal(answer(), '');
  recordAnswer(dir, '/w/a', amend({ missing: [{ criterion: 'an empty list shows a message', how: 'open /list' }], wrong: [{ id: 'c2', problem: 'not checkable' }] }), 2);
  assert.deepEqual(JSON.parse(answer()), { outcome: 'amend', summary: 'no', wrong: [{ id: 'c2', problem: 'not checkable' }], added: ['q3'], at: 2 });
  writeContract(dir, '/w/a', file, JSON.stringify([...draft, { id: 'q3', criterion: 'an empty list shows a message', how: 'open /list' }]), 3);
  assert.equal(answer(), '');
  recordAnswer(dir, '/w/a', agree, 4);
  assert.deepEqual(JSON.parse(answer()), { outcome: 'agreed', summary: 'ok', wrong: [], added: [], at: 4 });
});

test('amended twice: blocked, for the user to decide', () => {
  const { dir, file, state } = setup();
  writeContract(dir, '/w/a', file, JSON.stringify(draft), 1);
  recordAnswer(dir, '/w/a', amend({ wrong: [{ id: 'c1', problem: 'vague' }] }), 2);
  writeContract(dir, '/w/a', file, JSON.stringify(draft), 3);
  assert.equal(recordAnswer(dir, '/w/a', amend({ wrong: [{ id: 'c1', problem: 'still vague' }] }), 4).outcome, 'blocked');
  assert.deepEqual(state(), { state: 'blocked', amends: 2 });
  assert.throws(() => recordAnswer(dir, '/w/a', agree, 5), /no contract waiting/);
});

test('an answer must be valid: unknown id, empty amend, extra field', () => {
  const { dir, file, state } = setup();
  writeContract(dir, '/w/a', file, JSON.stringify(draft), 1);
  assert.throws(() => recordAnswer(dir, '/w/a', amend({ wrong: [{ id: 'c9', problem: 'x' }] }), 2), /c9/);
  assert.throws(() => recordAnswer(dir, '/w/a', amend({}), 2), /say what/);
  assert.throws(() => recordAnswer(dir, '/w/a', JSON.stringify({ answer: 'agree', missing: [], wrong: [], summary: '', extra: 1 }), 2), /extra/);
  assert.deepEqual(state(), { state: 'written', amends: 0 });
});

test('guard: an edit after the agreement is undone, require says exit 3 until agreed', () => {
  const { dir, file, guard } = setup();
  assert.equal(guard('require').status, 3);
  assert.equal(guard().status, 0);
  writeContract(dir, '/w/a', file, JSON.stringify(draft), 1);
  assert.equal(guard('require').status, 3);
  recordAnswer(dir, '/w/a', agree, 2);
  assert.equal(guard('require').status, 0);
  const agreedText = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, agreedText.replace('false', 'true'));
  const edited = guard();
  assert.equal(edited.status, 1);
  assert.match(edited.stderr, /restored/);
  assert.equal(fs.readFileSync(file, 'utf8'), agreedText);
  fs.writeFileSync(file, 'not json');
  assert.equal(guard().status, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), agreedText);
});
