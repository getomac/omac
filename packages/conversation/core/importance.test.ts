import assert from 'node:assert/strict';
import test from 'node:test';
import { BadImportance, dueAtOf, importanceOf, worthPushing } from './importance.ts';

const NOW = 1_800_000_000;

test('a date alone is due at the end of that day, a date-time at its instant, anything else refused', () => {
  assert.equal(dueAtOf('2026-12-01'), new Date(2026, 11, 1, 23, 59, 59).getTime() / 1000);
  assert.equal(dueAtOf('2026-12-01T10:00:00Z'), Date.UTC(2026, 11, 1, 10) / 1000);
  assert.equal(dueAtOf(undefined), null);
  assert.equal(dueAtOf(''), null);
  assert.throws(() => dueAtOf('tomorrow'), BadImportance);
  assert.throws(() => importanceOf(4), BadImportance);
  assert.equal(importanceOf(undefined), null);
});

test('the phone is told only of what is important or due within a day', () => {
  assert.deepEqual([worthPushing(1, null, NOW), worthPushing(2, null, NOW), worthPushing(0, NOW + 3600, NOW), worthPushing(1, NOW + 2 * 86400, NOW)], [false, true, true, false]);
});
