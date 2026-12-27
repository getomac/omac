import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asleepAge, companionAsleepSince } from './model.ts';
import type { Task } from './types.ts';

test('a sleeping task says since when, in hours then days', () => {
  assert.equal(asleepAge('1000', 1000 + 60), '1 h');
  assert.equal(asleepAge('1000', 1000 + 5 * 3600), '5 h');
  assert.equal(asleepAge('1000', 1000 + 3 * 86400), '3 d');
});

test("a companion asleep is the Core's asleep_since of a companion; a sleeping task is not a companion asleep", () => {
  const companion = { path: '/shop', root: '/shop', project: 'shop', stage: 'main', orchestrator: '1', companion: '1', paused: '1' } as Task;
  assert.equal(companionAsleepSince({ ...companion, asleep_since: '1000' }), '1000');
  assert.equal(companionAsleepSince({ ...companion, asleep_since: '' }), '', 'paused by hand');
  assert.equal(companionAsleepSince({ path: '/shop-wt/7', root: '/shop', project: 'shop', stage: 'ship', asleep_since: '1000' } as Task), '', 'a task');
});
