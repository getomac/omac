import assert from 'node:assert/strict';
import { test } from 'node:test';
import { branchFact, commitProposal, deliveryActions, environmentView, freeProposals, nextDelivery, pendingPush } from './delivery.ts';
import { unpushedCommits } from '@omac/cockpit/web/model.ts';
import type { Task } from '@omac/cockpit/web/types.ts';

const task = (fields: Record<string, string> = {}) =>
  ({ path: '/w/shop/1-x', project: 'shop', root: '/w/shop', stage: 'review', main: '0', dirty: '0', ahead: '2', upstream: '0', pr: '12', unpushed: '0', head: 'abc1234', pr_head: 'abc1234', dev: 'up', held: '-', ...fields }) as Task;

test('a dirty tree offers Commit, and nothing that ship would refuse', () => {
  assert.deepEqual(deliveryActions(task({ dirty: '1', upstream: '2', unpushed: '2' })), ['commit']);
  assert.deepEqual(deliveryActions(task({ dirty: '1', pr: '', ahead: '3', upstream: '' })), ['commit']);
});

test('a clean tree with commits off GitHub offers Push, a branch never pushed too', () => {
  assert.deepEqual(deliveryActions(task({ upstream: '2' })), ['push']);
  assert.deepEqual(deliveryActions(task({ upstream: '', pr: '' })), ['push', 'pr-create']);
  assert.deepEqual(deliveryActions(task({ upstream: '-', pr: '' })), ['push', 'pr-create']);
  assert.equal(pendingPush(task({ upstream: '0' })), false);
  assert.equal(pendingPush(task({ upstream: undefined as unknown as string })), false);
});

test('without a PR, Create the PR once the branch has commits', () => {
  assert.deepEqual(deliveryActions(task({ pr: '' })), ['pr-create']);
  assert.deepEqual(deliveryActions(task({ pr: '-' })), ['pr-create']);
  assert.deepEqual(deliveryActions(task({ pr: '', ahead: '0' })), []);
});

test('a PR behind the branch offers Update the PR: commits it lacks, or another head', () => {
  assert.deepEqual(deliveryActions(task({ unpushed: '1' })), ['pr-update']);
  assert.deepEqual(deliveryActions(task({ head: 'def5678' })), ['pr-update']);
  assert.deepEqual(deliveryActions(task({ head: 'abc1234def', pr_head: 'abc1234' })), []);
  assert.deepEqual(deliveryActions(task({ head: 'def5678', pr_head: '-' })), []);
});

test('the environment is no delivery button any more: Launch lives in its own section', () => {
  assert.deepEqual(deliveryActions(task({ dev: 'down' })), []);
  assert.deepEqual(deliveryActions(task({ held: 'stack-failed: port busy', dev: 'down' })), []);
  assert.deepEqual(deliveryActions(task({ dirty: '1', dev: 'down' })), ['commit']);
});

test('the environment section: Launch when down, the loader until the link, then the link', () => {
  const front = { port: '3001', front: 'http://shop.ts.net:13001/' };
  assert.deepEqual(environmentView(task({ dev: 'down', ...front })), { kind: 'launch' });
  assert.deepEqual(environmentView(task({ dev: 'down', port: '-', front: '-' })), { kind: 'launch' });
  assert.deepEqual(environmentView(task({ dev: 'down', port: '-', front: '-' }), { launching: true }), { kind: 'loading', reason: '' });
  assert.deepEqual(environmentView(task({ dev: 'up', port: '-', front: '-', held: 'waking' })), { kind: 'loading', reason: '' });
  assert.deepEqual(environmentView(task({ dev: 'down', held: 'stack:waiting for the database' })), { kind: 'loading', reason: 'waiting for the database' });
  assert.deepEqual(environmentView(task({ dev: 'up', ...front }), { launching: true }), { kind: 'link' });
  assert.deepEqual(environmentView(task({ dev: 'up', ...front })), { kind: 'link' });
});

test('the environment section: a task on a worker offers Launch when its dev window is down, nothing when its project has no front', () => {
  assert.deepEqual(environmentView(task({ worker: 'mac', dev: 'down', port: '-', front: '-' })), { kind: 'launch' });
  assert.deepEqual(environmentView(task({ worker: 'mac', dev: 'down', port: '-', front: '-' }), { launching: true }), { kind: 'loading', reason: '' });
  assert.deepEqual(environmentView(task({ worker: 'mac', dev: '-', port: '-', front: '-' })), { kind: 'none' });
  assert.deepEqual(environmentView(task({ worker: 'mac', dev: 'up', front: 'http://mac.ts.net:28001/' })), { kind: 'link' });
  assert.deepEqual(environmentView(task({ worker: '', dev: '-', port: '-', front: '-' })), { kind: 'none' });
});

test('the environment section: a worker\'s front up without an address on the tailnet says why (#1290)', () => {
  const reason = 'tailscale serve --http=13000: Access denied: serve config denied';
  assert.deepEqual(environmentView(task({ worker: 'mac', dev: 'up', port: '-', front: '-', front_note: reason })), { kind: 'unpublished', reason });
  assert.deepEqual(environmentView(task({ worker: 'mac', dev: 'up', port: '-', front: '-', front_note: '-' })), { kind: 'unpublished', reason: '' });
  assert.deepEqual(environmentView(task({ worker: 'mac', dev: 'up', front: 'http://mac.ts.net:13000/', front_note: '-' })), { kind: 'link' });
  assert.deepEqual(environmentView(task({ worker: '', dev: 'up', port: '-', front: '-' })), { kind: 'none' }, 'a task here keeps its own start');
});

test('the environment section: a project that declares no front proposes its detection instead of a Launch that cannot work (#1808)', () => {
  assert.deepEqual(environmentView(task({ dev: 'down', front_env: 'undeclared' })), { kind: 'undeclared' });
  assert.deepEqual(environmentView(task({ worker: 'mac', dev: '-', port: '-', front: '-', front_env: 'undeclared' })), { kind: 'undeclared' });
  assert.deepEqual(environmentView(task({ dev: 'down', front_env: '-' })), { kind: 'launch' });
  assert.deepEqual(environmentView(task({ main: '1', port: '-', front: '-', front_env: 'undeclared' })), { kind: 'none' }, 'the main checkout has no environment to launch');
});

test('the environment section: a failed start replaces the loader by its message', () => {
  assert.deepEqual(environmentView(task({ dev: 'down', held: 'stack-failed: port 5432 is busy' }), { launching: true }), { kind: 'error', reason: 'port 5432 is busy' });
});

test('the environment section: nothing to launch on an orchestrator\'s main checkout', () => {
  assert.deepEqual(environmentView(task({ main: '1', dev: 'down', port: '3000', front: 'http://localhost:3000/' })), { kind: 'none' });
  assert.deepEqual(environmentView(task({ main: '1', dev: 'up', port: '3000', front: 'http://localhost:3000/' })), { kind: 'link' });
});

test('Test shows as soon as the project saved a command, after Commit; nothing to do, no section', () => {
  assert.deepEqual(deliveryActions(task(), { hasTest: true }), ['test']);
  assert.deepEqual(deliveryActions(task({ dirty: '1' }), { hasTest: true }), ['commit', 'test']);
  assert.deepEqual(deliveryActions(task()), []);
});

test('an orchestrator\'s main checkout is never delivered from here', () => {
  assert.deepEqual(deliveryActions(task({ main: '1', dirty: '1', dev: 'down' }), { hasTest: true }), []);
});

test('the proposed message is the agent\'s last sentence, else the files of the diff', () => {
  assert.equal(commitProposal([' M src/cart.ts'], 'Done. **Added** the cart badge to the header. Tests pass.'), 'Added the cart badge to the header');
  assert.equal(commitProposal([' M a/cart.ts', '?? b/badge.tsx'], ''), 'Update 2 files: cart.ts, badge.tsx');
  assert.equal(commitProposal([' M src/cart.ts'], 'ok'), 'Update cart.ts');
  assert.equal(commitProposal(['R  old.ts -> new.ts'], '```\ncode\n```'), 'Update new.ts');
  assert.equal(commitProposal([], ''), '');
  assert.ok(commitProposal([], 'Rewrote the whole checkout flow so that every step validates its own inputs before the next one opens').length <= 72);
});

const free = (fields: Record<string, string> = {}) => task({ path: '/w/shop/free-x', mode: 'free', branch: 'free-x', pr: '', ahead: '2', upstream: '-', unpushed: '0', ...fields });

test('a free session on a detached worktree proposes nothing, and says it has no branch once it has commits', () => {
  assert.deepEqual(freeProposals(free({ branch: '' })), { primary: null, secondary: [], chip: 'no-branch' });
  assert.deepEqual(freeProposals(free({ branch: '', ahead: '0' })), { primary: null, secondary: [], chip: null });
});

test('a free session with commits, a clean tree and no PR proposes Open the PR, and Push only as a secondary', () => {
  assert.deepEqual(freeProposals(free({ upstream: '0' })), { primary: 'ship', secondary: [], chip: null });
  assert.deepEqual(freeProposals(free()), { primary: 'ship', secondary: ['push'], chip: null });
  assert.deepEqual(freeProposals(free({ upstream: '1' })), { primary: 'ship', secondary: ['push'], chip: null });
});

test('a free session whose PR lacks commits proposes Push, which updates it', () => {
  assert.deepEqual(freeProposals(free({ pr: '31', upstream: '1' })), { primary: 'push', secondary: [], chip: null });
  assert.deepEqual(freeProposals(free({ pr: '31', upstream: '0' })), { primary: null, secondary: [], chip: null });
});

test('a free session with a dirty tree and no PR proposes Push alone, and says the changes are not committed', () => {
  assert.deepEqual(freeProposals(free({ dirty: '1' })), { primary: 'push', secondary: [], chip: 'dirty' });
  assert.deepEqual(freeProposals(free({ dirty: '1', upstream: '0' })), { primary: null, secondary: [], chip: null });
  assert.deepEqual(freeProposals(free({ ahead: '0', upstream: '0' })), { primary: null, secondary: [], chip: null });
});

test('a branch never pushed has all its commits to push, whether the state writes its upstream empty or -', () => {
  assert.equal(unpushedCommits(task({ upstream: '-', ahead: '3' })), 3);
  assert.equal(unpushedCommits(task({ upstream: '', ahead: '3' })), 3);
  assert.equal(unpushedCommits(task({ upstream: '1', ahead: '3' })), 1);
  assert.equal(unpushedCommits(task({ upstream: '0', ahead: '3' })), 0);
  assert.equal(unpushedCommits(task({ upstream: undefined as unknown as string })), 0);
});

test("the panel's one button is the next step of the work: commit, push, open or update the PR, then see it", () => {
  const next = (fields: Record<string, string>, hasTest = false) => nextDelivery(task(fields), deliveryActions(task(fields), { hasTest }));
  assert.deepEqual(next({ dirty: '1' }, true), { primary: 'commit', more: ['test'] });
  assert.deepEqual(next({ upstream: '', pr: '' }, true), { primary: 'push', more: ['test', 'pr-create'] });
  assert.deepEqual(next({ pr: '' }), { primary: 'pr-create', more: [] });
  assert.deepEqual(next({ unpushed: '1' }), { primary: 'pr-update', more: [] });
  assert.deepEqual(next({ pr_url: 'https://github.com/o/shop/pull/12' }, true), { primary: 'pr-open', more: ['test'] });
  assert.deepEqual(next({ pr: '', ahead: '0' }, true), { primary: 'test', more: [] });
  assert.deepEqual(next({ pr: '', ahead: '0' }), { primary: null, more: [] });
});

test("the branch's state in one fact: what is left to commit, to push, or pushed", () => {
  assert.deepEqual(branchFact(task({ dirty: '1', upstream: '2' })), { state: 'dirty', commits: 0 });
  assert.deepEqual(branchFact(task({ upstream: '2' })), { state: 'unpushed', commits: 2 });
  assert.deepEqual(branchFact(task({ upstream: '', ahead: '3', pr: '' })), { state: 'unpushed', commits: 3 });
  assert.deepEqual(branchFact(task()), { state: 'pushed', commits: 0 });
  assert.deepEqual(branchFact(task({ upstream: '', ahead: '0', pr: '' })), { state: 'even', commits: 0 });
});
