import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { kindOf } from '@omac/conversation/decisions.ts';
import { fieldsForAgent, fieldsForReport, laneAgent, laneReport, readSaid } from '@omac/agents/lane.ts';
import { replayTurn } from './observe.ts';
import { put } from '@omac/base/put.ts';
import { beginCollect, domainLines, tableRows, transitionsOf } from '@omac/base/store.ts';

const HEADER = 'stage\tpath\tagent\tpane\tagent_status\tasks\tsource\treport\theld\n';
const rows = (...lines: string[]) => HEADER + lines.map((line) => line + '\n').join('');
const setup = (agentFiles: Record<string, string>, tasks: string) => {
  const dir = tempDir('omac-lane-');
  fs.mkdirSync(path.join(dir, 'agents'));
  for (const [name, text] of Object.entries(agentFiles)) fs.writeFileSync(path.join(dir, 'agents', name), text);
  put(dir, 'tasks', tasks, 100);
  return dir;
};
const task = (dir: string, taskPath: string) => tableRows(openDatabase(path.join(dir, 'omac.db')), 'tasks').find((row) => row.path === taskPath)!;

test('a question the agent asks puts its task in front of you from its hook file alone, the other task untouched', () => {
  const dir = setup({ 'shop-1': 'blocked 150\n', 'shop-1.ask': 'question\tWhich coupon?\nchoice\t1\tA\t1\n' },
    rows('working\t/w/shop/1\tshop-1\tshop-1\tworking\t-\t-\t-\t-', 'review\t/w/shop/2\tshop-2\tshop-2\tidle\t-\t-\t-\t-'));
  assert.equal(laneAgent(dir, 'shop-1', 151), true);
  assert.deepEqual(['stage', 'agent_status', 'asks', 'source'].map((field) => task(dir, '/w/shop/1')[field]), ['toi', 'blocked', 'Which coupon?', 'screen']);
  assert.equal(task(dir, '/w/shop/2').stage, 'review');
  assert.match(domainLines(dir, 'tasks').join('\n'), /^toi\t\/w\/shop\/1\tshop-1\tshop-1\tblocked\tWhich coupon\?\tscreen/m);
  const changes = transitionsOf(openDatabase(path.join(dir, 'omac.db')), 'tasks', '/w/shop/1').map(({ field, after, reason }) => [field, after, reason]);
  assert.deepEqual(changes.slice(-3), [['agent_status', 'blocked', 'lane'], ['stage', 'toi', 'lane'], ['attention', 'question', 'lane']]);
});

test('an answer clears the question and the task works again; the same words twice change nothing', () => {
  const dir = setup({ 'shop-1': 'working 160\n' }, rows('toi\t/w/shop/1\tshop-1\tshop-1\tblocked\tWhich coupon?\tscreen\t-\t-'));
  assert.equal(laneAgent(dir, 'shop-1', 161), true);
  assert.deepEqual(['stage', 'agent_status', 'asks', 'source'].map((field) => task(dir, '/w/shop/1')[field]), ['working', 'working', '-', '-']);
  assert.equal(laneAgent(dir, 'shop-1', 162), false);
});

test('a report question puts the task in front of you; a held, parked or unknown task is left to the rebuild', () => {
  const dir = setup({}, rows('working\t/w/shop/1\tshop-1\tshop-1\tworking\t-\t-\t-\t-', 'parked\t/w/shop/2\tshop-2\tshop-2\tidle\t-\t-\t-\t-', 'working\t/w/shop/3\tshop-3\tshop-3\tworking\t-\t-\t-\tsetup'));
  assert.equal(laneReport(dir, '/w/shop/1', { status: 'blocked', question: 'Ship it?' }, 170), true);
  assert.deepEqual(['stage', 'asks', 'source', 'report'].map((field) => task(dir, '/w/shop/1')[field]), ['toi', 'Ship it?', 'report', 'blocked']);
  assert.equal(laneReport(dir, '/w/shop/2', { status: 'blocked', question: 'x' }), false);
  assert.equal(laneReport(dir, '/w/shop/3', { status: 'blocked', question: 'x' }), false);
  assert.equal(laneReport(dir, '/w/none', { status: 'blocked', question: 'x' }), false);
  assert.equal(laneReport(dir, '/w/shop/1', { status: 'done' }), false);
});

test('a rebuild that began before the lane wrote is refused, one that began after it is taken', () => {
  const dir = setup({ 'shop-1': 'blocked 150\n', 'shop-1.ask': 'question\tWhich?\n' }, rows('working\t/w/shop/1\tshop-1\tshop-1\tworking\t-\t-\t-\t-'));
  const database = openDatabase(path.join(dir, 'omac.db'));
  const older = beginCollect(database, 'tasks');
  laneAgent(dir, 'shop-1', 151);
  assert.equal(put(dir, 'tasks', rows('working\t/w/shop/1\tshop-1\tshop-1\tworking\t-\t-\t-\t-'), 152, 'watch', { seq: older }).stale, true);
  assert.equal(task(dir, '/w/shop/1').stage, 'toi');
  const newer = beginCollect(database, 'tasks');
  assert.equal(put(dir, 'tasks', rows('review\t/w/shop/1\tshop-1\tshop-1\tidle\t-\t-\t-\t-'), 153, 'watch', { seq: newer }).stale, false);
  assert.equal(task(dir, '/w/shop/1').stage, 'review');
});

test('the rules: a blocked agent without a question keeps what its row asked; one asked by its report stays asking while it works', () => {
  const base = { path: '/w/a', stage: 'working', held: '-', source: '-', asks: '-' };
  assert.deepEqual(fieldsForAgent({ ...base }, { status: 'blocked', question: '' }), { agent_status: 'blocked', source: 'screen', asks: '-', stage: 'toi', session: '-', turn: '-', attention: 'blocked', attention_actor: 'you', attention_ack: 'answer' });
  assert.deepEqual(fieldsForAgent({ ...base, source: 'report', asks: 'Ship it?', stage: 'toi' }, { status: 'working', question: '' }), { agent_status: 'working', stage: 'toi', session: '-', turn: '-', attention: 'report', attention_actor: 'you', attention_ack: 'answer' });
  assert.equal(fieldsForAgent({ ...base }, { status: 'idle', question: '' }), null);
  assert.equal(fieldsForReport({ ...base }, { status: 'blocked' }), null);
  assert.deepEqual(fieldsForReport({ ...base, source: 'report', asks: 'Not delivered: the hook failed', stage: 'toi' }, { status: 'dismissed' }), { source: '-', report: 'dismissed', asks: '-', attention: '-', attention_actor: '-', attention_ack: '-' });
  assert.equal(fieldsForReport({ ...base, source: 'screen', asks: 'Which one?', stage: 'toi' }, { status: 'dismissed' }), null);
  assert.equal(readSaid(tempDir('omac-lane-'), 'nobody'), null);
});

test('a status of an old session is not read; one of the announced session carries its session, turn and sequence', () => {
  const dir = tempDir('omac-lane-');
  fs.mkdirSync(path.join(dir, 'agents'));
  fs.writeFileSync(path.join(dir, 'agents', 'shop-1'), 'working 1700000000 sess-1 2 7 hook\n');
  assert.deepEqual(readSaid(dir, 'shop-1'), { status: 'working', question: '', wait: '', session: 'sess-1', turn: '2', seq: 7 });
  fs.writeFileSync(path.join(dir, 'agents', 'shop-1.session'), 'sess-2\n');
  assert.equal(readSaid(dir, 'shop-1'), null);
  fs.writeFileSync(path.join(dir, 'agents', 'shop-1'), 'working 1700000001\n');
  assert.deepEqual(readSaid(dir, 'shop-1'), { status: 'working', question: '', wait: '', session: '', turn: '', seq: 0 });
});

test('the kind a blocked agent waits on, or the question its report asks: lane.ts and the rebuild (observe.ts) say the same attention (#1357)', () => {
  const replay = (lines: string) => {
    const said = replayTurn(lines);
    return /^needs: you \((.*)\)$/m.exec(said)?.[1];
  };
  const base = { path: '/w/a', stage: 'working', held: '-', source: '-', asks: '-', agent_status: 'working' };
  for (const [wait, question, expected] of [['plan', '', 'plan'], ['permission', '', 'permission'], ['question', 'Which one?', 'question'], ['', 'Which one?', 'question'], ['', '', 'blocked']]) {
    assert.equal(fieldsForAgent(base, { status: 'blocked', question, wait })!.attention, expected, `lane, wait ${wait || 'unknown'}`);
    if (!question) assert.equal(replay(`agent: blocked\nturn: 100\nwait: ${wait}\n`), expected, `observe.ts, wait ${wait || 'unknown'}`);
  }
  assert.equal(fieldsForReport(base, { status: 'blocked', question: 'Ship it?' })!.attention, 'report');
  assert.equal(replay('agent: done\nturn: 100\nprompt: 90\nreport: {"at": 105, "status": "blocked", "question": "Ship it?"}\n'), 'report');
});

test('a report question asked while the agent is already blocked of unknown kind is report on both sides, and kindOf says report (#1359)', () => {
  const replay = (lines: string) => {
    const said = replayTurn(lines);
    return /^needs: you \((.*)\)$/m.exec(said)?.[1];
  };
  const blocked = { path: '/w/a', stage: 'toi', held: '-', source: 'screen', asks: 'Which one?', agent_status: 'blocked', attention: 'question', attention_actor: 'you', attention_ack: 'answer' };
  const fresh = { prompt: 90, turn: 100 };
  const fields = fieldsForReport(blocked, { status: 'blocked', question: 'Ship it?', at: 105 }, '', fresh)!;
  assert.equal(fields.attention, 'report');
  assert.equal(replay('agent: blocked\nturn: 100\nprompt: 90\nreport: {"at": 105, "status": "blocked", "question": "Ship it?"}\n'), 'report');
  assert.equal(kindOf({ ...blocked, ...fields }), 'report');
  assert.equal(fieldsForReport(blocked, { status: 'blocked', question: 'Ship it?', at: 105 }, 'plan', fresh)!.attention, undefined, 'a kind its hook wrote comes first');
  assert.equal(replay('agent: blocked\nturn: 100\nprompt: 90\nwait: plan\nreport: {"at": 105, "status": "blocked", "question": "Ship it?"}\n'), 'plan');
});

test('a report older than the agent\'s last prompt, its agent blocked of unknown kind, leaves the screen\'s attention on both sides (#1359)', () => {
  const replay = (lines: string) => {
    const said = replayTurn(lines);
    return /^needs: you \((.*)\)$/m.exec(said)?.[1];
  };
  const blocked = { path: '/w/a', stage: 'toi', held: '-', source: 'screen', asks: '-', agent_status: 'blocked', attention: 'blocked', attention_actor: 'you', attention_ack: 'answer' };
  const stale = fieldsForReport(blocked, { status: 'blocked', question: 'Ship it?', at: 80 }, '', { prompt: 90, turn: 200 })!;
  const statePath = replay('agent: blocked\nturn: 200\nprompt: 90\nreport: {"at": 80, "status": "blocked", "question": "Ship it?"}\n');
  assert.equal(statePath, 'blocked');
  assert.equal({ ...blocked, ...stale }.attention, statePath);
  const asking = { ...blocked, asks: 'Which total?', attention: 'question' };
  assert.equal({ ...asking, ...fieldsForReport(asking, { status: 'blocked', question: 'Ship it?', at: 80 }, '', { prompt: 90, turn: 200 })! }.attention, 'question', 'the screen\'s question is kept');
});

test('the kind is read from the hook\'s ask file, else from the stream bridge\'s, and patched as the attention (#1357)', () => {
  const dir = setup({ 'shop-1': 'blocked 150\n', 'shop-1.ask': 'wait\tplan\n', 'shop-2': 'blocked 150\n' }, rows('working\t/w/shop/1\tshop-1\tshop-1\tworking\t-\t-\t-\t-', 'working\t/w/shop/2\tshop-2\tshop-2\tworking\t-\t-\t-\t-'));
  fs.mkdirSync(path.join(dir, 'stream', 'shop-2'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'stream', 'shop-2', 'ask'), 'wait\tpermission\ncontext\tBash ls\nquestion\tDo you want to allow Bash?\n');
  assert.equal(readSaid(dir, 'shop-1')!.wait, 'plan');
  assert.equal(readSaid(dir, 'shop-2')!.wait, 'permission');
  assert.equal(laneAgent(dir, 'shop-1', 160), true);
  assert.equal(laneAgent(dir, 'shop-2', 160), true);
  assert.deepEqual(['/w/shop/1', '/w/shop/2'].map((one) => task(dir, one).attention), ['plan', 'permission']);
});
