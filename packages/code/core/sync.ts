// omac — the GitHub sync: the repos and tokens come from
// `omac github targets` (Core only runs omac), one GraphQL query per account asks for
// all of its repos, and packages/code/core/github.ts keeps the answer in omac.db and in the TSV files
// the bash reads. Each account (token) runs on its own clock and publishes as it answers, so that a slow
// one holds nobody (F16). Its full pass runs every 2 min and at once when the bash asks (github.request, from
// ⌘R, board and loop); while a CI runs or a PR waits, a busy pass every 30 s asks only those PRs (#763), and a PR an
// action just touched is asked about first, alone. The rateLimit of each answer slows them down before the quota runs out.

import fs from 'node:fs';
import { BUSY_EVERY_MS, QUIET_EVERY_MS, ask, targetsError, buildQuery, buildWaitingQuery, exportRepo, exportStatus, forgetRepos, isRateLimited, moreIssues, moreOpenPulls, outcomes, rateLimitError, rateStance, recordMerged, storeRepo, storeWaiting, syncAttempt, syncResult, waitingPrs } from './github.ts';
import type { Outcome, RateLimit, Target } from './github.ts';
import { keptFor } from '@omac/base/memo.ts';
import { STATE, db, now, omac, statePath } from '@omac/base/state.ts';

const MERGED_FIRST_PASS = 100;
const MERGED_NEXT_PASSES = 30;

type Quota = { rate?: RateLimit; fullCost: number };

// The outcome of each target of one account; a network failure is an error of all of them.
// `quota` keeps the last rateLimit the answers gave.
async function askAccount(targets: Target[], mergedCount: number, quota: Quota, send: typeof ask = ask): Promise<Outcome[]> {
  const repos = targets.map((target) => target.repo);
  const asking = async (query: string) => {
    const answer = await send(targets[0].token, query);
    if (answer?.data?.rateLimit) quota.rate = answer.data.rateLimit;
    return answer;
  };
  try {
    const first = outcomes(repos, await asking(buildQuery(repos, mergedCount, targets.map((target) => target.base ?? ''))));
    if (quota.rate) quota.fullCost = quota.rate.cost;
    await moreIssues(first, repos, asking);
    await moreOpenPulls(first, repos, asking);
    return first.map((outcome) => (isRateLimited(outcome) ? { error: rateLimitError(quota.rate) } : outcome));
  } catch (error) {
    const reason = /abort|timeout/i.test(`${(error as Error).name} ${(error as Error).message}`) ? 'GitHub did not answer in time' : `GitHub unreachable: ${(error as Error).message}`;
    return repos.map(() => ({ error: reason }));
  }
}

// The busy pass: the waiting PRs of the repos that have some, nothing else. Says which repos it read (an unanswered
// query reads none: nothing is then published as fresh, #1012) and whether a PR left the open state, which the full
// pass has to settle.
type Waited = { read: string[]; unsettled: boolean; error: string };
async function askWaiting(targets: Target[], waiting: { root: string; number: number }[], quota: Quota, send: typeof ask = ask): Promise<Waited> {
  const asked = targets.map((target) => ({ target, numbers: [...new Set(waiting.filter((pr) => pr.root === target.root).map((pr) => pr.number))] })).filter(({ numbers }) => numbers.length);
  if (!asked.length) return { read: [], unsettled: false, error: '' };
  try {
    const answer = await send(asked[0].target.token, buildWaitingQuery(asked.map(({ target, numbers }) => ({ repo: target.repo, numbers }))));
    if (answer?.data?.rateLimit) quota.rate = answer.data.rateLimit;
    const results = outcomes(asked.map(({ target }) => target.repo), answer);
    let settled = true;
    const read: string[] = [];
    let error = '';
    results.forEach((result, i) => {
      if ('data' in result) {
        settled = storeWaiting(db(), asked[i].target.root, result.data) && settled;
        read.push(asked[i].target.root);
      } else error = result.error;
    });
    return { read, unsettled: !settled, error };
  } catch (failure) {
    return { read: [], unsettled: false, error: `GitHub unreachable: ${(failure as Error).message}` };
  }
}

export function parseTargets(text: string): Target[] {
  return text
    .split('\n')
    .filter(Boolean)
    .map((row) => {
      const [root, slug, label, repo, user, token = '', base = ''] = row.split('\t');
      return { root, slug, label, repo, user, token, base };
    });
}

function touch(name: string) {
  const at = new Date();
  try {
    fs.utimesSync(statePath(name), at, at);
  } catch {
    fs.writeFileSync(statePath(name), '');
  }
}

export type SyncDeps = { targets: () => Promise<Target[]>; ask: typeof ask; now: () => number };
type Aim = { root: string; number: number };

// What the sync keeps of one account (one token): its own clock and its own pass, so that a slow account holds nobody
// else (F16). `aimed` are the PRs an action asked about, served before anything else.
type Account = { token: string; targets: Target[]; running: Promise<void> | null; nextFullAt: number; nextBusyAt: number; passes: number; quota: Quota; aimed: Aim[] };

const defaultDeps = (): SyncDeps => ({
  targets: async () => {
    const listing = await omac(['github', 'targets'], { timeout: 60, data: true });
    if (listing.code !== 0) throw targetsError(listing);
    return parseTargets(listing.out);
  },
  ask,
  now: () => now() * 1000,
});

export class GithubSync {
  private asked = false;
  private listing = false;
  private retryAt = 0;
  private emptyUntil = 0;
  private aimed: Aim[] = [];
  private accounts = new Map<string, Account>();
  private deps: SyncDeps;

  constructor(deps: Partial<SyncDeps> = {}) {
    this.deps = { ...defaultDeps(), ...deps };
  }

  start() {
    setInterval(() => this.tick().catch((error) => console.error(`omac serve: ${error}`)), 1000).unref();
  }

  // A full pass of every account, or, given the PR an action just touched, that PR alone, read first.
  request(pr?: Aim) {
    if (pr) this.aimed.push(pr);
    else this.asked = true;
  }

  private requested(): boolean {
    return this.asked || fs.existsSync(statePath('github.request'));
  }

  // Resolves once the accounts due have been started, never once they have answered: whenIdle() says that.
  async tick() {
    const at = this.deps.now();
    const requested = this.requested();
    const waiting = waitingPrs(db());
    const due = (account: Account) => !account.running && (account.aimed.length > 0 || at >= account.nextFullAt || (at >= account.nextBusyAt && waiting.some((pr) => account.targets.some((target) => target.root === pr.root))));
    const wanted = requested || this.aimed.length > 0 || (this.accounts.size === 0 && at >= this.emptyUntil) || [...this.accounts.values()].some(due);
    if (this.listing || at < this.retryAt || !wanted) return;
    this.listing = true;
    let targets: Target[];
    try {
      targets = await this.deps.targets();
    } catch (error) {
      console.error(`omac serve: GitHub sync: ${error}`);
      this.retryAt = this.deps.now() + QUIET_EVERY_MS;
      return;
    } finally {
      this.listing = false;
    }
    if (requested) {
      this.asked = false;
      fs.rmSync(statePath('github.request'), { force: true });
    }
    forgetRepos(db(), targets.map((target) => target.root));
    const byToken = new Map<string, Target[]>();
    for (const target of targets) byToken.set(target.token, [...(byToken.get(target.token) ?? []), target]);
    for (const token of [...this.accounts.keys()]) if (!byToken.has(token)) this.accounts.delete(token);
    const aimed = this.aimed.splice(0);
    if (!byToken.size) {
      this.emptyUntil = this.deps.now() + QUIET_EVERY_MS;
      this.publish([], true);
    }
    for (const [token, own] of byToken) {
      const account = this.accounts.get(token) ?? { token, targets: own, running: null, nextFullAt: 0, nextBusyAt: 0, passes: 0, quota: { fullCost: 0 }, aimed: [] };
      this.accounts.set(token, account);
      account.targets = own;
      if (requested) account.nextFullAt = 0;
      account.aimed.push(...aimed.filter((pr) => own.some((target) => target.root === pr.root)));
      if (!due(account)) continue;
      account.running = this.runAccount(account).finally(() => {
        account.running = null;
      });
    }
  }

  // Every account's pass in flight (tests, shutdown).
  async whenIdle() {
    await Promise.all([...this.accounts.values()].map((account) => account.running));
  }

  accountRunning(token: string): Promise<void> | null {
    return this.accounts.get(token)?.running ?? null;
  }

  private async runAccount(account: Account) {
    try {
      const at = this.deps.now();
      const aimed = account.aimed.splice(0);
      const waiting = waitingPrs(db()).filter((pr) => account.targets.some((target) => target.root === pr.root));
      const full = at >= account.nextFullAt;
      if (aimed.length || !full) await this.fast(account, [...aimed, ...waiting], aimed.length > 0);
      if (full) await this.full(account);
    } catch (error) {
      console.error(`omac serve: GitHub sync: ${error}`);
      account.nextFullAt = account.nextBusyAt = this.deps.now() + QUIET_EVERY_MS;
    }
  }

  // The caches of the repos that were read, and the status of all. Only a read refreshes a cache's age and the beat the
  // anomaly check and the fallbacks of the bash trust: a pass that read nothing (no answer, an empty quota) leaves
  // them as they were. ALIVE: nothing to read at all (no project on GitHub) is not a failure.
  private publish(targets: Target[], alive = false) {
    let changed = false;
    for (const target of targets) changed = exportRepo(db(), STATE, target.root, target.slug) || changed;
    changed = exportStatus(db(), STATE) || changed;
    if (changed) touch('github.synced');
    if (targets.length || alive) touch('github.beat');
  }

  private accountKey(account: Account) {
    return `account:${account.targets[0]?.user || 'gh'}`;
  }

  // The waiting PRs and the ones an action asked about, nothing else: the repos that have some, published as they answer.
  private async fast(account: Account, prs: Aim[], aimed: boolean) {
    const at = this.deps.now() / 1000;
    const stance = rateStance(account.quota.rate, account.quota.fullCost, this.deps.now());
    account.nextBusyAt = this.deps.now() + BUSY_EVERY_MS;
    if (!account.token) return;
    if (stance === 'wait') {
      syncResult(db(), this.accountKey(account), false, rateLimitError(account.quota.rate), at);
      return;
    }
    if (stance === 'quiet' && !aimed) return;
    const own = account.targets.filter((target) => prs.some((pr) => pr.root === target.root));
    if (!own.length) return;
    syncAttempt(db(), this.accountKey(account), at);
    for (const target of own) syncAttempt(db(), `repo:${target.root}`, at);
    const waited = await askWaiting(own, prs, account.quota, this.deps.ask);
    if (waited.unsettled) account.nextFullAt = 0;
    syncResult(db(), this.accountKey(account), waited.read.length > 0, waited.read.length ? '' : waited.error || 'no answer', at);
    for (const target of own) if (waited.read.includes(target.root)) syncResult(db(), `repo:${target.root}`, true, '', at);
    this.publish(own.filter((target) => waited.read.includes(target.root)));
  }

  private async full(account: Account) {
    const own = account.targets;
    const key = this.accountKey(account);
    syncAttempt(db(), key, this.deps.now() / 1000);
    const mergedCount = account.passes++ === 0 ? MERGED_FIRST_PASS : MERGED_NEXT_PASSES;
    let outcomesOf: Outcome[];
    if (!account.token) outcomesOf = own.map(() => ({ error: `no GitHub token for ${own[0].user || 'the active gh account'}: gh auth login` }));
    else if (rateStance(account.quota.rate, account.quota.fullCost, this.deps.now()) === 'wait') outcomesOf = own.map(() => ({ error: rateLimitError(account.quota.rate) }));
    else outcomesOf = await askAccount(own, mergedCount, account.quota, this.deps.ask);
    const at = this.deps.now() / 1000;
    own.forEach((target, i) => storeRepo(db(), target, outcomesOf[i], at));
    const failed = outcomesOf.find((outcome): outcome is { error: string } => 'error' in outcome);
    syncResult(db(), key, outcomesOf.some((outcome) => 'data' in outcome), failed?.error ?? '', at);
    this.publish(own.filter((_, i) => 'data' in outcomesOf[i]));
    account.nextFullAt = this.deps.now() + QUIET_EVERY_MS;
    account.nextBusyAt = this.deps.now() + BUSY_EVERY_MS;
  }
}

export const GITHUB = new GithubSync();

// A merge confirmed is published now: the PR is merged in omac.db and in the caches the bash reads, and the cockpit's
// next read says so, before the local pull and before any pass of GitHub (F07). The pass that follows settles the rest.
export function settleMerged(root: string, number: number): boolean {
  const slug = recordMerged(db(), root, number);
  if (slug === null) return false;
  exportRepo(db(), STATE, root, slug);
  touch('github.synced');
  return true;
}

// `omac github targets` is a shell over every project and its account's token (1 to 2 s): its listing is kept a few
// minutes for the reads on demand, forgotten when it failed or a GitHub call made with it did (forgetTargets).
const TARGETS_KEEP_MS = 3 * 60 * 1000;
const targetsKept = keptFor<Target[]>(TARGETS_KEEP_MS);
export const forgetTargets = () => targetsKept.forget();

// The target of one project: its repo, its account's token and its base branch, as `omac github targets` printed them
// in the last few minutes. A project missing from the listing or without a token has it read again on the next call:
// one just added, or a `gh auth login` just done, is seen at once.
export async function targetFor(root: string): Promise<Target> {
  const targets = await targetsKept.get('', async () => {
    const listing = await omac(['github', 'targets'], { timeout: 60, data: true });
    if (listing.code !== 0) throw targetsError(listing);
    return parseTargets(listing.out);
  });
  const target = targets.find((row) => row.root === root);
  if (target?.token) return target;
  forgetTargets();
  if (!target) throw new Error('this project has no GitHub repository');
  throw new Error(`no GitHub token for ${target.user || 'the active gh account'}: gh auth login`);
}
