import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookMove, lookedView } from './model.ts';
import { taskState } from './taskState.ts';
import { waitingCount } from './waiting.ts';
import type { Task } from './types.ts';

// Who acts on a task, and whether it waits on you, is the Core's (packages/code/core/taskLook.ts); a look is the page's
// own move until the state says it.
const task = (fields: Record<string, string> = {}) =>
  ({ path: '/w/shop/1', project: 'shop', root: '/w/shop', stage: 'toi', agent: 'shop-1', agent_status: 'done', attention: 'question', attention_actor: 'you', attention_ack: 'answer', asks: 'Ship it?', seen_stage: '-', waits_on_you: '1', wait_kind: 'question', lane: 'waiting', bot: 'waiting', ...fields }) as Task;

test('looking at a question does not take it out of Needs you: there is no seen stage to move to', () => {
  assert.equal(lookMove(task()), null);
  assert.deepEqual(lookMove(task({ attention: 'finished', attention_ack: 'look', asks: '', seen_stage: 'review' }), 5)?.to, 'review');
});

test('a look takes a card out of Needs you at once, on every screen, until the state says it', () => {
  const ready = task({ stage: 'merge', pr: '7', ci: 'pass', asks: '', attention: 'merge', attention_ack: 'look', wait_kind: 'merge' });
  assert.equal(taskState(ready).lane, 'waiting');
  assert.equal(taskState(lookedView(ready)).lane, 'running');
  assert.equal(taskState(lookedView(ready)).bot, 'available');
  assert.equal(waitingCount([lookedView(ready)], []), 0);
});
