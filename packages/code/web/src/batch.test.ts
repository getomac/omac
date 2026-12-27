import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batchActions, batchState, titled, canShipWithoutBlocked, dropRank, itemActions, itemsOf, movable, progress, stepRank, takeable, waitsFor } from './batch.ts';
import type { BatchItem } from '@omac/cockpit/web/types.ts';

const item = (number: string, state: string, after: string[] = [], position = Number(number) - 1): BatchItem =>
  ({ root: '/w/shop', primary: '1', path: '/w/shop/1-batch', number, position, state, title: `Issue ${number}`, after, head: '', summary: '', question: null, answer: '', at: 0 });

test('the items of a batch are its own, in position order, found by worktree or by primary issue', () => {
  const other = { ...item('9', 'todo'), primary: '9', path: '/w/shop/9-batch' };
  const items = [item('3', 'todo', [], 0), item('1', 'done', [], 1), other];
  assert.deepEqual(itemsOf(items, { path: '/w/shop/1-batch', root: '/w/shop', issue: '1' }).map((row) => row.number), ['3', '1']);
  assert.deepEqual(itemsOf(items.map((row) => ({ ...row, path: '' })), { path: '/elsewhere', root: '/w/shop', issue: '9' }).map((row) => row.number), ['9']);
  assert.deepEqual(itemsOf(items, { path: '/w/shop/2-fix', root: '/w/shop', issue: '2' }), []);
});

test('the item that starts next waits for its after; a blocked or skipped dependency holds it, one outside the batch does not', () => {
  const items = [item('1', 'done'), item('2', 'blocked'), item('3', 'todo', ['2']), item('4', 'todo', ['1', '40'])];
  assert.equal(takeable(items)?.number, '4');
  assert.deepEqual(waitsFor(items, items[2]), ['2']);
  assert.deepEqual(waitsFor(items, items[3]), []);
  assert.deepEqual(waitsFor(items, items[1]), []);
  assert.equal(takeable([item('1', 'skipped'), item('2', 'todo', ['1'])]), undefined);
  assert.deepEqual(progress(items), { done: 1, total: 4, blocked: 1 });
});

test('each state allows what packages/code/core/batches.ts allows, and nothing once the batch has its PR', () => {
  const items = [item('1', 'done'), item('2', 'doing'), item('3', 'blocked'), item('4', 'todo'), item('5', 'skipped')];
  assert.deepEqual(items.map((row) => itemActions(items, row)), [[], [], ['answer', 'retry', 'skip'], ['skip'], ['retry']]);
  assert.deepEqual(items.map((row) => itemActions(items, row, { pr: '12' })), [[], [], [], [], []]);
  const stopped = [item('1', 'done'), item('2', 'todo'), item('3', 'todo')];
  assert.deepEqual(stopped.map((row) => itemActions(stopped, row)), [[], ['resume', 'skip'], ['skip']]);
  assert.equal(movable(stopped, stopped[1]), true);
  assert.equal(movable(stopped, stopped[0]), false);
  assert.equal(movable([item('1', 'done'), item('2', 'todo')], item('2', 'todo')), false);
  assert.equal(movable(stopped, stopped[1], { pr: '7' }), false);
});

test('the batch stops while an item is doing, pauses or takes up, and ships without the blocked only when nothing could start after', () => {
  const running = [item('1', 'done'), item('2', 'doing'), item('3', 'blocked')];
  assert.deepEqual(batchActions(running), ['stop', 'park', 'add']);
  const waiting = [item('1', 'done'), item('2', 'blocked'), item('3', 'todo', ['2'])];
  assert.equal(canShipWithoutBlocked(waiting), true);
  assert.deepEqual(batchActions(waiting, { stage: 'parked' }), ['unpark', 'ship-blocked', 'add']);
  assert.equal(canShipWithoutBlocked([item('1', 'done'), item('2', 'blocked'), item('3', 'todo')]), false, '#3 can still start');
  assert.equal(canShipWithoutBlocked([item('1', 'blocked'), item('2', 'skipped')]), false, 'no item done, no PR');
  assert.deepEqual(batchActions(waiting, { pr: '12' }), []);
  assert.deepEqual([batchState(running), batchState(waiting), batchState([item('1', 'done'), item('2', 'skipped')]), batchState(waiting, { pr: '12' })], ['running', 'waiting', 'ready', 'shipped']);
});

test('a todo item moves by drag (reorder of planReview.ts) or by Alt+↑/↓ to its rank among the todo items', () => {
  const items = [item('1', 'done'), item('2', 'todo'), item('3', 'todo'), item('4', 'todo')];
  assert.equal(dropRank(items, '4', '2'), 0);
  assert.equal(dropRank(items, '2', '3'), 1);
  assert.equal(dropRank(items, '2', '2'), null);
  assert.equal(dropRank(items, '2', '1'), null, 'a done item is not a slot');
  assert.equal(stepRank(items, '3', -1), 0);
  assert.equal(stepRank(items, '2', -1), null);
  assert.equal(stepRank(items, '4', 1), null);
});

test('an item without a title takes the backlog\'s, else the task\'s for its primary issue', () => {
  const items = [{ ...item('1', 'done'), title: '' }, { ...item('2', 'todo'), title: '' }, item('3', 'todo')];
  const shown = titled(items, [{ root: '/w/shop', number: '2', title: 'From the backlog' }, { root: '/w/other', number: '3', title: 'Elsewhere' }], { root: '/w/shop', issue: '1', title: 'The task' });
  assert.deepEqual(shown.map((row) => row.title), ['The task', 'From the backlog', 'Issue 3']);
});
