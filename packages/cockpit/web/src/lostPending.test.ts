import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOPE_MS, LOST_MS, awaitingAnswer, failedPending, lastGone, lostPending, refusedPending, threadTaken } from './lostPending.ts';

const sent = { id: 'p', role: 'user', text: 'hi', time: 100, state: 'sent' };

test('a sent text still missing 60 s later is lost', () => {
  assert.equal(lostPending([sent], 100000 + LOST_MS, 0)[0].state, 'lost');
  assert.equal(lostPending([sent], 100000 + LOST_MS - 1, 0)[0].state, 'sent');
});

test('the 60 s start again when the agent goes idle', () => {
  const idleSince = 500000;
  assert.equal(lostPending([sent], idleSince + LOST_MS - 1, idleSince)[0].state, 'sent');
  assert.equal(lostPending([sent], idleSince + LOST_MS, idleSince)[0].state, 'lost');
});

test('a text still sending is not lost, and nothing late keeps the same list', () => {
  const pending = [{ ...sent, state: 'sending' }];
  assert.equal(lostPending(pending, 10 ** 9, 0), pending);
});

test('a text whose feedback job failed is lost at once, a later one is not', () => {
  const later = { ...sent, id: 'q', time: 200 };
  const marked = failedPending([sent, later], 150);
  assert.deepEqual(marked.map((message) => message.state), ['lost', 'sent']);
  const none = [sent];
  assert.equal(failedPending(none, 0), none);
});

test('a message held until the turn ends is never lost while it waits', () => {
  const held = { id: 'held-1', role: 'user', text: 'then add tests', time: 1, state: 'held', held: '1' };
  assert.deepEqual(lostPending([held], 10 * LOST_MS, 0), [held]);
  assert.deepEqual(failedPending([held], 5), [held]);
});

test('a text waiting for a card action is never lost while it waits, but is when its job fails (#1152)', () => {
  const waiting = { ...sent, state: 'waiting' };
  assert.deepEqual(lostPending([waiting], 10 * LOST_MS, 0), [waiting]);
  assert.equal(failedPending([waiting], 150)[0].state, 'lost');
});

test('a refused text stays, not delivered, with its reason; a send that never left goes', () => {
  const other = { ...sent, id: 'q' };
  assert.deepEqual(refusedPending([sent, other], 'p', '#45: already committing'), [{ ...sent, state: 'lost', detail: '#45: already committing' }, other]);
  assert.deepEqual(refusedPending([sent, other], 'p', ''), [other]);
});

test("only a text that went to the agent awaits its answer: omac's queued notices, a lost or a waiting one never say it works (#1699)", () => {
  const held = { id: 'held-1', role: 'user', text: '[omac] What moved in your tasks', time: 1, state: 'held', held: '1' };
  assert.equal(awaitingAnswer([held, { ...sent, state: 'lost' }, { ...sent, state: 'waiting' }]), 0);
  assert.equal(awaitingAnswer([held, sent, { ...held, state: 'sending' }]), 2);
  assert.equal(awaitingAnswer(undefined), 0);
});

test('the thread being answered follows the last text gone to the agent, never an old lost or held one', () => {
  const lost = { ...sent, id: 'l', state: 'lost' };
  const held = { ...sent, id: 'h', state: 'held' };
  assert.equal(lastGone([lost]), undefined);
  assert.equal(lastGone([sent, lost, held]), sent);
  assert.equal(lastGone(undefined), undefined);
});

test("a message whose thread starts, or waits for a place, is neither lost nor said to have the companion at work (#1862)", () => {
  for (const state of ['opening', 'full']) {
    const message = { ...sent, state };
    assert.deepEqual(lostPending([message], 10 * LOST_MS, 0), [message]);
    assert.equal(awaitingAnswer([message]), 0);
  }
});

test('a thread shows its agent at work from your message read until the Core says so, then as the Core says', () => {
  const last = { kind: 'you', message: { ...sent, id: 'u2' } };
  assert.equal(threadTaken(last, 'u1', 101000), true, 'read, the Core has not looked yet');
  assert.equal(threadTaken(last, 'u2', 101000), false, 'seen at work on it: its end is the end');
  assert.equal(threadTaken({ ...last, kind: 'agent' }, 'u1', 101000), false, 'answered');
  assert.equal(threadTaken(last, undefined, 100000 + HOPE_MS), false, 'nothing came');
  assert.equal(threadTaken(undefined, undefined, 101000), false);
});
