import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barOwner } from './barOwner.ts';

const companion = { id: 'a', chat: '/companion' };
const task = { id: 'b', chat: '/task' };
const none = { current: null, failed: null, auto: null };

test("a failure shows in its own conversation only, never in a task's opened later", () => {
  const failed = { ...none, failed: { chat: '/companion' } };
  assert.equal(barOwner([task], failed), null, 'the companion is not open: no bar shows it');
  assert.equal(barOwner([task, companion], failed), 'a', 'shown in the companion when it is open');
  assert.equal(barOwner([task], { ...none, auto: { chat: '/companion' } }), null, 'nor « Read aloud » waiting');
});

test('a reply being read shows in its conversation, else in the first bar, to pause it anywhere', () => {
  const reading = { ...none, current: { chat: '/companion' } };
  assert.equal(barOwner([task, companion], reading), 'a');
  assert.equal(barOwner([task], reading), 'b');
  assert.equal(barOwner([task], { ...none, current: { chat: 'settings' } }), null, "Settings' Test has no bar");
  assert.equal(barOwner([task], none), null);
});
