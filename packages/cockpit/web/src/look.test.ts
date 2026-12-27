import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookKept, lookMove, shownStage } from './model.ts';
import { heldReads, holdRead, readAtTurnEnd, readHolds } from './readHold.ts';
import { waitingTasks } from './waiting.ts';
import type { Task } from './types.ts';

// What waits on you is the Core's look (waits_on_you…); a look is the page's own move until the state says it.
const waits = { waits_on_you: '1', wait_kind: 'report', lane: 'waiting', bot: 'waiting' };
const asking = (fields: Record<string, string> = {}) =>
  ({ path: '/w/shop/1-first', project: 'shop', root: '/w/shop', stage: 'toi', agent: 'shop-1', agent_status: 'done', seen_stage: 'review', ...waits, ...fields }) as Task;

const movesOf = (task: Task, now = 1000) => {
  const move = lookMove(task, now);
  return move ? { [task.path]: move } : {};
};

test('looking at a card that waits on a report question takes it out of Needs you at once', () => {
  const task = asking();
  assert.equal(waitingTasks([task]).length, 1);
  const moves = movesOf(task);
  assert.equal(shownStage(task, moves), 'review');
  assert.equal(waitingTasks([task], { moves }).length, 0);
});

test('a menu open on the agent screen is not cleared by looking', () => {
  const task = asking({ agent_status: 'blocked', seen_stage: '-' });
  const moves = movesOf(task);
  assert.deepEqual(moves, {});
  assert.equal(waitingTasks([task], { moves }).length, 1);
});

test('a PR that waits on you is not cleared by looking either', () => {
  assert.equal(lookMove(asking({ seen_stage: 'toi' })), null);
});

test('a new question after the look brings the card back', () => {
  const task = asking();
  const move = lookMove(task, 1000)!;
  assert.equal(lookKept(move, task, 1000 + 29 * 1000), true);
  assert.equal(lookKept(move, task, 1000 + 31 * 1000), false);
  assert.equal(waitingTasks([task]).length, 1);
});

test('the state catching up with the look forgets it, so a later question waits again', () => {
  const task = asking();
  const move = lookMove(task, 1000)!;
  assert.equal(lookKept(move, { ...task, stage: 'review' }, 2000), false);
  assert.equal(waitingTasks([{ ...task, stage: 'toi' }]).length, 1);
});

const answered = (fields: Record<string, string> = {}) =>
  ({ path: '/w/shop/2-second', project: 'shop', root: '/w/shop', stage: 'working', agent: 'shop-2', agent_status: 'working', since: '100', asks: '-', held: '-', attention: '-', attention_actor: '-', attention_ack: '-', ...fields }) as Task;
const ended = { value: 'done', at: 160 };

test('an answer read once the live status ends its turn is recorded as read, before the row says it waits on you (#1596)', () => {
  assert.equal(readAtTurnEnd(answered(), ended), true);
  assert.equal(readAtTurnEnd(answered(), { value: 'idle', at: 160 }), true);
  assert.equal(readAtTurnEnd(answered(), { value: 'working', at: 160 }), false);
  assert.equal(readAtTurnEnd(answered(), null), false);
  assert.equal(readAtTurnEnd(answered({ asks: 'Ship it?' }), ended), false);
  assert.equal(readAtTurnEnd(answered({ attention: 'question', attention_actor: 'you', attention_ack: 'answer' }), ended), false);
  assert.equal(readAtTurnEnd(answered({ held: 'setup' }), ended), false);
});

test('the read is kept on the page until the state confirms it or a new turn begins (#1596)', () => {
  readHolds.set({ holds: {} });
  holdRead(answered(), ended, 1000);
  const late = answered({ agent_status: 'done', since: '160', stage: 'toi', attention: 'finished', attention_actor: 'you', attention_ack: 'look', ...waits });
  assert.equal(waitingTasks(heldReads([late], 5000)).length, 0);
  assert.equal(waitingTasks(heldReads([answered()], 6000)).length, 0);
  const confirmed = answered({ agent_status: 'done', since: '160', stage: 'toi', lane: 'running', bot: 'available' });
  assert.equal(heldReads([confirmed], 7000)[0], confirmed);
  assert.deepEqual(readHolds.get().holds, {});
  holdRead(answered(), ended, 1000);
  const next = { ...late, since: '300' };
  assert.equal(waitingTasks(heldReads([next], 8000)).length, 1);
  holdRead(answered(), ended, 1000);
  assert.equal(waitingTasks(heldReads([{ ...late, attention: 'report', attention_ack: 'answer', asks: 'Merge?' }], 8000)).length, 1);
  holdRead(answered(), ended, 1000);
  assert.equal(waitingTasks(heldReads([late], 1000 + 61 * 1000)).length, 1);
});
