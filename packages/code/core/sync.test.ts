import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const state = tempDir('omac-sync-');
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { GithubSync } = await import('./sync.ts');
const { db } = await import('@omac/base/state.ts');

const targetA = { root: '/w/slow', slug: 'slow', label: 'slow', repo: 'acme/slow', user: 'a', token: 'token-a' };
const targetB = { root: '/w/fast', slug: 'fast', label: 'fast', repo: 'acme/fast', user: 'b', token: 'token-b' };
const counts = (states: [string, number][]) => ({ checkRunCountsByState: states.map(([state, count]) => ({ state, count })), statusContextCountsByState: [] });
const pull = (number: number, rollup = counts([['IN_PROGRESS', 1]])) => ({
  number, title: `PR ${number}`, headRefName: `b${number}`, reviewDecision: null, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', isDraft: false, url: `u${number}`,
  isCrossRepository: false, headRefOid: 'abc', headRepository: { nameWithOwner: 'acme/x' }, author: { __typename: 'User', login: 'alice' },
  reviewRequests: { nodes: [] }, latestReviews: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: rollup } } }] },
});
const repoData = (pulls: any[]) => ({
  issues: { nodes: [], pageInfo: { hasNextPage: false } }, open: { nodes: pulls, pageInfo: { hasNextPage: false } }, recent: { nodes: [] }, base: null,
});
const never = () => new Promise<never>(() => undefined);
const reset = () => {
  for (const table of ['repos', 'prs', 'checks', 'issues']) db().prepare(`DELETE FROM ${table}`).run();
};
const mtime = (name: string) => fs.statSync(path.join(state, name)).mtimeMs;
const resource = (name: string) => db().prepare('SELECT last_attempt, last_success, error FROM sync_resources WHERE resource = ?').get(name) as { last_attempt: number; last_success: number; error: string };
const prRow = (root: string, number: number) => db().prepare('SELECT state FROM prs WHERE root = ? AND number = ?').get(root, number) as { state: string } | undefined;

test('a slow account never delays the active PR of another: each publishes on its own', async () => {
  reset();
  const asked: string[] = [];
  const sync = new GithubSync({
    targets: async () => [targetA, targetB],
    now: () => Date.now(),
    ask: async (token, query) => {
      asked.push(token);
      if (token === 'token-a') return never();
      return { data: { r0: repoData([pull(7)]) } };
    },
  });
  await sync.tick();
  await sync.accountRunning('token-b');
  assert.equal(prRow(targetB.root, 7)?.state, 'open');
  assert.match(fs.readFileSync(path.join(state, 'prs-full-fast.tsv'), 'utf-8'), /^7\tPR 7\t/);
  assert.ok(sync.accountRunning('token-a'));
});

test('a PR an action touched is asked about alone and first, while its account is not busy', async () => {
  reset();
  const queries: string[] = [];
  let clock = 1_000_000;
  const sync = new GithubSync({
    targets: async () => [targetB],
    now: () => clock,
    ask: async (_token, query) => {
      queries.push(query);
      return { data: { r0: repoData([pull(7)]) } };
    },
  });
  await sync.tick();
  await sync.whenIdle();
  assert.equal(queries.length, 1);
  clock += 1000;
  sync.request({ root: targetB.root, number: 7 });
  await sync.tick();
  await sync.whenIdle();
  assert.equal(queries.length, 2);
  assert.match(queries[1], /p7: pullRequest\(number: 7\)/);
  assert.doesNotMatch(queries[1], /issues\(/);
});

test('a failed pass or an empty quota moves the attempt and the error, never the success, the beat or the age of a cache', async () => {
  reset();
  let clock = 1_000_000_000_000;
  let mode: 'ok' | 'down' | 'quota' = 'ok';
  const sync = new GithubSync({
    targets: async () => [targetB],
    now: () => clock,
    ask: async () => {
      if (mode === 'down') throw new Error('socket hang up');
      const rateLimit = mode === 'quota' ? { limit: 5000, cost: 1, remaining: 0, resetAt: new Date(clock + 3600_000).toISOString() } : { limit: 5000, cost: 1, remaining: 4000, resetAt: new Date(clock + 3600_000).toISOString() };
      return { data: { r0: repoData([pull(7)]), rateLimit } };
    },
  });
  await sync.tick();
  await sync.whenIdle();
  const read = resource('repo:/w/fast');
  assert.equal(read.last_success, clock / 1000);
  assert.equal(read.error, '');
  const old = new Date(Date.now() - 3600_000);
  for (const name of ['github.beat', 'prs-full-fast.tsv', 'prs-state-fast.tsv']) fs.utimesSync(path.join(state, name), old, old);
  const aged = ['github.beat', 'prs-full-fast.tsv', 'prs-state-fast.tsv'].map(mtime);
  clock += 3 * 60_000;
  mode = 'down';
  await sync.tick();
  await sync.whenIdle();
  const down = resource('repo:/w/fast');
  assert.equal(down.last_attempt, clock / 1000);
  assert.equal(down.last_success, read.last_success, 'a failure leaves the last success');
  assert.match(down.error, /GitHub unreachable|socket hang up/);
  assert.deepEqual(['github.beat', 'prs-full-fast.tsv', 'prs-state-fast.tsv'].map(mtime), aged, 'nothing looks fresher than it is');
  mode = 'ok';
  clock += 3 * 60_000;
  await sync.tick();
  await sync.whenIdle();
  mode = 'quota';
  clock += 3 * 60_000;
  await sync.tick();
  await sync.whenIdle();
  const empty = resource('account:b');
  assert.equal(empty.last_success, clock / 1000, 'the pass that used the last of the quota did read');
  const lastSuccess = empty.last_success;
  clock += 3 * 60_000;
  const beat = mtime('github.beat');
  const attemptBefore = resource('account:b').last_attempt;
  await sync.tick();
  await sync.whenIdle();
  assert.match(resource('account:b').error, /rate limit|quota|GitHub/i);
  assert.ok(resource('account:b').last_attempt > attemptBefore);
  assert.equal(resource('account:b').last_success, lastSuccess, 'no read, no success');
  assert.equal(resource('repo:/w/fast').last_success, lastSuccess);
  assert.equal(mtime('github.beat'), beat, 'an empty quota does not move the beat');
  assert.match(fs.readFileSync(path.join(state, 'github.tsv'), 'utf-8').split('\n')[0], /\tattempt$/);
});
