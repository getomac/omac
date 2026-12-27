import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientKey, moveItem } from './draftList.ts';

test('moving an item swaps it with its neighbour and stops at the ends', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 1, -1), ['b', 'a', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 1, 1), ['a', 'c', 'b']);
  assert.deepEqual(moveItem(['a', 'b'], 0, -1), ['a', 'b']);
  assert.deepEqual(moveItem(['a', 'b'], 1, 1), ['a', 'b']);
});

test('every client key is new', () => {
  assert.notEqual(clientKey(), clientKey());
});
