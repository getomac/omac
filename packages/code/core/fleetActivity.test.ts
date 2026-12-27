import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { bucketActivity, bucketStarts, periodOf, previousSpan, projectRootResolver, totalsOf } from './fleetActivity.ts';

process.env.TZ = 'Europe/Paris';

const at = (iso: string) => Date.parse(iso) / 1000;
const NOW = at('2026-11-30T14:37:20+01:00');

test('the last hour: twelve buckets of 5 minutes, the current one last, the empty ones at zero', () => {
  const buckets = bucketActivity([
    { kind: 'turn', at: NOW - 10 },
    { kind: 'turn', at: NOW - 30 },
    { kind: 'delivery', at: at('2026-11-30T13:40:00+01:00') },
    { kind: 'turn', at: at('2026-11-30T13:39:59+01:00') },
  ], '1h', NOW);
  assert.equal(buckets.length, 12);
  assert.equal(buckets[0].at, at('2026-11-30T13:40:00+01:00'));
  assert.equal(buckets[11].at, at('2026-11-30T14:35:00+01:00'));
  assert.deepEqual(buckets[11], { at: buckets[11].at, turns: 2, deliveries: 0, merges: 0, agents: 0, projects: { '': 2 } });
  assert.deepEqual(buckets[0], { at: buckets[0].at, turns: 0, deliveries: 1, merges: 0, agents: 0, projects: {} }, 'one before the hour is not counted');
  assert.equal(buckets.slice(1, 11).every((one) => one.turns + one.deliveries + one.merges === 0), true);
});

test('today: each hour of the local day, those to come at zero', () => {
  const buckets = bucketActivity([
    { kind: 'merge', at: at('2026-11-30T00:00:00+01:00') },
    { kind: 'delivery', at: at('2026-11-30T09:59:59+01:00') },
    { kind: 'turn', at: at('2026-11-29T23:59:59+01:00') },
  ], 'today', NOW);
  assert.equal(buckets.length, 24);
  assert.equal(buckets[0].at, at('2026-11-30T00:00:00+01:00'));
  assert.equal(buckets[23].at, at('2026-11-30T23:00:00+01:00'));
  assert.equal(bucketStarts('today', at('2026-10-25T12:00:00+01:00')).starts.length, 25, 'the day summer time ends has 25 hours');
  assert.deepEqual([buckets[0].merges, buckets[9].deliveries], [1, 1]);
  assert.equal(buckets.reduce((sum, one) => sum + one.turns, 0), 0, 'yesterday is not today');
});

test('7 days: a day each, today last, across a change of summer time', () => {
  const { starts } = bucketStarts('7d', at('2026-10-27T10:00:00+01:00'));
  assert.deepEqual(starts.map((start) => new Date(start * 1000).toISOString()), [
    '2026-10-20T22:00:00.000Z', '2026-10-21T22:00:00.000Z', '2026-10-22T22:00:00.000Z', '2026-10-23T22:00:00.000Z',
    '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z', '2026-10-26T23:00:00.000Z',
  ]);
  const buckets = bucketActivity([{ kind: 'turn', at: at('2026-11-24T08:00:00+01:00') }, { kind: 'turn', at: at('2026-11-23T23:00:00+01:00') }], '7d', NOW);
  assert.deepEqual(buckets.map((one) => one.turns), [1, 0, 0, 0, 0, 0, 0]);
});

test('30 days: a day each, today last', () => {
  const buckets = bucketActivity([{ kind: 'turn', at: at('2026-11-01T08:00:00+01:00') }, { kind: 'turn', at: at('2026-10-31T23:00:00+01:00') }], '30d', NOW);
  assert.equal(buckets.length, 30);
  assert.equal(buckets[0].at, at('2026-11-01T00:00:00+01:00'));
  assert.deepEqual(buckets.map((one) => one.turns).slice(0, 2), [1, 0], 'the day before the 30 is not counted');
});

test('an unknown period reads as today', () => {
  assert.deepEqual([periodOf('7d'), periodOf('30d'), periodOf('1h'), periodOf('month'), periodOf(null)], ['7d', '30d', '1h', 'today', 'today']);
});

test('a bucket counts the turns by project and the agents that ended one, each once', () => {
  const buckets = bucketActivity([
    { kind: 'turn', at: NOW - 60, key: '/wt/a', root: '/shop' },
    { kind: 'turn', at: NOW - 50, key: '/wt/a', root: '/shop' },
    { kind: 'turn', at: NOW - 40, key: '/wt/b', root: '/blog' },
    { kind: 'merge', at: NOW - 30 },
  ], 'today', NOW);
  assert.deepEqual(buckets[14], { at: at('2026-11-30T14:00:00+01:00'), turns: 3, deliveries: 0, merges: 1, agents: 2, projects: { '/shop': 2, '/blog': 1 } });
});

test('the period before: the hour before, yesterday until the same time, the 7 days before', () => {
  assert.deepEqual(previousSpan('today', NOW), { from: at('2026-11-29T00:00:00+01:00'), to: NOW - 86400 });
  assert.deepEqual(previousSpan('1h', NOW), { from: at('2026-11-30T12:40:00+01:00'), to: NOW - 3600 });
  assert.deepEqual(previousSpan('7d', NOW), { from: at('2026-11-17T00:00:00+01:00'), to: NOW - 7 * 86400 });
  const totals = totalsOf([
    { kind: 'merge', at: at('2026-11-29T09:00:00+01:00') },
    { kind: 'merge', at: at('2026-11-29T18:00:00+01:00') },
    { kind: 'turn', at: at('2026-11-29T14:00:00+01:00') },
  ], previousSpan('today', NOW).from, previousSpan('today', NOW).to);
  assert.deepEqual(totals, { turns: 1, deliveries: 0, merges: 1 }, 'yesterday after now\'s time is not compared');
});

test("a task's folder finds its project: a task known, a root, the worktree's project id, else none", () => {
  const rootOf = projectRootResolver(new Map([['/home/u/.omac/worktrees/x/12-done', '/p/known']]), ['/p/omac', '/a/site-web', '/b/site-web']);
  assert.equal(rootOf('/home/u/.omac/worktrees/x/12-done'), '/p/known');
  assert.equal(rootOf('/p/omac'), '/p/omac');
  assert.equal(rootOf('/home/u/.omac/worktrees/omac/9-gone'), '/p/omac');
  const hash = createHash('sha256').update('/b/site-web').digest('hex').slice(0, 6);
  assert.equal(rootOf(`/home/u/.omac/worktrees/site-web-${hash}/3-gone`), '/b/site-web');
  assert.equal(rootOf('/home/u/.omac/worktrees/nowhere/1-x'), '');
});
