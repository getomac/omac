import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldReloadForStaleChunk } from './staleChunks.ts';

test('a part of the page gone after an update reloads it once, never in a loop', () => {
  const now = 1_000_000_000;
  assert.equal(shouldReloadForStaleChunk(0, now), true);
  assert.equal(shouldReloadForStaleChunk(now - 5_000, now), false);
  assert.equal(shouldReloadForStaleChunk(now - 61_000, now), true);
});
