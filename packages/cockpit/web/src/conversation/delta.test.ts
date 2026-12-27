import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDelta } from './delta.ts';
import type { Message } from './types.ts';

const range = (from: number, to: number): Message[] => Array.from({ length: to - from + 1 }, (_, at) => ({ id: `m${from + at}`, role: 'assistant', text: '' }));

test('a delta drops, keeps and appends', () => {
  const merged = applyDelta(range(0, 3), { drop: 1, keep: 3, messages: range(4, 4), count: 4, first: 'm1', last: 'm4' });
  assert.deepEqual(merged?.map((message) => message.id), ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(applyDelta(range(0, 3), { reset: true, drop: 0, keep: 0, messages: [], count: 0, first: null, last: null }), []);
});

test('a delta made from other messages than those shown is refused, even when the count fits', () => {
  assert.equal(applyDelta(range(1, 400), { drop: 2, keep: 398, messages: range(400, 401), count: 400, first: 'm2', last: 'm401' }), null);
  assert.equal(applyDelta(range(0, 3), { drop: 0, keep: 4, messages: range(4, 4), count: 6, first: 'm0', last: 'm4' }), null);
});
