import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endingOrder } from './endingOrder.ts';

test("a task's end leads with the action its card recommends, never another one", () => {
  // Finished without a PR, its delivery refused: the companion recommends to relaunch (#2104 was closed by mistake here).
  assert.deepEqual(endingOrder('finished', 'relaunch'), ['relaunch', 'close', 'abandon']);
  assert.deepEqual(endingOrder('finished', 'close'), ['close', 'relaunch', 'abandon']);
  assert.deepEqual(endingOrder('failed', 'relaunch'), ['relaunch', 'abandon']);
  assert.deepEqual(endingOrder('failed', 'close'), ['close', 'relaunch', 'abandon']);
  assert.deepEqual(endingOrder('blocked', 'abandon'), ['abandon', 'relaunch']);
});

test('without a recommendation, close leads for a finished task and relaunch for the others', () => {
  assert.deepEqual(endingOrder('finished', undefined), ['close', 'relaunch', 'abandon']);
  assert.deepEqual(endingOrder('blocked', undefined), ['relaunch', 'abandon']);
});
