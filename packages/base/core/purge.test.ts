import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runPurges, type PurgeRule } from './purge.ts';

test('the daily purges all run: one that fails is said and stops no other', async () => {
  const db = new DatabaseSync(':memory:');
  const rules = new Map<string, PurgeRule>([
    ['broken', () => { throw new Error('no such table'); }],
    ['rows', (_db, at) => at],
    ['files', async () => 3],
  ]);
  assert.deepEqual(await runPurges(db, 7, rules), [
    { name: 'broken', removed: 0, error: 'no such table' },
    { name: 'rows', removed: 7 },
    { name: 'files', removed: 3 },
  ]);
});
