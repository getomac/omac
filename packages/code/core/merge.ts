// omac — canMerge: the one answer to "may this PR be merged now?", asked by the loop's decide, by
// the cockpit's stage (prs-full's last column, written by exportRepo) and by the pr-merge primitive
// right before it acts (`node packages/code/core/merge.ts` reads gh's JSON, see packages/code/lib/prim.sh). A merge is a
// terminal decision: it is allowed only on what GitHub says of the very commit that was validated.
//
//   gh pr view N --json headRefOid,isDraft,reviewDecision,mergeable,mergeStateStatus,statusCheckRollup \
//     | node packages/code/core/merge.ts EXPECTED_HEAD ROOT [CI]
//
// CI off (the project's project_ci, packages/code/lib/project.sh): the PR's checks are not looked at, whatever they say. A repo that runs no
// CI on pull requests needs no check (no check observed or one in an unknown state is not required), and a CI whose failed
// jobs never started (failedUnstarted) is not a failure of the code (#1318).

import fs from 'node:fs';
import path from 'node:path';
import { runAsCommand } from '@omac/base/main.ts';

export const MERGE_FRESH_SECONDS = 300;

export type MergeFacts = {
  expectedHead: string;
  head: string;
  ci: string;
  draft: boolean;
  review: string;
  mergeable: string;
  readAt: number | null;
};

export type MergeVerdict = { ok: true } | { ok: false; why: string };

const known = (value: string | undefined) => !!value && value !== '-';

// `readAt` is when GitHub was last read, null when unknown (a caller that has just read it itself).
export function canMerge(facts: MergeFacts, now: number): MergeVerdict {
  if (!known(facts.expectedHead) || !known(facts.head) || facts.head !== facts.expectedHead) return { ok: false, why: 'head' };
  if (facts.readAt !== null && now - facts.readAt > MERGE_FRESH_SECONDS) return { ok: false, why: 'stale' };
  if (facts.draft) return { ok: false, why: 'draft' };
  if (facts.review === 'changes_requested') return { ok: false, why: 'changes_requested' };
  if (facts.review === 'review_required') return { ok: false, why: 'review_required' };
  if (facts.mergeable === 'conflicting') return { ok: false, why: 'conflict' };
  if (facts.mergeable !== 'mergeable') return { ok: false, why: 'mergeable_unknown' };
  switch (facts.ci) {
    case 'pass':
    case 'not_required':
      return { ok: true };
    case 'fail': return { ok: false, why: 'ci_fail' };
    case 'pending': return { ok: false, why: 'ci_running' };
    case 'not_observed': return { ok: false, why: 'ci_not_observed' };
    default: return { ok: false, why: 'ci_unknown' };
  }
}

const PULL_REQUEST_TRIGGER = /^[^#]*pull_request/m;

// Whether the checkout at `root` has a GitHub Actions workflow that runs on pull requests (github_runs_pr_ci in
// packages/code/lib/github.sh reads it the same way). Such a repo's PR with no check yet is one whose CI has not registered.
export function runsCiOnPullRequests(root: string): boolean {
  const dir = path.join(root, '.github', 'workflows');
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name));
  } catch {
    return false;
  }
  return names.some((name) => {
    try {
      return PULL_REQUEST_TRIGGER.test(fs.readFileSync(path.join(dir, name), 'utf-8'));
    } catch {
      return false;
    }
  });
}

// A PR without any check needs none (not_required) only when GitHub calls it CLEAN and its repo runs no CI on
// pull requests; in a repo that does, its CI has not registered yet (right after a push) and is waited for.
export const ciWithoutChecks = (mergeStateStatus: string | undefined, runsCi: boolean): 'not_required' | 'not_observed' =>
  mergeStateStatus === 'CLEAN' && !runsCi ? 'not_required' : 'not_observed';

// GitHub fails a job it refuses to run (the account's billing) 1 to 2 s after it started, with no log.
export const NOT_STARTED_SECONDS = 3;
const NOT_STARTED = new Set(['FAILURE', 'STARTUP_FAILURE']);
const FAILING = /^(ACTION_REQUIRED|CANCELLED|FAILURE|STARTUP_FAILURE|TIMED_OUT|ERROR)$/;

// Whether a CI's failed checks are all check runs GitHub ended without running them: each a failure that lasted at most
// NOT_STARTED_SECONDS. A status (no start time) or any longer failure is a real one. `checks` are GraphQL CheckRun and
// StatusContext nodes, or gh's statusCheckRollup entries: conclusion (or state), startedAt, completedAt.
export function failedUnstarted(checks: any[]): boolean {
  const failed = checks.filter((check) => FAILING.test(String(check?.conclusion || check?.state || '')));
  return failed.length > 0 && failed.every((check) => {
    const started = Date.parse(check.startedAt ?? '');
    const ended = Date.parse(check.completedAt ?? '');
    return NOT_STARTED.has(String(check.conclusion ?? '')) && Number.isFinite(started) && Number.isFinite(ended) && ended - started <= NOT_STARTED_SECONDS * 1000;
  });
}

// What the CI of a PR counts for in a project: not required when its project has none (no CI run on pull requests, and
// no check or one omac cannot read), or when its failed jobs never started; else what GitHub says.
export const ciCounted = (ci: string, runsCi: boolean, unstarted: boolean): string =>
  (!runsCi && (ci === 'not_observed' || ci === 'unknown')) || (ci === 'fail' && unstarted) ? 'not_required' : ci;

// The facts of `gh pr view --json …`, for the primitive: its CI is what `rollup` makes of the checks.
export function factsOfGh(pr: any, expectedHead: string, runsCi: boolean): MergeFacts {
  const checks: any[] = Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : [];
  const states = checks.map((check) => (check.status && check.status !== 'COMPLETED' ? check.status : check.conclusion || check.state || 'COMPLETED'));
  let ci: string;
  if (!states.length) ci = ciWithoutChecks(pr.mergeStateStatus, runsCi);
  else if (states.some((s) => /^(ACTION_REQUIRED|CANCELLED|FAILURE|STARTUP_FAILURE|TIMED_OUT|ERROR)$/.test(s))) ci = 'fail';
  else if (states.some((s) => /^(EXPECTED|IN_PROGRESS|PENDING|QUEUED|REQUESTED|WAITING)$/.test(s))) ci = 'pending';
  else ci = states.every((s) => /^(SUCCESS|NEUTRAL|SKIPPED)$/.test(s)) ? 'pass' : 'unknown';
  return {
    expectedHead,
    head: pr.headRefOid ?? '',
    ci: ciCounted(ci, runsCi, failedUnstarted(checks)),
    draft: !!pr.isDraft,
    review: String(pr.reviewDecision ?? '').toLowerCase(),
    mergeable: String(pr.mergeable ?? '').toLowerCase(),
    readAt: null,
  };
}

if (runAsCommand(import.meta)) {
  const [expectedHead = '', root = '', ci = 'on'] = process.argv.slice(2);
  let input = '';
  process.stdin.setEncoding('utf-8');
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => {
    try {
      const facts = factsOfGh(JSON.parse(input), expectedHead, root === '' || runsCiOnPullRequests(root));
      const verdict = canMerge(ci === 'off' ? { ...facts, ci: 'not_required' } : facts, 0);
      process.stdout.write(verdict.ok ? 'ok\n' : `${verdict.why}\n`);
    } catch {
      process.stdout.write('unread\n');
    }
  });
}
