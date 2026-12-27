import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardPoint } from '@omac/cockpit/web/decisionPoints.ts';
import { shownAt } from '@omac/cockpit/web/route.ts';
import type { Task, WatchInfo } from '@omac/cockpit/web/types.ts';
import { bubbleStatus, inBackground, companionHome, homeDecisions, homeWatches } from './companionBubble.ts';

const task = (fields: Partial<Task>) => ({ path: '', root: '/w/acme', project: 'acme', companion: '0', ...fields }) as Task;
const COMPANION = task({ path: '/w/acme', companion: '1' });
const WORK = task({ path: '/w/acme-12-fix', root: '/w/acme' });
const TASKS = [COMPANION, WORK];
const HOME = { view: 'agents', task: '', item: { kind: 'home', id: 'acme' }, project: '', tab: '' };

test("every way to a companion opens its project's home page, never a full-screen chat (#1736)", () => {
  const ways: Record<string, string> = {
    'an address to its chat': shownAt('/agents', `?task=${encodeURIComponent(COMPANION.path)}`).task,
    'a notification card, from any view': shownAt('/agents', `?task=${encodeURIComponent(COMPANION.path)}`).task,
    'its row in the Agents list': COMPANION.path,
    "To do's « Work on it »": TASKS.find((one) => one.root === '/w/acme' && one.companion === '1')?.path ?? '',
  };
  for (const [way, path] of Object.entries(ways)) assert.deepEqual(companionHome(path, TASKS), HOME, way);
  assert.equal(companionHome(WORK.path, TASKS), null, 'a task keeps its own chat');
  assert.equal(companionHome('/w/gone', TASKS), null, 'a task no one knows stays as it was');
  assert.equal(companionHome('', TASKS), null);
});

test("a companion without a project name opens the home page by its folder's name", () => {
  const nameless = task({ path: '/w/beta/', root: '/w/beta/', project: '', companion: '1' });
  assert.deepEqual(companionHome(nameless.path, [nameless])?.item, { kind: 'home', id: 'beta' });
});

test("the Project tab's badge counts the decisions of this project alone", () => {
  const point = (id: string, root: string) => ({ id, root }) as CardPoint;
  const roots = ['/w/acme', '/w/acme/dev/shop'];
  const decisions = homeDecisions({
    roots,
    off: new Set(['proposal:4', 'point:p3']),
    proposals: [
      { id: 1, state: 'pending', root: '/w/acme' }, { id: 2, state: 'pending', root: '/w/other' }, { id: 3, state: 'done', root: '/w/acme' },
      { id: 4, state: 'pending', root: '/w/acme' }, { id: 5, state: 'pending', root: '/w/acme/dev/shop' },
    ],
    points: [point('p1', '/w/acme/dev/shop'), point('p2', '/w/other'), point('p3', '/w/acme')],
  });
  assert.deepEqual(decisions.proposals, [1, 5], 'pending, in the project or its repos, not put off');
  assert.deepEqual(decisions.points.map((one) => one.id), ['p1']);
});

test("the chat's head says the companion's live status", () => {
  assert.equal(bubbleStatus({ asleep: true, bot: 'waiting', streaming: false }), 'asleep');
  assert.equal(bubbleStatus({ asleep: false, bot: 'waiting', streaming: false }), 'waiting');
  assert.equal(bubbleStatus({ asleep: false, bot: 'working', streaming: true }), 'writing');
  assert.equal(bubbleStatus({ asleep: false, bot: 'working', streaming: false }), 'thinking');
  assert.equal(bubbleStatus({ asleep: false, bot: 'available', streaming: false }), 'ready');
});

test('a companion at work on nothing but work in the background shows available (#1863)', () => {
  assert.equal(inBackground('working', 'waiting'), true);
  assert.equal(inBackground('working', 'tool'), false);
  assert.equal(inBackground('waiting', 'waiting'), false, 'a question for you comes first');
  assert.equal(inBackground('available', undefined), false);
});

test("the home's « Alerts under way » lists the project's active watches: reminders by date, then the latest events", () => {
  const watch = (id: number, fields: Partial<WatchInfo>) => ({ id, root: '/w/acme', state: 'active', event: 'done', dueAt: null, ...fields }) as WatchInfo;
  const list = homeWatches([
    watch(1, {}), watch(2, { event: 'time', dueAt: 300 }), watch(3, { root: '/w/other' }), watch(4, { state: 'fired' }),
    watch(5, { root: '/w/acme/dev/shop', event: 'ready' }), watch(6, { event: 'time', dueAt: 100 }),
  ], ['/w/acme', '/w/acme/dev/shop']);
  assert.deepEqual(list.map((one) => one.id), [6, 2, 5, 1]);
});
