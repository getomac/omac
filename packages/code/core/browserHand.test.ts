import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDLE_MS, LINK_MS, WARN_MS, agentHand, callAfter, forgotten, gestureEnded, give, here, mayAct, take, warnedAt } from './browserHand.ts';

test('one acts at a time: a hand asked during a gesture waits for its end', () => {
  const asked = take(agentHand(), 'mac', true, 1000);
  assert.equal(asked.who, 'asked');
  assert.equal(mayAct(asked, 'mac'), false);
  const mine = gestureEnded(asked, 2000);
  assert.equal(mine.who, 'user');
  assert.equal(mayAct(mine, 'mac'), true);
  assert.equal(mayAct(mine, 'phone'), false);
  assert.equal(gestureEnded(agentHand(), 2000).who, 'agent');
});

test('another screen of the user takes the hand from the first one', () => {
  const phone = take(take(agentHand(), 'mac', false, 0), 'phone', false, 10);
  assert.deepEqual([mayAct(phone, 'mac'), mayAct(phone, 'phone')], [false, true]);
});

test('a forgotten hand goes back: 2 minutes without its screen, 10 without a gesture', () => {
  let hand = take(agentHand(), 'mac', false, 0);
  assert.equal(forgotten(hand, LINK_MS - 1), false);
  assert.equal(forgotten(hand, LINK_MS), true);
  hand = here(hand, 'mac', LINK_MS - 1);
  assert.equal(forgotten(hand, LINK_MS), false);
  assert.equal(here(hand, 'phone', LINK_MS).hereAt, LINK_MS - 1);
  hand = here(hand, 'mac', IDLE_MS - 1);
  assert.equal(warnedAt(hand, IDLE_MS - WARN_MS - 1), undefined);
  assert.equal(warnedAt(hand, IDLE_MS - WARN_MS), IDLE_MS);
  assert.equal(forgotten(hand, IDLE_MS - 1), false);
  assert.equal(forgotten(hand, IDLE_MS), true);
  assert.equal(forgotten(agentHand(), IDLE_MS * 10), false);
});

test('the first call after the hand is told of it, and one that aims at the page before is not run', () => {
  const back = give(take(agentHand(), 'mac', false, 0));
  assert.equal(back.who, 'agent');
  assert.equal(callAfter(back, 'snapshot'), 'told');
  assert.equal(callAfter(back, 'click'), 'stale');
  assert.equal(callAfter(agentHand(), 'click'), 'run');
  assert.equal(give(take(agentHand(), 'mac', true, 0)).back, false);
});
