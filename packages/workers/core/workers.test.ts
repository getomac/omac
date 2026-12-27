import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { migrate } from '@omac/base/db.ts';
import { syncTable } from '@omac/base/store.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { type Room, pickMachine, HERE, LOAD_FRESH_SECONDS, ORDERS, PROTOCOL, Refused, acceptBatch, ageLeases, askPoolAlign, askUpdate, behind, busyOn, busyTasks, cancelStart, complete, pendingStarts, enqueue, followWantedUpdate, heartbeat, launchChoices, leaseAccount, leasedAgents, machineRooms, mentionedMachine, leaseFor, leaseOf, moveLease, openLease, orderId, pending, pruneOrders, remoteFixes, remoteTaskRows, roomHere, roomOfWorker, route, sendOrders, setWorkerLimit, workerLimits, startsWaiting, supervise, updateForStarts, tokenAccount, versionRefusal, waitLease, wantUpdateAll, workerList } from './workers.ts';

const state = tempDir('omac-workers-');
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { parsePrim } = await import('@omac/base/prim.ts');

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

const updateWantedOf = (db: DatabaseSync) => workerList(db, 0)[0].updateWanted;

const started = JSON.stringify({ ok: true, result: { path: '/w/shop/fix-1', session: 'shop-1' } });

function liveLease(db: DatabaseSync, at = 100) {
  openLease(db, 'shop#1', 'mac', at);
  heartbeat(db, 'mac', {}, at);
  const held = leaseOf(db, 'shop#1')!;
  enqueue(db, 'start-1', held, 'task-start', ['shop#1'], at);
  assert.ok(complete(db, 'start-1', 'mac', 1, 0, started, at));
}

test('a lease goes live, silent, lost, and back to live at the next heartbeat', () => {
  const db = memory();
  liveLease(db);
  assert.equal(leaseOf(db, 'shop#1')?.state, 'live');
  assert.deepEqual(ageLeases(db, 150, 60, 600), []);
  assert.deepEqual(ageLeases(db, 161, 60, 600).map((held) => held.state), ['silent']);
  assert.deepEqual(ageLeases(db, 700, 60, 600).map((held) => held.state), ['lost']);
  assert.deepEqual(ageLeases(db, 9000, 60, 600), []);
  heartbeat(db, 'mac', {}, 9001);
  assert.equal(leaseOf(db, 'shop#1')?.state, 'live');
});

test('a worktree removed on its worker releases the lease: no more orders, rows nor ageing', () => {
  const db = memory();
  liveLease(db);
  const held = leaseOf(db, 'shop#1')!;
  enqueue(db, 'send-1', held, 'agent-send', ['shop-1', 'hi'], 200);
  enqueue(db, 'clean-1', held, 'worktree-remove', ['/w/shop/fix-1'], 201);
  assert.ok(complete(db, 'clean-1', 'mac', 1, 0, '{"ok":true,"result":{"already":true}}', 202));
  const released = leaseOf(db, 'shop#1')!;
  assert.deepEqual([released.worker, released.state, released.epoch, released.path], [HERE, 'released', 2, '']);
  assert.deepEqual(pending(db, 'mac'), []);
  assert.deepEqual(remoteTaskRows(db), []);
  assert.equal(leaseFor(db, 'push', ['/w/shop/fix-1']), null);
  assert.deepEqual(ageLeases(db, 9000, 60, 600), []);
  heartbeat(db, 'mac', {}, 9001);
  assert.equal(leaseOf(db, 'shop#1')?.state, 'released');
  assert.equal(openLease(db, 'shop#1', 'mac', 9002).state, 'waiting');
});

test('a worktree-remove that failed keeps the lease', () => {
  const db = memory();
  liveLease(db);
  enqueue(db, 'clean-2', leaseOf(db, 'shop#1')!, 'worktree-remove', ['/w/shop/fix-1'], 200);
  assert.ok(complete(db, 'clean-2', 'mac', 1, 1, '{"ok":false,"error":"dirty"}', 201));
  assert.equal(leaseOf(db, 'shop#1')?.state, 'live');
});

function prOf(db: DatabaseSync, state: string, number = 7) {
  db.prepare("INSERT INTO prs (root, number, state, branch, seen_at) VALUES ('shop', ?, ?, 'fix-1', 1)").run(number, state);
  db.prepare("UPDATE task_leases SET branch = 'fix-1'").run();
}

test('a batch on a worker keeps its one lease root#N live from one item to the next: deliver-prepare, push, agent-stop and task-start again at the same epoch (#1256)', () => {
  const db = memory();
  liveLease(db);
  const held = leaseOf(db, 'shop#1')!;
  const answered = (name: string, args: string[], out: string, at: number) => {
    const sent = enqueue(db, orderId('advance-1', name, args), leaseFor(db, name, args)!, name, args, at);
    assert.ok(complete(db, sent.id, 'mac', held.epoch, 0, out, at), name);
    assert.deepEqual([leaseOf(db, 'shop#1')?.state, leaseOf(db, 'shop#1')?.epoch], ['live', held.epoch], `still live after ${name}`);
  };
  answered('deliver-prepare', ['/w/shop/fix-1', '0', 'on', '', '1'], '{"ok":true,"result":{"outcome":"ready","head":"aaa1111"}}', 200);
  answered('push', ['/w/shop/fix-1'], '{"ok":true,"result":{"branch":"1-fix"}}', 201);
  answered('agent-stop', ['shop-1'], '{"ok":true,"result":{}}', 202);
  answered('task-start', ['shop#1', 'acme/shop', '1-fix', 'claude', '', 'Do #2', 'code'], JSON.stringify({ ok: true, result: { path: '/w/shop/fix-1', session: 'shop-2' } }), 203);
  const next = leaseOf(db, 'shop#1')!;
  assert.deepEqual([next.worker, next.path, next.session, next.branch], ['mac', '/w/shop/fix-1', 'shop-2', '1-fix'], 'the same worktree, the new agent\'s session');
  assert.equal(leaseFor(db, 'agent-send', ['shop-2'])?.task, 'shop#1');
  heartbeat(db, 'mac', {}, 300);
  assert.deepEqual(ageLeases(db, 320, 60, 600), [], 'no PR yet: nothing releases it between two items');
  assert.equal(leaseOf(db, 'shop#1')?.state, 'live');
});

test('a lease whose PR is merged stays silent while its worker is away, never lost, and is live again for its clean up (#2046)', () => {
  const db = memory();
  liveLease(db);
  prOf(db, 'merged');
  assert.deepEqual(ageLeases(db, 161, 60, 600, new Set(['mac'])).map((held) => held.state), ['silent']);
  assert.deepEqual(ageLeases(db, 90000, 60, 600, new Set(['mac'])), []);
  assert.equal(remoteTaskRows(db)[0]?.lease, 'silent');
  heartbeat(db, 'mac', {}, 90001);
  assert.deepEqual([leaseOf(db, 'shop#1')?.state, leaseOf(db, 'shop#1')?.path], ['live', '/w/shop/fix-1']);
  assert.deepEqual(ageLeases(db, 99000, 60, 600, new Set(['tower'])).map((held) => held.state), ['released'], 'its worker is no longer paired');
  assert.deepEqual(remoteTaskRows(db), []);
});

test('a lease whose PR is closed is released when its worker goes quiet, never silent nor lost', () => {
  const closed = memory();
  liveLease(closed);
  prOf(closed, 'closed');
  assert.deepEqual(ageLeases(closed, 150, 60, 600), []);
  assert.equal(leaseOf(closed, 'shop#1')?.state, 'live');
  assert.deepEqual(ageLeases(closed, 161, 60, 600).map((held) => [held.task, held.worker, held.state]), [['shop#1', 'mac', 'released']]);
  assert.deepEqual(ageLeases(closed, 9000, 60, 600), []);
  assert.equal(leaseOf(closed, 'shop#1')?.state, 'released');
  const db = memory();
  liveLease(db);
  prOf(db, 'merged', 7);
  prOf(db, 'open', 9);
  assert.deepEqual(ageLeases(db, 161, 60, 600).map((held) => held.state), ['silent']);
});

test('a PR merged while its worktree-remove waits for the worker keeps the order: the worker runs it, then the lease ends', () => {
  const db = memory();
  liveLease(db);
  prOf(db, 'merged');
  enqueue(db, 'clean-3', leaseOf(db, 'shop#1')!, 'worktree-remove', ['/w/shop/fix-1'], 120);
  assert.deepEqual(ageLeases(db, 161, 60, 600).map((held) => held.state), ['silent']);
  assert.deepEqual(pending(db, 'mac').map((sent) => [sent.id, sent.state]), [['clean-3', 'pending']]);
  heartbeat(db, 'mac', {}, 200);
  assert.ok(complete(db, 'clean-3', 'mac', 1, 0, '{"ok":true,"result":{}}', 201));
  assert.deepEqual([leaseOf(db, 'shop#1')?.worker, leaseOf(db, 'shop#1')?.state], [HERE, 'released']);
});

test('an order superseded when its task ends or moves answers as a refused primitive', () => {
  const answerOf = (db: DatabaseSync, id: string) => {
    const row = db.prepare('SELECT code, out FROM worker_orders WHERE id = ?').get(id) as { code: number; out: string };
    return parsePrim(row.code, row.out);
  };
  const ended = memory();
  liveLease(ended);
  enqueue(ended, 'push-ended', leaseOf(ended, 'shop#1')!, 'push', ['/w/shop/fix-1'], 150);
  prOf(ended, 'closed');
  ageLeases(ended, 161, 60, 600);
  assert.deepEqual(answerOf(ended, 'push-ended'), { outcome: 'refused', result: {}, error: 'superseded: the task ended' });
  const moved = memory();
  liveLease(moved);
  enqueue(moved, 'push-moved', leaseOf(moved, 'shop#1')!, 'push', ['/w/shop/fix-1'], 150);
  ageLeases(moved, 700, 60, 600);
  moveLease(moved, 'shop#1', null, 701);
  assert.deepEqual(answerOf(moved, 'push-moved'), { outcome: 'refused', result: {}, error: 'superseded: the task moved' });
});

test('a lease already lost or waited for asks nothing more once its PR is merged, and is released once its worktree is removed', () => {
  const merged = memory();
  liveLease(merged);
  ageLeases(merged, 700, 60, 600);
  waitLease(merged, 'shop#1');
  prOf(merged, 'merged');
  assert.deepEqual(ageLeases(merged, 800, 60, 600).map((held) => held.state), ['silent']);
  const removed = memory();
  liveLease(removed);
  ageLeases(removed, 700, 60, 600);
  removed.prepare("INSERT INTO worker_orders (id, worker, task, name, args, epoch, state, code, out, at) VALUES ('old-clean', 'mac', 'shop#1', 'worktree-remove', '[]', 1, 'done', 0, '{\"ok\":true,\"result\":{}}', 500)").run();
  assert.equal(leaseOf(removed, 'shop#1')?.state, 'lost');
  assert.deepEqual(ageLeases(removed, 800, 60, 600).map((held) => held.state), ['released']);
  assert.deepEqual(remoteTaskRows(removed), []);
});

test('a lease that never started stays waiting through heartbeats and ageing', () => {
  const db = memory();
  openLease(db, 'shop#2', 'mac', 100);
  heartbeat(db, 'mac', {}, 200);
  assert.deepEqual(ageLeases(db, 5000, 60, 600), []);
  assert.equal(leaseOf(db, 'shop#2')?.state, 'waiting');
});

test('a task belongs to one worker for good', () => {
  const db = memory();
  openLease(db, 'shop#1', 'mac', 1);
  assert.equal(openLease(db, 'shop#1', 'mac', 2).worker, 'mac');
  assert.throws(() => openLease(db, 'shop#1', 'nuc', 2), Refused);
});

test('an order outside the closed list is refused, the list is the design’s', () => {
  const db = memory();
  const held = openLease(db, 'shop#1', 'mac', 1);
  assert.throws(() => enqueue(db, 'a', held, 'shell-run', ['x'], 1), Refused);
  assert.throws(() => enqueue(db, 'b', held, 'pr-merge', ['x'], 1), Refused);
  assert.deepEqual([...ORDERS], ['task-start', 'agent-switch', 'agent-send', 'agent-answer', 'agent-stop', 'commit', 'deliver-prepare', 'push', 'worktree-remove', 'test-run', 'front-restart', 'update', 'front-logs', 'env-set', 'pool-align', 'computer-use-install', 'computer-use-apply', 'computer-use-stop', 'computer-use-grant', 'computer-use-apps', 'computer-use-session', 'env-prove']);
  assert.equal(pending(db, 'mac').length, 0);
});

test('an order sent again with its action id is the same order, and its kept result is given back', () => {
  const db = memory();
  liveLease(db);
  const held = leaseOf(db, 'shop#1')!;
  const first = enqueue(db, 'push-1', held, 'push', ['/w/shop/fix-1'], 200);
  assert.deepEqual(pending(db, 'mac').map((sent) => sent.id), ['push-1']);
  assert.equal(complete(db, 'push-1', 'mac', 1, 0, '{"ok":true,"result":{"branch":"fix-1"}}', 201), true);
  const again = enqueue(db, 'push-1', held, 'push', ['/w/shop/fix-1'], 300);
  assert.equal(again.id, first.id);
  assert.equal(again.state, 'done');
  assert.equal(again.out, '{"ok":true,"result":{"branch":"fix-1"}}');
  assert.equal(complete(db, 'push-1', 'mac', 1, 1, 'again', 302), false);
});

test('a result of another worker or of an older epoch is refused', () => {
  const db = memory();
  liveLease(db);
  const held = leaseOf(db, 'shop#1')!;
  enqueue(db, 'push-2', held, 'push', ['/w/shop/fix-1'], 200);
  assert.equal(complete(db, 'push-2', 'nuc', 1, 0, '{}', 201), false);
  assert.equal(complete(db, 'push-2', 'mac', 0, 0, '{}', 201), false);
  db.prepare('UPDATE task_leases SET epoch = 2').run();
  assert.equal(complete(db, 'push-2', 'mac', 1, 0, '{}', 201), false);
});

test('an order finds its lease by the key it is about', () => {
  const db = memory();
  liveLease(db);
  assert.equal(leaseFor(db, 'task-start', ['shop#1'])?.task, 'shop#1');
  assert.equal(leaseFor(db, 'push', ['/w/shop/fix-1'])?.task, 'shop#1');
  assert.equal(leaseFor(db, 'agent-stop', ['shop-1'])?.task, 'shop#1');
  assert.equal(leaseFor(db, 'agent-answer', ['shop-1'])?.task, 'shop#1');
  assert.equal(leaseFor(db, 'test-run', ['/w/shop/fix-1', 'job-1'])?.task, 'shop#1');
  assert.equal(leaseFor(db, 'front-restart', ['/w/shop/fix-1', 'local'])?.task, 'shop#1');
  assert.equal(leaseFor(db, 'push', ['/elsewhere']), null);
});

test('the workers listed for the cockpit are online until their heartbeat is older than a minute', () => {
  const db = memory();
  heartbeat(db, 'mac', { version: '1' }, 100);
  assert.deepEqual(workerList(db, 130).map(({ name, online }) => [name, online]), [['mac', true]]);
  assert.deepEqual(workerList(db, 161).map(({ name, online }) => [name, online]), [['mac', false]]);
});

test('the setup-token of a task goes to the worker of its lease only, at its epoch, while it is taken or live (#1188)', () => {
  const db = memory();
  openLease(db, 'shop#1', 'mac', 100);
  assert.throws(() => tokenAccount(db, 'mac', 'shop#1', 1), /no account of the pool was picked/);
  leaseAccount(db, 'shop#1', 'claude-perso');
  assert.equal(tokenAccount(db, 'mac', 'shop#1', 1), 'claude-perso', 'the agent starts while the lease waits for task-start');
  heartbeat(db, 'mac', {}, 100);
  enqueue(db, 'start-1', leaseOf(db, 'shop#1')!, 'task-start', ['shop#1', 'acme/shop', '1-fix', 'claude', 'claude-perso', 'Do it'], 100);
  assert.ok(complete(db, 'start-1', 'mac', 1, 0, started, 100));
  assert.equal(tokenAccount(db, 'mac', 'shop#1', 1), 'claude-perso');
  const held = leaseFor(db, 'agent-switch', ['/w/shop/fix-1'])!;
  enqueue(db, 'to-codex', held, 'agent-switch', [held.path, 'codex', '', 'interrupt', ''], 101);
  assert.ok(complete(db, 'to-codex', 'mac', 1, 0, '{}', 101));
  assert.throws(() => tokenAccount(db, 'mac', held.task, 1), /worker-local/);
  enqueue(db, 'to-claude', held, 'agent-switch', [held.path, 'claude', '', '', 'claude-pro'], 102);
  assert.equal(tokenAccount(db, 'mac', held.task, 1), 'claude-pro');
  assert.ok(complete(db, 'to-claude', 'mac', 1, 0, '{}', 102));
  assert.equal(tokenAccount(db, 'mac', held.task, 1), 'claude-pro');
  assert.throws(() => tokenAccount(db, 'linux', 'shop#1', 1), (error) => error instanceof Refused && /not a task of linux/.test(error.message));
  assert.throws(() => tokenAccount(db, 'mac', 'shop#2', 1), Refused);
  assert.throws(() => tokenAccount(db, 'mac', 'shop#1', 0), /epoch 0 of shop#1 is past/);
  ageLeases(db, 800, 60, 600);
  assert.throws(() => tokenAccount(db, 'mac', 'shop#1', 1), /the lease of shop#1 is lost/);
  moveLease(db, 'shop#1', 'linux', 900);
  assert.throws(() => tokenAccount(db, 'mac', 'shop#1', 1), /not a task of mac/);
  assert.throws(() => tokenAccount(db, 'linux', 'shop#1', 1), /epoch 1 of shop#1 is past/);
  const kept = JSON.stringify([db.prepare('SELECT * FROM worker_orders').all(), db.prepare('SELECT * FROM task_leases').all()]);
  assert.match(kept, /claude-perso/, 'the account id is kept, its token never is: the Core reads it from the secrets when asked');
});

test('a worker\'s permission request is decided here with this omac\'s rules, for the lease it holds at its epoch only (#1189)', async () => {
  const db = memory();
  liveLease(db);
  const facts = { guard: '', tracked: false, testsEdited: false, packageEdited: false, nocase: true, home: '/Users/me/.config/omac', homeReal: '/Users/me/.config/omac', tmp: '/Users/me/tmp', qa: false };
  const request = { task: 'shop#1', epoch: 1, event: 'PermissionRequest', tool: 'Bash', cwd: '/w/shop/1-fix', subject: 'make lint', facts, seconds: 35 };
  const allow = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';
  const decided: { args: string[]; seconds: number }[] = [];
  const vpsRules = async (args: string[], seconds: number) => {
    decided.push({ args, seconds });
    return { outcome: 'done' as const, result: { answer: args[3] === 'make lint' ? allow : '' }, error: '' };
  };
  assert.equal(await supervise(db, 'mac', request, vpsRules), allow, 'the answer of this omac\'s rules, given back as is');
  assert.deepEqual(decided[0], { args: ['PermissionRequest', 'Bash', '/w/shop/1-fix', 'make lint', JSON.stringify(facts)], seconds: 32 }, 'decided before the hook stops waiting');
  const smuggled = { ...request, subject: 'make deploy', facts: { ...facts, rules: 'allow\tBash\t*', allow: true } as typeof facts };
  assert.equal(await supervise(db, 'mac', smuggled, vpsRules), '', 'a rule of the worker is no fact: Claude Code asks');
  assert.doesNotMatch(decided[1].args[4], /rules|"allow"/, 'only the facts go to the decision, never a rule the worker sends');
  await assert.rejects(supervise(db, 'linux', request, vpsRules), (error) => error instanceof Refused && /not a task of linux/.test(error.message));
  await assert.rejects(supervise(db, 'mac', { ...request, epoch: 0 }, vpsRules), /epoch 0 of shop#1 is past/);
  await assert.rejects(supervise(db, 'mac', { ...request, task: 'shop#2' }, vpsRules), Refused);
  ageLeases(db, 800, 60, 600);
  await assert.rejects(supervise(db, 'mac', request, vpsRules), /the lease of shop#1 is lost/);
  moveLease(db, 'shop#1', 'linux', 900);
  await assert.rejects(supervise(db, 'mac', request, vpsRules), /not a task of mac/);
  await assert.rejects(supervise(db, 'linux', request, vpsRules), /epoch 1 of shop#1 is past/, 'the worker it moved to asks at its own epoch');
  assert.equal(decided.length, 2, 'nothing refused reaches the decision');
  heartbeat(db, 'linux', {}, 900);
  await assert.rejects(supervise(db, 'linux', { ...request, epoch: 2 }, async () => ({ outcome: 'failed', result: {}, error: 'the primitive outlasted its time and was stopped', timedOut: true })), /outlasted/, 'no decision is no answer: the hook never allows');
});

test('route: a task with a lease goes to its worker, one without runs here', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  process.env.OMAC_WORKERS = 'on';
  t.after(() => { delete process.env.OMAC_WORKERS; });
  const db = memory();
  liveLease(db);
  const answering = route(db, 'push-3', 'push', ['/w/shop/fix-1'], 150, 30_000, parsePrim);
  complete(db, 'push-3', 'mac', 1, 0, '{"ok":true,"result":{"branch":"fix-1"}}', 151);
  assert.deepEqual(await answering, { outcome: 'done', result: { branch: 'fix-1' }, error: '' });
  assert.equal(await route(db, 'push-4', 'push', ['/elsewhere'], 150, 30_000, parsePrim), null);
  assert.equal(await route(db, 'pr-merge-1', 'pr-merge', ['/w/shop/fix-1'], 150, 30_000, parsePrim), null);
});

test('route: the orders of one action each go to the worker once, replayed from their answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  process.env.OMAC_WORKERS = 'on';
  t.after(() => { delete process.env.OMAC_WORKERS; });
  const db = memory();
  liveLease(db);
  const send = (name: 'deliver-prepare' | 'push') => route(db, orderId('job-9', name, ['/w/shop/fix-1']), name, ['/w/shop/fix-1'], 150, 30_000, parsePrim);
  const preparing = send('deliver-prepare');
  complete(db, pending(db, 'mac')[0].id, 'mac', 1, 0, '{"ok":true,"result":{"prepared":true}}', 151);
  assert.deepEqual((await preparing)?.result, { prepared: true });
  const pushing = send('push');
  assert.deepEqual(pending(db, 'mac').map((sent) => sent.name), ['push'], 'the push of the same delivery is sent, not answered by its prepare');
  complete(db, pending(db, 'mac')[0].id, 'mac', 1, 0, '{"ok":true,"result":{"branch":"fix-1"}}', 152);
  assert.deepEqual((await pushing)?.result, { branch: 'fix-1' });
  assert.deepEqual((await send('push'))?.result, { branch: 'fix-1' });
  assert.equal(pending(db, 'mac').length, 0, 'a replayed job does not push twice');
});

test('route: a failed order retried in the same job goes to the worker again, a succeeded one replayed does not (#1208)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  process.env.OMAC_WORKERS = 'on';
  t.after(() => { delete process.env.OMAC_WORKERS; });
  const db = memory();
  liveLease(db);
  const send = () => route(db, orderId('job-7', 'push', ['/w/shop/fix-1']), 'push', ['/w/shop/fix-1'], 150, 30_000, parsePrim);
  const failing = send();
  complete(db, pending(db, 'mac')[0].id, 'mac', 1, 1, '{"ok":false,"error":"remote hung up"}', 151);
  assert.equal((await failing)?.outcome, 'failed');
  const retrying = send();
  assert.deepEqual(pending(db, 'mac').map((sent) => sent.id), ['job-7:push#2'], 'the retry is a new order');
  complete(db, 'job-7:push#2', 'mac', 1, 0, '{"ok":true,"result":{"branch":"fix-1"}}', 152);
  assert.deepEqual((await retrying)?.result, { branch: 'fix-1' });
  assert.deepEqual((await send())?.result, { branch: 'fix-1' });
  assert.equal(pending(db, 'mac').length, 0, 'the replayed job does not push again once it worked');
});

test('route: a worker that stops answering times out and a silent one fails what is not a start', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  process.env.OMAC_WORKERS = 'on';
  t.after(() => { delete process.env.OMAC_WORKERS; });
  const db = memory();
  liveLease(db);
  const waiting = route(db, 'push-5', 'push', ['/w/shop/fix-1'], 150, 30_000, parsePrim);
  t.mock.timers.tick(30_000);
  assert.equal((await waiting)?.timedOut, true);
  const offline = await route(db, 'push-6', 'push', ['/w/shop/fix-1'], 1000, 30_000, parsePrim);
  assert.equal(offline?.outcome, 'failed');
  assert.match(offline!.error, /offline/);
});

test('route: a start for a worker that is offline waits for its first heartbeat, on no other machine', async (t) => {
  process.env.OMAC_WORKERS = 'on';
  t.after(() => { delete process.env.OMAC_WORKERS; });
  const db = memory();
  openLease(db, 'shop#3', 'mac', 100);
  const answer = await route(db, 'start-3', 'task-start', ['shop#3'], 100, 30_000, parsePrim);
  assert.deepEqual(answer?.result, { held: 'worker-offline', worker: 'mac' });
  assert.equal(pending(db, 'mac').length, 1);
  heartbeat(db, 'mac', {}, 160);
  assert.deepEqual(pending(db, 'mac').map((sent) => sent.id), ['start-3']);
  assert.equal(pending(db, 'nuc').length, 0);
  complete(db, 'start-3', 'mac', 1, 0, started, 161);
  assert.equal(leaseOf(db, 'shop#3')?.state, 'live');
  assert.equal(leaseOf(db, 'shop#3')?.session, 'shop-1');
});

test('without OMAC_WORKERS nothing routes', async () => {
  const db = memory();
  liveLease(db);
  assert.equal(await route(db, 'push-7', 'push', ['/w/shop/fix-1'], 150, 1000, parsePrim), null);
});

test('a lost task moved to another worker: a new epoch, the old worker\'s batches and results refused, its agent stopped when it comes back', () => {
  const db = memory();
  liveLease(db);
  enqueue(db, 'push-8', leaseOf(db, 'shop#1')!, 'push', ['/w/shop/fix-1'], 150);
  assert.throws(() => moveLease(db, 'shop#1', 'nuc', 160), Refused);
  ageLeases(db, 800, 60, 600);
  assert.throws(() => moveLease(db, 'shop#1', 'mac', 800), Refused);
  const moved = moveLease(db, 'shop#1', 'nuc', 800);
  assert.deepEqual([moved.worker, moved.epoch, moved.state, moved.path, moved.session], ['nuc', 2, 'waiting', '', '']);
  assert.equal(complete(db, 'push-8', 'mac', 1, 0, '{}', 801), false);
  assert.equal(acceptBatch(db, 'mac', 'shop#1', 1, 5), 'stale');
  heartbeat(db, 'mac', {}, 900);
  assert.equal(leaseOf(db, 'shop#1')?.worker, 'nuc');
  const fence = pending(db, 'mac');
  assert.deepEqual(fence.map(({ name, args, epoch }) => [name, args, epoch]), [['agent-stop', ['shop-1'], 1]]);
  assert.equal(complete(db, fence[0].id, 'mac', 1, 0, '{"ok":true}', 901), true);
  assert.deepEqual(pending(db, 'mac'), []);
  assert.equal(complete(db, fence[0].id, 'mac', 1, 0, '{"ok":true}', 902), false);
  enqueue(db, 'resume-1', leaseOf(db, 'shop#1')!, 'task-start', ['shop#1'], 903);
  assert.ok(complete(db, 'resume-1', 'nuc', 2, 0, JSON.stringify({ ok: true, result: { path: '/n/shop/fix-1', session: 'shop-1' } }), 904));
  assert.deepEqual([leaseOf(db, 'shop#1')?.state, leaseFor(db, 'push', ['/n/shop/fix-1'])?.worker], ['live', 'nuc']);
});

test('a lost task moved here or abandoned routes nothing any more, and its old worker is fenced all the same', () => {
  const db = memory();
  liveLease(db);
  ageLeases(db, 800, 60, 600);
  const here = moveLease(db, 'shop#1', HERE, 800);
  assert.deepEqual([here.worker, here.epoch, here.state], [HERE, 2, 'moved']);
  assert.equal(leaseFor(db, 'task-start', ['shop#1']), null);
  assert.deepEqual(remoteTaskRows(db), []);
  assert.equal(pending(db, 'mac').length, 1);
  assert.throws(() => moveLease(db, 'shop#1', 'nuc', 801), Refused);
  assert.equal(openLease(db, 'shop#1', 'nuc', 802).epoch, 3);
  const other = memory();
  liveLease(other);
  ageLeases(other, 800, 60, 600);
  assert.deepEqual([moveLease(other, 'shop#1', null, 800).state, leaseFor(other, 'push', ['/w/shop/fix-1'])], ['abandoned', null]);
});

test('waiting for a lost worker: no move, and the task goes on by itself at its next heartbeat', () => {
  const db = memory();
  liveLease(db);
  assert.throws(() => waitLease(db, 'shop#1'), Refused);
  ageLeases(db, 800, 60, 600);
  assert.equal(waitLease(db, 'shop#1').state, 'waited');
  assert.deepEqual(ageLeases(db, 9000, 60, 600), []);
  assert.equal(heartbeat(db, 'mac', {}, 9001), true);
  assert.deepEqual([leaseOf(db, 'shop#1')?.state, leaseOf(db, 'shop#1')?.epoch], ['live', 1]);
});

test('a red CI of a task a worker runs goes back to its agent twice at most, once per failing head; a conflict once; never to an agent blocked or asking, nor a loop task', () => {
  const row = (fields: Record<string, string> = {}) => ({ path: '/m/shop/9-cart', root: '/w/shop', issue: '9', worker: 'mac', pr: '41', ci: 'fail', mergeable: 'mergeable', held: '-', agent_status: 'idle', asks: '-', pr_head: 'aaa', ...fields });
  const sent = new Map<string, string>();
  let fixes: Record<string, string>[] = [];
  const pass = (fields: Record<string, string> = {}, looped = new Set<string>()) => {
    const due = remoteFixes([row(fields)], fixes, looped, sent);
    if (due.fixes) fixes = due.fixes;
    return due.sends.map((send) => send.need);
  };
  assert.deepEqual(pass({ worker: '-' }), [], 'a task of this machine is watch_prs\'s');
  assert.deepEqual(pass({ agent_status: 'blocked' }), []);
  assert.deepEqual(pass({ asks: '2' }), []);
  assert.deepEqual(pass({ held: 'worker-silent' }), [], 'a lease that is not live gets nothing');
  assert.deepEqual(pass({ held: 'parked', mergeable: 'conflicting' }), [], 'a task set aside (paused) gets nothing');
  assert.deepEqual(pass({}, new Set(['/w/shop#9'])), [], 'the loop sends its own');
  assert.deepEqual([pass(), fixes], [['ci'], [{ key: '/w/shop#41', count: '1' }]]);
  assert.deepEqual(pass(), [], 'the same failing head is not sent twice');
  assert.deepEqual(pass({ pr_head: 'bbb' }), ['ci']);
  assert.deepEqual(pass({ pr_head: 'ccc' }), [], 'two sends per PR at most');
  assert.deepEqual([pass({ ci: 'pass', pr_head: 'ccc' }), fixes], [[], []], 'a green CI clears the count');
  assert.deepEqual(pass({ pr_head: 'ddd' }), ['ci']);
  assert.deepEqual(pass({ mergeable: 'conflicting', pr_head: 'ddd' }), ['conflicts']);
  assert.deepEqual(pass({ mergeable: 'conflicting', pr_head: 'ddd' }), [], 'a conflict is sent once');
  pass({ mergeable: 'mergeable', ci: 'pending' });
  assert.deepEqual(pass({ mergeable: 'conflicting', ci: 'pending' }), ['conflicts'], 'a new conflict once resolved is sent again');
  assert.equal(remoteFixes([row({ mergeable: 'conflicting', ci: 'pending' })], fixes, new Set(), sent).fixes, null, 'nothing written when nothing changed');
});

test('update: an order of no task the worker answers from its next poll, refused while one of its agents works', () => {
  const db = memory();
  assert.throws(() => askUpdate(db, 'mac', [], 100), Refused);
  liveLease(db);
  assert.throws(() => askUpdate(db, 'mac', ['shop #1'], 100), /an agent works on mac: shop #1/);
  const asked = askUpdate(db, 'mac', [], 100);
  assert.deepEqual([asked.name, asked.task, asked.epoch, asked.state], ['update', '', 0, 'pending']);
  assert.equal(askUpdate(db, 'mac', [], 101).id, asked.id);
  assert.deepEqual(pending(db, 'mac').map((sent) => sent.name), ['update']);
  assert.equal(complete(db, asked.id, 'other', 0, 0, '{}', 102), false);
  assert.ok(complete(db, asked.id, 'mac', 0, 0, JSON.stringify({ ok: true, result: { commit: 'abc', date: '2026-11-19T10:00:00Z' } }), 102));
  const listed = workerList(db, 102)[0].update;
  assert.deepEqual([listed?.state, listed?.code], ['done', 0]);
  assert.equal(leaseOf(db, 'shop#1')?.state, 'live');
  const targeted = askUpdate(db, 'mac', [], 103, 'f'.repeat(40));
  assert.notEqual(targeted.id, asked.id);
  assert.deepEqual(targeted.args, ['f'.repeat(40)], 'the worker is sent this server\'s commit to go to');
});

test('align: an order of no task the worker runs even while its agents work, not sent twice while it waits (#1813)', () => {
  const db = memory();
  assert.throws(() => askPoolAlign(db, 'mac', 100), Refused);
  liveLease(db);
  const asked = askPoolAlign(db, 'mac', 100);
  assert.deepEqual([asked.name, asked.task, asked.epoch, asked.args], ['pool-align', '', 0, []]);
  assert.equal(askPoolAlign(db, 'mac', 101).id, asked.id);
  assert.deepEqual(pending(db, 'mac').map((sent) => sent.name), ['pool-align']);
  assert.ok(complete(db, asked.id, 'mac', 0, 0, JSON.stringify({ ok: true, result: { state: 'ok' } }), 102));
  assert.equal(workerList(db, 102)[0].poolAlign?.state, 'done');
  assert.notEqual(askPoolAlign(db, 'mac', 103).id, asked.id, 'once answered, Align runs again');
});

test('update: one already answered to the same commit is given back while the worker restarts on it, or once it runs that commit', () => {
  const db = memory();
  const target = 'a'.repeat(40);
  heartbeat(db, 'mac', { omac: { commit: 'b'.repeat(40) } }, 100);
  const first = askUpdate(db, 'mac', [], 100, target);
  assert.ok(complete(db, first.id, 'mac', 0, 0, JSON.stringify({ ok: true, result: { commit: target } }), 102));
  assert.equal(askUpdate(db, 'mac', [], 115, target).id, first.id, 'a second click while the worker restarts sends nothing');
  assert.notEqual(askUpdate(db, 'mac', [], 115, 'c'.repeat(40)).id, first.id, 'another commit is a new order');
  const db2 = memory();
  heartbeat(db2, 'mac', { omac: { commit: 'b'.repeat(40) } }, 100);
  const asked = askUpdate(db2, 'mac', [], 100, target);
  complete(db2, asked.id, 'mac', 0, 0, '{}', 102);
  assert.notEqual(askUpdate(db2, 'mac', [], 102 + 3600, target).id, asked.id, 'a worker that never came back is sent it again');
  heartbeat(db2, 'mac', { omac: { commit: target } }, 4000);
  const last = askUpdate(db2, 'mac', [], 4001, target);
  complete(db2, last.id, 'mac', 0, 0, '{}', 4002);
  heartbeat(db2, 'mac', { omac: { commit: target } }, 4010);
  assert.equal(askUpdate(db2, 'mac', [], 4011, target).id, last.id, 'a worker back on the commit is not updated again');
  const failed = memory();
  heartbeat(failed, 'mac', { omac: { commit: 'b'.repeat(40) } }, 100);
  const tried = askUpdate(failed, 'mac', [], 100, target);
  complete(failed, tried.id, 'mac', 0, 1, '{}', 102);
  assert.notEqual(askUpdate(failed, 'mac', [], 103, target).id, tried.id, 'a failed update can be asked again');
});

test('a worker on another commit takes a task, one that says no version or a server that does not know its own is refused with the reason (#1999)', () => {
  const here = { commit: 'a'.repeat(40), date: '2026-11-20T10:00:00Z' };
  assert.equal(versionRefusal('mac', { omac: { commit: 'a'.repeat(40) } }, here), null);
  assert.equal(versionRefusal('mac', { omac: { commit: 'b'.repeat(40) } }, here), null, 'behind: its start waits or goes as startHeld says');
  assert.equal(versionRefusal('mac', {}, here), 'mac does not say its version of omac: Update it from the Machines view');
  assert.equal(versionRefusal('mac', null, here), 'mac does not say its version of omac: Update it from the Machines view');
  assert.match(versionRefusal('mac', { omac: { commit: 'a'.repeat(40) } }, {}) ?? '', /version of omac on this server is unknown/);
});

const TARGET = 'a'.repeat(40);
const OLD = { omac: { commit: 'b'.repeat(40) } };
const HERE_OMAC = { commit: TARGET };
const names = (orders: { name: string; task: string }[]) => orders.map((sent) => [sent.name, sent.task].filter(Boolean).join(' '));
const tasksAre = (db: DatabaseSync, rows: [string, string][], at: number) =>
  syncTable(db, 'tasks', rows.map(([issue, agent_status]) => ({ stage: 'working', path: `/m/shop/${issue}`, root: '/w/shop', project: 'shop', issue, worker: 'mac', agent_status })), at);
// A Start of issue NUMBER asked on mac: what route answers at once, or null while the worker runs it.
async function askStart(db: DatabaseSync, number: number, at: number) {
  openLease(db, `/w/shop#${number}`, 'mac', at);
  const answer = route(db, `start-${number}`, 'task-start', [`/w/shop#${number}`], at, 30_000, parsePrim, () => HERE_OMAC);
  return Promise.race([answer, new Promise<null>((resolve) => setImmediate(() => resolve(null)))]);
}
function workersOn(t: { mock: { timers: { enable: (options: { apis: 'setTimeout'[] }) => void } }; after: (end: () => void) => void }) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  process.env.OMAC_WORKERS = 'on';
  t.after(() => { delete process.env.OMAC_WORKERS; });
}
const HELD = { outcome: 'done', result: { held: 'worker-update', worker: 'mac' }, error: '' };

test('a start on a free worker behind this server waits for its update, sent at once, then goes (#1474)', async (t) => {
  workersOn(t);
  assert.deepEqual([behind(OLD, HERE_OMAC), behind({ omac: HERE_OMAC }, HERE_OMAC), behind({}, HERE_OMAC), behind(OLD, {})], [true, false, false, false], 'only a worker that says another commit is behind');
  const db = memory();
  heartbeat(db, 'mac', OLD, 100);
  assert.equal(updateForStarts(db, 'mac', 100, HERE_OMAC), null, 'no start waits: no update');
  assert.deepEqual(await askStart(db, 2, 100), HELD);
  assert.deepEqual([startsWaiting(db, 'mac'), sendOrders(db, 'mac', 100, HERE_OMAC), leaseOf(db, '/w/shop#2')?.state], [['/w/shop#2'], [], 'waiting']);

  const update = updateForStarts(db, 'mac', 102, HERE_OMAC)!;
  assert.deepEqual([update.name, update.args], ['update', [TARGET]]);
  assert.deepEqual(names(sendOrders(db, 'mac', 102, HERE_OMAC)), ['update'], 'never a start beside an update');
  assert.ok(complete(db, update.id, 'mac', 0, 0, '{}', 103));
  heartbeat(db, 'mac', OLD, 104);
  assert.equal(updateForStarts(db, 'mac', 104, HERE_OMAC), null, 'not sent again while the worker restarts on it');
  assert.deepEqual(sendOrders(db, 'mac', 104, HERE_OMAC), []);
  heartbeat(db, 'mac', { omac: HERE_OMAC }, 110);
  assert.equal(updateForStarts(db, 'mac', 110, HERE_OMAC), null);
  assert.deepEqual(names(sendOrders(db, 'mac', 110, HERE_OMAC)), ['task-start /w/shop#2']);
  assert.ok(complete(db, 'start-2', 'mac', 1, 0, started, 111));
  assert.equal(leaseOf(db, '/w/shop#2')?.state, 'live');
});

test('a start on a busy worker behind this server goes at once; the update follows once it is free, never while a task starts (#1999)', async (t) => {
  workersOn(t);
  const db = memory();
  heartbeat(db, 'mac', OLD, 100);
  tasksAre(db, [['1', 'working']], 100);
  assert.equal(await askStart(db, 2, 100), null, 'nothing holds it: the worker is making it');
  assert.equal(updateForStarts(db, 'mac', 100, HERE_OMAC), null);
  assert.deepEqual(names(sendOrders(db, 'mac', 100, HERE_OMAC)), ['task-start /w/shop#2']);

  const follow = (at: number) => followWantedUpdate(db, 'mac', busyOn(db, 'mac', at), at, 50, TARGET);
  tasksAre(db, [['1', 'done']], 105);
  assert.deepEqual(busyOn(db, 'mac', 105), ['shop #2'], 'the start it was given is not answered yet');
  assert.deepEqual([updateForStarts(db, 'mac', 105, HERE_OMAC), follow(105)], [null, null]);
  assert.throws(() => askUpdate(db, 'mac', busyOn(db, 'mac', 105), 105, TARGET), /an agent works on mac: shop #2/);
  assert.deepEqual(names(sendOrders(db, 'mac', 105, HERE_OMAC)), ['task-start /w/shop#2'], 'given again until answered');
  assert.equal(await askStart(db, 3, 106), null, 'another start does not wait either');
  assert.ok(complete(db, 'start-3', 'mac', 1, 1, '{"ok":false,"error":"no"}', 107));

  assert.ok(complete(db, 'start-2', 'mac', 1, 0, started, 110));
  assert.equal(follow(120), null, 'its agent has not taken its first turn');
  db.prepare("INSERT INTO worker_events (task, epoch, id, at, received, kind, type, source, data) VALUES ('/w/shop#2', 1, '1.1', 121, 121, 'fact', 'turn', 'hook', '{}')").run();
  tasksAre(db, [['2', 'working']], 121);
  assert.equal(follow(122), null);
  tasksAre(db, [['2', 'done']], 200);
  assert.deepEqual([follow(200)?.name, updateWantedOf(db)], ['update', 0], 'free: the update goes');
});

test('no start goes while an update runs, the user\'s own included; one that failed or changed nothing holds nothing (#1999)', async (t) => {
  workersOn(t);
  for (const [code, after, why] of [[1, 101, 'failed'], [0, 100 + 61, 'answered, the worker still on its old commit']] as const) {
    const db = memory();
    heartbeat(db, 'mac', OLD, 100);
    const update = askUpdate(db, 'mac', [], 100, TARGET);
    assert.deepEqual(await askStart(db, 3, 100), HELD);
    tasksAre(db, [['1', 'working']], 100);
    assert.deepEqual(names(sendOrders(db, 'mac', 100, HERE_OMAC)), ['update'], 'an agent that works does not let it through');
    tasksAre(db, [], 100);
    complete(db, update.id, 'mac', 0, code, '{}', 100);
    assert.equal(updateForStarts(db, 'mac', after, HERE_OMAC), null, `${why}: not sent again by itself`);
    assert.deepEqual(names(sendOrders(db, 'mac', after, HERE_OMAC)), ['task-start /w/shop#3'], why);
    assert.equal(updateWantedOf(db), 0, `${why}: nor later`);
  }
});

test('a worker of another protocol is refused a start with the reason, one that was connected included (#1999)', () => {
  const db = memory();
  heartbeat(db, 'mac', OLD, 100);
  assert.throws(() => heartbeat(db, 'mac', { protocol: PROTOCOL - 1, ...OLD }, 110), Refused);
  const why = `mac speaks protocol ${PROTOCOL - 1}, this server ${PROTOCOL}: omac update on the worker`;
  assert.deepEqual(launchChoices(workerList(db, 111), 111, HERE_OMAC).slice(1).map(({ state, why }) => [state, why]), [['stale', why]]);
  assert.equal(versionRefusal('mac', workerList(db, 111)[0].inventory, HERE_OMAC), why);
});

test('a heartbeat of another protocol is refused, its inventory kept for the Machines view, the worker not online', () => {
  const db = memory();
  assert.throws(() => heartbeat(db, 'old', { protocol: PROTOCOL - 1, omac: { commit: 'abc' } }, 100), Refused);
  const [old] = workerList(db, 100);
  assert.deepEqual([old.name, old.seenAt, old.online, old.inventory.omac?.commit], ['old', 0, false, 'abc']);
  assert.throws(() => askUpdate(db, 'old', [], 100), /never connected/);
});

test('a worktree-remove its worker did frees the task\'s lease', () => {
  const db = memory();
  liveLease(db);
  enqueue(db, 'rm-1', leaseOf(db, 'shop#1')!, 'worktree-remove', ['/w/shop/fix-1'], 110);
  assert.ok(complete(db, 'rm-1', 'mac', 1, 0, '{"ok":true,"result":{}}', 111));
  assert.deepEqual([leaseOf(db, 'shop#1')?.worker, leaseOf(db, 'shop#1')?.state], ['local', 'released']);
  assert.deepEqual(remoteTaskRows(db), []);
});

test('front-logs: the logs of a task a worker runs are read on that worker, and the read leaves no order behind', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  process.env.OMAC_WORKERS = 'on';
  t.after(() => { delete process.env.OMAC_WORKERS; });
  const db = memory();
  liveLease(db);
  const answering = route(db, 'logs-1', 'front-logs', ['/w/shop/fix-1'], 150, 30_000, parsePrim);
  assert.deepEqual(pending(db, 'mac').map((sent) => [sent.name, ...sent.args]), [['front-logs', '/w/shop/fix-1']]);
  complete(db, 'logs-1', 'mac', 1, 0, '{"ok":true,"result":{"text":"VITE ready on :18001"}}', 151);
  assert.deepEqual(await answering, { outcome: 'done', result: { text: 'VITE ready on :18001' }, error: '' });
  assert.equal(db.prepare("SELECT count(*) AS n FROM worker_orders WHERE name = 'front-logs'").get()?.n, 0);
  assert.equal(await route(db, 'logs-2', 'front-logs', ['/m/shop/9-here'], 150, 30_000, parsePrim), null);
});

test('the room of a machine: free or full with its reason when online, current and fresh, none otherwise (#1202)', () => {
  const here = { commit: 'a'.repeat(40) };
  const fresh = { sessions: 3, agents: 1, memoryMb: 20480, totalMb: 32094, full: false, ageSeconds: 5 };
  const worker = (seenAt: number, inventory: object) => ({ name: 'mac', seenAt, inventory: { protocol: PROTOCOL, omac: here, ...inventory } });
  assert.deepEqual(roomOfWorker(worker(1000, { load: fresh }), 1010, here, 2, 60), { machine: 'mac', state: 'free', why: '', availableMb: 20480, totalMb: 32094, agents: 2 });
  const full = roomOfWorker(worker(1000, { load: { ...fresh, memoryMb: 500, full: true, why: 'only 500 MB of memory available (margin 1024 MB)' } }), 1010, here, 0, 60);
  assert.deepEqual([full.state, full.why, full.availableMb], ['full', 'only 500 MB of memory available (margin 1024 MB)', 500]);
  const none = (room: { state: string; why: string }) => [room.state, room.why];
  assert.deepEqual(none(roomOfWorker(worker(1000, { load: fresh }), 1060, here, 0, 60)), ['none', 'mac is not online: last heard 60 s ago']);
  assert.deepEqual(none(roomOfWorker({ name: 'mac', seenAt: 0, inventory: {} }, 1010, here, 0, 60)), ['none', 'mac never connected']);
  assert.deepEqual(none(roomOfWorker({ name: 'mac', seenAt: 0, inventory: { protocol: 2 } }, 1010, here, 0, 60)), ['none', `mac speaks protocol 2, this server ${PROTOCOL}: omac update on the worker`]);
  assert.deepEqual(none(roomOfWorker(worker(1000, { omac: { commit: 'b'.repeat(40) }, load: fresh }), 1010, here, 0, 60)), ['free', ''], 'another commit of omac has room all the same (#1999)');
  assert.deepEqual(none(roomOfWorker(worker(1000, { omac: {}, load: fresh }), 1010, here, 0, 60)), ['none', 'mac does not say its version of omac: Update it from the Machines view']);
  assert.deepEqual(none(roomOfWorker(worker(1000, { load: { ...fresh, ageSeconds: undefined } }), 1010, here, 0, 60)), ['none', 'mac does not say its load: Update it from the Machines view']);
  assert.deepEqual(none(roomOfWorker(worker(1000, { load: { ...fresh, ageSeconds: LOAD_FRESH_SECONDS - 5 } }), 1010, here, 0, 60)), ['none', `the load of mac was read ${LOAD_FRESH_SECONDS + 5} s ago`]);
  assert.equal(roomOfWorker(worker(1000, { load: { ...fresh, ageSeconds: LOAD_FRESH_SECONDS - 15 } }), 1010, here, 0, 60).state, 'free');
  assert.deepEqual(roomHere({ memoryMb: 4000, totalMb: 8000, full: true }, 3), { machine: HERE, state: 'full', why: 'the machine is full', availableMb: 4000, totalMb: 8000, agents: 3 });
  assert.deepEqual(none(roomHere(null, 0)), ['none', 'the load of this server could not be read']);
});

test('the rooms of all machines: this server first, each worker with the tasks it holds or starts, from the leases', () => {
  const db = memory();
  const here = { commit: 'a'.repeat(40) };
  heartbeat(db, 'mac', { protocol: PROTOCOL, omac: here, load: { memoryMb: 9000, totalMb: 16384, full: false, ageSeconds: 0 } }, 100);
  openLease(db, 'shop#1', 'mac', 100);
  openLease(db, 'shop#2', 'mac', 100);
  assert.deepEqual(leasedAgents(db), new Map([['mac', 2]]));
  const rooms = machineRooms(db, 110, here, { load: { memoryMb: 30000, totalMb: 32094, full: false }, agents: 1 });
  assert.deepEqual(rooms.map((room) => [room.machine, room.state, room.agents, room.availableMb]), [[HERE, 'free', 1, 30000], ['mac', 'free', 2, 9000]]);
});

test('a worker\'s limit of agents (#1203): set from the Machines view, given with its room, 0 for none, refused out of bounds or for an unknown worker', () => {
  const db = memory();
  const here = { commit: 'a'.repeat(40) };
  heartbeat(db, 'mac', { protocol: PROTOCOL, omac: here, load: { memoryMb: 9000, totalMb: 16384, full: false, ageSeconds: 0 } }, 100);
  assert.equal(setWorkerLimit(db, 'mac', 3), 3);
  assert.deepEqual(workerLimits(db), new Map([['mac', 3]]));
  assert.deepEqual(machineRooms(db, 110, here, { load: null, agents: 0, limit: 4 }).map((room) => [room.machine, room.limit]), [[HERE, 4], ['mac', 3]]);
  assert.equal(setWorkerLimit(db, 'mac', 0), null);
  assert.deepEqual(workerLimits(db), new Map());
  assert.throws(() => setWorkerLimit(db, 'mac', 1000), Refused);
  assert.throws(() => setWorkerLimit(db, 'mac', -1), Refused);
  assert.throws(() => setWorkerLimit(db, 'pc', 2), /pc is not a paired worker/);
});

test('update all (#1292): every worker is sent this server\'s new commit once it restarted, none before, none to one already on it', () => {
  const db = memory();
  const before = 'b'.repeat(40);
  const target = 'a'.repeat(40);
  for (const name of ['linux', 'mac', 'pc']) heartbeat(db, name, { omac: { commit: name === 'pc' ? target : before } }, 100);
  assert.deepEqual(wantUpdateAll(db, 110), ['linux', 'mac', 'pc']);
  assert.deepEqual(workerList(db, 110).map((worker) => worker.updateWanted), [110, 110, 110]);
  assert.equal(followWantedUpdate(db, 'mac', [], 111, 105, before), null, 'the server that was asked has not restarted yet');
  assert.deepEqual(pending(db, 'mac'), []);
  for (const name of ['linux', 'mac']) {
    const sent = followWantedUpdate(db, name, [], 130, 120, target);
    assert.deepEqual([sent?.name, sent?.args], ['update', [target]]);
  }
  assert.equal(followWantedUpdate(db, 'pc', [], 130, 120, target), null, 'a worker already on the commit is sent nothing');
  assert.deepEqual(['linux', 'mac', 'pc'].map((name) => pending(db, name).length), [1, 1, 0]);
  assert.deepEqual(workerList(db, 130).map((worker) => worker.updateWanted), [0, 0, 0]);
  assert.equal(followWantedUpdate(db, 'mac', [], 131, 120, target), null, 'the wish is spent once sent');
});

test('update all (#1292): a worker where an agent works gets the order at the first poll after its last agent stopped', () => {
  const db = memory();
  liveLease(db);
  wantUpdateAll(db, 110);
  assert.equal(followWantedUpdate(db, 'mac', ['shop #1'], 130, 120, 'a'.repeat(40)), null);
  assert.equal(followWantedUpdate(db, 'mac', ['shop #1'], 160, 120, 'a'.repeat(40)), null);
  assert.deepEqual(pending(db, 'mac'), [], 'a task going on is never cut');
  assert.equal(followWantedUpdate(db, 'mac', [], 190, 120, 'a'.repeat(40))?.name, 'update');
  assert.equal(leaseOf(db, 'shop#1')?.state, 'live');
});

test('update all (#1292): a worker that was off gets the order at its next contact, before any task', () => {
  const db = memory();
  heartbeat(db, 'mac', { omac: { commit: 'b'.repeat(40) } }, 100);
  wantUpdateAll(db, 110);
  assert.deepEqual(pending(db, 'mac'), [], 'nothing is sent to a worker that does not poll');
  heartbeat(db, 'mac', { omac: { commit: 'b'.repeat(40) } }, 5000);
  followWantedUpdate(db, 'mac', [], 5000, 120, 'a'.repeat(40));
  openLease(db, 'shop#1', 'mac', 5001);
  enqueue(db, 'start-1', leaseOf(db, 'shop#1')!, 'task-start', ['shop#1'], 5001);
  assert.deepEqual(sendOrders(db, 'mac', 5001, { commit: 'a'.repeat(40) }).map((sent) => sent.name), ['update']);
});

test('the machine omac places a task on (#1204): this server while it has room, else the worker with the most free memory', () => {
  const room = (machine: string, fields: Partial<Room> = {}): Room => ({ machine, state: 'free', why: '', availableMb: 8000, totalMb: 16000, agents: 0, limit: null, ...fields });
  assert.deepEqual(pickMachine([room(HERE, { agents: 1, limit: 4, availableMb: 2048 }), room('mac', { availableMb: 30000 })]), { machine: HERE, why: 'this server: 2 GB free, 1/4 agents' });
  assert.equal(pickMachine([room(HERE, { state: 'none', availableMb: null }), room('mac')])?.machine, HERE);
  assert.deepEqual(pickMachine([room(HERE, { agents: 4, limit: 4 }), room('mac', { availableMb: 18432, agents: 1, limit: 4 }), room('pc', { availableMb: 9000 })]), { machine: 'mac', why: 'mac: 18 GB free, 1/4 agents' });
  assert.deepEqual(pickMachine([room(HERE, { state: 'full', why: 'short' }), room('mac', { agents: 2 }), room('pc', { agents: 1 })]), { machine: 'pc', why: 'pc: 7.8 GB free, 1 agent' });
  assert.equal(pickMachine([room(HERE, { state: 'full' }), room('mac', { agents: 1 }), room('ab', { agents: 1 })])?.machine, 'ab');
  const away = [room(HERE, { agents: 2, limit: 2 }), room('off', { state: 'none', why: 'off is not online' }), room('old', { state: 'none', why: 'old runs omac b' }), room('full', { state: 'full' }), room('busy', { agents: 3, limit: 3 })];
  assert.equal(pickMachine(away), null);
  assert.equal(pickMachine([...away, room('mac', { availableMb: null })])?.machine, 'mac');
});

test('the machine a message names with @ (#1746): the last known one, whole, this server as vps', () => {
  const names = ['ax-perso', 'mac', 'mac-mini'];
  const cases: [string, string | null][] = [
    ['Lance un agent sur @ax-perso et dis-moi', 'ax-perso'],
    ['sur @mac-mini.', 'mac-mini'],
    ['sur @mac, vite', 'mac'],
    ['@AX-Perso', 'ax-perso'],
    ['sur @acme-hub', 'vps'],
    ['sur @vps', 'vps'],
    ['@mac puis non, @ax-perso', 'ax-perso'],
    ['écris à user@mac', null],
    ['sur @macbook', null],
    ['@mac.local', null],
    ['@inconnu', null],
    ['rien', null],
  ];
  for (const [text, machine] of cases) assert.equal(mentionedMachine(text, names, 'acme-hub'), machine, text);
});

test('the daily purge removes an order answered more than 30 days ago, but those of a lease still going', () => {
  const db = memory();
  const day = 86400;
  const at = 100 * day;
  liveLease(db, at - 60 * day);
  const held = leaseOf(db, 'shop#1')!;
  db.prepare("INSERT INTO worker_orders (id, worker, task, name, args, epoch, at, state, code, out, done_at) VALUES (?, 'gone', 'shop#2', 'task-start', '[]', 1, ?, 'done', 0, '', ?)").run('old', at - 40 * day, at - 40 * day);
  db.prepare("INSERT INTO worker_orders (id, worker, task, name, args, epoch, at, state, code, out, done_at) VALUES (?, 'gone', 'shop#2', 'task-start', '[]', 1, ?, 'done', 0, '', ?)").run('recent', at - day, at - day);
  db.prepare("INSERT INTO worker_orders (id, worker, task, name, args, epoch, at, state) VALUES (?, 'gone', 'shop#2', 'task-start', '[]', 1, ?, 'pending')").run('waiting', at - 40 * day);
  assert.equal(pruneOrders(db, at), 1);
  assert.deepEqual((db.prepare('SELECT id FROM worker_orders ORDER BY id').all() as { id: string }[]).map((row) => row.id), ['recent', 'start-1', 'waiting']);
  db.prepare("UPDATE task_leases SET state = 'released', epoch = epoch + 1 WHERE task = ?").run(held.task);
  assert.equal(pruneOrders(db, at), 1, 'its lease released, the old order of the lease goes too');
});

test('the daily purge removes the folder of a worker no longer paired that holds no lease', async () => {
  const { pruneRemoteDirs } = await import('./relay.ts');
  const db = memory();
  const state = tempDir('omac-remote-');
  for (const name of ['retired', 'paired', 'leased']) fs.mkdirSync(path.join(state, 'remote', name, 'transcripts'), { recursive: true });
  openLease(db, 'shop#1', 'leased', 100);
  assert.deepEqual(pruneRemoteDirs(db, state, new Set(['paired'])), ['retired']);
  assert.deepEqual(fs.readdirSync(path.join(state, 'remote')).sort(), ['leased', 'paired']);
});

test('the machines a launch may name: this server, then each worker ready, offline, stale or never connected, with why (#1904)', () => {
  const here = { commit: 'abc1234def' };
  const worker = (name: string, seenAt: number, commit?: string) => ({ name, seenAt, inventory: commit ? { omac: { commit } } : {} });
  const cases: [string, ReturnType<typeof worker>[], string[]][] = [
    ['this server alone', [], ['local here ready']],
    ['this server and a Linux worker', [worker('omac-worker', 990, 'abc1234def')], ['local here ready', 'omac-worker ready']],
    ['a Mac worker online', [worker('mac-atelier', 995, 'abc1234def'), worker('omac-worker', 990, 'abc1234def')], ['local here ready', 'mac-atelier ready', 'omac-worker ready']],
    ['a worker offline', [worker('mac-atelier', 100, 'abc1234def')], ['local here ready', 'mac-atelier offline: mac-atelier is not online: last heard 900 s ago']],
    ['a worker not up to date', [worker('mac-atelier', 995, 'fff0000aaa')], ['local here ready', 'mac-atelier ready']],
    ['a worker that does not say its version', [worker('mac-atelier', 995)], ['local here ready', 'mac-atelier stale: mac-atelier does not say its version of omac: Update it from the Machines view']],
    ['a worker paired, never connected', [worker('mini', 0)], ['local here ready', 'mini never: mini never connected']],
  ];
  for (const [name, workers, expected] of cases) {
    const shown = launchChoices(workers, 1000, here, 60).map((one) => `${one.name}${one.here ? ' here' : ''} ${one.state}${one.why ? `: ${one.why}` : ''}`);
    assert.deepEqual(shown, expected, name);
  }
});

test('a start that waits for its worker is cancelled by the user: nothing starts, the task may start again; one made meanwhile has its agent stopped (#1964)', () => {
  const db = memory();
  heartbeat(db, 'mac', {}, 100);
  openLease(db, 'shop#1', 'mac', 100);
  enqueue(db, 'start-1', leaseOf(db, 'shop#1')!, 'task-start', ['shop#1'], 100);
  assert.deepEqual(pendingStarts(db), [{ task: 'shop#1', worker: 'mac', at: 100, title: '', sent: false }]);
  cancelStart(db, 'shop#1', 110);
  assert.deepEqual([pendingStarts(db), pending(db, 'mac'), startsWaiting(db, 'mac'), leaseOf(db, 'shop#1')?.state], [[], [], [], 'released']);
  assert.throws(() => cancelStart(db, 'shop#1', 111), Refused);

  assert.equal(complete(db, 'start-1', 'mac', 1, 0, started, 112), false);
  const [fence] = pending(db, 'mac');
  assert.deepEqual([fence.name, fence.args, fence.epoch], ['agent-stop', ['shop-1'], 1]);
  assert.ok(complete(db, fence.id, 'mac', 1, 0, '{"ok":true,"result":{}}', 113));
  assert.equal(openLease(db, 'shop#1', 'mac', 120).state, 'waiting');

  const live = memory();
  liveLease(live);
  assert.throws(() => cancelStart(live, 'shop#1', 200), Refused, 'a task that started is stopped or discarded, not cancelled');
});

test('a start that waits is cancelled once its issue is closed elsewhere, read after it was asked (#1964)', () => {
  const db = memory();
  const starts = () => pendingStarts(db).map((one) => one.task);
  const read = (at: number, ...open: number[]) => {
    db.prepare("INSERT OR REPLACE INTO repos (root, slug, label, repo, user, issues_at) VALUES ('shop', 'shop', 'shop', 'acme/shop', '', ?)").run(at);
    db.prepare('DELETE FROM issues').run();
    for (const number of open) db.prepare("INSERT INTO issues (root, number, title, assignees, labels, position, revision) VALUES ('shop', ?, 'Cart', '', '', 0, '')").run(number);
  };
  for (const task of ['shop#1', 'shop#2', 'shop#5', 'shop#free-x']) {
    openLease(db, task, 'mac', 100);
    enqueue(db, `start-${task}`, leaseOf(db, task)!, 'task-start', [task], 100);
  }
  db.prepare("INSERT INTO issue_groups (root, number, primary_number, position, action) VALUES ('shop', '5', '5', 0, 'a'), ('shop', '6', '5', 1, 'a')").run();
  read(90, 2, 6);
  assert.deepEqual(ageLeases(db, 105), [], 'the issues were read before the start');
  read(110, 2, 6);
  assert.deepEqual(ageLeases(db, 115).map((held) => [held.task, held.state]), [['shop#1', 'released']]);
  assert.deepEqual(starts(), ['shop#2', 'shop#5', 'shop#free-x'], 'an open issue, a batch with one left and a free session still start');
});
