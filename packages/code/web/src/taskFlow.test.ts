import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseOf, commitsOf, flowMoment, mergePhase, prNumberOf, showsTurnFiles, stepShown, taskFlow } from './taskFlow.ts';
import type { Activity } from '@omac/cockpit/web/trail.ts';
import type { Task } from '@omac/cockpit/web/types.ts';

const task = (fields: Record<string, string> = {}) =>
  ({ path: '/w/shop/12-x', project: 'shop', root: '/w/shop', stage: 'working', issue: '12', title: 'Fix it', branch: '12-fix-it', ahead: '0', pr: '-', ci: '-', checks: '-', review: '-', mergeable: '-', draft: '-', merged_at: '-', unpushed: '0', ...fields }) as Task;

const states = (fields: Record<string, string>) => taskFlow(task(fields)).steps.map((step) => `${step.id}:${step.state}`).join(' ');

test('a task at work has its issue, its branch running and nothing past it', () => {
  assert.equal(states({}), 'issue:done branch:now pr:todo review:todo merge:todo');
  assert.equal(taskFlow(task()).now, 'branch');
});

const shown = (fields: Record<string, string>) => {
  const one = task(fields);
  return taskFlow(one).steps.filter((step) => stepShown(one, step)).map((step) => step.id).join(' ');
};

test('the card draws only the steps that happened or happen, none that is only to come', () => {
  assert.equal(shown({}), 'issue branch');
  assert.equal(shown({ issue: '-', branch: '-' }), '');
  assert.equal(shown({ ahead: '3', stage: 'ship' }), 'issue branch');
  assert.equal(shown({ ahead: '3', stage: 'ship', pr: '40', ci: 'pending' }), 'issue branch pr');
  assert.equal(shown({ ahead: '3', stage: 'ship', pr: '40', ci: 'pass', mergeable: 'mergeable' }), 'issue branch pr merge');
  assert.equal(shown({ ahead: '3', stage: 'ship', pr: '40', ci: 'pass', review: 'approved' }), 'issue branch pr review merge');
  assert.equal(shown({ ahead: '3', stage: 'ship', pr: '40', ci: 'pass', review: 'changes_requested' }), 'issue branch pr review');
  assert.equal(shown({ ahead: '3', stage: 'ship', pr: '40', ci: 'pass', mergeable: 'conflicting' }), 'issue branch pr merge');
  assert.equal(shown({ pr: '-', pr_url: 'https://github.com/o/r/pull/40', merged_at: '1700000000', stage: 'done' }), 'issue branch pr merge');
});

test('a task with no issue and no branch says nothing it does not know', () => {
  assert.equal(states({ issue: '-', branch: '-' }), 'issue:todo branch:todo pr:todo review:todo merge:todo');
});

test('a branch with commits but no PR is done, the PR next', () => {
  assert.equal(states({ ahead: '3', stage: 'ship' }), 'issue:done branch:done pr:wait review:todo merge:todo');
});

test('checks under way keep the PR running with their count', () => {
  const flow = taskFlow(task({ ahead: '3', pr: '41', ci: 'pending', checks: '2/5', stage: 'ci' }));
  assert.equal(flow.steps.map((step) => step.state).join(' '), 'done done now wait todo');
  assert.deepEqual(flow.steps[2].checks, { done: 2, total: 5 });
  assert.equal(flow.now, 'pr');
});

test('a red CI marks the PR bad', () => {
  assert.equal(states({ ahead: '3', pr: '41', ci: 'fail', checks: '5/5' }), 'issue:done branch:done pr:bad review:wait merge:todo');
});

test('changes requested mark the review bad, conflicts the merge', () => {
  assert.equal(states({ pr: '41', ci: 'pass', review: 'changes_requested', mergeable: 'conflicting' }), 'issue:done branch:done pr:done review:bad merge:bad');
  assert.equal(taskFlow(task({ pr: '41', ci: 'pass', mergeable: 'CONFLICTING' })).now, 'merge');
});

test('a green, approved, mergeable PR is ready to merge', () => {
  const flow = taskFlow(task({ pr: '41', ci: 'pass', review: 'approved', mergeable: 'mergeable', stage: 'merge' }));
  assert.equal(flow.steps.map((step) => step.state).join(' '), 'done done done done wait');
  assert.equal(flow.ready, true);
});

test('a PR merging runs the last step, a merged one has them all done', () => {
  assert.equal(states({ pr: '41', ci: 'pass', stage: 'merging' }), 'issue:done branch:done pr:done review:done merge:now');
  assert.equal(states({ pr: '41', stage: 'cleanup', merged_at: '2026-12-01T10:00:00Z' }), 'issue:done branch:done pr:done review:done merge:done');
  assert.equal(taskFlow(task({ pr: '41', merged_at: '2026-12-01T10:00:00Z' })).now, null);
});

test('a draft PR waits on being marked ready', () => {
  const flow = taskFlow(task({ pr: '41', draft: '1', ci: 'pass' }));
  assert.equal(flow.steps[2].draft, true);
  assert.equal(flow.steps[3].state, 'todo');
});

test('the merge plays once: launched when it starts, landed when the PR is merged, never on a first look', () => {
  const ready = taskFlow(task({ pr: '41', ci: 'pass', mergeable: 'mergeable', stage: 'merge' }));
  const merging = taskFlow(task({ pr: '41', ci: 'pass', stage: 'merging' }));
  const merged = taskFlow(task({ pr: '41', stage: 'cleanup', merged_at: '2026-12-01T10:00:00Z' }));
  assert.equal(flowMoment(null, merged), null);
  assert.equal(flowMoment(ready, merging), 'launch');
  assert.equal(flowMoment(merging, merged), 'landed');
  assert.equal(flowMoment(ready, merged), 'landed');
  assert.equal(flowMoment(merged, merged), null);
  assert.equal(flowMoment(merging, merging), null);
  assert.equal(flowMoment(ready, ready), null);
});

const READY = { ahead: '3', pr: '41', ci: 'pass', checks: '5/5', review: 'approved', mergeable: 'MERGEABLE', stage: 'merge' };
const idle = { pressed: false, running: false };

test('the merge button is offered only to a PR ready to merge', () => {
  assert.equal(mergePhase(taskFlow(task(READY)), idle), 'ready');
  assert.equal(mergePhase(taskFlow(task({ ...READY, ci: 'not_required', checks: '-' })), idle), 'ready');
  assert.equal(mergePhase(taskFlow(task({ ...READY, ci: 'pending' })), idle), null);
  assert.equal(mergePhase(taskFlow(task({ ...READY, ci: 'fail' })), idle), null);
  assert.equal(mergePhase(taskFlow(task({ ...READY, mergeable: 'CONFLICTING' })), idle), null);
  assert.equal(mergePhase(taskFlow(task({ ...READY, mergeable: 'CONFLICTING' })), { ...idle, pressed: true }), null);
});

test('pressed, the merge merges at once, without lighting again the steps already done (#1671)', () => {
  const flow = taskFlow(task(READY));
  assert.equal(mergePhase(flow, { pressed: true, running: true }), 'merging');
  assert.equal(mergePhase(flow, { pressed: true, running: false }), 'merging');
});

test('a merge started elsewhere merges, and a merged PR is merged once its commits have come', () => {
  assert.equal(mergePhase(taskFlow(task({ ...READY, stage: 'merging' })), idle), 'merging');
  const merged = taskFlow(task({ ...READY, stage: 'cleanup', merged_at: '2026-12-03T10:00:00Z' }));
  assert.equal(mergePhase(merged, idle), 'merged');
  assert.equal(mergePhase(merged, { pressed: true, running: true }), 'merging');
  assert.equal(mergePhase(merged, { pressed: true, running: false }), 'merged');
});

test('the commits merged are those of the trail, each once, in order', () => {
  const step = (facts: Activity['trail']['steps'][number]['facts']) => ({ id: 'x', status: 'done' as const, started: null, ended: null, message: null, facts });
  const activity = { trail: { derived: false, delivery: {} as Activity['trail']['delivery'], steps: [
    step([{ kind: 'edit', file: 'a.ts' }, { kind: 'commit', sha: 'a1', subject: 'Wire up the flag' }]),
    step([{ kind: 'commit', sha: 'b2', subject: 'Retry with backoff' }, { kind: 'commit', sha: 'a1', subject: 'Wire up the flag' }]),
  ] } } as Activity;
  assert.deepEqual(commitsOf(activity).map((commit) => commit.sha), ['a1', 'b2']);
  assert.deepEqual(commitsOf(null), []);
});

test('a merged task whose row lost its PR still says the PR, every step checked to the merge (#1618)', () => {
  const merged = task({ pr: '-', pr_url: 'https://github.com/o/r/pull/1617', stage: 'cleanup', merged_at: '2026-12-04T10:00:00Z' });
  assert.equal(prNumberOf(merged), '1617');
  assert.equal(prNumberOf(task({ pr: '41', pr_url: 'https://github.com/o/r/pull/41' })), '41');
  assert.equal(prNumberOf(task()), '');
  assert.deepEqual(taskFlow(merged).steps.map((step) => step.state), ['done', 'done', 'done', 'done', 'done']);
  assert.equal(mergePhase(taskFlow(merged), idle), 'merged');
});

test('the files a turn changed show in a worktree task and a specialist, never in the companion (#1658)', () => {
  assert.equal(showsTurnFiles(task()), true);
  assert.equal(showsTurnFiles(task({ main: '-', orchestrator: '-' })), true);
  assert.equal(showsTurnFiles(task({ main: '1', orchestrator: '1' })), false);
  assert.equal(showsTurnFiles(task({ main: '1' })), false);
  assert.equal(showsTurnFiles(task({ orchestrator: '1' })), false);
});

test('the base shown is the one the task merges into, main only when nothing says it (#1673)', () => {
  assert.equal(baseOf(task({ base: '-', target: 'preprod' })), 'preprod');
  assert.equal(baseOf(task({ base: 'hotfix', target: 'hotfix' })), 'hotfix');
  assert.equal(baseOf(task({ base: '-' })), 'main');
});
