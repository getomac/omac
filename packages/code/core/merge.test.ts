import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { canMerge, factsOfGh, failedUnstarted, MERGE_FRESH_SECONDS, runsCiOnPullRequests } from './merge.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import type { MergeFacts } from './merge.ts';

const green: MergeFacts = { expectedHead: 'abc', head: 'abc', ci: 'pass', draft: false, review: 'approved', mergeable: 'mergeable', readAt: 1000 };
const why = (change: Partial<MergeFacts>, now = 1000) => {
  const verdict = canMerge({ ...green, ...change }, now);
  return verdict.ok ? 'ok' : verdict.why;
};

test('canMerge: every criterion that can change after ready refuses on its own reason (#1009)', () => {
  assert.equal(why({}), 'ok');
  assert.equal(why({ review: '' }), 'ok');
  assert.equal(why({ ci: 'not_required' }), 'ok');
  assert.equal(why({ head: 'def' }), 'head');
  assert.equal(why({ expectedHead: '-' }), 'head');
  assert.equal(why({ head: '' }), 'head');
  assert.equal(why({ ci: 'pending' }), 'ci_running');
  assert.equal(why({ ci: 'fail' }), 'ci_fail');
  assert.equal(why({ ci: 'unknown' }), 'ci_unknown');
  assert.equal(why({ ci: 'not_observed' }), 'ci_not_observed');
  assert.equal(why({ draft: true }), 'draft');
  assert.equal(why({ review: 'changes_requested' }), 'changes_requested');
  assert.equal(why({ review: 'review_required' }), 'review_required');
  assert.equal(why({ mergeable: 'conflicting' }), 'conflict');
  assert.equal(why({ mergeable: 'unknown' }), 'mergeable_unknown');
  assert.equal(why({}, 1000 + MERGE_FRESH_SECONDS + 1), 'stale');
  assert.equal(why({ readAt: null }, 1e9), 'ok');
});

test('factsOfGh reads gh pr view the way rollup reads GitHub', () => {
  const pr = (extra: any) => ({ headRefOid: 'abc', isDraft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }], ...extra });
  const ci = (extra: any, runsCi = false) => factsOfGh(pr(extra), 'abc', runsCi).ci;
  assert.equal(ci({}), 'pass');
  assert.equal(ci({ statusCheckRollup: [] }), 'not_required');
  assert.equal(ci({ statusCheckRollup: [], mergeStateStatus: 'BLOCKED' }, true), 'not_observed');
  assert.equal(ci({ statusCheckRollup: [], mergeStateStatus: 'BLOCKED' }), 'not_required');
  assert.equal(ci({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'STALE' }] }, true), 'unknown');
  assert.equal(ci({ statusCheckRollup: [] }, true), 'not_observed');
  assert.equal(ci({}, true), 'pass');
  assert.equal(ci({ statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] }), 'pending');
  assert.equal(ci({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'STALE' }] }), 'not_required');
  assert.equal(ci({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'FAILURE' }] }), 'fail');
  assert.equal(factsOfGh(pr({ headRefOid: 'zzz' }), 'abc', false).head, 'zzz');
});

test('a CI whose failed jobs GitHub never started (billing: 1 to 2 s, no log) does not hold a merge; a real failure does (#1318)', () => {
  const job = (seconds: number, conclusion = 'FAILURE') => ({ __typename: 'CheckRun', status: 'COMPLETED', conclusion, startedAt: '2026-11-21T10:00:00Z', completedAt: new Date(Date.parse('2026-11-21T10:00:00Z') + seconds * 1000).toISOString() });
  const ci = (checks: any[]) => factsOfGh({ headRefOid: 'abc', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', statusCheckRollup: checks }, 'abc', true).ci;
  assert.equal(ci([job(1), job(2), { status: 'COMPLETED', conclusion: 'SUCCESS' }]), 'not_required');
  assert.equal(ci([job(1), job(40)]), 'fail');
  assert.equal(ci([job(1, 'CANCELLED')]), 'fail');
  assert.equal(ci([job(1), { state: 'FAILURE' }]), 'fail');
  assert.equal(ci([{ ...job(1), startedAt: undefined }]), 'fail');
  assert.equal(failedUnstarted([]), false);
});

test('a PR with no check yet, CLEAN, is mergeable only in a repo that runs no CI on pull requests', () => {
  const fresh = { headRefOid: 'abc', isDraft: false, reviewDecision: '', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: [] };
  const verdict = (root: string) => {
    const answer = canMerge(factsOfGh(fresh, 'abc', runsCiOnPullRequests(root)), 0);
    return answer.ok ? 'ok' : answer.why;
  };
  const root = tempDir('omac-merge-ci-');
  assert.equal(verdict(root), 'ok');
  const workflows = path.join(root, '.github', 'workflows');
  fs.mkdirSync(workflows, { recursive: true });
  fs.writeFileSync(path.join(workflows, 'release.yml'), '# not on pull_request\non:\n  push:\n    tags: [v*]\n');
  fs.writeFileSync(path.join(workflows, 'notes.txt'), 'pull_request');
  assert.equal(verdict(root), 'ok');
  fs.writeFileSync(path.join(workflows, 'tests.yaml'), 'on: [push, pull_request]\n');
  assert.equal(verdict(root), 'ci_not_observed');
});
