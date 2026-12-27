import assert from 'node:assert/strict';
import test from 'node:test';
import { compactCount, lengthOf, orderRecaps } from './recaps.ts';

test('the unseen recaps come first', () => {
  const rows = [{ n: 1, seen: true, ts: 30 }, { n: 2, seen: false, ts: 10 }, { n: 3, seen: false, ts: 20 }];
  assert.deepEqual(orderRecaps(rows).map((row) => row.n), [3, 2, 1]);
});

test('a task length and its tokens read short', () => {
  assert.deepEqual([45, 720, 7500].map(lengthOf), ['45 s', '12 min', '2 h 05']);
  assert.deepEqual([12, 4200, 2500000].map(compactCount), ['12', '4k', '2.5M']);
});
