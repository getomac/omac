import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { LOOP_COLUMNS, decide, decideAll, filesOf, inputOf, type Input, type Op } from './loop.ts';

const ROOT = '/w/shop';
const line = (fields: Record<string, string>) => LOOP_COLUMNS.map((name) => fields[name] ?? ({ project: 'shop', root: ROOT, number: '1', title: 'First', fixes: '0', since: '1000', parallel: '2', merge: '0', stopped: '0', profile: 'auto', review: 'ai' } as Record<string, string>)[name] ?? '-');
const input = (fields: Record<string, string>, task: Record<string, string> | null = null, more: Partial<Input> = {}): Input => {
  const row = line(fields);
  return { root: ROOT, number: '1', now: 2000, settle: 45, stall: 300, line: row, rows: [row], notified: fields.notified ?? '-', task, closed: false, ...more };
};
const task = (fields: Record<string, string> = {}) => ({ stage: 'working', agent_status: 'working', since: '0', report: '-', asks: '-', held: '-', pr: '-', ci: '-', mergeable: '-', upstream: '0', head: 'abc', pr_head: 'abc', ahead: '1', dirty: '0', path: '/w/shop/1-first', ...fields });

test('a row of the wrong width needs you, once', () => {
  const short = input({ step: 'working' });
  assert.deepEqual(decide({ ...short, line: short.line!.slice(0, 10) }), [{ op: 'needs', cause: 'row', step: 'working', need: '-' }]);
  const needs = input({ step: 'needs' });
  assert.deepEqual(decide({ ...needs, line: needs.line!.slice(0, 10) }), []);
});

test('a row damaged by a column it lacked (a tick across an update) goes back to its step once its width is right', () => {
  assert.deepEqual(decide(input({ step: 'needs', need: 'row', back: 'queued/-' })), [{ op: 'update', set: { step: 'queued', need: '-', back: '-', since: '2000' } }]);
  assert.deepEqual(decide(input({ step: 'needs', need: 'row' })), []);
});

test('a free session is never acted on by the loop, even on a branch of an issue (12-x)', () => {
  const free = task({ mode: 'free', path: '/w/shop/12-x', stage: 'toi', agent_status: 'done', upstream: '-', ahead: '2' });
  for (const step of ['queued', 'working', 'shipped', 'qa', 'merged', 'needs']) {
    assert.deepEqual(decide({ ...input({ step, number: '12', path: '/w/shop/12-x', wait: 'slot' }, free), number: '12' }), [], step);
  }
  assert.notDeepEqual(decide(input({ step: 'working', path: '/w/shop/12-x' }, task({ mode: 'code', path: '/w/shop/12-x', stage: 'toi', agent_status: 'done', upstream: '-', ahead: '2' }))), []);
});

test('queued: started when a slot is free, unless usage blocks the project', () => {
  const plan = decide(input({ step: 'queued' }));
  assert.deepEqual(plan, [{ op: 'call', fn: 'blocked', args: [ROOT, '1'], then: { 0: [{ op: 'update', set: { wait: 'usage' } }], 2: [{ op: 'update', set: { wait: 'budget' } }], '*': [
    { op: 'go', step: 'working' },
    { op: 'call', fn: 'start', args: [ROOT, '1', 'auto'], then: { 0: [], 2: [], '*': [{ op: 'needs', cause: 'start', step: 'working', need: '-' }] } },
  ] } }]);
  const busy = line({ number: '2', step: 'working' });
  assert.deepEqual(decide({ ...input({ step: 'queued', profile: 'serial' }), rows: [line({ step: 'queued' }), busy] }),
    [{ op: 'call', fn: 'blocked', args: [ROOT, '1'], then: { 0: [{ op: 'update', set: { wait: 'usage' } }], 2: [{ op: 'update', set: { wait: 'budget' } }], '*': [{ op: 'update', set: { wait: 'slot' } }] } }]);
});

test('all rows in one run: a queued row that starts takes its slot from the rows after it (#984)', () => {
  const first = line({ step: 'queued', profile: 'serial' });
  const second = line({ number: '2', step: 'queued', profile: 'serial' });
  const rows = [first, second];
  const of = (row: string[]): Input => ({ root: ROOT, number: row[2], now: 2000, settle: 45, stall: 300, line: row, rows, notified: '-', task: null, closed: false });
  const [one, two] = decideAll([of(first), of(second)]);
  assert.deepEqual(one.plan, decide({ ...of(line({ step: 'queued', profile: 'serial' })), rows: [line({ step: 'queued', profile: 'serial' }), line({ number: '2', step: 'queued', profile: 'serial' })] }));
  assert.deepEqual(two.number, '2');
  assert.deepEqual(two.plan[0].op === 'call' && two.plan[0].then!['*'], [{ op: 'update', set: { wait: 'slot' } }]);
});

test('merged: pull, then the checks, then clean, and done and a restart when it is omac only once it is clean', () => {
  const [pull] = decide(input({ step: 'merged', path: '/w/shop/1-first' }, task({ stage: 'cleanup' })));
  assert.equal(pull.op === 'call' && pull.fn, 'pull');
  const pulled = pull.op === 'call' ? pull.then!['0'] : [];
  assert.deepEqual(pulled.map((op) => (op.op === 'call' ? op.fn : op.op)), ['say', 'checks']);
  const checks = pulled[1];
  assert.deepEqual(checks.op === 'call' && checks.then!['0'].map((op) => (op.op === 'call' ? op.fn : op.op)), ['say', 'clean']);
  const clean = checks.op === 'call' ? checks.then!['0'][1] : undefined;
  assert.deepEqual(clean?.op === 'call' && clean.then!['0'].map((op) => (op.op === 'call' ? op.fn : op.op)), ['go', 'is_omac']);
  assert.deepEqual(clean?.op === 'call' && clean.then!['*'], [{ op: 'needs', cause: 'clean', step: 'merged', need: '-' }]);
  assert.deepEqual(clean?.op === 'call' && clean.then!['2'], [{ op: 'update', set: { wait: 'clean' } }]);
  const resumed = decide(input({ step: 'merged', path: '/w/shop/1-first', notified: 'checks,cleaning' }, task({ stage: 'cleanup' })));
  assert.deepEqual(resumed.map((op) => (op.op === 'call' ? op.fn : op.op)), ['clean']);
  assert.deepEqual(pull.op === 'call' && pull.then!['*'], [{ op: 'needs', cause: 'pull', step: 'merged', need: '-' }]);
  assert.deepEqual(pull.op === 'call' && [pull.args, pull.then!['2']], [[ROOT, '1'], [{ op: 'update', set: { wait: 'pull' } }]]);
});

test('the same files give the same plan: a red CI goes back to the agent, counted before it is sent', () => {
  const one = input({ step: 'shipped', pr: '7', path: '/w/shop/1-first' }, task({ stage: 'review', agent_status: 'done', ci: 'fail', pr: '7' }));
  assert.deepEqual(decide(one), decide(structuredClone(one)));
  assert.deepEqual(decide(one), [{ op: 'update', set: { fixes: '1' } }, { op: 'call', fn: 'feedback', args: ['/w/shop/1-first', ''], then: {
    0: [{ op: 'go', step: 'fixing', need: 'ship' }],
    '*': [{ op: 'needs', cause: 'prompt', step: 'shipped', need: '-' }],
  } }]);
});

test('what a row waits for is set when it changes, never written again while it holds', () => {
  const pending = (wait: string) => input({ step: 'shipped', pr: '7', since: '1000', path: '/w/shop/1-first', wait }, task({ stage: 'review', agent_status: 'done', ci: 'pending', pr: '7' }));
  assert.deepEqual(decide(pending('-')), [{ op: 'update', set: { wait: 'ci' } }]);
  assert.deepEqual(decide(pending('ci')), []);
  const early = input({ step: 'ship', since: '1990', path: '/w/shop/1-first' }, task({ stage: 'ship', agent_status: 'done' }));
  assert.deepEqual(decide(early), [{ op: 'update', set: { wait: 'github' } }, { op: 'refresh_prs' }]);
  const asking = input({ step: 'working', path: '/w/shop/1-first', wait: 'agent' }, task({ agent_status: 'blocked' }));
  assert.deepEqual(decide(asking), [{ op: 'update', set: { wait: '-' } }, { op: 'needs', cause: 'prompt', step: 'working', need: '-' }]);
});

test('a crash between noting a message and sending it never sends it twice', () => {
  const calls = (ops: unknown): string[] => (Array.isArray(ops) ? ops.flatMap((op: any) => (op.op === 'call' ? [op.fn, ...Object.values(op.then ?? {}).flatMap(calls)] : [])) : []);
  const pushNoted = input({ step: 'ship', since: '1000', path: '/w/shop/1-first', notified: 'asked-push' }, task({ stage: 'ship', agent_status: 'done' }));
  assert.deepEqual(decide(pushNoted), [{ op: 'needs', cause: 'ship', step: 'ship', need: '-' }]);
  const reviewNoted = input({ step: 'review', path: '/w/shop/1-first', notified: 'review' }, task({ stage: 'review', agent_status: 'done' }));
  assert.ok(!calls(decide(reviewNoted)).includes('review'));
  const ciCounted = input({ step: 'shipped', pr: '7', fixes: '2', path: '/w/shop/1-first' }, task({ stage: 'review', agent_status: 'done', ci: 'fail', pr: '7' }));
  assert.ok(!calls(decide(ciCounted)).includes('feedback'));
});

test('a PR merged by hand moves the loop on from review, whether its task is in cleanup or gone', () => {
  const merged = [{ op: 'go', step: 'merged' }];
  assert.deepEqual(decide(input({ step: 'review', pr: '7', path: '/w/shop/1-first' }, task({ stage: 'cleanup', pr: '7' }))), merged);
  assert.deepEqual(decide(input({ step: 'review', pr: '7' }, null, { prState: 'merged' })), merged);
});

test('a task gone from the snapshot is merged only on GitHub\'s word about its PR, by number (#1009)', () => {
  const gone = (prState?: string) => decide(input({ step: 'review', pr: '7' }, null, prState === undefined ? {} : { prState }));
  assert.ok(!JSON.stringify(gone()).includes('"go"'));
  assert.deepEqual(gone().map((op) => op.op), ['update', 'refresh_prs']);
  assert.ok(!JSON.stringify(gone('open')).includes('"merged"'));
  assert.deepEqual(gone('closed'), [{ op: 'needs', cause: 'unmerged', step: 'review', need: '-' }]);
  assert.deepEqual(gone('merged'), [{ op: 'go', step: 'merged' }]);
});

test('an issue closed outside the loop frees its needs row, unless its worktree holds unshipped work', () => {
  const stuck = (closed: boolean, work: Record<string, string> | null) => input({ step: 'needs', need: 'question', path: '/w/shop/1-first' }, work, { closed });
  assert.deepEqual(decide(stuck(true, null)), [{ op: 'go', step: 'done' }]);
  assert.deepEqual(decide(stuck(true, task({ stage: 'toi', agent_status: 'done' }))), [{ op: 'go', step: 'done' }]);
  assert.deepEqual(decide(stuck(true, task({ stage: 'toi', upstream: '2' }))), [{ op: 'needs', cause: 'closed', step: 'needs', need: 'question' }]);
  assert.deepEqual(decide(input({ step: 'needs', need: 'closed', path: '/w/shop/1-first' },task({ dirty: '1' }), { closed: true })), []);
  assert.deepEqual(decide(stuck(false, null)), []);
});

test('qa: a run started once, then the stored route moves the row on, sends it back once or needs you', () => {
  const at = (more: Partial<Input> = {}, notified = '-') => input({ step: 'qa', qa: 'on', path: '/w/shop/1-first', notified }, task({ stage: 'toi', agent_status: 'done' }), more);
  const verdict = (route: string, ko: string[] = []) => ({ qa: { route, reason: `${route} reason`, question: 'Expected?', ko, summary: 'sum' } });
  const finished: Op[] = [{ op: 'forget', note: 'qa' }, { op: 'forget', note: 'qa-retried' }];
  const why = (text: string): Op[] => [...finished, { op: 'call', fn: 'qa_why', args: [ROOT, '1', text], then: { '*': [{ op: 'needs', cause: 'qa', step: 'qa', need: '-' }] } }];
  assert.deepEqual(decide(at()), [{ op: 'say', note: 'qa' }, { op: 'call', fn: 'qa', args: [ROOT, '1', '/w/shop/1-first'], then: {
    0: [{ op: 'update', set: { wait: 'qa' } }], 3: [{ op: 'forget', note: 'qa' }, { op: 'update', set: { wait: 'qa' } }], '*': [{ op: 'needs', cause: 'qa', step: 'qa', need: '-' }] } }]);
  assert.deepEqual(decide(at(verdict('pass'), 'qa')), [...finished, { op: 'go', step: 'ship' }]);
  assert.deepEqual(decide(at({ ...verdict('back', ['1) saves — nothing saved']), qaDryRun: true }, 'qa')), [...finished, { op: 'go', step: 'ship' }]);
  assert.deepEqual(decide(at(verdict('back', ['1) saves — nothing saved']), 'qa')), [{ op: 'call', fn: 'feedback', args: ['/w/shop/1-first', 'QA: not fixed. 1) saves — nothing saved'], then: {
    0: [{ op: 'say', note: 'qa-back' }, ...finished, { op: 'go', step: 'fixing', need: 'qa' }], '*': [{ op: 'needs', cause: 'prompt', step: 'qa', need: '-' }] } }]);
  assert.deepEqual(decide(at(verdict('back', ['1) saves — nothing saved']), 'qa,qa-back')), why('QA found it not fixed again: 1) saves — nothing saved'));
  assert.deepEqual(decide(at(verdict('unclear'), 'qa')), why('Expected?'));
  assert.deepEqual(decide(at(verdict('ignore'), 'qa')), why('ignore reason'));
});

test('qa: a lost run is run again once, then needs you; an agent working again sends the row back to fixing', () => {
  const at = (notified: string, agent = 'done') => input({ step: 'qa', qa: 'on', path: '/w/shop/1-first', notified, wait: 'qa' }, task({ stage: 'toi', agent_status: agent }));
  assert.deepEqual(decide(at('qa')), [{ op: 'call', fn: 'qa_lost', args: ['/w/shop/1-first'], then: { 0: [{ op: 'say', note: 'qa-retried' }, { op: 'forget', note: 'qa' }], '*': [] } }]);
  assert.deepEqual(decide(at('qa,qa-retried')), [{ op: 'call', fn: 'qa_lost', args: ['/w/shop/1-first'], then: {
    0: [{ op: 'call', fn: 'qa_why', args: [ROOT, '1', 'the QA run died twice'], then: { '*': [{ op: 'needs', cause: 'qa', step: 'qa', need: '-' }] } }], '*': [] } }]);
  assert.deepEqual(decide(at('qa', 'working')), [{ op: 'update', set: { wait: '-' } }, { op: 'forget', note: 'qa' }, { op: 'forget', note: 'qa-retried' }, { op: 'go', step: 'fixing', need: 'qa' }]);
});

test('needs qa: an agent sent back from the cockpit works again, and the row goes back to working', () => {
  const plan = decide(input({ step: 'needs', need: 'qa', path: '/w/shop/1-first', qa: 'on' }, task({ agent_status: 'working' })));
  assert.deepEqual(plan.find((op) => op.op === 'update'), { op: 'update', set: { step: 'working', need: '-', since: '2000' } });
});

test('review off: a reported task goes to qa when QA is on, to ship otherwise', () => {
  const reported = (qa: string) => input({ step: 'review', review: 'off', qa, path: '/w/shop/1-first', since: '1000' }, task({ stage: 'toi', agent_status: 'done', report: 'needs_review', since: '1100' }));
  assert.deepEqual(decide(reported('on')).at(-1), { op: 'go', step: 'qa' });
  assert.deepEqual(decide(reported('off')).at(-1), { op: 'go', step: 'ship' });
});

test('ship: a PR with everything on origin/<branch> ships, whatever the branch tracks', () => {
  const shipped = [{ op: 'forget', note: 'asked-push' }, { op: 'go', step: 'shipped' }];
  assert.deepEqual(decide(input({ step: 'ship', path: '/w/shop/1-first', pr: '7' }, task({ pr: '7', upstream: '0', unpushed: '3' }))), shipped);
  assert.deepEqual(decide(input({ step: 'ship', since: '1990', path: '/w/shop/1-first', pr: '7' }, task({ pr: '7', upstream: '2' }))), [{ op: 'update', set: { wait: 'github' } }, { op: 'refresh_prs' }]);
  assert.deepEqual(decide(input({ step: 'ship', since: '1990', path: '/w/shop/1-first', pr: '7' }, task({ pr: '7', upstream: '-' }))), [{ op: 'update', set: { wait: 'github' } }, { op: 'refresh_prs' }]);
});

test('shipped: a commit not on origin/<branch> after the settle sends the row back to fixing, commits ahead of what the branch tracks do not', () => {
  assert.deepEqual(decide(input({ step: 'shipped', since: '1900', path: '/w/shop/1-first', pr: '7' }, task({ pr: '7', ci: 'pending', agent_status: 'done', upstream: '1' }))), [{ op: 'go', step: 'fixing', need: 'ship' }]);
  assert.deepEqual(decide(input({ step: 'shipped', since: '1900', path: '/w/shop/1-first', pr: '7' }, task({ pr: '7', ci: 'pending', agent_status: 'done', upstream: '0', unpushed: '4' }))), [{ op: 'update', set: { wait: 'ci' } }]);
});

test('merged in autopilot: the recap is written once, before the pull and the clean up (#960)', () => {
  const merged = (notified: string, merge = 'auto') => decide(input({ step: 'merged', merge, pr: '7', path: '/w/shop/1-first', notified }, task({ stage: 'cleanup', pr: '7' })));
  assert.deepEqual(merged('-'), [{ op: 'call', fn: 'recap', args: [ROOT, '1', '/w/shop/1-first', '7'], then: { 2: [], '*': [{ op: 'say', note: 'recap' }] } }]);
  assert.equal((merged('recap')[0] as { fn: string }).fn, 'pull');
  assert.equal((merged('-', '1')[0] as { fn: string }).fn, 'pull');
  assert.equal(decide(input({ step: 'merged', merge: 'auto', pr: '7', path: '-' })).some((op) => op.op === 'call' && op.fn === 'recap'), false);
});

test('ready in autopilot never says « ready to merge »: the merge is the notice (#960)', () => {
  const ops = decide(input({ step: 'ready', merge: 'auto', pr: '7', path: '/w/shop/1-first' }, task({ stage: 'review', pr: '7', ci: 'pass', mergeable: 'mergeable' })));
  assert.equal(ops.some((op) => op.op === 'notify' || op.op === 'phone'), false);
});

test('ready in autopilot: a message the user wrote stops the merge, an autopilot given back does not; the row works again when the agent does (#1068)', () => {
  const ready = task({ stage: 'review', agent_status: 'done', pr: '7', ci: 'pass', mergeable: 'mergeable' });
  const at = (notified: string) => decide(input({ step: 'ready', merge: 'auto', pr: '7', path: '/w/shop/1-first', notified }, ready));
  assert.deepEqual(at('took-over'), [{ op: 'needs', cause: 'takeover', step: 'ready', need: '-' }]);
  assert.equal(at('-').some((op) => op.op === 'call' && op.fn === 'gate'), true);
  assert.equal(at('recap').some((op) => op.op === 'needs'), false);
  const working = task({ agent_status: 'working', pr: '7' });
  assert.deepEqual(decide(input({ step: 'needs', need: 'takeover', merge: 'auto', pr: '7', path: '/w/shop/1-first', back: 'head:abc' }, working)),
    [{ op: 'forget', note: 'needs-takeover' }, { op: 'go', step: 'fixing', need: 'ship' }]);
  const idle = task({ stage: 'review', agent_status: 'done', pr: '7' });
  assert.deepEqual(decide(input({ step: 'needs', need: 'takeover', merge: 'auto', pr: '7', path: '/w/shop/1-first', back: 'head:abc' }, idle)), []);
});

test('a row in needs ci goes back to shipped when the PR turns green or a new head is pushed, and needs review/hold back to review on a new head', () => {
  const green = task({ stage: 'toi', pr: '7', ci: 'pass', head: 'abc', pr_head: 'abc' });
  assert.deepEqual(decide(input({ step: 'needs', need: 'ci', pr: '7', path: '/w/shop/1-first', back: 'head:abc' }, green)), [{ op: 'forget', note: 'needs-ci' }, { op: 'go', step: 'shipped' }]);
  const red = task({ stage: 'toi', pr: '7', ci: 'fail', head: 'abc', pr_head: 'abc' });
  assert.deepEqual(decide(input({ step: 'needs', need: 'ci', pr: '7', path: '/w/shop/1-first', back: 'head:abc' }, red)), []);
  assert.deepEqual(decide(input({ step: 'needs', need: 'ci', pr: '7', path: '/w/shop/1-first', back: 'head:old' }, red)), [{ op: 'forget', note: 'needs-ci' }, { op: 'update', set: { fixes: '0' } }, { op: 'go', step: 'shipped' }]);
  const pushed = task({ stage: 'toi', pr: '7', head: 'new', pr_head: 'new' });
  for (const need of ['review', 'hold']) {
    const ops = decide(input({ step: 'needs', need, pr: '7', path: '/w/shop/1-first', back: 'head:old' }, pushed));
    assert.deepEqual(ops.at(-1), { op: 'go', step: 'review' });
    assert.ok(ops.some((op) => op.op === 'forget' && op.note === `needs-${need}`));
    assert.deepEqual(decide(input({ step: 'needs', need, pr: '7', path: '/w/shop/1-first', back: 'head:new' }, pushed)), []);
  }
});

test('an agent that stopped without a report: omac delivers its changes, or the task needs you at once', () => {
  const stopped = (fields: Record<string, string> = {}, notified = '-') => input({ step: 'working', path: '/w/shop/1-first', notified }, task({ agent_status: 'done', report: 'none', since: '1500', dirty: '1', ...fields }));
  const needsReport = { op: 'needs', cause: 'report', step: 'working', need: '-' };
  assert.deepEqual(decide(stopped()), [{ op: 'update', set: { wait: 'deliver' } }, { op: 'call', fn: 'deliver', args: ['/w/shop/1-first'], then: { 0: [{ op: 'say', note: 'deliver-at-2000' }], '*': [{ op: 'needs', cause: 'prompt', step: 'working', need: '-' }] } }]);
  assert.deepEqual(decide({ ...stopped(), deliverable: false }), [{ op: 'update', set: { wait: 'deliver' } }, needsReport]);
  assert.deepEqual(decide({ ...stopped({}, 'deliver-at-1900'), line: line({ step: 'working', path: '/w/shop/1-first', wait: 'deliver' }) }), []);
  assert.deepEqual(decide(stopped({}, 'deliver-at-1000')), [{ op: 'forget', note: 'deliver-at-1000' }, needsReport]);
  assert.deepEqual(decide(stopped({ dirty: '0', ahead: '0' })), [needsReport]);
});

test('a turn that just ended leaves its report the settle to arrive before the task needs you (#1278)', () => {
  const justStopped = (fields: Record<string, string>, notified = '-') => input({ step: 'working', path: '/w/shop/1-first', since: '1900', notified }, task({ agent_status: 'done', report: 'none', since: '1980', ...fields }));
  assert.deepEqual(decide(justStopped({ dirty: '0', ahead: '0' })), [{ op: 'update', set: { wait: 'report' } }]);
  assert.deepEqual(decide(justStopped({ dirty: '0', ahead: '0', since: '1955' })), [{ op: 'needs', cause: 'report', step: 'working', need: '-' }]);
});

test('a delivery reported by omac (needs_review) or refused (blocked) moves the row on, and its note goes', () => {
  const reviewing = decide(input({ step: 'working', path: '/w/shop/1-first', notified: 'deliver-at-1900' }, task({ agent_status: 'done', report: 'needs_review', since: '1500' })));
  assert.deepEqual(reviewing[0], { op: 'forget', note: 'deliver-at-1900' });
  assert.equal((reviewing[1] as Extract<Op, { op: 'call' }>).fn, 'tests_ok');
  assert.deepEqual(decide(input({ step: 'working', path: '/w/shop/1-first', notified: 'deliver-at-1900' }, task({ agent_status: 'done', report: 'blocked', asks: 'Not delivered: .env would go to GitHub', since: '1500' }))),
    [{ op: 'needs', cause: 'question', step: 'working', need: '-' }]);
});

test('ship: omac delivers instead of asking its agent to push, waits for it, needs you once it is too late', () => {
  const unpushed = (notified = '-') => input({ step: 'ship', path: '/w/shop/1-first', since: '1000', notified }, task({ agent_status: 'done', upstream: '1', dirty: '0' }));
  const plan = decide(unpushed());
  assert.deepEqual(plan[0], { op: 'update', set: { wait: 'deliver' } });
  assert.deepEqual(plan[1], { op: 'call', fn: 'deliver', args: ['/w/shop/1-first'], then: { 0: [{ op: 'say', note: 'deliver-at-2000' }, { op: 'say', note: 'asked-push' }], '*': [{ op: 'needs', cause: 'prompt', step: 'ship', need: '-' }] } });
  assert.deepEqual(decide({ ...unpushed(), deliverable: false }), [{ op: 'update', set: { wait: 'deliver' } }, { op: 'say', note: 'asked-push' }, { op: 'call', fn: 'feedback', args: ['/w/shop/1-first'], then: { 0: [{ op: 'go', step: 'fixing', need: 'ship' }], '*': [{ op: 'needs', cause: 'prompt', step: 'ship', need: '-' }] }, prompt: 'loop-push' }]);
  assert.deepEqual(decide({ ...unpushed('asked-push,deliver-at-1800'), line: line({ step: 'ship', path: '/w/shop/1-first', since: '1000', notified: 'asked-push,deliver-at-1800', wait: 'deliver' }) }), []);
  assert.deepEqual(decide(unpushed('asked-push,deliver-at-1000')), [{ op: 'forget', note: 'deliver-at-1000' }, { op: 'needs', cause: 'ship', step: 'ship', need: '-' }]);
});

const WORK = '/w/shop/1-first';
const at = (step: string, fields: Record<string, string> = {}, work: Record<string, string> | null = null, more: Partial<Input> = {}) => input({ step, path: WORK, ...fields }, work, more);
const names = (ops: Op[]): string[] => ops.map((op) => (op.op === 'call' ? op.fn : op.op === 'go' ? `go ${op.step}` : op.op === 'needs' ? `needs ${op.cause}` : op.op === 'update' ? `update ${Object.keys(op.set).join('+')}` : op.op === 'say' || op.op === 'forget' ? `${op.op} ${op.note}` : op.op));
const thenOf = (ops: Op[], fn: string, code: string): Op[] => {
  const found = ops.find((op) => op.op === 'call' && op.fn === fn);
  return found && found.op === 'call' ? found.then?.[code] ?? [] : [];
};
const needsYou = (cause: string, step: string, need = '-'): Op[] => [{ op: 'needs', cause, step, need }];
const waitOf = (value: string): Op => ({ op: 'update', set: { wait: value } });
const green = { stage: 'review', pr: '7', ci: 'pass', mergeable: 'mergeable', agent_status: 'done' };

test('queued: a task already running is adopted at its step, whatever --parallel says', () => {
  const adopted = (stage: string, extra: Record<string, string> = {}) => thenOf(decide(input({ step: 'queued', parallel: '1' }, task({ stage, ...extra }))), 'blocked', '*');
  assert.deepEqual(adopted('working'), [{ op: 'go', step: 'working' }, { op: 'update', set: { since: '0' } }]);
  assert.deepEqual(adopted('toi', { agent_status: 'done', report: 'done', since: '900' }), [{ op: 'go', step: 'working' }, { op: 'update', set: { since: '0' } }]);
  assert.deepEqual(adopted('review', { pr: '7' }), [{ op: 'go', step: 'shipped' }]);
  assert.deepEqual(adopted('merge', { pr: '8' }), [{ op: 'go', step: 'shipped' }]);
  assert.deepEqual(adopted('cleanup', { pr: '8' }), [{ op: 'go', step: 'merged' }]);
});

test('queued: the slots count what flies, a needs row keeps its slot, a failed start too in serial and dependent but not in auto, a serial task released frees its own', () => {
  const rowsOf = (...rows: Record<string, string>[]) => rows.map((fields, i) => line({ number: String(i + 2), ...fields }));
  const slot = (fields: Record<string, string>, rows: string[][]) => thenOf(decide({ ...input({ step: 'queued', ...fields }), rows: [line({ step: 'queued' }), ...rows] }), 'blocked', '*');
  assert.deepEqual(slot({ parallel: '2' }, rowsOf({ step: 'working' }, { step: 'review' })), [waitOf('slot')]);
  assert.deepEqual(names(slot({ parallel: '2' }, rowsOf({ step: 'working' }, { step: 'queued' }))), ['go working', 'start']);
  assert.deepEqual(slot({ parallel: '1' }, rowsOf({ step: 'needs', need: 'question' })), [waitOf('slot')]);
  assert.deepEqual(names(slot({ parallel: '1' }, rowsOf({ step: 'needs', need: 'start' }))), ['go working', 'start']);
  assert.deepEqual(slot({ profile: 'dependent' }, rowsOf({ step: 'needs', need: 'start' })), [waitOf('slot')]);
  assert.deepEqual(slot({ profile: 'serial' }, rowsOf({ step: 'needs', need: 'start' })), [waitOf('slot')]);
  assert.deepEqual(names(slot({ parallel: '1' }, rowsOf({ step: 'done' }))), ['go working', 'start']);
  assert.deepEqual(slot({ parallel: '3', profile: 'dependent' }, rowsOf({ step: 'ready' })), [waitOf('slot')]);
  assert.deepEqual(names(slot({ profile: 'serial' }, rowsOf({ step: 'ready', notified: 'released' }))), ['go working', 'start']);
  assert.deepEqual(slot({ profile: 'serial' }, rowsOf({ step: 'ready' })), [waitOf('slot')]);
  const started = thenOf(decide(input({ step: 'queued', profile: 'dependent' })), 'blocked', '*')[1];
  assert.deepEqual(started.op === 'call' && started.args, [ROOT, '1', 'dependent']);
  assert.deepEqual(decide(input({ step: 'queued', stopped: '1' })), [waitOf('stopped')]);
});

test('queued: a row starts only on a machine with room, its limit shared by every loop, a start counted (#1203)', () => {
  const machineWait = (places: Input['places'], fields: Record<string, string> = {}, machine?: string) =>
    thenOf(decide(input({ step: 'queued', ...fields }, null, { places, ...(machine ? { machine } : {}) })), 'blocked', '*');
  const place = (agents: number, limit: number | null, full = false) => ({ agents, limit, full, why: full ? 'only 500 MB of memory available' : '' });
  assert.deepEqual(names(machineWait({ local: place(1, 2) })), ['go working', 'start']);
  assert.deepEqual(machineWait({ local: place(2, 2) }), [waitOf('machine:local')]);
  assert.deepEqual(names(machineWait({ local: place(5, null) })), ['go working', 'start']);
  assert.deepEqual(names(machineWait({ local: place(5, 0) })), ['go working', 'start']);
  assert.deepEqual(machineWait({ local: place(0, null, true) }), [waitOf('machine:local')]);
  assert.deepEqual(machineWait({ local: place(0, 3), mac: place(3, 3) }, {}, 'mac'), [waitOf('machine:mac')]);
  assert.deepEqual(names(machineWait({ local: place(3, 3), mac: place(0, 3) }, {}, 'mac')), ['go working', 'start']);
  assert.deepEqual(names(machineWait({ local: place(0, 3) }, {}, 'gone')), ['go working', 'start']);
  assert.deepEqual(names(machineWait(undefined)), ['go working', 'start']);
  const busy = line({ number: '2', step: 'working' });
  assert.deepEqual(thenOf(decide({ ...input({ step: 'queued', profile: 'serial' }, null, { places: { local: place(0, 4) } }), rows: [line({ step: 'queued' }), busy] }), 'blocked', '*'), [waitOf('slot')]);

  const places = { local: place(1, 2) };
  const shop = line({ step: 'queued' });
  const blog = line({ project: 'blog', root: '/w/blog', number: '7', step: 'queued' });
  const of = (row: string[]): Input => ({ root: row[1], number: row[2], now: 2000, settle: 45, stall: 300, line: row, rows: [shop, blog], notified: '-', task: null, closed: false, machine: 'local', places });
  const [one, two] = decideAll([of(shop), of(blog)]);
  assert.deepEqual(names(thenOf(one.plan, 'blocked', '*')), ['go working', 'start']);
  assert.deepEqual(thenOf(two.plan, 'blocked', '*'), [waitOf('machine:local')]);
  assert.equal(places.local.agents, 2);
});

test('queued: a row no machine is imposed on is placed by omac, this server while it has room, the next row counting the first (#1204)', () => {
  const place = (agents: number, limit: number | null, full = false) => ({ agents, limit, full, why: full ? 'only 500 MB of memory available' : '' });
  const room = (machine: string, availableMb: number) => ({ machine, state: 'free' as const, why: '', availableMb, totalMb: 32000, agents: 0, limit: null });
  const rooms = [room('local', 4096), room('mac', 18432), room('pc', 9000)];
  const places = { local: place(0, 1), mac: place(0, 2) };
  const rows = ['1', '2', '3'].map((number) => line({ number, step: 'queued', parallel: '3' }));
  const of = (row: string[]): Input => ({ root: row[1], number: row[2], now: 2000, settle: 45, stall: 300, line: row, rows, notified: '-', task: null, closed: false, rooms, places });
  const started = decideAll(rows.map(of)).map(({ plan }) => thenOf(plan, 'blocked', '*').find((op) => op.op === 'call'));
  assert.deepEqual(started.map((op) => op?.op === 'call' && op.args.slice(3)), [
    ['', 'local', 'this server: 4 GB free, 0/1 agents'],
    ['', 'mac', 'mac: 18 GB free, 0/2 agents'],
    ['', 'mac', 'mac: 18 GB free, 1/2 agents'],
  ]);
  assert.deepEqual([places.local.agents, places.mac.agents], [1, 2]);
  const fourth = () => line({ number: '4', step: 'queued', parallel: '9' });
  const alone = (fields: Partial<Input> = {}): Input => {
    const row = fourth();
    return { ...of(row), rows: [row], ...fields };
  };
  const startOf = (plan: Op[]) => thenOf(plan, 'blocked', '*').find((op) => op.op === 'call') as { args: string[] } | undefined;
  assert.equal(startOf(decideAll([alone()])[0].plan)?.args[4], 'pc', 'this server and mac at their limit: pc');
  const none = decideAll([alone({ rooms: [room('local', 100), { ...room('mac', 1), state: 'none' as const }], places: { local: place(1, 1) } })]);
  assert.deepEqual(thenOf(none[0].plan, 'blocked', '*'), [waitOf('machine:local')], 'no machine with room: the row waits for this server');
  const imposed = decideAll([alone({ rooms: undefined, machine: 'local', places: { local: place(0, 1) } })]);
  assert.deepEqual((thenOf(imposed[0].plan, 'blocked', '*')[1] as { args: string[] }).args, [ROOT, '4', 'auto'], 'a machine imposed: the start as before');
});

test('working: what the agent says decides the row, and an agent that is only slow is waited for', () => {
  const working = (work: Record<string, string>, fields: Record<string, string> = {}, notified = '-') => decide(at('working', { notified, ...fields }, task(work)));
  assert.deepEqual(working({ agent_status: 'blocked' }), needsYou('prompt', 'working'));
  assert.deepEqual(working({ asks: 'which table' }), needsYou('question', 'working'));
  assert.deepEqual(working({ agent_status: 'done', report: 'blocked', asks: 'Not delivered: .env would go to GitHub', since: '1500' }), needsYou('question', 'working'));
  assert.deepEqual(working({ agent_status: 'working' }), [waitOf('agent')]);
  assert.deepEqual(working({ agent_status: '-', held: 'setup' }), needsYou('setup', 'working'));
  assert.deepEqual(working({ agent_status: 'working', held: 'stack-failed: no port' }), [waitOf('agent')]);
  assert.deepEqual(working({ agent_status: 'working', held: 'stack:Docker is not running' }), [waitOf('agent')]);
  assert.deepEqual(working({ agent_status: 'done', report: 'needs_review', since: '1500', held: 'stack-failed: no port' }).map((op) => op.op === 'call' && op.fn), ['tests_ok']);
  assert.deepEqual(working({ agent_status: 'done', report: 'done', since: '0' }), needsYou('stalled', 'working'));
  assert.deepEqual(working({ agent_status: 'done', report: 'done', since: '0' }, { since: '1900' }), [waitOf('agent')]);
  assert.deepEqual(working({ agent_status: 'done', report: 'done', since: '1500', ahead: '0', dirty: '0' }), needsYou('nocommit', 'working'));
  assert.deepEqual(working({ agent_status: 'done', report: 'needs_review', since: '1500' }).map((op) => op.op === 'call' && op.fn), ['tests_ok']);
  assert.deepEqual(thenOf(working({ agent_status: 'done', report: 'done', since: '1500' }), 'tests_ok', '*'), [{ op: 'say', note: 'tests-failed' }, { op: 'go', step: 'review' }]);
  const fixing = decide(at('fixing', { need: 'ship' }, task({ agent_status: 'done', report: 'done', since: '1500', pr: '7' })));
  assert.deepEqual(thenOf(fixing, 'tests_ok', '0'), [{ op: 'forget', note: 'tests-failed' }, { op: 'go', step: 'ship' }]);
  assert.deepEqual(thenOf(working({ agent_status: 'done', report: 'done', since: '1500' }), 'tests_ok', '0'), [{ op: 'forget', note: 'tests-failed' }, { op: 'go', step: 'review' }]);
});

test('working: a worktree that is not there is started again, and needs you once the start is overdue', () => {
  const lost = (since: string) => decide(input({ step: 'working', since }));
  assert.deepEqual(lost('1900').map((op) => op.op), ['update', 'call']);
  assert.deepEqual(lost('1900')[1], { op: 'call', fn: 'start', args: [ROOT, '1', 'auto', 'collect'], then: { 0: [], 2: [], 3: [], '*': needsYou('start', 'working') } });
  assert.deepEqual(thenOf(lost('1000'), 'start', '3'), needsYou('start', 'working'));
});

test('needs: the row goes back to its work when what it waited on is over', () => {
  const stuck = (need: string, fields: Record<string, string>, work: Record<string, string> | null) => decide(input({ step: 'needs', need, path: WORK, ...fields }, work));
  const back = [{ op: 'update', set: { step: 'working', need: '-', since: '2000' } }];
  for (const need of ['question', 'prompt', 'report', 'tests', 'stalled', 'setup']) assert.deepEqual(stuck(need, { back: '-' }, task({ agent_status: 'working' })), back, need);
  assert.deepEqual(stuck('question', { back: '-' }, task({ agent_status: 'done' })), []);
  assert.deepEqual(stuck('question', { back: 'review/-' }, task({ agent_status: 'working' })), [{ op: 'update', set: { step: 'review', need: '-', back: '-', since: '2000' } }]);
  assert.deepEqual(stuck('stack', {}, task({ held: '-' })), [{ op: 'go', step: 'working' }, { op: 'update', set: { since: '2000' } }]);
  assert.deepEqual(stuck('stack', {}, task({ held: 'stack-failed: no port' })), [{ op: 'go', step: 'working' }, { op: 'update', set: { since: '2000' } }]);
  assert.deepEqual(stuck('start', {}, task({ stage: 'working' })), [{ op: 'go', step: 'working' }, { op: 'update', set: { since: '0' } }]);
  assert.deepEqual(stuck('start', { pr: '7' }, task({ stage: 'review', pr: '7' })), [{ op: 'go', step: 'shipped' }]);
  assert.deepEqual(stuck('start', {}, null), []);
  assert.deepEqual(stuck('nocommit', {}, task({ agent_status: 'done', ahead: '0', dirty: '0' })), []);
  assert.deepEqual(stuck('nocommit', {}, task({ ahead: '2' })), [{ op: 'go', step: 'working' }, { op: 'update', set: { since: '0' } }]);
  assert.deepEqual(stuck('clean', {}, null), [{ op: 'go', step: 'done' }]);
  assert.deepEqual(stuck('clean', {}, task({ stage: 'cleanup' })), []);
  assert.deepEqual(decide(input({ step: 'needs', need: 'clean', path: WORK }, task({ stage: 'cleanup', dirty: '1' }), { closed: true })), []);
  assert.deepEqual(decide(input({ step: 'needs', need: 'clean', path: WORK }, null, { closed: true })), [{ op: 'go', step: 'done' }]);
  assert.deepEqual(stuck('question', {}, task({ stage: 'cleanup', agent_status: 'done' })), [{ op: 'go', step: 'merged' }]);
  assert.deepEqual(stuck('unmerged', {}, task({ stage: 'cleanup', agent_status: 'done' })), []);
  assert.deepEqual(names(stuck('ship', { back: 'head:old' }, task({ agent_status: 'done' }))), ['go ship']);
  assert.deepEqual(stuck('ship', { back: 'head:abc' }, task({ agent_status: 'done' })), []);
});

test('a dependent profile asks GitHub before it takes a PR for merged, and a PR closed without a merge holds the chain', () => {
  const dependent = (fields: Record<string, string>, work: Record<string, string> | null, more: Partial<Input> = {}) => decide(input({ pr: '7', path: WORK, profile: 'dependent', ...fields }, work, more));
  const cleanup = task({ stage: 'cleanup', pr: '7' });
  for (const [step, need] of [['review', '-'], ['working', '-'], ['needs', 'question']]) {
    assert.deepEqual(dependent({ step, need }, cleanup, { branchMerged: true }), [{ op: 'go', step: 'merged' }], step);
    assert.deepEqual(dependent({ step, need }, cleanup), needsYou('unmerged', step), step);
  }
  assert.deepEqual(dependent({ step: 'review' }, null, { prState: 'merged', branchMerged: true }), [{ op: 'go', step: 'merged' }]);
  assert.deepEqual(dependent({ step: 'review' }, null, { prState: 'closed' }), needsYou('unmerged', 'review'));
  assert.deepEqual(dependent({ step: 'review' }, null, { prState: 'open' }), [waitOf('github')]);
  assert.deepEqual(dependent({ step: 'review' }, null, { prState: 'open' }), [waitOf('github')]);
});

test('review: a stopped reviewer is waited for, then asked again once, then the user is told', () => {
  const tell = { op: 'notify', title: 'shop #1', key: 'loop.note.review', target: `agent|${WORK}` };
  const reviewing = (notified: string, wait = '-') => decide(at('review', { notified, wait }, task({ stage: 'review', agent_status: 'done' })));
  assert.deepEqual(reviewing('-'), [{ op: 'say', note: 'review' }, { op: 'call', fn: 'review', args: [ROOT, '1', WORK], then: { 0: [waitOf('review')], 2: [{ op: 'forget', note: 'review' }, waitOf('review')], '*': [tell, waitOf('you')] } }]);
  assert.deepEqual(reviewing('review', 'review'), [{ op: 'call', fn: 'review_lost', args: [ROOT, '1'], then: { 0: [{ op: 'drop_review_pid' }, { op: 'say', note: 'review-retried' }, { op: 'forget', note: 'review' }], '*': [] } }]);
  assert.deepEqual(thenOf(reviewing('review,review-retried', 'review'), 'review_lost', '0'), [{ op: 'drop_review_pid' }, { op: 'say', note: 'review-done' }, tell]);
  assert.deepEqual(thenOf(reviewing('review,review-retried,review-done', 'you'), 'review_lost', '*'), []);
  assert.deepEqual(thenOf(reviewing('review,review-retried,review-done'), 'review_lost', '*'), [waitOf('you')]);
});

test('review: the reviewer\'s feedback goes back to the agent up to the bound, its hold needs you, an agent working again leaves the review', () => {
  const reviewed = (notified: string, more: Partial<Input> = {}, work = task({ stage: 'review', agent_status: 'done' })) => decide(at('review', { notified }, work, more));
  assert.deepEqual(reviewed('review-hold'), needsYou('hold', 'review'));
  assert.deepEqual(names(reviewed('review,review-feedback')), ['say review-back-1', 'review_send']);
  assert.deepEqual(names(reviewed('review,review-feedback,review-back-1')), ['say review-back-2', 'review_send']);
  assert.deepEqual(reviewed('review,review-feedback,review-back-1,review-back-2'), needsYou('review', 'review'));
  assert.deepEqual(names(reviewed('review,review-feedback,review-back-1,review-back-2', { reviewTries: 3 })), ['say review-back-3', 'review_send']);
  assert.deepEqual(thenOf(reviewed('review,review-feedback'), 'review_send', '0').at(-1), { op: 'go', step: 'fixing', need: 'review' });
  assert.deepEqual(reviewed('review', {}, task({ stage: 'review', agent_status: 'working' })).at(-1), { op: 'go', step: 'fixing', need: 'review' });
});

test('shipped: a red CI is sent back twice then needs you; a conflict is sent back once; a release already given makes either a regression', () => {
  const shipped = (fields: Record<string, string>, work: Record<string, string> = {}, more: Partial<Input> = {}) => decide(at('shipped', { pr: '7', since: '1000', ...fields }, task({ stage: 'toi', pr: '7', mergeable: 'mergeable', agent_status: 'done', ...work }), more));
  assert.deepEqual(shipped({ fixes: '2' }, { ci: 'fail' }), needsYou('ci', 'shipped'));
  assert.deepEqual(shipped({ fixes: '1' }, { ci: 'fail' }).slice(0, 1), [{ op: 'update', set: { fixes: '2' } }]);
  assert.deepEqual(shipped({ notified: 'released' }, { ci: 'fail' }), needsYou('regressed', 'shipped'));
  assert.deepEqual(shipped({ notified: 'released' }, { ci: 'pass', mergeable: 'conflicting' }), needsYou('regressed', 'shipped'));
  const conflict = shipped({}, { ci: 'pass', mergeable: 'conflicting' });
  assert.deepEqual(conflict.slice(0, 2).map((op) => op.op === 'say' ? op.note : op.op === 'call' ? `${op.fn}:${op.prompt}` : op.op), ['conflict', 'feedback:loop-conflict']);
  assert.deepEqual(shipped({ notified: 'conflict' }, { ci: 'pass', mergeable: 'conflicting' }), needsYou('conflict', 'shipped'));
});

test('a project without CI (ciOff): its checks neither hold nor send back a PR, which goes on to the merge; the rest still holds it', () => {
  const shipped = (work: Record<string, string>, fields: Record<string, string> = {}) => decide(at('shipped', { pr: '7', since: '1000', ...fields }, task({ stage: 'toi', pr: '7', mergeable: 'mergeable', agent_status: 'done', ...work }), { githubAt: 1990, ciOff: true }));
  for (const ci of ['fail', 'pending', 'not_observed', 'unknown', 'pass']) assert.deepEqual(shipped({ ci }), [{ op: 'go', step: 'ready' }], ci);
  assert.deepEqual(shipped({ ci: 'fail' }, { since: '1980' }), [waitOf('github')]);
  assert.deepEqual(shipped({ ci: 'fail', mergeable: 'conflicting' }, { notified: 'released' }), needsYou('regressed', 'shipped'));
  assert.deepEqual(names(shipped({ ci: 'fail', mergeable: 'conflicting' })), ['say conflict', 'feedback']);
  assert.deepEqual(shipped({ ci: 'fail', review: 'changes_requested' }), [waitOf('you')]);
  const ready = decide(at('ready', { pr: '7', merge: '1' }, task({ stage: 'toi', pr: '7', mergeable: 'mergeable', agent_status: 'done', ci: 'fail' }), { githubAt: 1990, ciOff: true }));
  assert.deepEqual(names(ready), ['merge']);
  assert.deepEqual(decide(at('ready', { pr: '7', merge: '1' }, task({ stage: 'toi', pr: '7', mergeable: 'mergeable', agent_status: 'done', ci: 'fail' }), { githubAt: 1990 })), [{ op: 'go', step: 'shipped' }]);
  const stuck = task({ stage: 'toi', pr: '7', ci: 'fail', head: 'abc', pr_head: 'abc' });
  assert.deepEqual(decide(input({ step: 'needs', need: 'ci', pr: '7', path: '/w/shop/1-first', back: 'head:abc' }, stuck, { ciOff: true })), [{ op: 'forget', note: 'needs-ci' }, { op: 'go', step: 'shipped' }]);
});

test('a repo with no CI workflow: a PR with no check or one omac cannot read goes on to the merge, a red one is still sent back (#1318)', () => {
  const shipped = (work: Record<string, string>, fields: Record<string, string> = {}) => decide(at('shipped', { pr: '7', since: '1000', ...fields }, task({ stage: 'toi', pr: '7', mergeable: 'mergeable', agent_status: 'done', ...work }), { githubAt: 1990, noCiWorkflow: true }));
  for (const ci of ['not_observed', 'unknown']) assert.deepEqual(shipped({ ci }), [{ op: 'go', step: 'ready' }], ci);
  assert.deepEqual(shipped({ ci: 'not_observed' }, { since: '1950' }), [{ op: 'go', step: 'ready' }]);
  assert.deepEqual(shipped({ ci: 'fail' }).slice(0, 1), [{ op: 'update', set: { fixes: '1' } }]);
  assert.deepEqual(shipped({ ci: 'pending' }), [waitOf('ci')]);
  const held = (need: string, more: Partial<Input>) => decide(input({ step: 'needs', need, pr: '7', path: '/w/shop/1-first' }, task({ stage: 'toi', pr: '7', ci: need === 'nochecks' ? 'not_observed' : 'unknown' }), more));
  assert.deepEqual(held('nochecks', { noCiWorkflow: true }), [{ op: 'forget', note: 'needs-nochecks' }, { op: 'go', step: 'shipped' }]);
  assert.deepEqual(held('ci_unknown', { noCiWorkflow: true }), [{ op: 'forget', note: 'needs-ci_unknown' }, { op: 'go', step: 'shipped' }]);
  assert.deepEqual(held('nochecks', {}), []);
});

test('a CI whose jobs GitHub never started (billing) is no failure: not counted, not sent back, and the card says so (#1318)', () => {
  const shipped = (fields: Record<string, string>, more: Partial<Input> = {}) => decide(at('shipped', { pr: '7', since: '1000', ...fields }, task({ stage: 'toi', pr: '7', mergeable: 'mergeable', agent_status: 'done', ci: 'fail' }), { githubAt: 1990, ciUnstarted: true, ...more }));
  assert.deepEqual(shipped({ fixes: '0' }), [{ op: 'go', step: 'ready' }]);
  assert.deepEqual(shipped({ fixes: '2' }), [{ op: 'go', step: 'ready' }]);
  assert.deepEqual(shipped({ fixes: '2' }, { ciUnstarted: false }), needsYou('ci', 'shipped'));
  const ready = (fields: Record<string, string>) => decide(at('ready', { pr: '7', ...fields }, task({ stage: 'toi', pr: '7', mergeable: 'mergeable', agent_status: 'done', ci: 'fail' }), { githubAt: 1990, ciUnstarted: true }));
  assert.deepEqual(ready({}).slice(0, 2), [waitOf('ci_unstarted'), { op: 'say', note: 'ready' }]);
  assert.deepEqual(ready({ notified: 'ready' }), [waitOf('ci_unstarted')]);
  assert.deepEqual(names(ready({ merge: '1' })), ['merge']);
  const stuck = task({ stage: 'toi', pr: '7', ci: 'fail', head: 'abc', pr_head: 'abc' });
  assert.deepEqual(decide(input({ step: 'needs', need: 'ci', pr: '7', path: '/w/shop/1-first', back: 'head:abc' }, stuck, { ciUnstarted: true })), [{ op: 'forget', note: 'needs-ci' }, { op: 'go', step: 'shipped' }]);
});

test('shipped: the row waits for a CI still running, a verdict of another head, a GitHub read gone stale, a draft or a review asked for changes', () => {
  const shipped = (work: Record<string, string> = {}, more: Partial<Input> = {}, fields: Record<string, string> = {}) => decide(at('shipped', { pr: '7', since: '1000', ...fields }, task({ stage: 'toi', pr: '7', mergeable: 'mergeable', agent_status: 'done', ci: 'pass', ...work }), more));
  assert.deepEqual(shipped({ ci: 'pending' }), [waitOf('ci')]);
  assert.deepEqual(shipped({ ci: 'fail', head: 'new', pr_head: 'old' }), [waitOf('github'), { op: 'refresh_prs' }]);
  assert.deepEqual(shipped({ ci: 'not_observed' }, {}, { since: '1950' }), [waitOf('ci')]);
  assert.deepEqual(shipped({ ci: 'not_observed' }, { githubAt: 1990 }), needsYou('nochecks', 'shipped'));
  assert.deepEqual(shipped({ ci: 'unknown' }, { githubAt: 1990 }), needsYou('ci_unknown', 'shipped'));
  assert.deepEqual(shipped({ ci: 'pass' }, { githubAt: 1990 }), [{ op: 'go', step: 'ready' }]);
  assert.deepEqual(shipped({ ci: 'pass' }, { githubAt: 1000 }), [waitOf('github'), { op: 'refresh_prs' }]);
  assert.deepEqual(shipped({ draft: 'true' }, { githubAt: 1990 }), [waitOf('you')]);
  assert.deepEqual(shipped({ review: 'changes_requested' }, { githubAt: 1990 }), [waitOf('you')]);
  assert.deepEqual(shipped({ held: 'parked', ci: 'fail', mergeable: 'conflicting' }), [waitOf('parked')]);
  for (const held of ['worker-silent', 'worker-lost', 'worker-waited']) assert.deepEqual(shipped({ held, ci: 'fail', agent_status: 'working' }), [waitOf('worker')]);
});

test('a task set aside is paused, on this machine or on a worker: whatever its PR or its agent, the loop sends it nothing and does not deliver it', () => {
  for (const step of ['working', 'fixing', 'shipped', 'ready']) {
    for (const worker of ['-', 'mac-atelier']) {
      const paused = task({ stage: 'parked', pr: '7', held: 'parked', worker, ci: 'fail', mergeable: 'conflicting', agent_status: 'done', unpushed: '2' });
      assert.deepEqual(decide(at(step, { pr: '7', since: '1000' }, paused)), [waitOf('parked')], `${step} on ${worker}`);
    }
  }
});

test('ready: the merge is called only on a verdict still valid, and anything that changed sends the row back to shipped', () => {
  const ready = (work: Record<string, string> = {}, fields: Record<string, string> = {}, more: Partial<Input> = {}) => decide(at('ready', { pr: '7', merge: '1', ...fields }, task({ ...green, ...work }), { githubAt: 1990, ...more }));
  const merging = ready()[0];
  assert.deepEqual(merging, { op: 'call', fn: 'merge', args: [ROOT, '7', 'abc'], then: {
    0: [{ op: 'go', step: 'merged' }],
    6: [{ op: 'say', note: 'merge-asked' }, waitOf('merging')],
    7: [...['review', 'review-retried', 'review-done', 'qa', 'qa-retried'].map((note) => ({ op: 'forget', note })), { op: 'go', step: 'shipped' }],
    '*': needsYou('merge', 'ready'),
  } });
  const back = [{ op: 'go', step: 'shipped' }];
  assert.deepEqual(ready({ ci: 'pending' }), back);
  assert.deepEqual(ready({ review: 'changes_requested' }), back);
  assert.deepEqual(ready({ draft: 'true' }), back);
  assert.deepEqual(ready({ head: 'def', pr_head: 'abc' }), back);
  assert.deepEqual(ready({ ci: 'not_observed' }), back);
  assert.deepEqual(ready({ ci: 'unknown' }), back);
  assert.deepEqual(ready({}, {}, { githubAt: 1000 }), back);
  assert.deepEqual(ready({}, { profile: 'serial' }).slice(0, 2).map((op) => op.op === 'say' ? op.note : op.op), ['released', 'call']);
  assert.deepEqual(names(ready({}, { profile: 'serial', notified: 'released' })), ['merge']);
});

test('ready: a merge GitHub only queued is waited for by the PR number, not taken for done', () => {
  const asked = (more: Partial<Input>, work: Record<string, string> = {}) => decide(at('ready', { pr: '7', merge: '1', notified: 'merge-asked' }, task({ ...green, ...work }), { githubAt: 1990, ...more }));
  assert.deepEqual(asked({ prState: 'merged' }), [{ op: 'forget', note: 'merge-asked' }, { op: 'go', step: 'merged' }]);
  assert.deepEqual(asked({ prState: 'closed' }), [{ op: 'forget', note: 'merge-asked' }, ...needsYou('unmerged', 'ready')]);
  assert.deepEqual(asked({ prState: 'open' }), [waitOf('merging'), { op: 'refresh_prs' }]);
  assert.deepEqual(asked({ prState: 'open' }, { ci: 'pending' }), [{ op: 'forget', note: 'merge-asked' }, { op: 'go', step: 'shipped' }]);
});

test('ready without --merge says it once; in autopilot the gate decides: base, sensitive path, anything else needs you', () => {
  const ready = (fields: Record<string, string>) => decide(at('ready', { pr: '7', ...fields }, task(green), { githubAt: 1990 }));
  assert.deepEqual(names(ready({})), ['update wait', 'say ready', 'notify', 'phone']);
  assert.deepEqual(ready({ notified: 'ready' }), [waitOf('you')]);
  const gate = ready({ merge: 'auto' });
  assert.deepEqual(names(gate), ['gate']);
  assert.deepEqual(gate[0].op === 'call' && gate[0].args, [ROOT, '1', WORK, '7']);
  assert.deepEqual(thenOf(gate, 'gate', '4'), needsYou('base', 'ready'));
  assert.deepEqual(thenOf(gate, 'gate', '5'), needsYou('sensitive', 'ready'));
  assert.deepEqual(thenOf(gate, 'gate', '*'), needsYou('merge', 'ready'));
  assert.deepEqual(names(thenOf(gate, 'gate', '0')), ['merge']);
  assert.deepEqual(ready({ merge: 'auto', notified: 'took-over' }), needsYou('takeover', 'ready'));
});

test('merged: the pull is retried until its patience runs out, the dependent handoff comes after it, the checks and the clean up run once each', () => {
  const merged = (fields: Record<string, string> = {}, notified = '-') => decide(at('merged', { notified, ...fields }, task({ stage: 'cleanup' })));
  assert.deepEqual(thenOf(merged({ since: '1900' }), 'pull', '3'), [waitOf('pull')]);
  assert.deepEqual(thenOf(merged({ since: '1000' }), 'pull', '3'), needsYou('pull', 'merged'));
  assert.deepEqual(thenOf(merged({ since: '1900' }), 'pull', '*'), needsYou('pull', 'merged'));
  assert.deepEqual(names(thenOf(merged({ profile: 'dependent' }), 'pull', '0')), ['handoff', 'say checks', 'checks']);
  assert.deepEqual(names(thenOf(merged(), 'pull', '0')), ['say checks', 'checks']);
  assert.deepEqual(thenOf(merged({}, 'checks'), 'checks', '2'), [waitOf('checks')]);
  assert.deepEqual(thenOf(merged({}, 'checks'), 'checks', '*'), needsYou('checks', 'merged'));
  assert.deepEqual(names(merged({}, 'checks,cleaning')), ['clean']);
  assert.deepEqual(thenOf(merged({}, 'checks,cleaning'), 'clean', '*'), needsYou('clean', 'merged'));
  assert.deepEqual(thenOf(merged({}, 'checks,cleaning'), 'clean', '2'), [waitOf('clean')]);
});

test('ship: an empty branch is not shipped, a delivery asked is waited for, a delivery that cannot be made asks the agent once', () => {
  const ship = (notified: string, work: Record<string, string> = {}, fields: Record<string, string> = {}) => decide(at('ship', { notified, since: '1000', ...fields }, task({ stage: 'ship', agent_status: 'done', upstream: '1', ...work })));
  assert.deepEqual(ship('-', { ahead: '0', dirty: '0' }), needsYou('nocommit', 'working'));
  assert.deepEqual(ship('deliver-at-1800'), [waitOf('deliver')]);
  assert.deepEqual(ship('asked-push'), needsYou('ship', 'ship'));
});

test('qa: a verdict of another head runs QA again; a missing account or a timeout needs you with the reason', () => {
  const qaAt = (more: Partial<Input>) => decide(at('qa', { qa: 'on', notified: 'qa', wait: 'qa' }, task({ stage: 'toi', agent_status: 'done' }), more));
  assert.deepEqual(qaAt({ qaStale: true }), [{ op: 'forget', note: 'qa' }, { op: 'forget', note: 'qa-retried' }, { op: 'update', set: { since: '2001' } }]);
  const route = (name: string, question: string) => thenOf(qaAt({ qa: { route: name, reason: `${name} reason`, question, ko: [], summary: '' } }), 'qa_why', '*');
  assert.deepEqual(route('unclear', ''), needsYou('qa', 'qa'));
  assert.deepEqual(qaAt({ qa: { route: 'unclear', reason: 'needs QA_LOGIN', question: '', ko: [], summary: '' } }).at(-1), { op: 'call', fn: 'qa_why', args: [ROOT, '1', 'needs QA_LOGIN'], then: { '*': needsYou('qa', 'qa') } });
});

test('qa: the verdict omac.db keeps for the worktree counts only on the head it was given on; another head is stale (inputOf)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-loop-qa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const databaseFile = path.join(dir, 'omac.db');
  const db = openDatabase(databaseFile);
  db.prepare('INSERT INTO qa_verdicts (root, number, path, head, verdict, route, reason, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('-', 1, WORK, 'old', JSON.stringify({ criteria: [{ criterion: 'saves', status: 'ko', proof: 'nothing saved' }], summary: 'back' }), 'back', 'not fixed, with proof', 1500);
  db.close();
  const row = line({ step: 'qa', path: WORK, since: '1000', qa: 'on' });
  const of = (head: string) => inputOf(filesOf({ now: 2000, settle: 45, stall: 300, loopLines: [LOOP_COLUMNS.join('\t'), row.join('\t')], taskLines: ['root\tissue\tmain\tstage\tpath\thead', `${ROOT}\t1\t0\ttoi\t${WORK}\t${head}`], githubFile: path.join(dir, 'github.tsv'), databaseFile, issues: new Map(), ciOff: new Set(), reviewTries: 2, qaDryRun: false }), row);
  assert.deepEqual([of('old').qaStale, of('old').qa?.route, of('old').qa?.ko], [false, 'back', ['1) saves — nothing saved']]);
  assert.deepEqual([of('new').qaStale, of('new').qa], [true, null]);
});
