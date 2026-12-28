import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { saveProject } from '@omac/base/projectSettings.ts';
import type { Row } from '@omac/base/state.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { answerProposal, closeOutdated, getProposal, propose, registerProposalKind, settleInterrupted } from '@omac/conversation/agentProposals.ts';
import type { EndingHands } from './endingProposal.ts';

const dir = tempDir('omac-endings-');
delete process.env.OMAC_HOME;
process.env.OMAC_SERVE_STATE = path.join(dir, 'state');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(dir, 'token');
process.env.OMAC_SERVE_BIN = '/bin/false';
const { endingLine, endingsPass, storedEnding, markFallback, FALLBACK_SECONDS } = await import('./endings.ts');
const { endingKind } = await import('./endingProposal.ts');

let database: DatabaseSync;
let stillThere = '';
const verbs: string[][] = [];
const hands: EndingHands = {
  db: () => database,
  verb: async (name, args) => {
    verbs.push([name, ...args]);
    return 'ok';
  },
  tasks: () => (stillThere ? [{ path: stillThere }] : []),
  tell: async () => undefined,
  template: async () => '{endings}',
  again: async (start) => {
    verbs.push([start.verb, ...start.args]);
    return 'Started';
  },
};
registerProposalKind('ending', endingKind(hands));

let ROOT = '';
const fresh = () => {
  const home = tempDir('omac-endings-project-');
  ROOT = path.join(home, 'shop');
  fs.mkdirSync(path.join(ROOT, '.git'), { recursive: true });
  database = openDatabase(':memory:');
  saveProject(database, { label: 'Shop', root: ROOT });
  verbs.length = 0;
  return database;
};
const companion = (): Row => ({ root: ROOT, path: ROOT, agent: 'shop-orch', stage: 'main', main: '1', orchestrator: '1' });
const task = (number: number, fields: Row = {}): Row => ({
  root: ROOT, path: `${ROOT}-wt/${number}`, issue: String(number), title: `Task ${number}`, agent: `a${number}`, agent_status: 'idle', stage: 'review',
  since: '1000', pr: '-', pr_url: '-', pr_head: '-', ci: '-', mergeable: '-', draft: '-', review: '-', report: '-', asks: '-', held: '-', attention: '-', attention_actor: '-', merged_at: '-', ...fields,
});
const READY: Row = { pr: '50', pr_head: 'aaa1111', mergeable: 'mergeable', ci: 'pass' };
const card = (db: DatabaseSync, path: string, fields: Record<string, string> = {}) => propose(db, {
  kind: 'ending', fields: { project: 'Shop', path, end: 'failed', verdict: 'Failure: the agent stopped on its quota', feedback: 'Finish the tests.', ...fields },
  why: 'The task stopped', root: ROOT, path: '', group: 'c@1',
}, 2000);

// #1852: every end of a task wakes the project's companion once and waits for its card.
for (const [name, fields, kind] of [
  ['delivered, its PR ready', READY, 'delivered'],
  ['blocked on a question', { agent_status: 'blocked', asks: 'Which Slack channel?' }, 'blocked'],
  ['failed, its agent gone without delivering', { agent: '-', stage: 'working' }, 'failed'],
  ['finished without a PR', { agent_status: 'done', report: 'done' }, 'finished'],
] as const) {
  test(`an end ${name}: the companion woken once, the end waiting for its card`, () => {
    const db = fresh();
    const tasks = [companion(), task(12, fields as Row), task(14, { agent_status: 'working', stage: 'working' })];
    const first = endingsPass(db, tasks, 1000);
    assert.deepEqual(first.wakes.map((one) => [one.path, one.kind]), [[`${ROOT}-wt/12`, kind]]);
    assert.equal(storedEnding(db, `${ROOT}-wt/12`)?.state, 'waiting');
    assert.equal(first.covers({ path: `${ROOT}-wt/12`, kind: 'pr' }), true);
    assert.deepEqual(endingsPass(db, tasks, 1100).wakes, []);
  });
}

test('a second end of the same task replaces its card instead of adding one, and wakes the companion once', () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  endingsPass(db, [companion(), task(12, { agent: '-', stage: 'working' })], 1000);
  const first = card(db, path12);
  assert.equal(getProposal(db, first)!.fields.key, storedEnding(db, path12)!.key);
  endingsPass(db, [companion(), task(12, { agent: '-', stage: 'working' })], 2100);
  assert.equal(storedEnding(db, path12)!.state, 'carded');
  const again = endingsPass(db, [companion(), task(12, READY)], 3000);
  assert.deepEqual(again.wakes.map((one) => one.kind), ['delivered']);
  closeOutdated(db, 3000);
  assert.deepEqual([getProposal(db, first)!.state, getProposal(db, first)!.result], ['replaced', 'the task came to another end']);
  const moved = endingsPass(db, [companion(), task(12, { ...READY, pr_head: 'bbb2222' })], 4000);
  assert.deepEqual(moved.wakes.map((one) => one.key.split('|').at(-1)), ['bbb2222']);
});

test('no wake for a task already decided, merged, or merged by its loop', async () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  endingsPass(db, [companion(), task(12, { agent: '-', stage: 'working' })], 1000);
  await answerProposal(db, card(db, path12), { decision: 'accept' }, 2100);
  assert.deepEqual(verbs, [['feedback', path12, 'Finish the tests.']]);
  endingsPass(db, [companion(), task(12, { agent: '-', stage: 'working' })], 2200);
  assert.equal(storedEnding(db, path12)!.state, 'decided');
  assert.deepEqual(endingsPass(db, [companion(), task(12, { agent: '-', stage: 'working' })], 2300).wakes, []);
  assert.deepEqual(endingsPass(db, [companion(), task(16, { ...READY, merged_at: '1700000000' })], 2400).wakes, []);
  const loop = [{ root: ROOT, number: '18', merge: 'auto', need: '-', stopped: '-' }];
  assert.deepEqual(endingsPass(db, [companion(), task(18, READY)], 2500, { loop }).wakes, []);
  assert.deepEqual(endingsPass(db, [companion(), task(18, READY)], 2600, { loop: [{ ...loop[0], merge: '0' }] }).wakes.map((one) => one.kind), ['delivered']);
});

test('an end left without a card gets omac\'s own card once its delay ran out; a card in time keeps it away', () => {
  const db = fresh();
  const tasks = [companion(), task(12, READY), task(14, { agent: '-', stage: 'working' })];
  endingsPass(db, tasks, 1000);
  card(db, `${ROOT}-wt/14`);
  const early = endingsPass(db, tasks, 1000 + FALLBACK_SECONDS - 1);
  assert.deepEqual([early.fallbacks, early.next], [[], 1000 + FALLBACK_SECONDS]);
  const late = endingsPass(db, tasks, 1000 + FALLBACK_SECONDS);
  assert.deepEqual(late.fallbacks.map((one) => one.path), [`${ROOT}-wt/12`]);
  assert.equal(storedEnding(db, `${ROOT}-wt/14`)!.state, 'carded');
  markFallback(db, `${ROOT}-wt/12`, 7);
  assert.deepEqual(endingsPass(db, tasks, 1000 + 2 * FALLBACK_SECONDS).fallbacks, []);
});

test('a red CI is an end at its second red, on a newer head; a delivery refused is a failure', () => {
  const db = fresh();
  const red = (head: string) => task(12, { pr: '50', pr_head: head, ci: 'fail', mergeable: 'mergeable' });
  assert.deepEqual(endingsPass(db, [companion(), red('aaa1111')], 1000).wakes, []);
  assert.equal(storedEnding(db, `${ROOT}-wt/12`)!.state, 'noted');
  assert.deepEqual(endingsPass(db, [companion(), red('aaa1111')], 1100).wakes, []);
  assert.deepEqual(endingsPass(db, [companion(), red('bbb2222')], 1200).wakes.map((one) => [one.kind, one.cause]), [['blocked', 'ci']]);
  const refused = endingsPass(db, [companion(), task(14, { report: 'dismissed' })], 1300, { undelivered: (path) => (path.endsWith('/14') ? 'Not delivered: the precheck failed' : '') });
  assert.deepEqual(refused.wakes.map((one) => [one.kind, one.reason]), [['failed', 'Not delivered: the precheck failed']]);
});

test('an ending card: its short fields checked, its action among relaunch, close and abandon', async () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  assert.throws(() => card(db, path12, { verdict: '' }), /ending needs verdict/);
  assert.throws(() => card(db, path12, { verdict: 'x'.repeat(200) }), /verdict: at most 160/);
  assert.throws(() => card(db, path12, { action: 'review' }), /omac's own card/);
  assert.throws(() => card(db, 'w/12'), /path: /);
  const id = card(db, path12, { end: 'finished' });
  assert.equal(getProposal(db, id)!.fields.action, 'close');
  await answerProposal(db, id, { decision: 'accept', fields: { action: 'abandon' } }, 2100);
  assert.deepEqual(verbs, [['discard', path12]]);
});

const job = (db: DatabaseSync, id: string, verb: string, worktree: string, state: string, started: number, finished: number | null) =>
  db.prepare("INSERT INTO jobs (id, position, kind, key, title, short, said, state, started, finished, verb, args) VALUES (?, 0, 'action', ?, '', '', '', ?, ?, ?, ?, ?)")
    .run(id, worktree, state, started, finished, verb, JSON.stringify([worktree]));
const readPrs = (db: DatabaseSync, at: number) => db.prepare("INSERT INTO sync_resources (resource, last_attempt, last_success) VALUES (?, ?, ?) ON CONFLICT (resource) DO UPDATE SET last_success = excluded.last_success").run(`repo:${ROOT}`, at, at);

// #1868, hub #34: the agent stops at 1000, omac delivers it, the PR is opened at 1025 and read at 1070.
test('no end finished while omac delivers the task, nor before it read the PRs again; truly finished, it is told', () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  const done = task(12, { agent_status: 'done', report: 'done' });
  readPrs(db, 900);
  const asked = endingsPass(db, [companion(), done], 1001, { deliveryAsked: (path) => path === path12 });
  assert.deepEqual(asked.wakes, []);
  job(db, 'd1', 'deliver', path12, 'running', 1002, null);
  assert.deepEqual(endingsPass(db, [companion(), done], 1003).wakes, []);
  db.prepare("UPDATE jobs SET state = 'done', finished = 1028 WHERE id = 'd1'").run();
  const unread = endingsPass(db, [companion(), done], 1029);
  assert.deepEqual([unread.wakes, unread.awaitsSync], [[], true]);
  readPrs(db, 1070);
  assert.deepEqual(endingsPass(db, [companion(), task(12, { ...READY, agent_status: 'done', report: 'done' })], 1071).wakes.map((one) => one.kind), ['delivered']);
  const nothing = fresh();
  const path14 = `${ROOT}-wt/14`;
  job(nothing, 'd2', 'deliver', path14, 'done', 1002, 1004);
  readPrs(nothing, 1010);
  assert.deepEqual(endingsPass(nothing, [companion(), task(14, { agent_status: 'done', report: 'done' })], 1011).wakes.map((one) => one.kind), ['finished']);
});

// #1972, #1862: no agent seen, no PR yet, while omac delivers: no end failed, and the event of its agent gone is not told either.
test('no end failed while omac delivers the task, nor before it read the PRs again; truly stopped, it is told', () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  const gone = task(12, { agent: '-', agent_status: '-', stage: 'working' });
  readPrs(db, 900);
  const asked = endingsPass(db, [companion(), gone], 1001, { deliveryAsked: (path) => path === path12 });
  assert.deepEqual([asked.wakes, asked.covers({ path: path12, kind: 'stopped' })], [[], true]);
  job(db, 'd1', 'deliver', path12, 'running', 1002, null);
  const running = endingsPass(db, [companion(), gone], 1003);
  assert.deepEqual([running.wakes, running.covers({ path: path12, kind: 'stopped' })], [[], true]);
  db.prepare("UPDATE jobs SET state = 'done', finished = 1028 WHERE id = 'd1'").run();
  const unread = endingsPass(db, [companion(), gone], 1029);
  assert.deepEqual([unread.wakes, unread.awaitsSync], [[], true]);
  readPrs(db, 1070);
  assert.deepEqual(endingsPass(db, [companion(), gone], 1071).wakes.map((one) => [one.kind, one.cause]), [['failed', 'stopped']]);
});

// #1872, #1870: delivered at 1002, PRs read at 1015, the task rows still those collected at 1010 (no PR yet): no end
// finished on them; the rows collected after the read judge it, with the PR or truly without one.
test('after a delivery, an end is judged on task rows collected after the PRs were read', () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  const done = task(12, { agent_status: 'done', report: 'done' });
  job(db, 'd1', 'deliver', path12, 'done', 990, 1002);
  readPrs(db, 1015);
  const stale = endingsPass(db, [companion(), done], 1016, { collected: 1010 });
  assert.deepEqual([stale.wakes, stale.awaitsSync], [[], true]);
  assert.deepEqual(endingsPass(db, [companion(), task(12, { ...READY, agent_status: 'done', report: 'done' })], 1031, { collected: 1030 }).wakes.map((one) => one.kind), ['delivered']);
  const nothing = fresh();
  job(nothing, 'd2', 'deliver', `${ROOT}-wt/14`, 'done', 990, 1002);
  readPrs(nothing, 1015);
  const none = task(14, { agent_status: 'done', report: 'done' });
  assert.deepEqual(endingsPass(nothing, [companion(), none], 1016, { collected: 1010 }).wakes, []);
  assert.deepEqual(endingsPass(nothing, [companion(), none], 1031, { collected: 1030 }).wakes.map((one) => one.kind), ['finished']);
});

// #1868, #36: the user's answer goes to the agent by a job; no end finished until the agent resumes after it.
test('no end finished between a message sent to the agent and its resuming', () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  job(db, 'f1', 'feedback', path12, 'running', 1001, null);
  assert.deepEqual(endingsPass(db, [companion(), task(12, { agent_status: 'done', report: 'done', since: '1000' })], 1002).wakes, []);
  db.prepare("UPDATE jobs SET state = 'done', finished = 1003 WHERE id = 'f1'").run();
  assert.deepEqual(endingsPass(db, [companion(), task(12, { agent_status: 'done', report: 'done', since: '1000' })], 1004).wakes, []);
  assert.deepEqual(endingsPass(db, [companion(), task(12, { agent_status: 'done', report: 'done', since: '1100' })], 1101).wakes.map((one) => one.kind), ['finished']);
});

// #1868, #36 and #37: the agent's state bounces under the same question.
test('the same question wakes the companion once; asked again after an answer, it wakes it again', () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  const asking = (since: string) => task(12, { agent_status: 'blocked', asks: 'Which demo token?', since });
  assert.equal(endingsPass(db, [companion(), asking('1000')], 1000).wakes.length, 1);
  assert.deepEqual(endingsPass(db, [companion(), task(12, { agent_status: 'working', since: '1010' })], 1010).wakes, []);
  assert.deepEqual(endingsPass(db, [companion(), asking('1020')], 1020).wakes, []);
  assert.equal(storedEnding(db, path12)!.state, 'waiting');
  job(db, 'f1', 'feedback', path12, 'done', 1030, 1031);
  assert.deepEqual(endingsPass(db, [companion(), asking('1020')], 1032).wakes, []);
  assert.deepEqual(endingsPass(db, [companion(), asking('1040')], 1040).wakes.map((one) => one.reason), ['Which demo token?']);
});

// #1868, card 529: omac withdrew the merge card; the companion learns it with the task's next wake.
test('a merge card omac withdrew is said with the next end of its task', () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  endingsPass(db, [companion(), task(12, READY)], 1000);
  db.prepare("INSERT INTO agent_proposals (root, path, kind, fields, why, created, state, by, result, answered) VALUES (?, '', 'merge', ?, 'x', 1100, 'replaced', 'omac', 'PR #50 got a new commit since the review', 1105)")
    .run(ROOT, JSON.stringify({ pr: '50', checkout: ROOT, head: 'aaa1111' }));
  const next = endingsPass(db, [companion(), task(12, { ...READY, pr_head: 'bbb2222' })], 1200);
  assert.match(endingLine(next.wakes[0]), /your merge card \d+ was withdrawn by omac \(PR #50 got a new commit since the review\)/);
  assert.equal(next.wakes[0].path, path12);
  const after = endingsPass(db, [companion(), task(12, { ...READY, pr_head: 'ccc3333' })], 1300);
  assert.equal(after.wakes[0].withdrawn, undefined);
});

// #1868, card 528: accepted once the PR came, the card relaunches nothing and says what changed.
test('an ending card accepted after its task came to another end runs nothing and says what changed', async () => {
  const db = fresh();
  const path12 = `${ROOT}-wt/12`;
  endingsPass(db, [companion(), task(12, { agent_status: 'done', report: 'done' })], 1000);
  const id = card(db, path12, { end: 'finished', action: 'relaunch' });
  endingsPass(db, [companion(), task(12, READY)], 1100);
  const answered = await answerProposal(db, id, { decision: 'accept' }, 1200);
  assert.deepEqual(verbs, []);
  assert.match(answered.result ?? '', /not done, the task came to another end: it is now delivered \(ready\)/);
});

test('a clean-up a stop of omac cut (#1988) is done once the task is gone, waited for a moment, then back with the user; a text to the agent is never sent twice', async () => {
  const db = fresh();
  const cut = (action: string) => {
    const id = card(db, `${ROOT}-wt/7`, { action, verdict: `Verdict: ${action}` });
    db.prepare("UPDATE agent_proposals SET state = 'accepted', answered = 2000, progress = '{\"began\":2000}' WHERE id = ?").run(id);
    return () => [getProposal(db, id)!.state, getProposal(db, id)!.undecided];
  };
  const closed = cut('close');
  stillThere = `${ROOT}-wt/7`;
  assert.equal(await settleInterrupted(db, 2060, async () => undefined), true);
  assert.deepEqual(closed(), ['accepted', false]);
  await settleInterrupted(db, 2200, async () => undefined);
  assert.deepEqual(closed(), ['failed', true]);
  stillThere = '';
  const [abandoned, relaunched] = [cut('abandon'), cut('relaunch')];
  await settleInterrupted(db, 2060, async () => undefined);
  assert.deepEqual([abandoned(), relaunched(), verbs], [['done', false], ['failed', true], []]);
});

// #2119: a start its worker could not make, answered once nobody waited: no worktree, its path is the task.
test('a start that failed on its worker is one end, told once, in the thread that launched it; the loop tells its own', async () => {
  const db = fresh();
  const { failedStart, failedStartRows, noteStart, startFailed, startLeft } = await import('./workerStarts.ts');
  const { taskLaunching, taskThreads } = await import('./taskPilots.ts');
  const { applyRows } = await import('@omac/base/store.ts');
  const start = { task: `${ROOT}#7`, action: 'a1', worker: 'mac', verb: 'start', args: [ROOT, '7', '-'], branch: '7-cart', fresh: true, title: 'Cart' };
  applyRows(db, 'tasks', [companion()], 1);
  taskLaunching(db, { root: ROOT, checkout: ROOT, number: '7', thread: 'thread-1' }, 1);
  noteStart(db, start, 1000);
  startLeft(db, start, false);
  startFailed(db, { ...start, askedAt: 1000, failedAt: null, reason: '' }, 'the server answered 502', 1100);
  assert.deepEqual(failedStartRows(db, [companion()], [{ root: ROOT, number: '7', step: 'working' }], 1100), [], 'the row of the loop says it');
  assert.deepEqual(failedStartRows(db, [companion(), task(7)], [], 1100), [], 'the task is there');
  const rows = [companion(), ...failedStartRows(db, [companion()], [], 1100)];
  const wakes = [1100, 1110, 1120].flatMap((at) => endingsPass(db, rows, at).wakes);
  assert.equal(wakes.length, 1);
  assert.equal(endingLine(wakes[0]), `- #7 “Cart”: failed, it did not start on mac: the server answered 502 — path ${ROOT}#7`);
  assert.equal(taskThreads(db, rows)(`${ROOT}#7`), 'thread-1');

  const id = card(db, `${ROOT}#7`, { feedback: '' });
  assert.deepEqual([getProposal(db, id)!.fields.cause, getProposal(db, id)!.fields.action], ['start', 'relaunch']);
  assert.equal((await answerProposal(db, id, { decision: 'accept' }, 1200)).state, 'done');
  assert.deepEqual(verbs, [['start', ROOT, '7', '-']], 'asked again as it was, never a message to an agent');
  const given = card(db, `${ROOT}#7`, { feedback: '', action: 'abandon' });
  assert.equal((await answerProposal(db, given, { decision: 'accept' }, 1300)).state, 'done');
  assert.deepEqual([failedStart(db, `${ROOT}#7`), verbs.length], [null, 1], 'dismissed: nothing to clean up');
});
