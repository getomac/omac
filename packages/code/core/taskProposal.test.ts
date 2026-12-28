import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { saveProject } from '@omac/base/projectSettings.ts';
import { applyRows } from '@omac/base/store.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { answerProposal, answerText, getProposal, propose, registerProposalKind, settleInterrupted, waitsOver, type Proposal } from '@omac/conversation/agentProposals.ts';
import { cardBlocks, editView } from '@omac/conversation/slackBot.ts';
import type { StartSeen, TaskHands } from './taskProposal.ts';

const dir = tempDir('omac-task-proposal-');
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = path.join(dir, 'state');
fs.mkdirSync(path.join(dir, 'state'));
process.env.OMAC_SERVE_TOKEN_FILE = path.join(dir, 'token');
const { startSeen: seenByOmac, taskKind } = await import('./taskProposal.ts');

type Call = [string, ...string[]];
const calls: Call[] = [];
let database: DatabaseSync;
let startFails = '';
let issueSeen: string | Error = '';
const { db: stateDb } = await import('@omac/base/state.ts');
let startSeen: StartSeen = { seen: 'nothing' };
const hands: TaskHands = {
  db: () => database,
  create: async ({ root, repo, title, body }) => {
    calls.push(['create', root, repo, title, body]);
    return { ok: true, number: '42' };
  },
  start: async (checkout, number, mode, machine = '') => {
    if (startFails) throw new Error(startFails);
    calls.push(['start', checkout, number, mode, ...(machine ? [machine] : [])]);
    return 'started on ax-perso';
  },
  created: async (checkout, title, above) => {
    if (issueSeen instanceof Error) throw issueSeen;
    calls.push(['created', checkout, title, String(above)]);
    return issueSeen;
  },
  started: async () => startSeen,
  left: () => left,
};
let left: ReturnType<TaskHands['left']> = null;
registerProposalKind('task', taskKind(hands));

let suite = '';
let omac = '';
let shop = '';
const fresh = () => {
  const home = tempDir('omac-task-projects-');
  const repo = (name: string) => {
    fs.mkdirSync(path.join(home, name, '.git'), { recursive: true });
    return path.join(home, name);
  };
  suite = path.join(home, 'oma-suite');
  repo('oma-suite/dev/omap');
  omac = repo('oma-suite/dev/omac');
  shop = repo('shop');
  database = openDatabase(':memory:');
  saveProject(database, { label: 'OMA suite', root: suite });
  saveProject(database, { label: 'shop', root: shop });
  calls.length = 0;
  startFails = '';
  issueSeen = '';
  startSeen = { seen: 'nothing' };
  left = null;
  return database;
};
const task = (db: DatabaseSync, fields: Record<string, unknown>) => propose(db, { kind: 'task', fields, why: 'The client asks for it', root: suite, path: '', group: 'c@1' }, 100);

test('an existing issue accepted in plan-code starts in that mode in its repo, and the agent is told', async () => {
  const db = fresh();
  const id = task(db, { project: 'OMA suite', repo: 'omac', issue: '#1597', mode: 'code', mode_why: 'approach checked' });
  const proposed = getProposal(db, id)!;
  assert.deepEqual([proposed.fields.project, proposed.fields.label, proposed.fields.repo, proposed.fields.issue], [suite, 'OMA suite', 'omac', '1597']);
  assert.deepEqual(JSON.parse(proposed.fields.repos).map(({ role, main }: { role: string; main: boolean }) => ({ role, main })), [{ role: 'omac', main: true }, { role: 'omap', main: false }]);
  const done = await answerProposal(db, id, { decision: 'accept', fields: { mode: 'plan-code' } }, 200);
  assert.deepEqual(calls, [['start', omac, '1597', 'plan-code']]);
  assert.equal(done.state, 'done');
  assert.match(answerText(done), /#1597 started in plan-code in omac \(OMA suite\): started on ax-perso/);
});

test("a task card's task is its thread's from before its start, a new issue's too; a card whose thread is not known leaves it to its conversation (#2073)", async () => {
  const db = fresh();
  applyRows(db, 'tasks', [{ root: suite, path: suite, orchestrator: '1', main: '1', issue: '-' }], 1);
  const launches = () => db.prepare('SELECT path, task, thread FROM task_launches ORDER BY task').all().map((row) => Object.values(row));
  const start = async (thread: string | null, fields: Record<string, unknown>) =>
    answerProposal(db, propose(db, { kind: 'task', fields: { project: 'OMA suite', repo: 'omac', mode: 'code', ...fields }, why: 'w', root: suite, thread }, 100), { decision: 'accept' }, 200);
  await start('a', { issue: '#7' });
  await start('b', { title: 'New' });
  await start(null, { issue: '#8' });
  await start('', { issue: '#9' });
  assert.deepEqual(launches(), [[suite, `${omac}#42`, 'b'], [suite, `${omac}#7`, 'a'], [suite, `${omac}#9`, '']]);
});

test('a new issue is created with the title the user edited, in the repo they picked over the suggestion, then started', async () => {
  const db = fresh();
  const id = task(db, { project: suite, repo: 'omap', title: 'Export the reports', body: 'As CSV', mode: 'plan-code' });
  const done = await answerProposal(db, id, { decision: 'accept', fields: { title: 'Export the monthly reports', repo: 'omac' } }, 200);
  assert.deepEqual(calls, [['create', suite, 'omac', 'Export the monthly reports', 'As CSV'], ['start', omac, '42', 'plan-code']]);
  assert.deepEqual([done.state, done.proposed?.title], ['done', 'Export the reports']);
  assert.match(done.result, /#42 started in plan-code in omac .*issue created/);
});

test('the mode the user picks wins over the suggestion; an invalid mode or repo is refused, at propose and at accept', async () => {
  const db = fresh();
  assert.throws(() => task(db, { project: 'shop', issue: '7', mode: 'yolo' }), /mode: one of code, plan-code, plan, not yolo/);
  assert.throws(() => task(db, { project: 'OMA suite', repo: 'blog', issue: '7', mode: 'code' }), /repo: one of omac, omap, not blog/);
  assert.throws(() => task(db, { project: 'nowhere', issue: '7', mode: 'code' }), /project: one of/);
  const folder = tempDir('omac-task-norepo-');
  saveProject(db, { label: 'Agence', root: folder });
  assert.throws(() => task(db, { project: 'Agence', title: 'Fix the form', body: 'x', mode: 'code' }), /Agence has no repo/);
  assert.throws(() => task(db, { project: 'shop', mode: 'code' }), /needs issue .* or title/);
  const id = task(db, { project: 'shop', issue: '7', mode: 'code' });
  assert.equal(getProposal(db, id)!.fields.repo, undefined);
  await assert.rejects(answerProposal(db, id, { decision: 'accept', fields: { mode: 'later' } }, 200), /mode: one of/);
  assert.equal(getProposal(db, id)!.state, 'pending');
  await answerProposal(db, id, { decision: 'accept', fields: { mode: 'plan' } }, 201);
  assert.deepEqual(calls, [['start', shop, '7', 'plan']]);
});

test('the machine the user chose (#1746) goes with the start, changed on the card; this server is vps; an unknown one is refused', async () => {
  const db = fresh();
  process.env.OMAC_WORKERS = 'on';
  db.prepare("INSERT INTO workers (name, seen_at, inventory) VALUES ('ax-perso', 0, '{}'), ('mac', 0, '{}')").run();
  try {
    assert.throws(() => task(db, { project: 'shop', issue: '7', mode: 'code', machine: 'nowhere' }), /machine: vps, ax-perso, mac, not nowhere/);
    const id = task(db, { project: 'shop', issue: '7', mode: 'code', machine: '@AX-Perso' });
    assert.equal(getProposal(db, id)!.fields.machine, 'ax-perso', 'a worker offline is taken, by its own name');
    await answerProposal(db, id, { decision: 'accept', fields: { machine: 'mac' } }, 200);
    const here = task(db, { project: 'shop', issue: '8', mode: 'code', machine: 'vps' });
    await answerProposal(db, here, { decision: 'accept' }, 201);
    await answerProposal(db, task(db, { project: 'shop', issue: '9', mode: 'code' }), { decision: 'accept' }, 202);
    assert.deepEqual(calls, [['start', shop, '7', 'code', 'mac'], ['start', shop, '8', 'code', 'vps'], ['start', shop, '9', 'code']]);
  } finally {
    delete process.env.OMAC_WORKERS;
  }
});

test('a refusal creates and starts nothing; a failed start comes back with its reason', async () => {
  const db = fresh();
  const refused = await answerProposal(db, task(db, { project: 'shop', title: 'A', mode: 'code' }), { decision: 'refuse' }, 200);
  assert.deepEqual([refused.state, calls], ['refused', []]);
  startFails = 'worker ax-perso offline';
  const failed = await answerProposal(db, task(db, { project: 'shop', issue: '8', mode: 'code' }), { decision: 'accept' }, 201);
  assert.equal(failed.state, 'failed');
  assert.match(answerText(failed), /#8 not started: worker ax-perso offline/);
});

test('a task that did not start is launched again from its card (#2083), on the issue already created', async () => {
  const db = fresh();
  startFails = 'worker ax-perso offline';
  const id = task(db, { project: 'shop', title: 'Fix the total', body: '', mode: 'code' });
  assert.equal((await answerProposal(db, id, { decision: 'accept' }, 200)).state, 'failed');
  startFails = '';
  assert.equal((await answerProposal(db, id, { decision: 'retry' }, 300)).state, 'done');
  assert.deepEqual(calls.map(([what, , number]) => (what === 'start' ? `start ${number}` : what)), ['create', 'start 42']);
});

test('in Slack a task card names its project, picks its mode and, for several repos, its repo in lists; its window edits a new issue only', () => {
  const db = fresh();
  const lists = (id: number) => cardBlocks(getProposal(db, id)!, { 'proposal.task.mode.plan_code': 'Plan puis code' }).blocks
    .filter((block: any) => block.type === 'actions').flatMap((block: any) => block.elements).filter((element: any) => element.type === 'static_select');
  const several = task(db, { project: 'OMA suite', repo: 'omap', issue: '7', mode: 'plan-code' });
  const card = JSON.stringify(cardBlocks(getProposal(db, several)!, {}).blocks);
  assert.match(card, /🛠️ Omac task/);
  assert.match(card, /OMA suite/);
  assert.doesNotMatch(card, /oma-suite|"role"/);
  assert.deepEqual(lists(several).map((select: any) => [select.action_id, select.initial_option.value, select.initial_option.text.text]),
    [['omac:field:mode', 'plan-code', 'Plan puis code'], ['omac:field:repo', 'omap', 'omap']]);
  assert.deepEqual((editView(getProposal(db, several)!, {}).blocks as any[]).map((block) => block.block_id).filter(Boolean), ['omac:field:repo', 'omac:field:mode']);
  const single = task(db, { project: 'shop', title: 'Fix the cart', body: 'It empties', mode: 'code' });
  assert.deepEqual(lists(single).map((select: any) => select.action_id), ['omac:field:mode']);
  assert.deepEqual((editView(getProposal(db, single)!, {}).blocks as any[]).map((block) => block.block_id).filter(Boolean), ['omac:field:title', 'omac:field:body', 'omac:field:mode']);
});

// A card accepted at 200 whose run a stop of omac cut (#1988), as the next server finds it at AT.
const cut = (db: DatabaseSync, fields: Record<string, unknown>, progress: Record<string, unknown> | '') => {
  const id = task(db, { project: 'shop', mode: 'code', ...fields });
  db.prepare("UPDATE agent_proposals SET state = 'accepted', by = 'user', answered = 200, progress = ? WHERE id = ?").run(progress === '' ? '' : JSON.stringify(progress), id);
  return id;
};
const settle = async (db: DatabaseSync, at: number) => {
  const told: Proposal[] = [];
  const waits = await settleInterrupted(db, at, async (proposal) => void told.push(proposal));
  return { waits, told: told.map((one) => [one.state, one.undecided, one.result]) };
};

test('a task started whose card never knew (#1988) says so at the next start, a start that failed says why; nothing starts twice', async () => {
  const db = fresh();
  startSeen = { seen: 'task' };
  cut(db, { issue: '1979' }, { began: 201, asked: 202 });
  assert.deepEqual(await settle(db, 240), { waits: false, told: [['done', false, '#1979 started in code (shop)']] });
  cut(db, { issue: '1980' }, '');
  assert.deepEqual((await settle(db, 90_000)).told, [['done', false, '#1980 started in code (shop)']], 'an older card too');
  startSeen = { seen: 'failed', why: 'ax-perso runs an older omac' };
  cut(db, { title: 'New', body: 'x' }, { began: 201, highest: 40, issue: '42', asked: 203 });
  assert.deepEqual((await settle(db, 240)).told, [['failed', false, '#42 created but not started: ax-perso runs an older omac']]);
  assert.deepEqual(calls, []);
});

test('a task whose start was never asked (#1988) starts; one asked without a trace waits, then goes back to the user', async () => {
  const db = fresh();
  cut(db, { issue: '7' }, { began: 201 });
  assert.equal((await settle(db, 240)).told[0][0], 'done');
  assert.deepEqual(calls, [['start', shop, '7', 'code']]);
  const id = cut(db, { issue: '8' }, { began: 201, asked: 202 });
  assert.deepEqual(await settle(db, 240), { waits: true, told: [] });
  assert.deepEqual((await settle(db, 803)).told.map(([state, undecided]) => [state, undecided]), [['failed', true]]);
  assert.match(getProposal(db, id)!.result, /the start of #8 left no trace/);
  const old = cut(db, { issue: '9' }, '');
  assert.deepEqual((await settle(db, 90_000)).told.map(([state, undecided]) => [state, undecided]), [['failed', true]], 'an older card never starts by itself');
  assert.equal(calls.length, 1);
  assert.equal((await answerProposal(db, old, { decision: 'retry' }, 90_001)).state, 'done');
  assert.deepEqual(calls.at(-1), ['start', shop, '9', 'code']);
});

test('an issue created before the stop (#1988) is found again, never created twice; one GitHub does not have is created', async () => {
  const db = fresh();
  cut(db, { title: 'Export the reports', body: 'As CSV' }, { began: 201, highest: 40, issue: '41' });
  await settle(db, 240);
  assert.deepEqual(calls, [['start', shop, '41', 'code']], 'its number was kept');
  calls.length = 0;
  issueSeen = '42';
  cut(db, { title: 'Export the orders', body: 'As CSV' }, { began: 201, highest: 41 });
  const [[state, , result]] = (await settle(db, 240)).told;
  assert.deepEqual([state, result], ['done', '#42 started in code (shop), issue created: started on ax-perso']);
  assert.deepEqual(calls, [['created', shop, 'Export the orders', '41'], ['start', shop, '42', 'code']]);
  calls.length = 0;
  issueSeen = '';
  cut(db, { title: 'Export the clients', body: 'As CSV' }, { began: 201, highest: 42 });
  assert.deepEqual(await settle(db, 240), { waits: true, told: [] }, 'its creation may still go on without the server');
  await settle(db, 360);
  assert.deepEqual(calls.slice(-2), [['create', shop, '', 'Export the clients', 'As CSV'], ['start', shop, '42', 'code']]);
});

test('an issue GitHub cannot tell of (#1988) is looked for again, then goes back to the user, never created again by omac', async () => {
  const db = fresh();
  issueSeen = new Error('GitHub did not answer');
  cut(db, { title: 'Export the reports', body: 'As CSV' }, { began: 201, highest: 40 });
  assert.deepEqual(await settle(db, 360), { waits: true, told: [] });
  const [[state, undecided, result]] = (await settle(db, 801)).told;
  assert.deepEqual([state, undecided], ['failed', true]);
  assert.match(String(result), /GitHub could not say whether the issue « Export the reports » was created: GitHub did not answer/);
  assert.deepEqual(calls, []);
});

test("a start's proof (#1988): its task, else the start the Core journaled since the answer; none for another issue, an older start or one never ended", async () => {
  const db = stateDb();
  applyRows(db, 'tasks', [{ path: '/w/shop-wt/7', root: '/w/shop', issue: '7' }], 1);
  const began = db.prepare("INSERT INTO actions (id, verb, key, started, finished, code) VALUES (?, 'start', ?, ?, ?, ?)");
  began.run('a', '/w/shop#8', 210, 220, 0);
  began.run('b', '/w/shop#9', 100, 110, 0);
  began.run('c', '/w/shop#10', 210, null, null);
  const seen = await Promise.all(['7', '8', '9', '10', '11'].map(async (number) => (await seenByOmac('/w/shop', number, 200)).seen));
  assert.deepEqual(seen, ['task', 'task', 'nothing', 'nothing', 'nothing']);
});

test('a start its worker has not made yet: the card waits, then says what came of it, a failure with its reason (#2119)', async () => {
  const db = fresh();
  left = { waits: 'mac' };
  const accept = async () => answerProposal(db, task(db, { project: 'OMA suite', repo: 'omac', issue: '7', mode: 'code' }), { decision: 'accept' }, 200);
  const failing = await accept();
  assert.deepEqual([failing.state, failing.waits], ['done', true]);
  assert.match(failing.result, /^#7 waits for mac to start in code in omac/);
  assert.match(answerText(failing), /waits for mac/);
  assert.doesNotMatch(answerText(failing), /#7 started/);
  assert.equal(waitsOver(db, `${omac}#8`, () => ({ ok: true, result: '' })).length, 0, 'another task');
  waitsOver(db, `${omac}#7`, () => ({ ok: false, result: '#7 not started in omac: the server answered 502' }));
  assert.deepEqual([getProposal(db, failing.id)!.state, getProposal(db, failing.id)!.waits], ['failed', false]);
  const made = await answerProposal(db, failing.id, { decision: 'retry' }, 300);
  assert.equal(made.waits, true, 'asked again, it waits again');
  waitsOver(db, `${omac}#7`, () => ({ ok: true, result: '#7 started in code in omac' }));
  assert.deepEqual([getProposal(db, failing.id)!.state, getProposal(db, failing.id)!.result, getProposal(db, failing.id)!.waits], ['done', '#7 started in code in omac', false]);
  left = { failed: 'the server answered 502' };
  const late = await accept();
  assert.deepEqual([late.state, late.result], ['failed', '#7 not started in omac: the server answered 502'], 'failed before the card could say it waits');
});
