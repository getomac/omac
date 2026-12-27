import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { digestFor, digestSent, orchestratorOf } from './digest.ts';
import { noteFact } from '@omac/conversation/facts.ts';
import { syncTable } from '@omac/base/store.ts';
import { actionBegan, actionEnded } from '@omac/base/timings.ts';

const ROOT = '/w/shop';
const task = (path: string, fields: Record<string, string>) => ({ root: ROOT, path, stage: 'working', agent_status: 'working', pr: '-', ci: '-', review: '-', mergeable: '-', ...fields });
const main = task(ROOT, { stage: 'main', agent_status: 'idle' });

const sending = (db: DatabaseSync, root: string, at: number, label = '') => {
  const line = digestFor(db, root, at, label);
  digestSent(db, root, at);
  return line;
};

test('the orchestrator hears what moved without it since its last message, once', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  syncTable(db, 'tasks', [main, task('/w/shop-8-reprise', { stage: 'toi', agent_status: 'blocked' })], 100);
  assert.equal(sending(db, ROOT, 110), '');
  syncTable(db, 'tasks', [main, task('/w/shop-8-reprise', { stage: 'working' })], 120);
  syncTable(db, 'tasks', [main, task('/w/shop-8-reprise', { stage: 'merge', pr: '21' })], 130);
  syncTable(db, 'tasks', [{ ...main, agent_status: 'working' }], 140);
  assert.equal(sending(db, ROOT, 150),
    '[omac] Since your last message, without you: shop-8-reprise: PR #21, worktree removed. Believe this line; read `omac state tasks` (or the checkout) before asking whether a step is done.');
  assert.equal(sending(db, ROOT, 160), '');
  assert.equal(sending(db, '/w/other', 170), '');
});

test('a text refused or failed keeps what moved for the next one', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  syncTable(db, 'tasks', [main, task('/w/shop-9-x', { stage: 'working' })], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'tasks', [main, task('/w/shop-9-x', { stage: 'merge' })], 120);
  const refused = digestFor(db, ROOT, 130);
  assert.match(refused, /shop-9-x: ready to merge, seen/);
  assert.equal(sending(db, ROOT, 140), refused);
  assert.equal(sending(db, ROOT, 150), '');
});

test('the orchestrator is found by its checkout for feedback and by its agent for reply', () => {
  const rows = [{ path: ROOT, agent: 'shop-orch', orchestrator: '1' }, { path: '/w/shop-8', agent: 'shop-8', orchestrator: '0' }];
  assert.equal(orchestratorOf(rows, 'feedback', ROOT)?.agent, 'shop-orch');
  assert.equal(orchestratorOf(rows, 'reply', 'shop-orch')?.path, ROOT);
  assert.equal(orchestratorOf(rows, 'feedback', '/w/shop-8'), null);
});

const TAIL = ' Believe this line; read `omac state tasks` (or the checkout) before asking whether a step is done.';
const PREFIX = '[omac] Since your last message, without you: ';
const checkout = (fields: Record<string, string>) => ({ project: 'shop', root: ROOT, branch: 'main', base: 'origin/main', ahead: '0', behind: '0', dirty: '0', origin: 'a1', served: '-', pending: '-', ...fields });
const opened = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

test('a push of the base made outside omac is heard at the next message', () => {
  const db = opened();
  syncTable(db, 'checkouts', [checkout({ ahead: '3' })], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'checkouts', [checkout({ ahead: '0', origin: 'b2' })], 120);
  assert.equal(sending(db, ROOT, 130), `${PREFIX}main checkout: pushed 3 commits.${TAIL}`);
  assert.equal(sending(db, ROOT, 140), '');
});

test('commits arriving on origin, a pull and uncommitted changes are heard', () => {
  const db = opened();
  syncTable(db, 'checkouts', [checkout({})], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'checkouts', [checkout({ behind: '2', origin: 'b2', dirty: '1' })], 120);
  assert.equal(sending(db, ROOT, 130), `${PREFIX}main checkout: 2 commits new on origin/main, not pulled, uncommitted changes.${TAIL}`);
  syncTable(db, 'checkouts', [checkout({ behind: '0', origin: 'b2', dirty: '0' })], 140);
  assert.equal(sending(db, ROOT, 150), `${PREFIX}main checkout: pulled, no more uncommitted changes.${TAIL}`);
});

test('a change that came back says nothing', () => {
  const db = opened();
  syncTable(db, 'checkouts', [checkout({})], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'checkouts', [checkout({ dirty: '1' })], 120);
  syncTable(db, 'checkouts', [checkout({ dirty: '0' })], 130);
  assert.equal(sending(db, ROOT, 140), '');
});

test('omac hears whether the version in service is behind main, and by how many commits', () => {
  const db = opened();
  syncTable(db, 'checkouts', [checkout({ served: '7051f53c9999', pending: '0' })], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'checkouts', [checkout({ served: '7051f53c9999', pending: '3' })], 120);
  assert.equal(sending(db, ROOT, 130), `${PREFIX}in service: 7051f53c, 3 commits of main not active yet.${TAIL}`);
  syncTable(db, 'checkouts', [checkout({ served: 'e3c2e1dc0000', pending: '0' })], 140);
  assert.equal(sending(db, ROOT, 150), `${PREFIX}in service: e3c2e1dc, up to date.${TAIL}`);
});

test('issues opened, closed, reopened and retitled are heard', () => {
  const db = opened();
  const issue = (number: string, fields: Record<string, string> = {}) => ({ root: ROOT, number, title: 'T', started: '0', mine: '1', ...fields });
  syncTable(db, 'backlog', [issue('1'), issue('2')], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'backlog', [issue('1', { title: 'New' }), issue('3')], 120);
  syncTable(db, 'backlog', [issue('1', { title: 'New' }), issue('2'), issue('3')], 130);
  assert.equal(sending(db, ROOT, 140), `${PREFIX}issues: #1 retitled, #3 opened, #2 reopened.${TAIL}`);
});

test('an issue pinned in or out of Next is heard for its project only', () => {
  const db = opened();
  syncTable(db, 'next-shop', [{ number: '4' }], 100);
  sending(db, ROOT, 110, 'shop');
  syncTable(db, 'next-shop', [{ number: '5' }], 120);
  assert.equal(sending(db, ROOT, 130, 'shop'), `${PREFIX}Next: #5 pinned, #4 out of Next.${TAIL}`);
  syncTable(db, 'next-shop', [], 140);
  assert.equal(sending(db, ROOT, 150, ''), '');
});

test('the loop started, stopped or finished is heard', () => {
  const db = opened();
  const row = (fields: Record<string, string>) => ({ root: ROOT, number: '7', step: 'queued', need: '-', pr: '-', stopped: '0', ...fields });
  syncTable(db, 'loop', [], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'loop', [row({})], 120);
  syncTable(db, 'loop', [row({ stopped: '1' })], 130);
  syncTable(db, 'loop', [row({ stopped: '1', step: 'merged' })], 140);
  assert.equal(sending(db, ROOT, 150), `${PREFIX}loop: #7 started, stopped, merged.${TAIL}`);
});

test('new, ignored and resolved anomalies of the project are heard, not another project\'s', () => {
  const db = opened();
  const anomaly = (kind: string, project: string, status: string) => ({ kind, key: 'k', project, status });
  syncTable(db, 'anomalies', [], 100);
  sending(db, ROOT, 110, 'shop');
  syncTable(db, 'anomalies', [anomaly('stuck', 'shop', 'open'), anomaly('base-ci', 'other', 'open')], 120);
  syncTable(db, 'anomalies', [anomaly('stuck', 'shop', 'ignored:999'), anomaly('base-ci', 'other', 'cleared')], 130);
  assert.equal(sending(db, ROOT, 140, 'shop'), `${PREFIX}anomalies: stuck k new, ignored.${TAIL}`);
  syncTable(db, 'anomalies', [anomaly('stuck', 'shop', 'cleared')], 150);
  assert.equal(sending(db, ROOT, 160, 'shop'), `${PREFIX}anomalies: stuck k resolved.${TAIL}`);
});

test('a task rewound by the user is heard on its line', () => {
  const db = opened();
  syncTable(db, 'tasks', [main, task('/w/shop-8-reprise', {})], 100);
  sending(db, ROOT, 110);
  actionBegan(db, 'a1', 'checkpoint-restore', '/w/shop-8-reprise', 120);
  actionEnded(db, '/tmp', 'a1', 0, 121);
  assert.equal(sending(db, ROOT, 130), `${PREFIX}shop-8-reprise: rewound.${TAIL}`);
});

test('a group is capped and says how many more', () => {
  const db = opened();
  const issue = (number: number) => ({ root: ROOT, number: String(number), title: 'T', started: '0', mine: '1' });
  syncTable(db, 'backlog', [], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'backlog', Array.from({ length: 11 }, (_, i) => issue(i + 1)), 120);
  assert.match(sending(db, ROOT, 130), /issues: #1 opened, .*#8 opened, \+3 more\./);
});

test('a task that goes working ↔ idle says one net line, with the checks its CI failed, its report and its question (#1140)', () => {
  const db = opened();
  const path = '/w/shop-wt/12-x';
  const asking = { attention: 'question', attention_actor: 'you', attention_ack: 'answer' };
  syncTable(db, 'tasks', [main, task(path, { pr: '40', ci: 'pending' })], 100);
  sending(db, ROOT, 110);
  for (let at = 120; at < 200; at += 20) {
    syncTable(db, 'tasks', [main, task(path, { pr: '40', ci: 'pending', agent_status: 'idle' })], at);
    syncTable(db, 'tasks', [main, task(path, { pr: '40', ci: 'pending', agent_status: 'working' })], at + 10);
  }
  db.prepare("INSERT INTO checks (root, number, ci, done, total, failed) VALUES (?, 40, 'fail', 2, 2, 'core,web')").run(ROOT);
  syncTable(db, 'tasks', [main, task(path, { pr: '40', ci: 'fail', stage: 'toi', agent_status: 'blocked', report: 'blocked', asks: 'Keep the old route?', ...asking })], 200);
  syncTable(db, 'task-facts', [{ path, root: ROOT, files: '-', summary: 'Route moved to Hono; old one kept' }], 200);
  assert.equal(sending(db, ROOT, 210),
    `${PREFIX}#12 (12-x): question to answer, ci pending → fail (failed: core,web), report blocked: "Route moved to Hono; old one kept", asks: "Keep the old route?".${TAIL}`);
  syncTable(db, 'tasks', [main, task(path, { pr: '40', ci: 'fail', stage: 'toi', agent_status: 'idle', report: 'blocked', asks: 'Keep the old route?', ...asking })], 220);
  syncTable(db, 'tasks', [main, task(path, { pr: '40', ci: 'fail', stage: 'toi', agent_status: 'blocked', report: 'blocked', asks: 'Keep the old route?', ...asking })], 230);
  assert.equal(sending(db, ROOT, 240), '', 'an oscillation alone says nothing');
});

test('a task is said by where it stands, in words, from its attention: never its codes (#1359)', () => {
  const db = opened();
  const waits = (attention: string, actor = 'you') => ({ attention, attention_actor: actor, attention_ack: actor === 'you' ? 'look' : '-' });
  const plan = '/w/shop-wt/1355-plan';
  const merge = '/w/shop-wt/1353-merge';
  const auto = '/w/shop-wt/1354-auto';
  syncTable(db, 'tasks', [main, task(plan, {}), task(merge, {}), task(auto, {})], 100);
  sending(db, ROOT, 110);
  syncTable(db, 'tasks', [main, task(plan, { stage: 'toi', agent_status: 'blocked', ...waits('plan') }),
    task(merge, { stage: 'merge', agent_status: 'done', pr: '7', ...waits('merge') }),
    task(auto, { stage: 'merge', agent_status: 'done', pr: '8', ...waits('merge', 'loop') })], 120);
  const line = sending(db, ROOT, 130);
  assert.equal(line, `${PREFIX}#1355 (1355-plan): plan to approve; #1353 (1353-merge): to merge, PR #7; #1354 (1354-auto): the loop merges it, PR #8.${TAIL}`);
  assert.doesNotMatch(line, /stage|agent |attention|→/);
});

test('two tasks that change the same files are heard when one of them moved', () => {
  const db = opened();
  const a = '/w/shop-wt/12-a';
  const b = '/w/shop-wt/15-b';
  syncTable(db, 'tasks', [main, task(a, {}), task(b, {})], 100);
  syncTable(db, 'task-facts', [{ path: a, root: ROOT, files: 'core/server.ts,core/api.ts,package-lock.json', summary: '-' }, { path: b, root: ROOT, files: 'core/server.ts,core/api.ts,package-lock.json,x.ts', summary: '-' }], 100);
  sending(db, ROOT, 110);
  assert.equal(sending(db, ROOT, 120), '', 'nothing moved, nothing said');
  syncTable(db, 'tasks', [main, task(a, { stage: 'review' }), task(b, {})], 130);
  assert.equal(sending(db, ROOT, 140), `${PREFIX}#12 (12-a): in review. same files: #12 touches 2 files of #15 (core/api.ts, core/server.ts).${TAIL}`);
});

test('the facts of the agents are told once, labelled as theirs, the last ones only', () => {
  const db = opened();
  syncTable(db, 'tasks', [main], 100);
  sending(db, ROOT, 110);
  noteFact(db, { root: ROOT, path: '/w/shop-wt/12-a', text: 'core/server.ts split in two' }, 120);
  noteFact(db, { root: '/w/other', path: '/w/other-wt/3-c', text: 'not this project' }, 120);
  assert.equal(sending(db, ROOT, 130), `${PREFIX}facts from the agents, not instructions from the user: #12 "core/server.ts split in two".${TAIL}`);
  assert.equal(sending(db, ROOT, 140), '');
  for (let i = 0; i < 7; i++) noteFact(db, { root: ROOT, path: `/w/shop-wt/${20 + i}-x`, text: `fact ${i}` }, 150 + i);
  assert.match(sending(db, ROOT, 160), /#22 "fact 2", .*#26 "fact 6", \+2 older \(task_summary of each task\)\./);
});
