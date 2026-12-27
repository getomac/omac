import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideBudget } from './budget.ts';

const input = () => ({
  task: {wait: true, allow: false, estimate: {quota: {session: {low: 5, high: 10}, weekly: {low: 2, high: 4}}, tokens: null,
    titleHash: 'revision', uncertainty: 'low', assumptions: {agent: 'claude', mode: 'code', model: 'sonnet'}}},
  record: {limitsFetchedAt: 999000, limitsStale: false, limits: [
    {label: 'Session (5-hour)', percent: 0.5, resetsAt: new Date(2000000).toISOString()},
    {label: 'Weekly (7-day)', percent: 0.2, resetsAt: new Date(9000000).toISOString()},
  ]},
  others: [] as {root: string; number: string; high: Record<string, number> | null}[],
  calib: {},
  cfg: {now: 1000, account: 'claude-personal', agent: 'claude', mode: 'code', model: 'sonnet', titleHash: 'revision', maxAge: 900, margin: 0, minSamples: 3, maxUncertainty: 'medium', preview: false, stop: 95},
});

test('budget is opt-in and preview evaluates without persisting the option', () => {
  const x = input(); x.task.wait = false;
  assert.equal(decideBudget(x).state, 'off');
  x.cfg.preview = true;
  const verdict = decideBudget(x);
  assert.equal(verdict.state, 'ok');
  assert.equal(verdict.wait, false);
});

test('all quota windows must fit, with a date only when a reset can help', () => {
  const x = input(); x.record.limits[0].percent = 0.92;
  assert.equal(decideBudget(x).state, 'insufficient');
  assert.equal(decideBudget(x).retryAt, 2000);
  x.others.push({root: '/other', number: '2', high: {session: 20, weekly: 3}});
  assert.equal(decideBudget(x).retryAt, null);
  x.record.limits[0].percent = 0.05;
  assert.equal(decideBudget(x).state, 'ok');
});

test('absent, stale, reset, partial and malformed quota never admit a task', () => {
  for (const value of [0, 1, 2000000]) {
    const x = input(); x.record.limitsFetchedAt = value;
    assert.equal(decideBudget(x).state, 'stale_quota');
  }
  const x = input(); x.record.limitsStale = true;
  assert.equal(decideBudget(x).state, 'stale_quota');
  x.record.limitsStale = false; x.record.limits.pop();
  assert.equal(decideBudget(x).state, 'no_quota');
  x.record.limits = [];
  assert.equal(decideBudget(x).state, 'no_quota');
  const reset = input(); reset.record.limits[0].resetsAt = new Date(990000).toISOString();
  assert.equal(decideBudget(reset).state, 'stale_quota');
});

test('requirement, work mode and model changes require re-estimation', () => {
  for (const field of ['titleHash', 'mode', 'model', 'agent'] as const) {
    const x = input(); x.cfg[field] = 'changed';
    assert.equal(decideBudget(x).state, 'estimate_outdated');
  }
  const x = input(); x.task.estimate.uncertainty = 'high';
  assert.equal(decideBudget(x).state, 'uncertain');
});

test('shared quota consumption does not release multiple task reservations', () => {
  const x = input(); x.record.limits[0].percent = 0.7;
  x.others = [{root: '/a', number: '1', high: {session: 20, weekly: 3}}, {root: '/b', number: '2', high: {session: 20, weekly: 3}}];
  const verdict = decideBudget(x);
  assert.equal(verdict.state, 'insufficient');
  assert.equal(verdict.windows[0].reserved, 40);
  x.others[0].high = null;
  assert.equal(decideBudget(x).state, 'insufficient');
  assert.equal(decideBudget(x).windows[0].reserved, 120);
});

test('model-specific windows are checked and require their own estimate', () => {
  const x = input(); x.record.limits.push({label: 'Opus Weekly', percent: 0.9, resetsAt: ''});
  assert.equal(decideBudget(x).state, 'window_uncovered');
});

test('explicit override keeps usage protection', () => {
  const x = input(); x.task.allow = true; x.task.estimate.uncertainty = 'high';
  assert.equal(decideBudget(x).state, 'allowed');
  x.record.limits[0].percent = 0.96;
  assert.equal(decideBudget(x).state, 'usage_limit');
});

test('token estimates need measured calibration and negative ranges are refused', () => {
  const x = input(); x.task.estimate.quota.session.high = -1;
  assert.equal(decideBudget(x).state, 'window_uncovered');
});
