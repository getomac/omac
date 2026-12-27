import assert from 'node:assert/strict';
import test from 'node:test';
import { startOutcome } from './startOutcome.ts';
import type { Job } from '@omac/cockpit/web/types.ts';

const job = (state: string, more: Partial<Job> = {}): Job => ({ id: 'j1', key: 'k', kind: 'action', verb: 'free-start', state, short: '', started: 1, ...more });

test('the home waits while the start job runs', () => {
  assert.equal(startOutcome([job('running')], 'j1', 'failed'), null);
});

test('a failed start keeps the draft and says why', () => {
  assert.deepEqual(startOutcome([job('failed', { reason: 'Unknown environment none for omac' })], 'j1', 'failed'), { started: false, reason: 'Unknown environment none for omac' });
  assert.deepEqual(startOutcome([job('failed')], 'j1', 'failed'), { started: false, reason: 'failed' });
});

test('a start that ended well, or whose job left the list, empties the home', () => {
  assert.deepEqual(startOutcome([job('done')], 'j1', 'failed'), { started: true });
  assert.deepEqual(startOutcome([job('failed', { id: 'other' })], 'j1', 'failed'), { started: true });
});
