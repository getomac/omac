import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entriesOf, exchangeHeads } from './entries.ts';
import type { Message } from './types.ts';

const you: Message = { id: 1, role: 'user', text: 'Fix it', time: 10 };
const said: Message = { id: 2, role: 'assistant', text: 'On it', time: 11 };
const ran: Message = { id: 3, role: 'tool', text: 'Bash', time: 12 };
const planned: Message = { id: 4, role: 'tool', text: 'ExitPlanMode', plan: '# Plan', time: 13 };

test('a message appended keeps the entries already shown, the same objects', () => {
  const before = entriesOf([you, said, ran]);
  assert.deepEqual(before.map((entry) => entry.kind), ['you', 'agent']);
  const after = entriesOf([you, said, ran, { id: 5, role: 'assistant', text: 'Done', time: 14 }]);
  assert.equal(after.length, 3);
  assert.equal(after[0], before[0]);
  assert.equal(after[1], before[1]);
  assert.equal(after[2].message.text, 'Done');
});

test('a tool appended to the agent run being shown makes a new entry for that run alone', () => {
  const before = entriesOf([you, ran]);
  const more: Message = { id: 6, role: 'tool', text: 'Read', time: 15 };
  const after = entriesOf([you, ran, more]);
  assert.equal(after[0], before[0]);
  assert.notEqual(after[1], before[1]);
  assert.deepEqual(after[1].tools, [ran, more]);
  assert.equal(entriesOf([you, ran, more])[1], after[1]);
});

test('a message sent again as another object (a tool marked failed) gets a new entry', () => {
  const before = entriesOf([you, ran]);
  const failed = { ...ran, failed: true };
  const after = entriesOf([you, failed]);
  assert.notEqual(after[1], before[1]);
  assert.equal(after[1].tools[0].failed, true);
});

test('a plan keeps its own entry beside the run of tools that holds it', () => {
  const before = entriesOf([you, planned]);
  assert.deepEqual(before.map((entry) => entry.kind), ['you', 'agent', 'plan']);
  const after = entriesOf([you, planned, said]);
  assert.equal(after[1], before[1]);
  assert.equal(after[2], before[2]);
  assert.equal(after[2].kind, 'plan');
});

test('the tools run after a sub-agent report or a ! output head their own entry', () => {
  const handback: Message = { id: 6, role: 'handback', text: 'Done it', time: 14 };
  const output: Message = { id: 7, role: 'assistant', text: 'ok', time: 15, shell: true };
  for (const card of [handback, output]) {
    const entries = entriesOf([card, { ...ran, id: 8, time: 16 }]);
    assert.deepEqual(entries.map((entry) => entry.tools.length), [0, 1]);
    assert.equal(entries[1].message.text, '');
  }
});

test('each entry belongs to the exchange your last message opened, a ! command included', () => {
  const entries = entriesOf([
    { id: 'n', role: 'note', text: 'Conversation compacted', time: 1 },
    you, said, ran,
    { id: 6, role: 'user', text: '! ls', time: 15 },
    { id: 7, role: 'user', text: 'And now?', time: 16 },
    { id: 8, role: 'assistant', text: 'Done', time: 17 },
  ]);
  assert.deepEqual(entries.map((entry) => entry.kind), ['note', 'you', 'agent', 'you', 'you', 'agent']);
  assert.deepEqual(exchangeHeads(entries), [-1, 1, 1, 1, 4, 4]);
});
