process.env.TZ = 'Europe/Paris';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type FeedMark, type TodoItem, enterAccepts, greetingOf, laterAt, laterChoices, nextWaiting, offFeed, todoFeed, todoProjects } from './todo.ts';

const at = (local: string) => new Date(local).getTime() / 1000;
const NOW = at('2026-12-01T15:00:00');
const item = (key: string, extra: Partial<TodoItem> = {}): TodoItem => ({ key, filter: 'proposals', source: 'omac', title: key, from: '', importance: 1, dueAt: null, createdAt: NOW - 3600, ...extra });
const mark = (key: string, extra: Partial<FeedMark>): FeedMark => ({ key, title: '', source: '', snoozedUntil: null, wokenAt: null, dismissedAt: null, vote: '', votedAt: null, ...extra });

test('a card put off leaves the feed and the badge, and is back once its hour came', () => {
  const items = [item('proposal:1'), item('proposal:2', { importance: 3 })];
  const marks = [mark('proposal:1', { snoozedUntil: at('2026-12-01T18:00:00') })];
  const now = todoFeed(items, marks, NOW);
  assert.deepEqual(now.feed.map((one) => one.key), ['proposal:2']);
  assert.deepEqual(now.later.map((one) => [one.key, one.until]), [['proposal:1', at('2026-12-01T18:00:00')]]);
  assert.equal(now.pending, 1);
  const tonight = todoFeed(items, marks, at('2026-12-01T18:00:00'));
  assert.deepEqual(tonight.feed.map((one) => one.key), ['proposal:2', 'proposal:1']);
  assert.equal(tonight.pending, 2);
});

test('the cards out of the feed, for another view of them: put off until a later hour, or set aside', () => {
  const marks = [mark('proposal:1', { snoozedUntil: NOW + 60 }), mark('proposal:2', { snoozedUntil: NOW - 60 }), mark('point:3', { dismissedAt: NOW - 60 }), mark('proposal:4', { vote: 'up' })];
  assert.deepEqual([...offFeed(marks, NOW)], ['proposal:1', 'point:3']);
});

test('the badge counts only the cards waiting: not settled, put off or set aside, whatever the filter', () => {
  const items = [
    item('point:a', { filter: 'agents', importance: 2 }),
    item('proposal:3', { settledAt: NOW - 60 }),
    item('proposal:4'),
    item('proposal:5', { filter: 'routines' }),
    item('proposal:6', { settledAt: at('2026-11-30T10:00:00') }),
  ];
  const marks = [mark('proposal:4', { dismissedAt: NOW - 10 }), mark('proposal:5', { snoozedUntil: NOW + 600 })];
  const feed = todoFeed(items, marks, NOW, 'agents');
  assert.equal(feed.pending, 1);
  assert.deepEqual(feed.feed.map((one) => one.key), ['point:a'], 'the filter keeps its kind');
  assert.deepEqual(todoFeed(items, marks, NOW).feed.map((one) => one.key), ['point:a'], 'only what waits');
  assert.deepEqual(todoFeed(items, marks, NOW).done.map((one) => one.key), ['proposal:3'], 'settled today: Done today; yesterday: gone to the History');
});

test('the list: what waits by urgency and importance (rank.ts), the oldest first; a card settled moves to Done today, the last one first', () => {
  const items = [
    item('proposal:old', { createdAt: NOW - 5 * 3600 }),
    item('proposal:new', { createdAt: NOW - 60 }),
    item('point:a', { importance: 2 }),
    item('proposal:due', { dueAt: NOW + 3600 }),
    item('proposal:morning', { settledAt: at('2026-12-01T09:00:00') }),
  ];
  const before = todoFeed(items, [], NOW);
  assert.deepEqual(before.feed.map((one) => one.key), ['proposal:due', 'point:a', 'proposal:old', 'proposal:new'], 'a deadline in an hour first');
  assert.equal(before.pending, 4);
  const settled = items.map((one) => (one.key === 'proposal:due' ? { ...one, settledAt: NOW } : one));
  const after = todoFeed(settled, [], NOW);
  assert.deepEqual(after.feed.map((one) => one.key), ['point:a', 'proposal:old', 'proposal:new'], 'the others keep their order');
  assert.deepEqual(after.done.map((one) => one.key), ['proposal:due', 'proposal:morning'], 'the card just settled on top of Done today');
  assert.equal(after.pending, 3);
});

test('Later offers tonight 6 pm, tomorrow 9 am, Monday 9 am, or an hour typed', () => {
  const offered = (now: number) => laterChoices(now).map((one) => [one.key, one.at]);
  assert.deepEqual(offered(NOW), [['hour', NOW + 3600], ['tonight', at('2026-12-01T18:00:00')], ['tomorrow', at('2026-12-02T09:00:00')], ['monday', at('2026-12-07T09:00:00')], ['week', at('2026-12-08T09:00:00')]]);
  assert.deepEqual(offered(at('2026-12-01T19:00:00')).map(([key]) => key), ['hour', 'tomorrow', 'monday', 'week'], 'past 6 pm: no more tonight');
  assert.deepEqual(offered(at('2026-12-06T10:00:00')).map(([key]) => key), ['hour', 'tonight', 'tomorrow', 'week'], 'on a Sunday, tomorrow is Monday: said once');
  assert.deepEqual(offered(at('2026-12-07T08:00:00')).at(-1), ['monday', at('2026-12-14T09:00:00')], 'on a Monday: the next one, which is in a week');
  assert.equal(laterAt(NOW, '2026-12-20T16:30'), at('2026-12-20T16:30:00'));
  assert.equal(laterAt(NOW, '2026-11-30T08:00'), null, 'a date past');
  assert.equal(laterAt(NOW, 'soon'), null);
});

test('the greeting says the first name set in the settings, and none when it is empty', () => {
  assert.deepEqual(greetingOf(20, 'Ann'), { part: 'evening', name: 'Ann' });
  assert.deepEqual(greetingOf(9, ' Ann '), { part: 'day', name: 'Ann' });
  assert.deepEqual(greetingOf(20, ''), { part: 'evening', name: '' });
  assert.deepEqual(greetingOf(9, '  '), { part: 'day', name: '' });
});

test('a card decided opens the next one still waiting in the order it had, else the first waiting', () => {
  assert.equal(nextWaiting(['a', 'b', 'c', 'd'], 'b', ['a', 'c', 'd']), 'c');
  assert.equal(nextWaiting(['a', 'b', 'c'], 'b', ['d', 'a']), 'd', 'the ones after it gone: the first waiting');
  assert.equal(nextWaiting(['a', 'b'], 'b', []), '', 'nothing waits');
});

// An element seen by closest() and matches(): its own selectors, then its parents'.
type Fake = { closest: (selector: string) => Fake | null; matches: (selector: string) => boolean };
const element = (selectors: string[], parent: Fake | null = null): Fake => {
  const self: Fake = {
    matches: (selector) => selector.split(',').some((one) => selectors.includes(one.trim())),
    closest: (selector) => (self.matches(selector) ? self : parent?.closest(selector) ?? null),
  };
  return self;
};

test('Enter accepts the card on top from the page, the list or anywhere in that card, except where Enter has its own action', () => {
  const body = element(['body']);
  const card = element(['.deck-slot[data-depth="0"]'], body);
  const accepts = (target: Fake) => enterAccepts(target as unknown as Element);
  assert.equal(accepts(body), true);
  assert.equal(accepts(element(['button', '.ld-row'], body)), true, 'a row of the list');
  assert.equal(accepts(card), true, 'the card clicked');
  assert.equal(accepts(element(['pre'], card)), true, 'a text of the card');
  for (const own of ['input', 'textarea', 'select', '[contenteditable="true"]', 'button', 'a[href]', 'summary', '[role="button"]']) {
    assert.equal(accepts(element([own], card)), false, own);
    assert.equal(accepts(element(['span'], element([own], card))), false, `inside ${own}`);
  }
  assert.equal(accepts(element(['button'], element(['.ld-row'], body))), false, 'Bring back, in a row put off');
  assert.equal(accepts(element(['nav'], body)), false, 'elsewhere on the page');
});

test("a project's cards alone, under the filter picked; the badge and the projects' counts stay whole (#2010)", () => {
  const items = [item('a', { project: 'Atelier', filter: 'agents' }), item('b', { project: 'Atelier' }), item('c', { project: 'Acme Mobile' }), item('d'), item('e', { project: 'Atelier', settledAt: NOW - 60 })];
  const keys = (list: TodoItem[]) => list.map((one) => one.key).sort();
  const atelier = todoFeed(items, [], NOW, 'all', 'Atelier');
  assert.deepEqual([keys(atelier.feed), keys(atelier.done), atelier.pending], [['a', 'b'], ['e'], 4]);
  assert.deepEqual(keys(todoFeed(items, [], NOW, 'agents', 'Atelier').feed), ['a']);
  assert.deepEqual(todoProjects(todoFeed(items, [], NOW).feed), [{ project: 'Atelier', count: 2 }, { project: 'Acme Mobile', count: 1 }]);
});
