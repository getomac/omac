import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatLayout, journalKeys } from './chatLayout.ts';
import { entriesOf } from './entries.ts';
import type { Message } from './types.ts';

const empty = { entries: 0, messages: 0, pending: 0, loaded: true, error: '', busy: false };

test('a working agent without transcript shows only its working line', () => {
  assert.deepEqual(chatLayout({ ...empty, busy: true }), { placeholder: null, now: true });
});

test('a working agent whose transcript is still loading shows only its working line', () => {
  assert.deepEqual(chatLayout({ ...empty, loaded: false, busy: true }), { placeholder: null, now: true });
});

test('a working agent with a failed read shows the error with its working line', () => {
  assert.deepEqual(chatLayout({ ...empty, error: 'HTTP 500', busy: true }), { placeholder: 'error', now: true });
});

test('an idle agent without transcript shows only the placeholder', () => {
  assert.deepEqual(chatLayout(empty), { placeholder: 'empty', now: false });
});

test('a failed read with no message loaded shows the error, not the placeholders', () => {
  assert.equal(chatLayout({ ...empty, loaded: false, error: 'HTTP 500' }).placeholder, 'error');
  assert.equal(chatLayout({ ...empty, error: 'HTTP 500' }).placeholder, 'error');
});

test('a cleared error falls back to the usual placeholders', () => {
  assert.equal(chatLayout({ ...empty, loaded: false }).placeholder, 'loading');
  assert.equal(chatLayout(empty).placeholder, 'empty');
});

test('a passing failure keeps the messages already shown', () => {
  assert.equal(chatLayout({ ...empty, entries: 2, messages: 2, error: 'HTTP 500' }).placeholder, null);
});

// The rule of the journal: during a turn a block already shown stays, in its place; what is new comes after the last block.
test('over the deltas of a turn the journal only appends at its end', () => {
  const epochs = [100];
  const growing: Message[][] = [
    [{ id: 'u1', role: 'user', text: 'go', time: 100 }],
    [{ id: 'u1', role: 'user', text: 'go', time: 100 }, { id: 't1', role: 'tool', text: 'Read', time: 101 }],
    [{ id: 'u1', role: 'user', text: 'go', time: 100 }, { id: 't1', role: 'tool', text: 'Read', time: 101 }, { id: 't2', role: 'tool', text: 'Bash', time: 102 }],
    [{ id: 'u1', role: 'user', text: 'go', time: 100 }, { id: 't1', role: 'tool', text: 'Read', time: 101 }, { id: 't2', role: 'tool', text: 'Bash', time: 102 }, { id: 'a1', role: 'assistant', text: 'done', time: 103 }],
    [{ id: 'u1', role: 'user', text: 'go', time: 100 }, { id: 't1', role: 'tool', text: 'Read', time: 101 }, { id: 't2', role: 'tool', text: 'Bash', time: 102 }, { id: 'a1', role: 'assistant', text: 'done', time: 103 }, { id: 'u2', role: 'user', text: 'and also', time: 104 }],
    [{ id: 'u1', role: 'user', text: 'go', time: 100 }, { id: 't1', role: 'tool', text: 'Read', time: 101 }, { id: 't2', role: 'tool', text: 'Bash', time: 102 }, { id: 'a1', role: 'assistant', text: 'done', time: 103 }, { id: 'u2', role: 'user', text: 'and also', time: 104 }, { id: 't3', role: 'tool', text: 'Edit', time: 105 }],
  ];
  let before: string[] = [];
  for (const messages of growing) {
    const keys = journalKeys(entriesOf(messages).map((entry) => ({ key: String(entry.message.id), you: entry.kind === 'you', shell: false, time: entry.message.time })), epochs);
    const kept = before.filter((key) => keys.includes(key));
    assert.deepEqual(kept, before, 'no block disappears');
    assert.deepEqual(keys.filter((key) => before.includes(key)), before, 'the blocks shown keep their order');
    const added = keys.filter((key) => !before.includes(key) && key !== 'files-100');
    const lastShown = Math.max(-1, ...before.filter((key) => key !== 'files-100').map((key) => keys.indexOf(key)));
    for (const key of added) assert.ok(keys.indexOf(key) > lastShown, `${key} comes after the last block`);
    assert.equal(keys[keys.length - 1], 'files-100', 'the card of the turn in progress stays last');
    before = keys;
  }
});
