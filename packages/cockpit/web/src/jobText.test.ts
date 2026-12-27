import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endedJobs } from './jobText.ts';
import type { Job } from './types.ts';

const job = (id: string, state: string, finished?: number) => ({ id, state, key: id, kind: 'action', verb: 'push', short: '', started: 0, finished }) as Job;

test('a job that ended without ever being seen running still counts as ended, when it ended just now', () => {
  const before = [job('a', 'running')];
  const after = [job('a', 'done', 1000), job('quick', 'done', 995), job('old', 'failed', 100), job('still', 'running')];
  assert.deepEqual(endedJobs(before, after, 1000).map((one) => one.id), ['a', 'quick']);
});

test('a job already ended in the list before is not announced twice', () => {
  assert.deepEqual(endedJobs([job('quick', 'done', 995)], [job('quick', 'done', 995)], 1000), []);
});
