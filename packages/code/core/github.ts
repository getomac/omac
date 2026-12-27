// omac — the GitHub sync of OMAC Core: one GraphQL query per account for all of
// its repos, the answer kept in omac.db (repos, prs, checks, issues) and written
// as the TSV files the bash reads (packages/code/lib/state.sh), in the same format. Nothing
// here reads the environment (but OMAC_GITHUB_API_URL, for a fake GitHub), so the tests and the bench can run it on a fixture:
// `node packages/code/core/github.ts --export FIXTURE.json DIR [ROOT]`.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Octokit } from '@octokit/core';
import { GraphqlResponseError } from '@octokit/graphql';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import { openDatabase, transaction } from '@omac/base/db.ts';
import { canMerge, ciWithoutChecks, failedUnstarted, runsCiOnPullRequests } from './merge.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export type Target = { root: string; slug: string; label: string; repo: string; user: string; token: string; base?: string };
export type Outcome = { data: any } | { error: string };

const KEEP_CLOSED_SECONDS = 30 * 86400;
const FAILED = new Set(['ACTION_REQUIRED', 'CANCELLED', 'FAILURE', 'STARTUP_FAILURE', 'TIMED_OUT', 'ERROR']);
const PENDING = new Set(['EXPECTED', 'IN_PROGRESS', 'PENDING', 'QUEUED', 'REQUESTED', 'WAITING']);
export const BUSY_EVERY_MS = 30000;
const REVIEWED = new Set(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED']);

// The logins whose latest review on a PR counts as a review (not one pending or dismissed).
const reviewedBy = (node: any) => [...new Set((node.latestReviews?.nodes ?? []).filter((review: any) => REVIEWED.has(review?.state)).map((review: any) => review.author?.login ?? '').filter(Boolean))].join(',');
export const QUIET_EVERY_MS = 120000;

// ── The query ───────────────────────────────────────────────────────────────

const PULL_REQUEST = `fragment pull on PullRequest {
  number title headRefName reviewDecision mergeable mergeStateStatus isDraft url isCrossRepository headRefOid headRepository { nameWithOwner }
  author { __typename login }
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } ... on Team { name } } } }
  latestReviews(first: 20) { nodes { state author { login } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 1) {
    checkRunCountsByState { state count } statusContextCountsByState { state count } }
    checks: contexts(first: 30) { nodes { __typename ... on CheckRun { name conclusion startedAt completedAt } ... on StatusContext { context state } } } } } } }
}`;

const BASE_TIP = `target { ... on Commit { oid statusCheckRollup { state contexts(first: 50) { nodes {
  __typename ... on CheckRun { conclusion detailsUrl steps(first: 50) { nodes { name conclusion } } } ... on StatusContext { state targetUrl } } } } } }`;

const baseRef = (base: string) => (base ? `base: ref(qualifiedName: ${JSON.stringify(`refs/heads/${base}`)}) { ${BASE_TIP} }` : `base: defaultBranchRef { ${BASE_TIP} }`);

const PAGE_SIZE = 50;
const RATE_LIMIT = 'rateLimit { limit cost remaining resetAt }';

const ISSUES = (after: string | null) =>
  `issues(states: OPEN, first: ${PAGE_SIZE}, orderBy: {field: CREATED_AT, direction: DESC}${after ? `, after: ${JSON.stringify(after)}` : ''}) {
      nodes { number title updatedAt assignees(first: 10) { nodes { login } } labels(first: 20) { nodes { name } } }
      pageInfo { hasNextPage endCursor } }`;

const OPEN_PULLS = (after: string | null) =>
  `open: pullRequests(states: OPEN, first: ${PAGE_SIZE}, orderBy: {field: CREATED_AT, direction: DESC}${after ? `, after: ${JSON.stringify(after)}` : ''}) {
      nodes { ...pull } pageInfo { hasNextPage endCursor } }`;

const repository = (alias: string, repo: string, body: string) => {
  const [owner, name] = repo.split('/');
  return `${alias}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${body} }`;
};

export function buildQuery(repos: string[], mergedCount: number, bases: string[] = []): string {
  const body = (deep: number, base: string) => `
    ${baseRef(base)}
    ${OPEN_PULLS(null)}
    recent: pullRequests(states: [MERGED, CLOSED], first: ${deep}, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { number title headRefName headRefOid mergedAt isCrossRepository headRepository { nameWithOwner } } }
    ${ISSUES(null)}`;
  return `query { ${RATE_LIMIT} ${repos.map((repo, i) => repository(`r${i}`, repo, body(mergedCount, bases[i] ?? ''))).join('\n')} }\n${PULL_REQUEST}`;
}

export function buildIssuesQuery(pages: { repo: string; after: string }[]): string {
  return `query { ${RATE_LIMIT} ${pages.map(({ repo, after }, i) => repository(`r${i}`, repo, ISSUES(after))).join('\n')} }`;
}

export function buildOpenQuery(pages: { repo: string; after: string }[]): string {
  return `query { ${RATE_LIMIT} ${pages.map(({ repo, after }, i) => repository(`r${i}`, repo, OPEN_PULLS(after))).join('\n')} }\n${PULL_REQUEST}`;
}

// The busy pass (#763): only the PRs that wait for a CI or a mergeable, with what the fragment reads of them.
export function buildWaitingQuery(waiting: { repo: string; numbers: number[] }[]): string {
  const pulls = (numbers: number[]) => numbers.map((number) => `p${number}: pullRequest(number: ${number}) { state mergedAt ...pull }`).join(' ');
  return `query { ${RATE_LIMIT} ${waiting.map(({ repo, numbers }, i) => repository(`r${i}`, repo, pulls(numbers))).join('\n')} }\n${PULL_REQUEST}`;
}

const OPEN_PAGES_MAX = 10;

// The issues past the first page, page after page, into each outcome whose last page said there
// were more; a page that fails leaves the issues read so far.
export async function moreIssues(first: Outcome[], repos: string[], asking: (query: string) => Promise<any>) {
  const more = (outcome: Outcome, i: number) =>
    'data' in outcome && outcome.data.issues.pageInfo.hasNextPage ? [{ i, repo: repos[i], after: outcome.data.issues.pageInfo.endCursor as string }] : [];
  let pending = first.flatMap(more);
  for (let page = 0; pending.length && page < OPEN_PAGES_MAX; page++) {
    const next = outcomes(pending.map(({ repo }) => repo), await asking(buildIssuesQuery(pending)));
    pending = pending.flatMap(({ i }, j) => {
      const answer = next[j];
      const outcome = first[i];
      if (!('data' in answer) || !('data' in outcome)) return [];
      outcome.data.issues.nodes.push(...answer.data.issues.nodes);
      outcome.data.issues.pageInfo = answer.data.issues.pageInfo;
      return more(outcome, i);
    });
  }
}

// The open PRs past the first 100, page after page, into each outcome whose first page said
// there were more (#603): an old task's PR would else drop out of prs-full. A page that fails
// makes its repo's outcome an error, which keeps its last data rather than half of it.
export async function moreOpenPulls(first: Outcome[], repos: string[], asking: (query: string) => Promise<any>) {
  const more = (outcome: Outcome, i: number) =>
    'data' in outcome && outcome.data.open?.pageInfo?.hasNextPage ? [{ i, repo: repos[i], after: outcome.data.open.pageInfo.endCursor as string }] : [];
  let pending = first.flatMap(more);
  for (let page = 0; pending.length && page < OPEN_PAGES_MAX; page++) {
    const next = outcomes(pending.map(({ repo }) => repo), await asking(buildOpenQuery(pending)));
    pending = pending.flatMap(({ i }, j) => {
      const answer = next[j];
      const outcome = first[i];
      if (!('data' in outcome)) return [];
      if (!('data' in answer)) {
        first[i] = answer;
        return [];
      }
      outcome.data.open.nodes.push(...answer.data.open.nodes);
      outcome.data.open.pageInfo = answer.data.open.pageInfo;
      return more(outcome, i);
    });
  }
}

// The requests go through Octokit: its retry plugin tries once more on a server error (the
// next pass comes soon), its throttling plugin keeps to GitHub's rate limits and gives up
// rather than waiting them out.
const REQUEST_TIMEOUT_MS = 30000;
const Client = Octokit.plugin(retry, throttling);
const clients = new Map<string, InstanceType<typeof Client>>();

function client(token: string) {
  let found = clients.get(token);
  if (!found) {
    found = new Client({
      auth: token,
      userAgent: 'omac-core',
      ...(process.env.OMAC_GITHUB_API_URL ? { baseUrl: process.env.OMAC_GITHUB_API_URL } : {}),
      retry: { retries: 1 },
      throttle: { onRateLimit: () => false, onSecondaryRateLimit: () => false },
    });
    clients.set(token, found);
  }
  return found;
}

// The answer as GitHub gives it ({data, errors}, or {message} when it refused the request), for
// outcomes(); a request that never got an answer throws.
export async function ask(token: string, query: string): Promise<any> {
  try {
    return { data: await client(token).graphql(query, { request: { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) } }) };
  } catch (error) {
    if (error instanceof GraphqlResponseError) return { data: error.data, errors: error.errors };
    const refused = error as { status?: number; response?: { data?: { message?: string } } };
    if (refused.response) return { message: refused.response.data?.message ?? `HTTP ${refused.status}` };
    throw error;
  }
}

// A REST call (GET /repos/{owner}/{repo}/actions/runs/{run_id}…): its data, or an Error with GitHub's own message.
export async function rest(token: string, route: string, params: Record<string, unknown> = {}): Promise<any> {
  try {
    return (await client(token).request(route, { ...params, request: { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) } })).data;
  } catch (error) {
    const refused = error as { status?: number; response?: { data?: { message?: string } } };
    if (refused.response) throw new Error(refused.response.data?.message ?? `GitHub answered HTTP ${refused.status}`);
    throw error;
  }
}

// What the answer says of each of the `repos` asked, by position: its data, or the error that
// concerns it (an error with the repo's alias as path), or the one that concerns them all.
export function outcomes(repos: string[], answer: any): Outcome[] {
  const errors: any[] = Array.isArray(answer?.errors) ? answer.errors : [];
  const general = errors.find((error) => !error?.path)?.message ?? (answer?.message as string | undefined);
  return repos.map((_, i) => {
    const alias = `r${i}`;
    const own = errors.find((error) => error?.path?.[0] === alias);
    const data = answer?.data?.[alias];
    if (own) return { error: String(own.message) };
    if (data) return { data };
    return { error: String(general ?? 'GitHub answered nothing for this repo') };
  });
}

// What omac github targets printed holds tokens, one line per repo written before it failed:
// the error is its exit code, never its output.
export const targetsError = (answer: { code: number; out: string }): Error => new Error(`omac github targets failed (exit ${answer.code})`);

// ── What a PR is ────────────────────────────────────────────────────────────

// The CI of a PR from the counts GitHub keeps by state. `state` is the fine verdict (CheckRunState and
// StatusState are every value GitHub documents): fail wins over everything, then a check not done
// (running before queued), then a state omac does not know (STALE, COMPLETED without a conclusion, a
// new value), which is never a pass; pass is SUCCESS, NEUTRAL and SKIPPED only. With no check at all,
// a PR GitHub calls CLEAN in a repo that runs no CI on pull requests (`runsCi`) needs none (not_required),
// any other has none observed (not_observed): its CI may not have registered yet.
// `ci` is the coarse word the bash and the cockpit read: pending covers queued and running.
export type CiState = 'not_observed' | 'not_required' | 'queued' | 'running' | 'pass' | 'fail' | 'unknown';
const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const RUNNING = new Set(['IN_PROGRESS']);

export function rollup(node: any, runsCi = false): { ci: string; state: CiState; done: number; total: number } {
  const contexts = node?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
  const counts: { state: string; count: number }[] = [...(contexts?.checkRunCountsByState ?? []), ...(contexts?.statusContextCountsByState ?? [])];
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  if (total === 0) {
    const state: CiState = ciWithoutChecks(node?.mergeStateStatus, runsCi);
    return { ci: state, state, done: 0, total: 0 };
  }
  const among = (states: Set<string>) => counts.filter(({ state }) => states.has(state)).reduce((sum, { count }) => sum + count, 0);
  const pending = among(PENDING);
  const state: CiState = among(FAILED) > 0 ? 'fail'
    : among(RUNNING) > 0 ? 'running'
    : pending > 0 ? 'queued'
    : total - among(PASSED) > 0 ? 'unknown' : 'pass';
  return { ci: state === 'running' || state === 'queued' ? 'pending' : state, state, done: total - pending, total };
}

// The checks a PR's last commit failed, by name (a job, or a status's context), comma separated: what the orchestrator
// reads of why its CI is red without opening the log (#1140).
export function failedChecks(node: any): string {
  const contexts = node?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.checks?.nodes ?? [];
  const names = contexts.filter((context: any) => FAILED.has(context?.conclusion) || FAILED.has(context?.state)).map((context: any) => String(context.name ?? context.context ?? '').replace(/[,\t\n\r]/g, ' ').trim());
  return [...new Set(names.filter(Boolean))].join(',');
}

// Whether the failed checks of a PR's last commit are all jobs GitHub never started (failedUnstarted): 1 or 0, checks.unstarted.
export const unstartedChecks = (node: any): number => (failedUnstarted(node?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.checks?.nodes ?? []) ? 1 : 0);

// The steps of a job that fail before any test ran: the runner's fault, not the code's (#584).
const RUNNER_STEP = /^(set up job|initialize containers|complete job)$|checkout/i;

// The CI of the base branch's tip, as `omac watch` reads it from gh run list: its verdict, the
// URL of what failed, its sha, and, when every failed job stopped in a runner's step, that step.
export function baseCi(node: any): { ci: string; url: string; sha: string; infra: string } {
  const commit = node?.target;
  const rollup = commit?.statusCheckRollup;
  if (!rollup) return { ci: commit?.oid ? 'none' : '', url: '', sha: commit?.oid ?? '', infra: '' };
  const ci = rollup.state === 'FAILURE' || rollup.state === 'ERROR' ? 'fail' : rollup.state === 'SUCCESS' ? 'pass' : 'pending';
  const failing = (rollup.contexts?.nodes ?? []).filter((context: any) => FAILED.has(context.conclusion) || FAILED.has(context.state));
  const stoppedIn = failing.map((context: any) => (context.steps?.nodes ?? []).find((step: any) => FAILED.has(step.conclusion))?.name ?? '');
  const infra = failing.length && stoppedIn.every((name: string) => RUNNER_STEP.test(name)) ? stoppedIn[0] : '';
  return { ci, url: failing[0]?.detailsUrl ?? failing[0]?.targetUrl ?? '', sha: commit.oid, infra };
}

// gh names a bot app/NAME.
const authorLogin = (author: any): string => (author ? (author.__typename === 'Bot' ? 'app/' : '') + author.login : '');

export function waitingPrs(database: DatabaseSync): { root: string; number: number }[] {
  return database
    .prepare(`SELECT prs.root, prs.number FROM prs LEFT JOIN checks USING (root, number) WHERE prs.state = 'open' AND (checks.ci = 'pending' OR checks.done < checks.total OR prs.mergeable = 'unknown') ORDER BY prs.root, prs.number`)
    .all()
    .map((row: any) => ({ root: row.root as string, number: row.number as number }));
}

export const pollEveryMs = (database: DatabaseSync): number => (waitingPrs(database).length ? BUSY_EVERY_MS : QUIET_EVERY_MS);

// ── The quota ───────────────────────────────────────────────────────────────

// What GitHub says of the GraphQL quota (5,000 points an hour, shared with gh) in each answer.
export type RateLimit = { limit: number; cost: number; remaining: number; resetAt: string };

// go: the busy pass may run; quiet: a quarter of the quota left, only the full pass every 2 min;
// wait: not even two full passes left, nothing until the quota resets.
export function rateStance(rate: RateLimit | undefined, fullCost: number, nowMs: number): 'go' | 'quiet' | 'wait' {
  if (!rate || Date.parse(rate.resetAt) <= nowMs) return 'go';
  if (rate.remaining < 2 * fullCost) return 'wait';
  return rate.remaining < rate.limit / 4 ? 'quiet' : 'go';
}

export const isRateLimited = (outcome: Outcome): boolean => 'error' in outcome && /rate limit/i.test(outcome.error);

export function rateLimitError(rate: RateLimit | undefined): string {
  const reset = rate && Number.isFinite(Date.parse(rate.resetAt)) ? `, resets at ${new Date(rate.resetAt).toISOString().slice(11, 16)} UTC` : '';
  return `GitHub rate limit reached${reset}`;
}

// ── The database ────────────────────────────────────────────────────────────

// A CI result is kept with the commit it ran on and its attempt (ci_results): a pass, a fail or a PR GitHub says
// needs none is final, and a final result is never overwritten, not even when the PR closes. Observed again as
// running after a final one, or as another final one, it is a new attempt. Returns the attempt of this observation.
const FINAL_CI = new Set(['pass', 'fail', 'not_required']);

export function recordCi(database: DatabaseSync, root: string, number: number, sha: string, observed: { ci: string; state?: string; done: number; total: number }, at: number): number {
  if (!sha || observed.ci === 'not_observed') return 1;
  const verdict = observed.state ?? observed.ci;
  const final = FINAL_CI.has(verdict) ? 1 : 0;
  const last = database.prepare('SELECT attempt, ci, final FROM ci_results WHERE root = ? AND number = ? AND sha = ? ORDER BY attempt DESC LIMIT 1').get(root, number, sha) as { attempt: number; ci: string; final: number } | undefined;
  const write = (attempt: number) => database.prepare('INSERT OR REPLACE INTO ci_results (root, number, sha, attempt, ci, done, total, final, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(root, number, sha, attempt, observed.ci, observed.done, observed.total, final, at);
  if (!last) {
    write(1);
    return 1;
  }
  if (!last.final) {
    write(last.attempt);
    return last.attempt;
  }
  if (!final || last.ci !== observed.ci) {
    write(last.attempt + 1);
    return last.attempt + 1;
  }
  return last.attempt;
}

// The last final CI result of a commit of a PR, "" when none: what a merged or closed PR keeps of its CI.
export const finalCi = (database: DatabaseSync, root: string, number: number, sha: string): string =>
  ((database.prepare('SELECT ci FROM ci_results WHERE root = ? AND number = ? AND sha = ? AND final = 1 ORDER BY attempt DESC LIMIT 1').get(root, number, sha) as { ci: string } | undefined)?.ci) ?? '';


// Each resource the sync reads keeps its last attempt, its last success and its error apart (#1012, F18): a failure or
// an empty quota moves the attempt and the error, never the success, so that no data looks younger than it is.
// `repo:ROOT` is what a repo's caches hold, `account:USER` what one account's token could do.
export function syncAttempt(database: DatabaseSync, resource: string, at: number) {
  database.prepare('INSERT INTO sync_resources (resource, last_attempt) VALUES (?, ?) ON CONFLICT (resource) DO UPDATE SET last_attempt = excluded.last_attempt').run(resource, at);
}

export function syncResult(database: DatabaseSync, resource: string, ok: boolean, error: string, at: number) {
  syncAttempt(database, resource, at);
  if (ok) database.prepare('UPDATE sync_resources SET last_success = ?, error = ? WHERE resource = ?').run(at, error, resource);
  else database.prepare('UPDATE sync_resources SET error = ? WHERE resource = ?').run(error, resource);
}

export function storeRepo(database: DatabaseSync, target: Target, outcome: Outcome, at: number, moreIssues: any[] = []) {
  database
    .prepare(`INSERT INTO repos (root, slug, label, repo, user) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (root) DO UPDATE SET slug = excluded.slug, label = excluded.label, repo = excluded.repo, user = excluded.user`)
    .run(target.root, target.slug, target.label, target.repo, target.user);
  if ('error' in outcome) {
    database.prepare('UPDATE repos SET error = ? WHERE root = ?').run(outcome.error, target.root);
    syncResult(database, `repo:${target.root}`, false, outcome.error, at);
    return;
  }
  const { data } = outcome;
  const insertPr = database.prepare(
    `INSERT OR REPLACE INTO prs (root, number, state, title, branch, review, mergeable, draft, url, author, fork, reviewers, head, position, seen_at, reviewed_by, merged_at, head_repo, head_ref)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertCheck = database.prepare('INSERT INTO checks (root, number, ci, done, total, sha, attempt, failed, unstarted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insertIssue = database.prepare('INSERT INTO issues (root, number, title, assignees, labels, position, revision) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const issues = [...data.issues.nodes, ...moreIssues];
  const runsCi = runsCiOnPullRequests(target.root);
  // A list whose last page said there were more (a page that failed, the page cap) is a part of the
  // truth: what it read is stored, nothing it did not read is deleted, and the inventory says it is not complete.
  const issuesComplete = !data.issues.pageInfo?.hasNextPage;
  const pullsComplete = !data.open?.pageInfo?.hasNextPage;
  transaction(database, () => {
    // The checks of a PR that is no longer open stay (its final CI, with its commit and attempt, outlives the PR);
    // those of a PR no row knows any more go with it.
    if (pullsComplete) database.prepare(`DELETE FROM prs WHERE root = ? AND state = 'open'`).run(target.root);
    for (const node of data.open.nodes) database.prepare('DELETE FROM checks WHERE root = ? AND number = ?').run(target.root, node.number);
    if (issuesComplete) database.prepare('DELETE FROM issues WHERE root = ?').run(target.root);
    else for (const node of issues) database.prepare('DELETE FROM issues WHERE root = ? AND number = ?').run(target.root, node.number);
    database.prepare(`DELETE FROM prs WHERE root = ? AND state != 'open' AND seen_at < ?`).run(target.root, at - KEEP_CLOSED_SECONDS);
    for (const node of data.recent.nodes) {
      insertPr.run(target.root, node.number, node.mergedAt ? 'merged' : 'closed', node.title ?? '', node.headRefName, '', '', 0, '', '', node.isCrossRepository ? 1 : 0, '', node.headRefOid ?? '', 0, at, '', node.mergedAt ?? '', node.headRepository?.nameWithOwner ?? '', node.headRefName);
    }
    data.open.nodes.forEach((node: any, position: number) => {
      const reviewers = (node.reviewRequests?.nodes ?? []).map((request: any) => request.requestedReviewer?.login ?? request.requestedReviewer?.name ?? '').filter(Boolean);
      insertPr.run(
        target.root, node.number, 'open', node.title, node.headRefName, (node.reviewDecision ?? '').toLowerCase(), (node.mergeable ?? '').toLowerCase(),
        node.isDraft ? 1 : 0, node.url, authorLogin(node.author), node.isCrossRepository ? 1 : 0, reviewers.join(','), node.headRefOid ?? '', position, at, reviewedBy(node), '', node.headRepository?.nameWithOwner ?? '', node.headRefName,
      );
      const seen = rollup(node, runsCi);
      insertCheck.run(target.root, node.number, seen.ci, seen.done, seen.total, node.headRefOid ?? '', recordCi(database, target.root, node.number, node.headRefOid ?? '', seen, at), failedChecks(node), unstartedChecks(node));
    });
    database.prepare('DELETE FROM checks WHERE root = ? AND number NOT IN (SELECT number FROM prs WHERE root = ?)').run(target.root, target.root);
    issues.forEach((node: any, position: number) =>
      insertIssue.run(target.root, node.number, node.title, (node.assignees?.nodes ?? []).map((a: any) => a.login).join(','), (node.labels?.nodes ?? []).map((l: any) => l.name).join(','), position, node.updatedAt ?? ''),
    );
    const base = baseCi(data.base);
    const incomplete = [issuesComplete ? '' : 'issues', pullsComplete ? '' : 'pull requests'].filter(Boolean).join(' and ');
    database.prepare('UPDATE repos SET updated_at = ?, error = ?, base_ci = ?, base_url = ?, base_sha = ?, base_infra = ?, issues_at = CASE WHEN ? THEN ? ELSE issues_at END WHERE root = ?')
      .run(at, incomplete ? `GitHub list of ${incomplete} read in part only` : '', base.ci, base.url, base.sha, base.infra, issuesComplete ? 1 : 0, at, target.root);
    syncResult(database, `repo:${target.root}`, true, incomplete ? `GitHub list of ${incomplete} read in part only` : '', at);
  });
}

// The busy pass's answer for one repo: what its waiting PRs say now, in the rows the full pass wrote. A PR it
// finds merged or closed is recorded as such at once, with its commit and its final CI (F17), and the other
// metadata waits for the full pass. Returns false when one is no longer open, which only a full pass can settle.
export function storeWaiting(database: DatabaseSync, root: string, data: any, at: number = Date.now() / 1000): boolean {
  const nodes = Object.values(data ?? {}) as any[];
  const update = database.prepare(`UPDATE prs SET title = ?, review = ?, mergeable = ?, draft = ?, reviewers = ?, head = ?, reviewed_by = ? WHERE root = ? AND number = ? AND state = 'open'`);
  const updateCheck = database.prepare('UPDATE checks SET ci = ?, done = ?, total = ?, sha = ?, attempt = ?, failed = ?, unstarted = ? WHERE root = ? AND number = ?');
  const settle = database.prepare(`UPDATE prs SET state = ?, merged_at = ?, head = CASE WHEN ? != '' THEN ? ELSE head END WHERE root = ? AND number = ? AND state = 'open'`);
  const runsCi = runsCiOnPullRequests(root);
  let allOpen = true;
  transaction(database, () => {
    for (const node of nodes) {
      const sha = node?.headRefOid ?? '';
      const seen = node ? rollup(node, runsCi) : null;
      if (node?.state === 'MERGED' || node?.state === 'CLOSED') {
        allOpen = false;
        settle.run(node.state === 'MERGED' ? 'merged' : 'closed', node.mergedAt ?? '', sha, sha, root, node.number);
        if (seen) updateCheck.run(seen.ci, seen.done, seen.total, sha, recordCi(database, root, node.number, sha, seen, at), failedChecks(node), unstartedChecks(node), root, node.number);
        continue;
      }
      if (node?.state !== 'OPEN') {
        allOpen = false;
        continue;
      }
      const reviewers = (node.reviewRequests?.nodes ?? []).map((request: any) => request.requestedReviewer?.login ?? request.requestedReviewer?.name ?? '').filter(Boolean);
      update.run(node.title, (node.reviewDecision ?? '').toLowerCase(), (node.mergeable ?? '').toLowerCase(), node.isDraft ? 1 : 0, reviewers.join(','), sha, reviewedBy(node), root, node.number);
      updateCheck.run(seen!.ci, seen!.done, seen!.total, sha, recordCi(database, root, node.number, sha, seen!, at), failedChecks(node), unstartedChecks(node), root, node.number);
    }
  });
  return allOpen;
}

// A merge GitHub just confirmed (the merge primitive answered it), recorded at once: the PR is merged in the rows and
// in the caches, with the head and the final CI it has, without waiting for the next read of GitHub (F07). Returns the
// slug of the repo when a row changed, null when the PR is unknown or already settled.
export function recordMerged(database: DatabaseSync, root: string, number: number, at: number = Date.now() / 1000): string | null {
  const changed = database.prepare(`UPDATE prs SET state = 'merged', merged_at = ? WHERE root = ? AND number = ? AND state = 'open'`)
    .run(new Date(at * 1000).toISOString(), root, number).changes;
  if (!changed) return null;
  return ((database.prepare('SELECT slug FROM repos WHERE root = ?').get(root) as { slug: string } | undefined)?.slug) ?? null;
}

export function forgetRepos(database: DatabaseSync, roots: string[]) {
  const marks = roots.map(() => '?').join(', ');
  const kept = roots.length ? ` WHERE root NOT IN (${marks})` : '';
  transaction(database, () => {
    for (const table of ['repos', 'prs', 'checks', 'issues']) database.prepare(`DELETE FROM ${table}${kept}`).run(...roots);
  });
}

// ── The files ───────────────────────────────────────────────────────────────

const field = (value: string | number) => (value === '' ? '-' : String(value).replace(/[\t\n\r]/g, ' '));
const line = (fields: (string | number)[]) => fields.map(field).join('\t') + '\n';

function replaceFile(file: string, content: string): boolean {
  writeAtomic(file, content);
  return true;
}

function readOrEmpty(file: string): string {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return '';
  }
}

// state_write: the file when it differs. Returns whether it changed.
function writeIfChanged(file: string, content: string): boolean {
  return readOrEmpty(file) === content && fs.existsSync(file) ? false : replaceFile(file, content);
}

// state_cache_write: a cache's age is the last successful fetch, even when nothing changed.
function cacheWrite(file: string, content: string): boolean {
  const changed = writeIfChanged(file, content);
  if (!changed) fs.utimesSync(file, new Date(), new Date());
  return changed;
}

// state_union_write: the lines already there, then the new ones, once each.
function unionWrite(file: string, branches: string[]): boolean {
  const seen = new Set<string>();
  const lines = [...readOrEmpty(file).split('\n'), ...branches].filter((branch) => branch && !seen.has(branch) && seen.add(branch));
  return writeIfChanged(file, lines.map((branch) => branch + '\n').join(''));
}

// prs-full's last column: canMerge's answer on what GitHub says of the PR now (its own head the expected one, the data just read), `ok` or why not.
const mergeColumn = (row: any): string => {
  const verdict = canMerge({ expectedHead: row.head, head: row.head, ci: row.ci, draft: !!row.draft, review: row.review, mergeable: row.mergeable, readAt: null }, 0);
  return verdict.ok ? 'ok' : verdict.why;
};

// The caches of one repo, as state_prs_fetch, state_closed_fetch and issue_list write them. Returns whether one changed.
export function exportRepo(database: DatabaseSync, dir: string, root: string, slug: string): boolean {
  const open = database
    .prepare(
      `SELECT prs.*, COALESCE(checks.ci, 'not_observed') AS ci, COALESCE(checks.done, 0) AS done, COALESCE(checks.total, 0) AS total
       FROM prs LEFT JOIN checks USING (root, number) WHERE prs.root = ? AND prs.state = 'open' ORDER BY prs.position`,
    )
    .all(root) as any[];
  const checks = (row: any) => (row.total === 0 ? '' : `${row.done}/${row.total}`);
  const fullFields = open.map((r) => [r.number, r.title, r.branch, r.ci, r.review, r.mergeable, String(Boolean(r.draft)), r.url, r.author, String(Boolean(r.fork)), r.reviewers, checks(r), r.head, r.reviewed_by ?? '', mergeColumn(r)]);
  const full = fullFields.map(line);
  const status = full.map((row) => row.split('\t').slice(0, 9).join('\t') + '\n');
  const reviews = open.map((r) => line([r.number, r.title, r.branch, r.author, String(Boolean(r.draft)), String(Boolean(r.fork)), r.reviewers, r.ci, r.review, r.mergeable, checks(r)]));
  const issues = (database.prepare('SELECT * FROM issues WHERE root = ? ORDER BY position').all(root) as any[]).map((r) => line([r.number, r.title, r.assignees, r.labels]));
  const versions = (database.prepare('SELECT number, revision FROM issues WHERE root = ? ORDER BY position').all(root) as any[]).map((r) => line([r.number, r.revision]));
  const branches = (state: string) => (database.prepare('SELECT branch FROM prs WHERE root = ? AND state = ? AND fork = 0 ORDER BY number DESC').all(root, state) as any[]).map((r) => r.branch);
  const terminal = database.prepare(`SELECT * FROM prs WHERE root = ? AND state != 'open' ORDER BY number DESC`).all(root) as any[];
  const mergedAt = terminal.filter((r) => r.state === 'merged' && r.merged_at !== '' && !r.fork).map((r) => line([r.branch, r.merged_at]));
  // prs-state: every PR of the repo in one file, so that a decision reads one generation of them (F20): the open ones as
  // prs-full has them (its 15 columns), then the state, the repo and ref of the head and, for a merged one, when (epoch);
  // a PR that is no longer open has its head commit and the last final CI of that commit.
  const epoch = (iso: string) => (iso && Number.isFinite(Date.parse(iso)) ? Math.floor(Date.parse(iso) / 1000) : '');
  const state = [
    ...open.map((r, i) => line([...fullFields[i], 'open', r.head_repo, r.head_ref || r.branch, ''])),
    ...terminal.map((r) => line([r.number, r.title, r.branch, finalCi(database, root, r.number, r.head), '', '', 'false', r.url, r.author, String(Boolean(r.fork)), '', '', r.head, '', '', r.state, r.head_repo, r.head_ref || r.branch, epoch(r.merged_at)])),
  ];
  const base = database.prepare('SELECT base_ci, base_url, base_sha, base_infra FROM repos WHERE root = ?').get(root) as any;
  const baseCiRows = base?.base_ci ? line([base.base_ci, base.base_url, base.base_sha, base.base_infra]) : '';
  const file = (name: string) => path.join(dir, name);
  const changes = [
    cacheWrite(file(`prs-state-${slug}.tsv`), state.join('')),
    cacheWrite(file(`base-ci-${slug}.tsv`), baseCiRows),
    cacheWrite(file(`prs-full-${slug}.tsv`), full.join('')),
    cacheWrite(file(`prs-${slug}.tsv`), status.join('')),
    cacheWrite(file(`reviews-${slug}.tsv`), reviews.join('')),
    cacheWrite(file(`issues-${slug}.tsv`), issues.join('')),
    cacheWrite(file(`issue-versions-${slug}.tsv`), versions.join('')),
    unionWrite(file(`prs-merged-${slug}.txt`), branches('merged')),
    unionWrite(file(`prs-closed-${slug}.txt`), branches('closed')),
    cacheWrite(file(`prs-merged-at-${slug}.tsv`), mergedAt.join('')),
  ];
  return changes.some(Boolean);
}

// github.tsv, what the cockpit shows: one line per repo, with the error of its last pass,
// the last time it was read well (updated) and the last time it was tried (attempt).
export function exportStatus(database: DatabaseSync, dir: string): boolean {
  const rows = database.prepare('SELECT * FROM repos ORDER BY label').all() as any[];
  const header = 'project\troot\trepo\tuser\tupdated\terror\tissues_at\tattempt\n';
  const attempts = new Map((database.prepare("SELECT resource, last_attempt FROM sync_resources WHERE resource LIKE 'repo:%'").all() as { resource: string; last_attempt: number }[]).map((r) => [r.resource.slice('repo:'.length), r.last_attempt]));
  const body = rows.map((r) => line([r.label, r.root, r.repo, r.user, r.updated_at === null ? '' : Math.round(r.updated_at), r.error, r.issues_at === null ? '' : Math.round(r.issues_at), attempts.has(r.root) ? Math.round(attempts.get(r.root)!) : ''])).join('');
  return writeIfChanged(path.join(dir, 'github.tsv'), header + body);
}

// ── A fixture, without the network ──────────────────────────────────────────

// FIXTURE.json: { targets: [{ root, slug?, label, repo, user? }], response: the GraphQL answer }.
// The root "@ROOT" is the third argument.
function exportFixture(fixture: string, dir: string, root: string | undefined) {
  const { targets, response } = JSON.parse(fs.readFileSync(fixture, 'utf-8'));
  const database = openDatabase(':memory:');
  const placed: Target[] = targets.map((t: any) => {
    const where = t.root === '@ROOT' && root ? root : t.root;
    return { slug: where.replace(/[^A-Za-z0-9]/g, '_'), user: '', token: '', ...t, root: where };
  });
  const results = outcomes(placed.map((t) => t.repo), response);
  placed.forEach((target, i) => storeRepo(database, target, results[i], Date.now() / 1000));
  placed.forEach((target, i) => {
    if ('data' in results[i]) exportRepo(database, dir, target.root, target.slug);
  });
  exportStatus(database, dir);
}

if (runAsCommand(import.meta) && process.argv[2] === '--export') {
  const [, , , fixture, dir, root] = process.argv;
  exportFixture(fixture, dir, root);
}
