import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { BUSY_EVERY_MS, QUIET_EVERY_MS, ask, baseCi, failedChecks, finalCi, recordCi, buildIssuesQuery, buildQuery, buildWaitingQuery, exportRepo, exportStatus, forgetRepos, moreIssues, moreOpenPulls, outcomes, pollEveryMs, rateLimitError, rateStance, rollup, storeRepo, storeWaiting, targetsError, waitingPrs } from './github.ts';
import type { Target } from './github.ts';

const target: Target = { root: '/work/shop', slug: '_work_shop', label: 'shop', repo: 'acme/shop', user: '', token: '' };
const counts = (runs: [string, number][], statuses: [string, number][] = []) => ({
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: {
    checkRunCountsByState: runs.map(([state, count]) => ({ state, count })),
    statusContextCountsByState: statuses.map(([state, count]) => ({ state, count })),
  } } } }] },
});
const repoData = (open: any[] = [], recent: any[] = [], issues: any[] = []) => ({
  open: { nodes: open }, recent: { nodes: recent }, issues: { nodes: issues, pageInfo: { hasNextPage: false, endCursor: null } },
});
const pull = (number: number, extra: any = {}) => ({
  number, title: `PR ${number}`, headRefName: `b${number}`, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', isDraft: false, url: `u${number}`,
  isCrossRepository: false, headRefOid: 'abc', author: { login: 'alice' }, reviewRequests: { nodes: [] }, ...counts([['SUCCESS', 1]]), ...extra,
});

test('the query has one alias per repo and escapes names', () => {
  const query = buildQuery(['acme/shop', 'acme/we"ird'], 30);
  assert.match(query, /r0: repository\(owner: "acme", name: "shop"\)/);
  assert.match(query, /r1: repository\(owner: "acme", name: "we\\"ird"\)/);
  assert.match(buildIssuesQuery([{ repo: 'acme/shop', after: 'abc' }]), /after: "abc"/);
});

test('ci and checks follow the rollup of the bash: failed wins, a done check is one no longer running', () => {
  assert.deepEqual(rollup({}), { ci: 'not_observed', state: 'not_observed', done: 0, total: 0 });
  assert.deepEqual(rollup(counts([['SUCCESS', 2], ['SKIPPED', 1]])), { ci: 'pass', state: 'pass', done: 3, total: 3 });
  assert.deepEqual(rollup(counts([['SUCCESS', 2], ['QUEUED', 1]], [['PENDING', 1]])), { ci: 'pending', state: 'queued', done: 2, total: 4 });
  assert.deepEqual(rollup(counts([['FAILURE', 1], ['IN_PROGRESS', 1]])), { ci: 'fail', state: 'fail', done: 1, total: 2 });
  assert.deepEqual(rollup(counts([], [['ERROR', 1], ['SUCCESS', 1]])), { ci: 'fail', state: 'fail', done: 2, total: 2 });
});

test('every state GitHub documents has a verdict, and STALE or an unknown one is never a pass (#1009)', () => {
  const verdict = (state: string) => rollup(counts([[state, 1]])).state;
  for (const state of ['SUCCESS', 'NEUTRAL', 'SKIPPED']) assert.equal(verdict(state), 'pass', state);
  for (const state of ['ACTION_REQUIRED', 'CANCELLED', 'FAILURE', 'STARTUP_FAILURE', 'TIMED_OUT']) assert.equal(verdict(state), 'fail', state);
  for (const state of ['QUEUED', 'REQUESTED', 'WAITING', 'PENDING']) assert.equal(verdict(state), 'queued', state);
  assert.equal(verdict('IN_PROGRESS'), 'running');
  for (const state of ['STALE', 'COMPLETED', 'SOMETHING_NEW']) assert.equal(verdict(state), 'unknown', state);
  for (const state of ['EXPECTED', 'PENDING']) assert.equal(rollup(counts([], [[state, 1]])).state, 'queued', state);
  assert.equal(rollup(counts([], [['ERROR', 1]])).state, 'fail');
  assert.equal(rollup(counts([], [['SUCCESS', 1]])).state, 'pass');
  assert.equal(rollup(counts([['SUCCESS', 3], ['STALE', 1]])).ci, 'unknown');
  assert.equal(rollup(counts([['SUCCESS', 3], ['STALE', 1], ['FAILURE', 1]])).ci, 'fail');
  assert.equal(rollup(counts([['STALE', 1], ['IN_PROGRESS', 1]])).state, 'running');
  assert.equal(rollup(counts([['SUCCESS', 1], ['QUEUED', 1], ['IN_PROGRESS', 1]])).ci, 'pending');
});

test('no check at all is not observed, or not required when GitHub calls the PR CLEAN (#1009)', () => {
  assert.equal(rollup({ mergeStateStatus: 'BLOCKED' }).ci, 'not_observed');
  assert.equal(rollup({ mergeStateStatus: 'UNKNOWN', ...counts([]) }).ci, 'not_observed');
  assert.equal(rollup({ mergeStateStatus: 'CLEAN', ...counts([]) }).ci, 'not_required');
  assert.equal(rollup({ mergeStateStatus: 'CLEAN', ...counts([]) }, true).ci, 'not_observed');
});

test('a PR just pushed in a repo whose CI runs on pull requests waits for its CI: no check yet is not observed, never mergeable', () => {
  const root = tempDir('omac-ci-repo-');
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'tests.yml'), 'name: Tests\non:\n  pull_request:\n    types: [opened, synchronize, ready_for_review]\n');
  const withCi: Target = { ...target, root };
  const fresh = pull(1123, { mergeStateStatus: 'CLEAN', ...counts([]) });
  const read = (database: any) => ({ ...(database.prepare('SELECT ci FROM checks WHERE number = 1123').get() as any) }).ci;
  const database = openDatabase(':memory:');
  storeRepo(database, withCi, { data: repoData([fresh]) }, 1);
  assert.equal(read(database), 'not_observed');
  storeWaiting(database, root, { p1123: { ...fresh, state: 'OPEN' } }, 2);
  assert.equal(read(database), 'not_observed');
  const dir = tempDir('omac-ci-repo-out-');
  exportRepo(database, dir, root, withCi.slug);
  assert.match(fs.readFileSync(path.join(dir, `prs-full-${withCi.slug}.tsv`), 'utf-8'), /\tci_not_observed\n$/);
  const noCi = openDatabase(':memory:');
  storeRepo(noCi, target, { data: repoData([fresh]) }, 1);
  assert.equal(read(noCi), 'not_required');
});

test('the checks a PR failed are kept with its CI, by name, and follow the busy pass (#1140)', () => {
  const failing = (nodes: any[]) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { ...counts([['FAILURE', 1], ['SUCCESS', 1]]).commits.nodes[0].commit.statusCheckRollup, checks: { nodes } } } }] } });
  const red = failing([
    { __typename: 'CheckRun', name: 'core', conclusion: 'FAILURE' },
    { __typename: 'CheckRun', name: 'web', conclusion: 'SUCCESS' },
    { __typename: 'StatusContext', context: 'ci/deploy, preview', state: 'ERROR' },
  ]);
  assert.equal(failedChecks(red), 'core,ci/deploy  preview');
  assert.equal(failedChecks(pull(1)), '');
  assert.match(buildQuery(['acme/shop'], 30), /checks: contexts\(first: 30\)/);
  const database = openDatabase(':memory:');
  const read = () => ({ ...(database.prepare('SELECT ci, failed FROM checks WHERE number = 7').get() as any) });
  storeRepo(database, target, { data: repoData([pull(7, red)]) }, 1);
  assert.deepEqual(read(), { ci: 'fail', failed: 'core,ci/deploy  preview' });
  storeWaiting(database, target.root, { p7: { ...pull(7), state: 'OPEN' } }, 2);
  assert.deepEqual(read(), { ci: 'pass', failed: '' });
});

test('a CI whose failed jobs GitHub never started (refused for billing) is kept as unstarted, a real failure is not (#1318)', () => {
  const failing = (nodes: any[]) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { ...counts([['FAILURE', 1]]).commits.nodes[0].commit.statusCheckRollup, checks: { nodes } } } }] } });
  const job = (seconds: number, conclusion = 'FAILURE') => ({ __typename: 'CheckRun', name: 'tests', conclusion, startedAt: '2026-11-21T10:00:00Z', completedAt: new Date(Date.parse('2026-11-21T10:00:00Z') + seconds * 1000).toISOString() });
  assert.match(buildQuery(['acme/shop'], 30), /CheckRun \{ name conclusion startedAt completedAt \}/);
  const database = openDatabase(':memory:');
  const read = () => ({ ...(database.prepare('SELECT ci, unstarted FROM checks WHERE number = 7').get() as any) });
  storeRepo(database, target, { data: repoData([pull(7, failing([job(1), job(2)]))]) }, 1);
  assert.deepEqual(read(), { ci: 'fail', unstarted: 1 });
  storeWaiting(database, target.root, { p7: { ...pull(7, failing([job(1), job(95)])), state: 'OPEN' } }, 2);
  assert.deepEqual(read(), { ci: 'fail', unstarted: 0 });
  storeWaiting(database, target.root, { p7: { ...pull(7, failing([job(1, 'CANCELLED')])), state: 'OPEN' } }, 3);
  assert.deepEqual(read(), { ci: 'fail', unstarted: 0 });
  storeWaiting(database, target.root, { p7: { ...pull(7, failing([job(1), { __typename: 'StatusContext', context: 'ci/x', state: 'FAILURE' }])), state: 'OPEN' } }, 4);
  assert.deepEqual(read(), { ci: 'fail', unstarted: 0 });
});

test('the query asks the base branch of each repo, the default one without', () => {
  assert.match(buildQuery(['acme/shop', 'acme/blog'], 30, ['develop', '']), /r0: repository[^]*base: ref\(qualifiedName: "refs\/heads\/develop"\)[^]*r1: repository[^]*base: defaultBranchRef/);
});

test('the base CI is the verdict of its last commit and the URL of what failed', () => {
  const tip = (state: string, nodes: any[] = []) => ({ target: { oid: 'abc123', statusCheckRollup: { state, contexts: { nodes } } } });
  assert.deepEqual(baseCi(undefined), { ci: '', url: '', sha: '', infra: '' });
  assert.deepEqual(baseCi({ target: { oid: 'abc123', statusCheckRollup: null } }), { ci: 'none', url: '', sha: 'abc123', infra: '' });
  assert.deepEqual(baseCi(tip('SUCCESS')), { ci: 'pass', url: '', sha: 'abc123', infra: '' });
  assert.deepEqual(baseCi(tip('PENDING')), { ci: 'pending', url: '', sha: 'abc123', infra: '' });
  assert.deepEqual(baseCi(tip('FAILURE', [{ conclusion: 'SUCCESS', detailsUrl: 'ok' }, { conclusion: 'FAILURE', detailsUrl: 'https://run/7' }])), { ci: 'fail', url: 'https://run/7', sha: 'abc123', infra: '' });
});

test('a base CI red because the runner broke says the step it stopped in, a red test does not (#584)', () => {
  const tip = (nodes: any[]) => ({ target: { oid: 'abc123', statusCheckRollup: { state: 'FAILURE', contexts: { nodes } } } });
  const job = (url: string, failedStep: string) => ({ conclusion: 'FAILURE', detailsUrl: url, steps: { nodes: [{ name: 'Set up job', conclusion: failedStep === 'Set up job' ? 'FAILURE' : 'SUCCESS' }, { name: 'Run actions/checkout@v4', conclusion: failedStep.includes('checkout') ? 'FAILURE' : 'SUCCESS' }, { name: 'Fixtures', conclusion: failedStep === 'Fixtures' ? 'FAILURE' : 'SUCCESS' }] } });
  assert.equal(baseCi(tip([job('https://run/1', 'Run actions/checkout@v4'), job('https://run/2', 'Set up job')])).infra, 'Run actions/checkout@v4');
  assert.equal(baseCi(tip([job('https://run/1', 'Run actions/checkout@v4'), job('https://run/2', 'Fixtures')])).infra, '');
  assert.equal(baseCi(tip([job('https://run/3', 'Fixtures')])).infra, '');
});

test('base-ci-SLUG.tsv holds the base CI, and is empty until Core has read one', () => {
  const database = openDatabase(':memory:');
  const dir = tempDir('omac-base-ci-');
  const read = () => fs.readFileSync(path.join(dir, 'base-ci-_work_shop.tsv'), 'utf-8');
  storeRepo(database, target, { data: repoData() }, 1);
  exportRepo(database, dir, target.root, target.slug);
  assert.equal(read(), '');
  storeRepo(database, target, { data: { ...repoData(), base: { target: { oid: 'abc123', statusCheckRollup: { state: 'FAILURE', contexts: { nodes: [{ state: 'FAILURE', targetUrl: 'https://ci/1' }] } } } } } }, 2);
  exportRepo(database, dir, target.root, target.slug);
  assert.equal(read(), 'fail\thttps://ci/1\tabc123\t-\n');
});

test('an error of one alias concerns that repo only; one without a path concerns the others too', () => {
  const answer = { data: { r0: repoData(), r1: null }, errors: [{ path: ['r1'], message: 'not found' }] };
  const [first, second] = outcomes(['a/a', 'b/b'], answer);
  assert.ok('data' in first);
  assert.deepEqual(second, { error: 'not found' });
  assert.deepEqual(outcomes(['a/a'], { message: 'Bad credentials' }), [{ error: 'Bad credentials' }]);
});

test('an error keeps the last data and its date, a success clears the error', () => {
  const database = openDatabase(':memory:');
  storeRepo(database, target, { data: repoData([pull(1)]) }, 100);
  storeRepo(database, target, { error: 'down' }, 200);
  const kept = database.prepare('SELECT updated_at, error FROM repos').get() as any;
  assert.deepEqual({ ...kept }, { updated_at: 100, error: 'down' });
  assert.equal((database.prepare('SELECT COUNT(*) AS n FROM prs').get() as any).n, 1);
  storeRepo(database, target, { data: repoData() }, 300);
  assert.deepEqual({ ...(database.prepare('SELECT updated_at, error FROM repos').get() as any) }, { updated_at: 300, error: '' });
  assert.equal((database.prepare('SELECT COUNT(*) AS n FROM prs').get() as any).n, 0);
  forgetRepos(database, []);
  assert.equal((database.prepare('SELECT COUNT(*) AS n FROM repos').get() as any).n, 0);
});

test('the files are the ones the bash writes, and merged branches only accumulate', () => {
  const dir = tempDir('omac-github-');
  const database = openDatabase(':memory:');
  const merged = (number: number, branch: string) => ({ number, headRefName: branch, mergedAt: '2026-10-20T00:00:00Z' });
  storeRepo(database, target, { data: repoData([pull(7, { title: 'a\tb', reviewRequests: { nodes: [{ requestedReviewer: { login: 'bob' } }, { requestedReviewer: { name: 'team' } }] } })], [merged(5, 'old')], [
    { number: 3, title: 'Issue', assignees: { nodes: [] }, labels: { nodes: [{ name: 'bug' }] } },
  ]) }, 100);
  assert.equal(exportRepo(database, dir, target.root, target.slug), true);
  const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf-8');
  assert.equal(read('prs-full-_work_shop.tsv'), '7\ta b\tb7\tpass\tapproved\tmergeable\tfalse\tu7\talice\tfalse\tbob,team\t1/1\tabc\t-\tok\n');
  assert.equal(read('prs-_work_shop.tsv'), '7\ta b\tb7\tpass\tapproved\tmergeable\tfalse\tu7\talice\n');
  assert.equal(read('reviews-_work_shop.tsv'), '7\ta b\tb7\talice\tfalse\tfalse\tbob,team\tpass\tapproved\tmergeable\t1/1\n');
  assert.equal(read('issues-_work_shop.tsv'), '3\tIssue\t-\tbug\n');
  storeRepo(database, target, { data: repoData([], [merged(6, 'newer')]) }, 200);
  exportRepo(database, dir, target.root, target.slug);
  assert.equal(read('prs-merged-_work_shop.txt'), 'old\nnewer\n');
  assert.equal(read('prs-merged-at-_work_shop.tsv'), 'newer\t2026-10-20T00:00:00Z\nold\t2026-10-20T00:00:00Z\n');
  assert.equal(exportRepo(database, dir, target.root, target.slug), false);
  exportStatus(database, dir);
  assert.equal(read('github.tsv'), 'project\troot\trepo\tuser\tupdated\terror\tissues_at\tattempt\nshop\t/work/shop\tacme/shop\t-\t200\t-\t200\t200\n');
});

test('a PR keeps who reviewed it, their latest review only when it counts', () => {
  const dir = tempDir('omac-github-');
  const database = openDatabase(':memory:');
  const reviews = { latestReviews: { nodes: [
    { state: 'APPROVED', author: { login: 'me' } }, { state: 'PENDING', author: { login: 'carol' } }, { state: 'DISMISSED', author: { login: 'dan' } }, { state: 'COMMENTED', author: { login: 'eve' } },
  ] } };
  storeRepo(database, target, { data: repoData([pull(7, reviews)]) }, 100);
  exportRepo(database, dir, target.root, target.slug);
  assert.equal(fs.readFileSync(path.join(dir, 'prs-full-_work_shop.tsv'), 'utf-8').trim().split('\t')[13], 'me,eve');
  assert.equal(storeWaiting(database, target.root, { pr7: { ...pull(7, { latestReviews: { nodes: [] } }), state: 'OPEN' } }), true);
  exportRepo(database, dir, target.root, target.slug);
  assert.equal(fs.readFileSync(path.join(dir, 'prs-full-_work_shop.tsv'), 'utf-8').trim().split('\t')[13], '-');
});

test('the polling is every 30 s while a CI runs or a PR waits, every 2 min otherwise', () => {
  const database = openDatabase(':memory:');
  storeRepo(database, target, { data: repoData([pull(1)]) }, 1);
  assert.equal(pollEveryMs(database), QUIET_EVERY_MS);
  storeRepo(database, target, { data: repoData([pull(1, { mergeable: 'UNKNOWN' })]) }, 2);
  assert.equal(pollEveryMs(database), BUSY_EVERY_MS);
  storeRepo(database, target, { data: repoData([pull(1, counts([['IN_PROGRESS', 1]]))]) }, 3);
  assert.equal(pollEveryMs(database), BUSY_EVERY_MS);
});

test('a bot author is named as gh names it', () => {
  const database = openDatabase(':memory:');
  storeRepo(database, target, { data: repoData([pull(1, { author: { __typename: 'Bot', login: 'dependabot' } }), pull(2, { author: null })]) }, 1);
  const authors = database.prepare('SELECT author FROM prs ORDER BY number').all().map((row: any) => row.author);
  assert.deepEqual(authors, ['app/dependabot', '']);
});

test('the error of a failed omac github targets never carries its output, which holds tokens', () => {
  const out = '/work/shop\t_work_shop\tshop\tacme/shop\t\tgho_secrettoken123\n';
  const error = targetsError({ code: 1, out });
  assert.ok(!error.message.includes('gho_secrettoken123'));
  assert.ok(!error.message.includes(out));
  assert.match(error.message, /exit 1/);
});

// ask() through Octokit, the network replaced by a fetch that answers as GitHub would.
async function askWith(answer: (url: string) => Response | Promise<Response>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => answer(String(input instanceof Request ? input.url : input))) as typeof fetch;
  try {
    return await ask(`token-${Math.random()}`, 'query { r0: repository(owner: "acme", name: "shop") { name } }');
  } finally {
    globalThis.fetch = real;
  }
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('ask: the data GitHub answered, for outcomes()', async () => {
  const answer = await askWith((url) => {
    assert.equal(url, 'https://api.github.com/graphql');
    return json(200, { data: { r0: { name: 'shop' } } });
  });
  assert.deepEqual(outcomes(['acme/shop'], answer), [{ data: { name: 'shop' } }]);
});

test('ask: a repo GitHub could not resolve keeps its own error, the others their data', async () => {
  const answer = await askWith(() => json(200, { data: { r0: null, r1: { name: 'web' } }, errors: [{ path: ['r0'], message: 'Could not resolve to a Repository' }] }));
  assert.deepEqual(outcomes(['acme/gone', 'acme/web'], answer), [{ error: 'Could not resolve to a Repository' }, { data: { name: 'web' } }]);
});

test('ask: a refused token is the error of every repo of the account', async () => {
  const answer = await askWith(() => json(401, { message: 'Bad credentials' }));
  assert.deepEqual(outcomes(['acme/shop', 'acme/web'], answer), [{ error: 'Bad credentials' }, { error: 'Bad credentials' }]);
});

test('ask: no answer at all throws, for askAccount to say GitHub is unreachable', async () => {
  await assert.rejects(askWith(() => { throw new TypeError('fetch failed'); }));
});


test('issue revisions change when the requirement changes without changing its title', () => {
  const database = openDatabase(':memory:');
  const dir = tempDir('omac-issue-versions-');
  const data = (updatedAt: string) => repoData([], [], [{number: 1, title: 'Same title', updatedAt}]);
  storeRepo(database, target, {data: data('2026-10-25T10:00:00Z')}, 1);
  exportRepo(database, dir, target.root, target.slug);
  const file = path.join(dir, `issue-versions-${target.slug}.tsv`);
  assert.equal(fs.readFileSync(file, 'utf8'), '1\t2026-10-25T10:00:00Z\n');
  storeRepo(database, target, {data: data('2026-10-25T11:00:00Z')}, 2);
  exportRepo(database, dir, target.root, target.slug);
  assert.equal(fs.readFileSync(file, 'utf8'), '1\t2026-10-25T11:00:00Z\n');
});

test('more than 100 open PRs: every page goes into prs-full (#603)', async () => {
  const dir = tempDir('omac-github-');
  const database = openDatabase(':memory:');
  const first: any[] = [{ data: { ...repoData([pull(9)]), open: { nodes: [pull(9)], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } }];
  const queries: string[] = [];
  const pages: Record<string, any> = {
    c1: { open: { nodes: [pull(8)], pageInfo: { hasNextPage: true, endCursor: 'c2' } } },
    c2: { open: { nodes: [pull(7)], pageInfo: { hasNextPage: false, endCursor: null } } },
  };
  await moreOpenPulls(first, ['acme/shop'], async (query) => {
    queries.push(query);
    return { data: { r0: pages[/after: "(c[0-9])"/.exec(query)![1]] } };
  });
  assert.equal(queries.length, 2);
  storeRepo(database, target, first[0], 100);
  exportRepo(database, dir, target.root, target.slug);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'prs-full-_work_shop.tsv'), 'utf-8').split('\n').filter(Boolean).map((row) => row.split('\t')[0]), ['9', '8', '7']);
  const failing: any[] = [{ data: { ...repoData([pull(9)]), open: { nodes: [pull(9)], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } }];
  await moreOpenPulls(failing, ['acme/shop'], async () => ({ errors: [{ message: 'boom', path: ['r0'] }] }));
  assert.deepEqual(failing[0], { error: 'boom' });
});

test('the busy query holds only the waiting PRs of the repos that have some (#763)', () => {
  const query = buildWaitingQuery([{ repo: 'acme/shop', numbers: [3, 7] }, { repo: 'acme/blog', numbers: [9] }]);
  assert.match(query, /rateLimit \{ limit cost remaining resetAt \}/);
  assert.match(query, /r0: repository\(owner: "acme", name: "shop"\) \{ p3: pullRequest\(number: 3\) \{ state mergedAt \.\.\.pull \} p7: pullRequest\(number: 7\)/);
  assert.match(query, /r1: repository\(owner: "acme", name: "blog"\) \{ p9: pullRequest\(number: 9\)/);
  assert.doesNotMatch(query, /issues\(|recent:|base:|open:/);
});

test('the full query asks 50 PRs and 50 issues a page, and the next pages are read (#763)', async () => {
  const query = buildQuery(['acme/shop'], 30);
  assert.match(query, /pullRequests\(states: OPEN, first: 50/);
  assert.match(query, /issues\(states: OPEN, first: 50/);
  const issue = (number: number) => ({ number, title: `I${number}`, updatedAt: '', assignees: { nodes: [] }, labels: { nodes: [] } });
  const first = [{ data: { issues: { nodes: [issue(1)], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } }];
  const pages = [[issue(2)], [issue(3)]];
  await moreIssues(first, ['acme/shop'], async () => {
    const nodes = pages.shift()!;
    return { data: { r0: { issues: { nodes, pageInfo: { hasNextPage: pages.length > 0, endCursor: 'c2' } } } } };
  });
  assert.deepEqual((first[0] as any).data.issues.nodes.map((n: any) => n.number), [1, 2, 3]);
});

test('a page of issues that fails deletes nothing: the list is partial, the inventory says so (#1009)', async () => {
  const database = openDatabase(':memory:');
  const issue = (number: number) => ({ number, title: `I${number}`, updatedAt: '', assignees: { nodes: [] }, labels: { nodes: [] } });
  storeRepo(database, target, { data: repoData([], [], [issue(1), issue(2), issue(3)]) }, 10);
  const first = [{ data: { ...repoData([], [], [issue(1)]), issues: { nodes: [issue(1)], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } }];
  await moreIssues(first, ['acme/shop'], async () => ({ errors: [{ message: 'Something went wrong', path: ['r0'] }] }));
  storeRepo(database, target, first[0], 20);
  assert.deepEqual((database.prepare('SELECT number FROM issues ORDER BY number').all() as any[]).map((r) => r.number), [1, 2, 3]);
  const repo = database.prepare('SELECT issues_at, error FROM repos').get() as any;
  assert.equal(repo.issues_at, 10);
  assert.match(repo.error, /in part only/);
  storeRepo(database, target, { data: repoData([], [], [issue(1), issue(3)]) }, 30);
  assert.deepEqual((database.prepare('SELECT number FROM issues ORDER BY number').all() as any[]).map((r) => r.number), [1, 3]);
  assert.deepEqual({ ...(database.prepare('SELECT issues_at, error FROM repos').get() as object) }, { issues_at: 30, error: '' });
});

test('the open PRs stopped at the page cap are not deleted either (#1009)', () => {
  const database = openDatabase(':memory:');
  storeRepo(database, target, { data: repoData([pull(1), pull(2)]) }, 10);
  const partial = { ...repoData([pull(1)]), open: { nodes: [pull(1)], pageInfo: { hasNextPage: true, endCursor: 'c' } } };
  storeRepo(database, target, { data: partial }, 20);
  assert.deepEqual((database.prepare(`SELECT number FROM prs WHERE state = 'open' ORDER BY number`).all() as any[]).map((r) => r.number), [1, 2]);
  assert.equal((database.prepare('SELECT count(*) AS n FROM checks').get() as any).n, 2);
});

test('the busy pass updates the waiting PRs only and says when one left the open state (#763)', () => {
  const database = openDatabase(':memory:');
  storeRepo(database, target, { data: repoData([pull(1, counts([['IN_PROGRESS', 1]])), pull(2)], [], [{ number: 5, title: 'Issue', updatedAt: 'x', assignees: { nodes: [] }, labels: { nodes: [] } }]) }, 1);
  assert.deepEqual(waitingPrs(database), [{ root: target.root, number: 1 }]);
  assert.equal(storeWaiting(database, target.root, { p1: { ...pull(1, counts([['SUCCESS', 2]])), state: 'OPEN' } }), true);
  assert.deepEqual(waitingPrs(database), []);
  assert.equal((database.prepare('SELECT done, total FROM checks WHERE number = 1').get() as any).total, 2);
  assert.equal((database.prepare('SELECT count(*) AS n FROM issues').get() as any).n, 1);
  assert.equal((database.prepare('SELECT title FROM prs WHERE number = 2').get() as any).title, 'PR 2');
  assert.equal(storeWaiting(database, target.root, { p1: { ...pull(1), state: 'MERGED' } }), false);
});

test('a failed CI with checks still active stays in the fast follow, with its progress (F15)', () => {
  const database = openDatabase(':memory:');
  storeRepo(database, target, { data: repoData([pull(1, counts([['FAILURE', 1], ['IN_PROGRESS', 1]])), pull(2, counts([['FAILURE', 2]]))]) }, 1);
  const seen = rollup(pull(1, counts([['FAILURE', 1], ['IN_PROGRESS', 1]])));
  assert.deepEqual([seen.ci, seen.done, seen.total], ['fail', 1, 2]);
  assert.deepEqual(waitingPrs(database), [{ root: target.root, number: 1 }]);
  storeWaiting(database, target.root, { p1: { ...pull(1, counts([['FAILURE', 2]])), state: 'OPEN' } });
  assert.deepEqual(waitingPrs(database), []);
});

test('a low quota slows the sync: busy passes stop under a quarter, everything under two full passes (#763)', () => {
  const at = Date.parse('2026-10-28T10:00:00Z');
  const rate = (remaining: number, resetAt = '2026-10-28T10:30:00Z') => ({ limit: 5000, cost: 46, remaining, resetAt });
  assert.equal(rateStance(undefined, 46, at), 'go');
  assert.equal(rateStance(rate(4000), 46, at), 'go');
  assert.equal(rateStance(rate(1200), 46, at), 'quiet');
  assert.equal(rateStance(rate(90), 46, at), 'wait');
  assert.equal(rateStance(rate(90, '2026-10-28T09:59:00Z'), 46, at), 'go');
  assert.equal(rateLimitError(rate(0)), 'GitHub rate limit reached, resets at 10:30 UTC');
  assert.equal(rateLimitError(undefined), 'GitHub rate limit reached');
});

test('15 repos and one waiting PR spend under 2,500 points an hour (#763)', () => {
  const fullCost = 46;
  const busyCost = 1;
  const perHour = 3600000 / QUIET_EVERY_MS * fullCost + 3600000 / BUSY_EVERY_MS * busyCost;
  assert.ok(perHour < 2500, `${perHour} points an hour`);
});

test('the busy pass that finds a PR MERGED records it merged at once, with its commit and final CI, before any full pass (#1010)', () => {
  const database = openDatabase(':memory:');
  const dir = tempDir('omac-github-');
  storeRepo(database, target, { data: repoData([pull(1, counts([['IN_PROGRESS', 1]]))]) }, 1);
  assert.equal(storeWaiting(database, target.root, { p1: { ...pull(1, { headRefOid: 'def' }), state: 'MERGED', mergedAt: '2026-10-21T00:00:00Z' } }, 5), false);
  const row = database.prepare('SELECT state, merged_at, head FROM prs WHERE number = 1').get() as any;
  assert.deepEqual({ ...row }, { state: 'merged', merged_at: '2026-10-21T00:00:00Z', head: 'def' });
  assert.deepEqual(waitingPrs(database), []);
  exportRepo(database, dir, target.root, target.slug);
  assert.equal(fs.readFileSync(path.join(dir, 'prs-state-_work_shop.tsv'), 'utf-8'), '1\tPR 1\tb1\tpass\t-\t-\tfalse\tu1\talice\tfalse\t-\t-\tdef\t-\t-\tmerged\t-\tb1\t1792540800\n');
  assert.equal(fs.readFileSync(path.join(dir, 'prs-full-_work_shop.tsv'), 'utf-8'), '');
});

test('a PR is its repo and number with the repo, ref and commit of its head: two forks with one branch name are two PRs, and a fork merged is not our branch merged (#1010)', () => {
  const database = openDatabase(':memory:');
  const dir = tempDir('omac-github-');
  const ours = pull(7, { headRefName: 'fix', headRefOid: 'aaa', headRepository: { nameWithOwner: 'acme/shop' } });
  const fork = pull(8, { headRefName: 'fix', headRefOid: 'bbb', isCrossRepository: true, headRepository: { nameWithOwner: 'mallory/shop' } });
  const mergedFork = { number: 4, headRefName: 'feature', headRefOid: 'ccc', mergedAt: '2026-10-20T00:00:00Z', isCrossRepository: true, headRepository: { nameWithOwner: 'mallory/shop' } };
  const mergedOurs = { number: 3, headRefName: 'feature', headRefOid: 'ddd', mergedAt: '2026-10-19T00:00:00Z', isCrossRepository: false, headRepository: { nameWithOwner: 'acme/shop' } };
  storeRepo(database, target, { data: repoData([ours, fork], [mergedFork, mergedOurs]) }, 100);
  exportRepo(database, dir, target.root, target.slug);
  const rows = fs.readFileSync(path.join(dir, 'prs-state-_work_shop.tsv'), 'utf-8').trimEnd().split('\n').map((one) => one.split('\t'));
  assert.deepEqual(rows.map((r) => [r[0], r[15], r[16], r[17], r[12], r[9]]), [
    ['7', 'open', 'acme/shop', 'fix', 'aaa', 'false'],
    ['8', 'open', 'mallory/shop', 'fix', 'bbb', 'true'],
    ['4', 'merged', 'mallory/shop', 'feature', 'ccc', 'true'],
    ['3', 'merged', 'acme/shop', 'feature', 'ddd', 'false'],
  ]);
  assert.equal(fs.readFileSync(path.join(dir, 'prs-merged-_work_shop.txt'), 'utf-8'), 'feature\n', 'only our own merged PR names a merged branch');
  assert.equal(fs.readFileSync(path.join(dir, 'prs-merged-at-_work_shop.tsv'), 'utf-8'), 'feature\t2026-10-19T00:00:00Z\n');
});

test('the final CI stays linked to its commit and attempt after the PR closes; a new run is a new attempt, never a rewrite (#1010)', () => {
  const database = openDatabase(':memory:');
  const results = () => (database.prepare('SELECT sha, attempt, ci, final FROM ci_results ORDER BY sha, attempt').all() as any[]).map((r) => ({ ...r }));
  storeRepo(database, target, { data: repoData([pull(1, { ...counts([['IN_PROGRESS', 1]]), headRefOid: 'aaa' })]) }, 1);
  storeRepo(database, target, { data: repoData([pull(1, { ...counts([['SUCCESS', 2]]), headRefOid: 'aaa' })]) }, 2);
  storeRepo(database, target, { data: repoData([pull(1, { ...counts([['IN_PROGRESS', 1]]), headRefOid: 'aaa' })]) }, 3);
  storeRepo(database, target, { data: repoData([pull(1, { ...counts([['SUCCESS', 2]]), headRefOid: 'aaa' })]) }, 4);
  assert.deepEqual(results(), [{ sha: 'aaa', attempt: 1, ci: 'pass', final: 1 }, { sha: 'aaa', attempt: 2, ci: 'pass', final: 1 }]);
  storeRepo(database, target, { data: repoData([], [{ number: 1, headRefName: 'b1', headRefOid: 'aaa', mergedAt: '2026-10-21T00:00:00Z' }]) }, 10);
  assert.deepEqual({ ...(database.prepare('SELECT ci, sha, attempt FROM checks WHERE number = 1').get() as any) }, { ci: 'pass', sha: 'aaa', attempt: 2 });
  assert.equal(finalCi(database, target.root, 1, 'aaa'), 'pass');
  assert.equal(finalCi(database, target.root, 1, 'other'), '');
  recordCi(database, target.root, 1, 'aaa', { ci: 'fail', done: 1, total: 1 }, 20);
  assert.deepEqual(results().map((r) => [r.attempt, r.ci]), [[1, 'pass'], [2, 'pass'], [3, 'fail']], 'a main-branch style red run is its own attempt');
});

test('a merged PR keeps its title: the Dashboard lists it by its title, not its branch (#1779)', () => {
  const database = openDatabase(':memory:');
  assert.match(buildQuery(['acme/shop'], 5), /recent: pullRequests\([^)]*\) \{ nodes \{ number title /);
  storeRepo(database, target, { data: repoData([], [{ number: 5, title: 'Ship the cart', headRefName: '5-ship-the-cart', mergedAt: '2026-10-20T00:00:00Z' }]) }, 100);
  assert.equal((database.prepare('SELECT title FROM prs WHERE number = 5').get() as { title: string }).title, 'Ship the cart');
});
