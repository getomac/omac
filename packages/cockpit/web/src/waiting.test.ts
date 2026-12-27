import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kept } from './model.ts';
import { nextWaiting, waitingCount, waitingId, waitingItems } from './waiting.ts';
import type { Row, Task } from './types.ts';

// What waits on you is the Core's (waits_on_you, packages/code/core/taskLook.ts): a task waits unless it says otherwise here.
const task = (path: string, fields: Record<string, string> = {}) =>
  ({ path, project: 'p', stage: 'toi', since: '0', waits_on_you: '1', wait_kind: 'toi', lane: fields.companion ? '' : 'waiting', bot: 'waiting', ...fields }) as unknown as Task;
const runs = { waits_on_you: '', wait_kind: '', lane: 'running', bot: 'working' };
const review = (number: string, fields: Record<string, string> = {}) => ({ root: '/r', number, project: 'p', title: `PR ${number}`, requested: '1', ...fields }) as Row;
const ids = (tasks: Task[], reviews: Row[] = []) => waitingItems(tasks, reviews).map(waitingId);

test('orchestrators first, then the For you lane by stage and age, then reviews', () => {
  const tasks = [
    task('/merge', { stage: 'merge', since: '10' }),
    task('/late', { since: '300' }),
    task('/early', { since: '100' }),
    task('/orch', { stage: 'toi', orchestrator: '1', companion: '1', since: '500' }),
    task('/running', { stage: 'working', ...runs }),
  ];
  assert.deepEqual(ids(tasks, [review('7')]), ['/orch', '/early', '/late', '/merge', '/r#7']);
});

test('the count is the length of the list, reviews not asked of you left out', () => {
  const tasks = [task('/a'), task('/b', { stage: 'ci', ...runs })];
  const reviews = [review('1'), review('2', { requested: '0' })];
  assert.equal(waitingCount(tasks, reviews), 2);
  assert.equal(waitingCount([], []), 0);
});

test('a task the Core does not say waits is not counted, whatever its stage or its PR asks', () => {
  const tasks = [task('/a'), task('/parked', { stage: 'parked', ci: 'fail', mergeable: 'conflicting', waits_on_you: '', lane: 'parked' })];
  assert.deepEqual(ids(tasks), ['/a']);
  assert.equal(waitingCount(tasks, []), 1);
});

test('the next target skips what is open, and is null when nothing waits', () => {
  const items = waitingItems([task('/a', { since: '1' }), task('/b', { since: '2' })], []);
  assert.equal(waitingId(nextWaiting(items, '')!), '/a');
  assert.equal(waitingId(nextWaiting(items, '/a')!), '/b');
  assert.equal(nextWaiting(items.slice(0, 1), '/a'), null);
  assert.equal(nextWaiting([], ''), null);
});

test('a project excluded on the Backlog still waits on you, while the Backlog hides its issues', () => {
  const excluded = { query: '', projects: [], excluded: ['p'] };
  assert.equal(kept({ project: 'p', number: '1', title: 'An issue' }, excluded), false);
  assert.deepEqual(ids([task('/a')], [review('7')]), ['/a', '/r#7']);
});
