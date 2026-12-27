import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ciStatus, loopRowTask, repoUrl } from './model.ts';
import { shallowEqual } from './store.ts';
import type { Row, Task } from './types.ts';

const task = { path: '/w/shop/587-coupon', project: 'shop', root: '/w/shop', stage: 'parked', pr: '907', ci: 'fail', checks: '' } as Task;
const row = { root: '/w/shop', number: '587', step: 'needs', need: 'ci', path: task.path, pr: '907' } as Row;
const state = { tasks: [{ ...task, path: '/w/shop/1-other' }, task] };

test('a loop row whose task has a red CI selects the same value on every read, so React does not loop (#913)', () => {
  const first = loopRowTask(state.tasks, row);
  const second = loopRowTask(state.tasks, row);
  assert.equal(first, task);
  assert.ok(Object.is(first, second));
  assert.deepEqual(ciStatus(first!), ciStatus(task));
  assert.equal(ciStatus(first!)?.tone, 'bad');
});

test('a red CI with checks still running says so and stays live; a finished one does not (F15)', () => {
  const partial = ciStatus({ ...task, checks: '1/2' });
  assert.deepEqual([partial?.tone, partial?.live], ['bad', true]);
  assert.notEqual(partial?.text, ciStatus(task)?.text);
  assert.equal(ciStatus({ ...task, checks: '2/2' })?.live, false);
  assert.equal(ciStatus(task)?.live, false);
});

test('a done, queued or pathless row has no task to show a CI for', () => {
  assert.equal(loopRowTask(state.tasks, { ...row, step: 'done' }), null);
  assert.equal(loopRowTask(state.tasks, { ...row, step: 'queued' }), null);
  assert.equal(loopRowTask(state.tasks, { ...row, path: '' }), null);
  assert.equal(loopRowTask(state.tasks, { ...row, path: '/w/shop/2-gone' }), null);
});

test('a selector that builds a fresh object with the same content reads as unchanged', () => {
  const first = ciStatus(task);
  const second = ciStatus(task);
  assert.ok(!Object.is(first, second));
  assert.ok(shallowEqual(first, second));
  assert.ok(shallowEqual([task, row], [task, row]));
  assert.ok(!shallowEqual(first, ciStatus({ ...task, ci: 'pass' })));
  assert.ok(!shallowEqual([task], [task, row]));
  assert.ok(!shallowEqual([task], { 0: task }));
  assert.ok(!shallowEqual(new Map([[1, 1]]), new Map([[1, 2]])));
});

test("the Context column links the repository's name to its GitHub page, and leaves it plain without a GitHub remote", () => {
  const github = [{ root: '/w/blog', repo: '-' }, { root: '/w/shop', repo: 'example/shop' }] as Row[];
  assert.equal(repoUrl(github, '/w/shop'), 'https://github.com/example/shop');
  assert.equal(repoUrl(github, '/w/blog'), '');
  assert.equal(repoUrl(github, '/w/wiki'), '');
});
