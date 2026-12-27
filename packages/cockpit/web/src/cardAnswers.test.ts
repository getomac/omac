import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerAgain, answerAsked, answerCard, newCardStore, pointKey } from './cardAnswers.ts';
import { CHAT_CARD, askAway, followedCards } from './decisionDeck.ts';

const ASKED = { chatKey: `${CHAT_CARD}/acme/42:100`, point: { id: 'p1', root: '/acme' } };
const POINT = pointKey('p1');
const away = (store: ReturnType<typeof newCardStore>, chatKey = ASKED.chatKey) => askAway(store.get().answered[chatKey], store.get().answered[POINT]);
const settled = () => new Promise((done) => setImmediate(done));

test('a question answered in its chat does not show again while the Core still gives it; the next one does', async () => {
  const store = newCardStore();
  await answerAsked(store, { ...ASKED, gone: true }, async () => true);
  await settled();
  assert.equal(away(store), true);
  // The lists forget their point first, the chat has not read the report again yet.
  store.set({ answered: followedCards(store.get().answered, new Set(), new Map()) });
  assert.equal(away(store), true);
  assert.equal(away(store, `${CHAT_CARD}/acme/42:200`), false);
});

test('a question answered from a list leaves its chat while it is sent and once it is taken', async () => {
  const store = newCardStore();
  let taken = () => {};
  const sent = answerCard(store, POINT, { answer: 'answer', root: '/acme' }, () => new Promise<void>((done) => (taken = done)));
  assert.equal(away(store), true);
  taken();
  await sent;
  assert.equal(away(store), true);
});

test('an answer that did not go brings the question back with its error and its draft', async () => {
  const store = newCardStore();
  store.set({ drafts: { [ASKED.chatKey]: { text: 'By mail' } } });
  await assert.rejects(answerAsked(store, { ...ASKED, gone: true }, async () => { throw new Error('offline'); }));
  await settled();
  assert.equal(away(store), false);
  assert.equal(store.get().answered[ASKED.chatKey].error, 'offline');
  assert.equal(store.get().answered[POINT].error, 'offline');
  assert.deepEqual(store.get().drafts[ASKED.chatKey], { text: 'By mail' });
});

test('« Try again » in the list sends the answer of the chat again, once, and both follow it', async () => {
  const store = newCardStore();
  let sends = 0;
  const send = async () => {
    sends += 1;
    if (sends < 3) throw new Error(`offline ${sends}`);
  };
  await assert.rejects(answerAsked(store, ASKED, send));
  await settled();
  const again = answerAgain(store, POINT);
  await assert.rejects(again!());
  await settled();
  assert.deepEqual([sends, store.get().answered[POINT].error, store.get().answered[ASKED.chatKey].error], [2, 'offline 2', 'offline 2']);
  await answerAgain(store, POINT)!();
  await settled();
  assert.equal(sends, 3);
  assert.deepEqual([away(store), store.get().answered[POINT].taken, store.get().answered[ASKED.chatKey].taken], [true, true, true]);
  assert.equal(answerAgain(store, POINT), undefined);
});

test('what is written in the chat since is not sent by « Try again »', async () => {
  const store = newCardStore();
  await assert.rejects(answerAsked(store, ASKED, async () => { throw new Error('offline'); }));
  await settled();
  store.set({ drafts: { [ASKED.chatKey]: { text: 'something else' } } });
  assert.equal(answerAgain(store, POINT), undefined);
});
