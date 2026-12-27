import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHAT_CARD, answeredCard, awayCards, deckOrder, doingNow, exitSide, failedCard, followedCards, isBack, keptPlaces, slidCard, takenCard } from './decisionDeck.ts';

test('an answer that accepts leaves to the right, any other to the left', () => {
  const cases: [string, 'right' | 'left'][] = [
    // proposals: task, merge, mail, Slack, event, Asana, manual, external, cockpit
    ['accept', 'right'], ['self', 'right'], ['retry', 'right'], ['agent', 'right'], ['group', 'right'], ['refuse', 'left'],
    // the points of the tasks: plan, permission, question
    ['approve', 'right'], ['allow', 'right'], ['answer', 'right'], ['deny', 'left'],
    // the To-do feed's own
    ['dismiss', 'left'], ['later', 'left'],
    // what nobody knows yet is not taken as a yes
    ['something new', 'left'],
  ];
  for (const [answer, side] of cases) assert.equal(exitSide(answer), side, answer);
});

test("the deck puts the tasks' points first, the oldest first, then the proposals in their order", () => {
  const order = deckOrder({
    points: [{ id: 'late', since: 30 }, { id: 'early', since: 10 }],
    proposals: [4, 9],
  });
  assert.deepEqual(order, ['point:early', 'point:late', 'proposal:4', 'proposal:9']);
});

const KEY = 'proposal:4';
const merged = (gone = false) => answeredCard({}, KEY, { answer: 'accept', doing: 'Merging PR #214', root: '/acme', gone });
const listed = new Set([KEY]);
const run = (state: string, more = {}) => new Map([[KEY, { state, ...more }]]);

test('a card answered holds no place once its slide is over, the Core silent and the data still listing it', () => {
  const sliding = merged();
  assert.deepEqual([...awayCards(sliding)], []);
  const slid = followedCards(slidCard(sliding, KEY), listed, run('pending'));
  assert.deepEqual([...awayCards(slid)], [KEY]);
  assert.deepEqual(doingNow(slid, ['/acme']), ['Merging PR #214']);
  assert.deepEqual(doingNow(slid, ['/other']), []);
});

test('a card whose answer is not taken is back with the reason, before or after its slide', () => {
  for (const cards of [merged(), slidCard(merged(), KEY)]) {
    const back = failedCard(cards, KEY, 'the Core does not answer');
    assert.deepEqual([...awayCards(back)], []);
    assert.equal(isBack(back[KEY]), true);
    // The slide that ends after the failure does not take the card away again.
    assert.deepEqual([...awayCards(slidCard(back, KEY))], []);
    assert.equal(followedCards(back, listed, run('pending')), back);
  }
  assert.deepEqual(failedCard(merged(), KEY, ''), {});
});

test('a card stays away between the answer and the next read, and is forgotten once the data drops it', () => {
  const taken = takenCard(slidCard(merged(), KEY), KEY);
  assert.deepEqual([...awayCards(followedCards(taken, listed, run('pending')))], [KEY]);
  assert.deepEqual([...awayCards(followedCards(taken, listed, new Map()))], [KEY]);
  assert.deepEqual(followedCards(taken, new Set(), new Map()), {});
});

test('a run that fails after the answer brings its card back; one that ends well forgets it', () => {
  const taken = takenCard(slidCard(merged(), KEY), KEY);
  const running = followedCards(taken, new Set(), run('accepted'));
  assert.deepEqual(doingNow(running, ['/acme']), ['Merging PR #214']);
  const back = followedCards(running, new Set(), run('failed', { result: 'a red check' }));
  assert.equal(back[KEY].error, 'a red check');
  assert.deepEqual([...awayCards(back)], []);
  assert.deepEqual(followedCards(running, new Set(), run('done')), {});
  // Dismissed or retried from elsewhere, a card that came back is no longer shown.
  assert.deepEqual(followedCards(back, new Set(), run('refused')), {});
});

test('a card only put off is left to the feed marks, so it shows again at its hour', () => {
  const later = takenCard(answeredCard({}, KEY, { answer: 'later', doing: '', root: '/acme' }), KEY);
  assert.deepEqual(Object.keys(followedCards(later, listed, run('pending'))), [KEY]);
  assert.deepEqual(followedCards(slidCard(later, KEY), listed, run('pending')), {});
});

test('a question answered in its chat stays away until its chat lets it go', () => {
  const key = `${CHAT_CARD}/acme/42`;
  const taken = takenCard(answeredCard({}, key, { answer: 'answer', doing: '', root: '', gone: true }), key);
  assert.equal(followedCards(taken, new Set(), new Map()), taken);
});

test('an action handed to the agent, then handed back by it, shows again', () => {
  const taken = takenCard(slidCard(merged(), KEY), KEY);
  const handed = followedCards(taken, new Set(), run('accepted', { handed: 'agent' }));
  assert.deepEqual([...awayCards(followedCards(handed, listed, run('pending', { handed: 'returned' })))], []);
});

test('a card that leaves keeps its place among the rows until it is closed', () => {
  assert.deepEqual(keptPlaces(['a', 'b', 'c'], ['a', 'c'], new Set(['b'])), ['a', 'b', 'c']);
  assert.deepEqual(keptPlaces(['a', 'b'], ['b', 'd'], new Set(['a'])), ['a', 'b', 'd']);
  assert.deepEqual(keptPlaces(['a', 'b'], ['b'], new Set()), ['b']);
});
