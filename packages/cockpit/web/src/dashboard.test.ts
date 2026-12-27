import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectOrchestrator, threadGroupOf, threadGroups } from './dashboard.ts';
import type { Task } from './types.ts';

// The groups read the Core's look of each task (packages/code/core/taskLook.ts): its lane, its face, asleep.
const task = (fields: Partial<Task> & { path: string; stage: string }): Task => ({ project: 'shop', root: '/shop', since: '100', bot: 'available', ...fields }) as Task;
const waits = { waits_on_you: '1', wait_kind: 'question', lane: 'waiting', bot: 'waiting' };
const runs = { lane: 'running', bot: 'working', working: '1' };

test('a task goes to the group of its lane as the Core says it', () => {
  assert.equal(threadGroupOf(task({ path: 'a', stage: 'toi', ...waits })), 'waiting');
  assert.equal(threadGroupOf(task({ path: 'b', stage: 'working', ...runs })), 'running');
  assert.equal(threadGroupOf(task({ path: 'c', stage: 'review', lane: 'running' })), 'running');
  assert.equal(threadGroupOf(task({ path: 'd', stage: 'cleanup', lane: 'done' })), 'done');
  assert.equal(threadGroupOf(task({ path: 'e', stage: 'merge', pr: '7', ...waits }), { moves: { e: { to: 'merging', from: 'merge', at: 0 } } }), 'running');
});

test('an asleep, paused or set aside task rests, whatever its lane', () => {
  assert.equal(threadGroupOf(task({ path: 'a', stage: 'working', ...runs, asleep_since: '100' })), 'resting');
  assert.equal(threadGroupOf(task({ path: 'b', stage: 'toi', ...waits, bot: 'paused' })), 'resting');
  assert.equal(threadGroupOf(task({ path: 'c', stage: 'parked', lane: 'parked' })), 'resting');
});

test('an orchestrator goes where its avatar says: it asks, it works, or it rests', () => {
  const companion = { stage: 'main', orchestrator: '1', companion: '1', lane: '' };
  assert.equal(threadGroupOf(task({ path: 'a', ...companion, bot: 'waiting', waits_on_you: '1' })), 'waiting');
  assert.equal(threadGroupOf(task({ path: 'b', ...companion, bot: 'working' })), 'running');
  assert.equal(threadGroupOf(task({ path: 'c', ...companion, bot: 'available' })), 'resting');
});

test('For you puts the longest wait first, the other groups the latest first', () => {
  const groups = threadGroups([
    task({ path: 'new-ask', stage: 'toi', since: '300', ...waits }), task({ path: 'old-ask', stage: 'toi', since: '100', ...waits }),
    task({ path: 'old-run', stage: 'working', since: '100', ...runs }), task({ path: 'new-run', stage: 'working', since: '300', ...runs }),
  ]);
  assert.deepEqual(groups.map((group) => [group.id, group.tasks.map((one) => one.path)]), [
    ['waiting', ['old-ask', 'new-ask']], ['running', ['new-run', 'old-run']], ['resting', []], ['done', []],
  ]);
});

test('a project hands a text to its own orchestrator, never to a task or another project\'s', () => {
  const boss = task({ path: '/shop', stage: 'main', orchestrator: '1' });
  const tasks = [task({ path: '/shop/a', stage: 'working' }), task({ path: '/blog', stage: 'main', orchestrator: '1', root: '/blog' }), boss];
  assert.equal(projectOrchestrator(tasks, '/shop'), boss);
  assert.equal(projectOrchestrator(tasks, '/wiki'), null);
  assert.equal(projectOrchestrator([tasks[0]], '/shop'), null);
});
