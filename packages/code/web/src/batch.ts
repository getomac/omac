// The card of a batch of tasks (#1253, docs/BATCH.md § 6): its items read from the domain `batches`, the one that starts next,
// what a todo item waits for, and what the user may do to an item or to the batch. Pure: BatchList.tsx draws it, List.tsx
// counts it on the card. The rules are those of packages/code/core/batches.ts (nextItem, itemRefusal), so that a button shown is not refused.

import { reorder } from '@omac/cockpit/web/planReview.ts';
import type { BatchItem, Row } from '@omac/cockpit/web/types.ts';

export type ItemAction = 'skip' | 'retry' | 'resume' | 'answer';
export type BatchAction = 'stop' | 'park' | 'unpark' | 'ship-blocked' | 'add';

const byPosition = (a: BatchItem, b: BatchItem) => a.position - b.position;

/** The items of the batch whose task is TASK (its worktree, else its root and primary issue), in position order. */
export function itemsOf(items: BatchItem[], task: Row): BatchItem[] {
  const own = items.filter((item) => (item.path && item.path === task.path) || (item.root === task.root && !!task.issue && item.primary === task.issue));
  return own.sort(byPosition);
}

/** The items with a title: their issue's in omac.db, else the backlog's, else the task's own for its primary issue. */
export function titled(items: BatchItem[], backlog: Row[], task: Row): BatchItem[] {
  if (items.every((item) => item.title)) return items;
  const titles = new Map(backlog.filter((issue) => issue.root === task.root).map((issue) => [issue.number, issue.title]));
  return items.map((item) => (item.title ? item : { ...item, title: titles.get(item.number) || (item.number === task.issue ? task.title ?? '' : '') }));
}

/** The item that starts next: the first todo by position whose after are all done (an after outside the batch holds nothing back). */
export function takeable(items: BatchItem[]): BatchItem | undefined {
  const states = new Map(items.map((item) => [item.number, item.state]));
  return [...items].sort(byPosition).find((item) => item.state === 'todo' && item.after.every((number) => !states.has(number) || states.get(number) === 'done'));
}

/** The numbers a todo item still waits for: the card's « waits for #N ». */
export function waitsFor(items: BatchItem[], item: BatchItem): string[] {
  if (item.state !== 'todo') return [];
  const states = new Map(items.map((other) => [other.number, other.state]));
  return item.after.filter((number) => states.has(number) && states.get(number) !== 'done');
}

/** The card's chips: items done of the total, and how many are blocked. */
export function progress(items: BatchItem[]): { done: number; total: number; blocked: number } {
  return { done: items.filter((item) => item.state === 'done').length, total: items.length, blocked: items.filter((item) => item.state === 'blocked').length };
}

const shippedTask = (task: Row) => !!task.pr && task.pr !== '-';

/** The batch's state, as packages/code/core/batches.ts batchState reads it: shipped once it has a PR, running, ready, else waiting. */
export function batchState(items: BatchItem[], task: Row = {}): 'running' | 'waiting' | 'ready' | 'shipped' {
  if (shippedTask(task)) return 'shipped';
  if (items.some((item) => item.state === 'doing') || takeable(items)) return 'running';
  if (items.every((item) => item.state === 'done' || item.state === 'skipped')) return 'ready';
  return 'waiting';
}

/** What the user may do to ITEM (verb batch-item): nothing once the batch has its PR; resume takes up a stopped batch. */
export function itemActions(items: BatchItem[], item: BatchItem, task: Row = {}): ItemAction[] {
  if (shippedTask(task)) return [];
  const doing = items.some((row) => row.state === 'doing');
  const actions: ItemAction[] = [];
  if (item.state === 'blocked') actions.push('answer', 'retry', 'skip');
  if (item.state === 'skipped') actions.push('retry');
  if (item.state === 'todo') {
    if (!doing && takeable(items)?.number === item.number) actions.push('resume');
    actions.push('skip');
  }
  return actions;
}

/** Whether ITEM can be moved among the todo items (handle, Alt+↑/↓). */
export const movable = (items: BatchItem[], item: BatchItem, task: Row = {}) =>
  !shippedTask(task) && item.state === 'todo' && items.filter((row) => row.state === 'todo').length > 1;

/** Whether the PR may open without the blocked items: none doing, one blocked, and once they are skipped nothing could start. */
export function canShipWithoutBlocked(items: BatchItem[]): boolean {
  if (items.some((item) => item.state === 'doing') || !items.some((item) => item.state === 'blocked')) return false;
  const skipped = items.map((item) => (item.state === 'blocked' ? { ...item, state: 'skipped' } : item));
  return !takeable(skipped) && skipped.some((item) => item.state === 'done');
}

/** What the user may do to the batch: stop after the item in progress, pause (park) or take up again, ship without the blocked, add an issue. */
export function batchActions(items: BatchItem[], task: Row = {}): BatchAction[] {
  if (shippedTask(task)) return [];
  const actions: BatchAction[] = [];
  if (items.some((item) => item.state === 'doing')) actions.push('stop');
  actions.push(task.stage === 'parked' ? 'unpark' : 'park');
  if (canShipWithoutBlocked(items)) actions.push('ship-blocked');
  actions.push('add');
  return actions;
}

const todoKeys = (items: BatchItem[]) => [...items].sort(byPosition).filter((item) => item.state === 'todo').map((item) => ({ key: item.number }));

/** The rank among the todo items (the value of batch-item move) of item NUMBER dropped on item OVER; null when nothing moves. */
export function dropRank(items: BatchItem[], number: string, over: string): number | null {
  const before = todoKeys(items);
  const after = reorder(before, number, over);
  return after === before ? null : after.findIndex((row) => row.key === number);
}

/** The rank among the todo items of item NUMBER moved by OFFSET (Alt+↑/↓); null at an end. */
export function stepRank(items: BatchItem[], number: string, offset: number): number | null {
  const order = todoKeys(items);
  const from = order.findIndex((row) => row.key === number);
  const to = from + offset;
  return from < 0 || to < 0 || to >= order.length ? null : to;
}

/** The short sha of a done item's commit. */
export const shortSha = (head: string) => head.slice(0, 7);
