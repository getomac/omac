import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { applyTransition, batchState, briefFacts, batchPoints, cockpitBatches, cockpitBatchesStamp, itemRefusal, lastHead, nextItem, transition, waitingFor, type BatchEvent, type Item } from './batches.ts';
import { DatabaseSync } from 'node:sqlite';
import { migrate, openDatabase } from '@omac/base/db.ts';
import { companionSaid, decisionsPass, readPoints, registerPointSource, relayDecision, sourcePoints, type Readers, type Row } from '@omac/conversation/decisions.ts';
import { addToBatch, attachGroup, groupOf, reserveGroup } from './issueGroups.ts';
import { tableRows, domainText } from '@omac/base/store.ts';

const root = '/project';
const item = (number: string, state: string, after = '', position = Number(number) - 1): Item =>
  ({ number, position, state, after, base: '', head: '', summary: '', question: '', answer: '', at: 0 });
const states = (items: Item[]) => items.map((row) => `${row.number}:${row.state}`).join(' ');

test('each line of the transition table of docs/BATCH.md § 1 moves an item as it says, and only from where it says', () => {
  const question = { text: 'Which API?', options: ['A', 'B'], by: 'agent' };
  const lines: [string, BatchEvent, string, Partial<Item>][] = [
    ['todo', { kind: 'begin', base: 'abc' }, 'doing', { base: 'abc' }],
    ['doing', { kind: 'done', head: 'def', summary: 'Did it' }, 'done', { head: 'def', summary: 'Did it' }],
    ['doing', { kind: 'blocked', question }, 'blocked', { question: JSON.stringify(question) }],
    ['doing', { kind: 'blocked', question: { text: 'Refused twice', options: ['Retry', 'Skip'], by: 'omac' } }, 'blocked', {}],
    ['doing', { kind: 'stop' }, 'todo', {}],
    ['blocked', { kind: 'resume', base: 'abc' }, 'doing', { base: 'abc' }],
    ['blocked', { kind: 'answer', answer: 'B' }, 'todo', { answer: 'B', question: '' }],
    ['blocked', { kind: 'retry' }, 'todo', { question: '' }],
    ['skipped', { kind: 'retry' }, 'todo', {}],
    ['todo', { kind: 'skip' }, 'skipped', {}],
    ['blocked', { kind: 'skip' }, 'skipped', {}],
    ['todo', { kind: 'move', position: 0 }, 'todo', {}],
  ];
  for (const [from, event, to, fields] of lines) {
    const items = [{ ...item('1', from), question: from === 'blocked' ? '{"text":"?"}' : '' }, item('2', 'todo')];
    const after = transition(items, '1', event, 42).find((row) => row.number === '1')!;
    assert.equal(after.state, to, `${from} ${event.kind}`);
    assert.equal(after.at, 42);
    for (const [key, value] of Object.entries(fields)) assert.equal(after[key as keyof Item], value, `${from} ${event.kind} ${key}`);
    assert.equal(items[0].state, from, 'the items given are left as they were');
  }
  const kinds: BatchEvent[] = [{ kind: 'begin', base: '' }, { kind: 'resume', base: '' }, { kind: 'done', head: '', summary: '' }, { kind: 'blocked', question }, { kind: 'stop' },
    { kind: 'answer', answer: '' }, { kind: 'retry' }, { kind: 'skip' }, { kind: 'move', position: 0 }];
  const allowed = new Set(lines.map(([from, event]) => `${from} ${event.kind}`));
  for (const from of ['todo', 'doing', 'done', 'blocked', 'skipped']) {
    for (const event of kinds) {
      if (allowed.has(`${from} ${event.kind}`)) continue;
      assert.throws(() => transition([item('1', from), item('2', 'todo')], '1', event, 1), /cannot/, `${from} ${event.kind} refused`);
    }
  }
  assert.throws(() => transition([item('1', 'doing'), item('2', 'todo')], '2', { kind: 'begin', base: '' }, 1), /already doing/);
  assert.throws(() => transition([item('1', 'doing'), item('2', 'blocked')], '2', { kind: 'resume', base: '' }, 1), /already doing/);
  assert.throws(() => transition([item('1', 'todo')], '9', { kind: 'skip' }, 1), /not in the batch/);
  assert.throws(() => transition([item('1', 'doing')], '1', { kind: 'blocked', question: { text: '' } }, 1));
});

test('only todo items move, among the todo slots, the others keeping their position', () => {
  const items = [item('1', 'done'), item('2', 'todo'), item('3', 'blocked'), item('4', 'todo'), item('5', 'todo')];
  const moved = transition(items, '5', { kind: 'move', position: 0 }, 1);
  assert.equal(states(moved), '1:done 5:todo 3:blocked 2:todo 4:todo');
  assert.deepEqual(moved.map((row) => row.position), [0, 1, 2, 3, 4]);
  assert.equal(states(transition(items, '2', { kind: 'move', position: 9 }, 1)), '1:done 4:todo 3:blocked 5:todo 2:todo');
});

test('nextItem takes the first todo by position whose after are all done', () => {
  assert.equal(nextItem([item('1', 'done'), item('2', 'todo'), item('3', 'todo')])?.number, '2');
  assert.equal(nextItem([item('1', 'todo', '', 2), item('2', 'todo', '', 0)])?.number, '2');
  assert.equal(nextItem([item('1', 'doing'), item('2', 'todo', '1'), item('3', 'todo')])?.number, '3');
  assert.equal(nextItem([item('1', 'done'), item('2', 'todo', '1')])?.number, '2');
  const held = [item('1', 'blocked'), item('2', 'todo', '1'), item('3', 'skipped'), item('4', 'todo', '3')];
  assert.equal(nextItem(held), undefined, 'a blocked or skipped dependency holds its item');
  assert.deepEqual(waitingFor(held, held[1]), ['1']);
  assert.equal(nextItem([item('1', 'todo', '99')])?.number, '1', 'a number outside the batch holds nothing back');
  assert.throws(() => transition(held, '2', { kind: 'begin', base: '' }, 1), /waits for #1/);
});

test('itemRefusal: what the user may do to an item of the verb batch-item (#1252), and the head the next item starts from', () => {
  const items = [item('1', 'done'), item('2', 'blocked'), item('3', 'doing'), item('4', 'todo')];
  assert.equal(itemRefusal(items, '4', 'pause'), 'op: one of add, answer, move, retry, ship-blocked, skip, stop');
  assert.equal(itemRefusal(items, '9', 'skip'), '#9 is not in the batch');
  assert.equal(itemRefusal(items, '3', 'move', '0'), '#3 is doing: cannot move');
  assert.equal(itemRefusal(items, '4', 'move', 'up'), 'move: the rank among the items to do');
  assert.equal(itemRefusal(items, '4', 'move', '0'), null);
  assert.equal(itemRefusal(items, '2', 'answer', ' '), 'answer: empty');
  assert.equal(itemRefusal(items, '2', 'answer', 'v2'), null);
  assert.equal(itemRefusal(items, '1', 'skip'), '#1 is done: cannot skip');
  assert.equal(itemRefusal(items, '4', 'retry'), '#4 is todo: cannot retry', 'an item is doing: retry takes nothing up');
  assert.equal(itemRefusal([item('1', 'todo')], '1', 'retry'), null, 'a stopped batch is taken up again');
  assert.equal(itemRefusal(items, '4', 'stop'), '#4 is todo: cannot stop');
  assert.equal(itemRefusal(items, '1', 'add', '4'), '#4 is already in the batch');
  assert.equal(itemRefusal(items, '1', 'add', '7'), null);
  assert.equal(itemRefusal(items, '1', 'ship-blocked'), 'an item of the batch is in progress: stop it first');
  assert.equal(itemRefusal([item('1', 'done'), item('2', 'todo')], '1', 'ship-blocked'), 'no item of the batch is blocked');
  assert.equal(lastHead([{ ...item('1', 'done'), head: 'a', at: 5 }, { ...item('2', 'done'), head: 'b', at: 9 }, item('3', 'todo')]), 'b');
  assert.equal(lastHead([item('1', 'todo')]), '');
});

test('batchState: running, waiting, ready, shipped', () => {
  assert.equal(batchState([item('1', 'doing'), item('2', 'blocked')]), 'running');
  assert.equal(batchState([item('1', 'done'), item('2', 'todo')]), 'running');
  assert.equal(batchState([item('1', 'blocked'), item('2', 'todo', '1')]), 'waiting');
  assert.equal(batchState([item('1', 'blocked'), item('2', 'done')]), 'waiting');
  assert.equal(batchState([item('1', 'skipped'), item('2', 'todo', '1')]), 'waiting');
  assert.equal(batchState([item('1', 'done'), item('2', 'skipped')]), 'ready');
  assert.equal(batchState([item('1', 'done'), item('2', 'skipped')], { pr: '-' }), 'ready');
  assert.equal(batchState([item('1', 'done'), item('2', 'done')], { pr: '31' }), 'shipped');
});

test('the transitions are written to issue_groups and projected as the domain batches, an added issue last and todo', () => {
  const dir = tempDir('omac-batch-');
  const db = openDatabase(path.join(dir, 'omac.db'));
  const backlog = ['12', '13', '14', '15'].map((number) => ({ root, number, started: '0' }));
  reserveGroup(db, root, ['12', '13', '14'], 'one', backlog, [], [], 'batch');
  db.prepare("UPDATE issue_groups SET after = '12' WHERE number = '14'").run();
  attachGroup(db, root, '12', '12-batch', dir);
  addToBatch(db, root, '13', '15', backlog, [], []);
  assert.throws(() => addToBatch(db, root, '12', '13', backlog, [], []), /already belongs/);
  applyTransition(db, dir, root, '12', '12', { kind: 'begin', base: 'aaa' }, 10);
  applyTransition(db, dir, root, '13', '12', { kind: 'blocked', question: { text: 'Which one?', options: ['A'] } }, 11);
  assert.deepEqual(groupOf(db, root, '12').map((row) => [row.number, row.state, row.position, row.base, row.at]),
    [['12', 'blocked', 0, 'aaa', 11], ['13', 'todo', 1, '', groupOf(db, root, '13')[1].at], ['14', 'todo', 2, '', groupOf(db, root, '14')[2].at], ['15', 'todo', 3, '', groupOf(db, root, '15')[3].at]]);
  const facts = briefFacts(db, root, '15');
  assert.equal(facts.state, 'running');
  assert.equal(facts.next, '13');
  assert.deepEqual(facts.items[0].question, { text: 'Which one?', options: ['A'], by: 'agent' });
  assert.deepEqual(facts.items[2].waiting, ['12']);
  assert.deepEqual(tableRows(db, 'batches').map((row) => [row.number, row.state, row.after, row.path]),
    ['12', '13', '14', '15'].map((number) => [number, number === '12' ? 'blocked' : 'todo', number === '14' ? '12' : '-', dir]));
  assert.match(domainText(dir, 'batches'), new RegExp(`^/project\t12\t12\t0\tblocked\t-\t12-batch\t${dir}\taaa\t-\t11$`, 'm'));
  const stamp = cockpitBatchesStamp(db);
  db.prepare("INSERT INTO issues (root, number, title) VALUES (?, 12, 'Fix the cart')").run(root);
  assert.deepEqual(cockpitBatches(db)[0], { root, primary: '12', path: dir, number: '12', position: 0, state: 'blocked', title: 'Fix the cart',
    after: [], head: '', summary: '', question: { text: 'Which one?', options: ['A'], by: 'agent' }, answer: '', at: 11 });
  assert.deepEqual(cockpitBatches(db).map((row) => [row.number, row.after]), [['12', []], ['13', []], ['14', ['12']], ['15', []]]);
  applyTransition(db, null, root, '12', '14', { kind: 'move', position: 0 }, 11);
  assert.notEqual(cockpitBatchesStamp(db), stamp, 'a move changes what the cockpit reads');
  const changes = db.prepare("SELECT key, before, after FROM transitions WHERE domain = 'batches' AND before != '' ORDER BY id").all();
  assert.deepEqual(changes.map((row) => [row.key, row.before, row.after]), [['/project#12', 'doing', 'blocked']]);
  db.close();
});

test('the CLI begins, finishes and blocks the doing item for the bash', () => {
  const dir = tempDir('omac-batch-cli-');
  const db = openDatabase(path.join(dir, 'omac.db'));
  reserveGroup(db, root, ['12', '13', '14'], 'one', ['12', '13', '14'].map((number) => ({ root, number, started: '0' })), [], [], 'batch');
  db.close();
  const cli = (...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(import.meta.dirname, 'batches.ts'), dir, ...args], { encoding: 'utf8' });
  assert.equal(cli('begin', root, '13', 'aaa').stdout, '12\n');
  assert.equal(cli('begin', root, '13', 'bbb').status, 1, 'one item doing at a time');
  assert.equal(cli('done', root, '13', 'ccc', 'Did 12').stdout, '12\n');
  assert.equal(cli('begin', root, '12', 'ccc').stdout, '13\n');
  assert.equal(cli('blocked', root, '12', '{"text":"Which?","options":["A","B"],"by":"omac"}').stdout, '13\n');
  assert.equal(cli('done', root, '12', 'ddd').status, 1, 'no item doing');
  const facts = JSON.parse(cli('brief-facts', root, '14').stdout);
  assert.deepEqual(facts.items.map((row: { state: string }) => row.state), ['done', 'blocked', 'todo']);
  assert.equal(facts.items[0].summary, 'Did 12');
  assert.equal(facts.items[0].head, 'ccc');
  assert.equal(facts.next, '14');
  assert.match(domainText(dir, 'batches'), /\t13\t12\t1\tblocked\t/);
});

test('the question of a blocked item of a batch keeps its point and its id whatever the report says, and is answered through the batch (#1327)', async () => {
  const ROOT = '/w/shop';
  const KEY = 'k'.repeat(64);
  const db = new DatabaseSync(':memory:');
  migrate(db);
  registerPointSource(batchPoints);
  const insert = db.prepare("INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path, kind, state, question, at) VALUES (?, ?, '60', ?, 'a1', '60-cart', '/w/shop-wt/60', 'batch', ?, ?, ?)");
  insert.run(ROOT, '60', 0, 'done', '', 1200);
  insert.run(ROOT, '61', 1, 'blocked', JSON.stringify({ text: 'Which API?', options: ['v1', 'v2'], by: 'agent' }), 1500);
  const companion: Row = { root: ROOT, project: 'shop', path: ROOT, agent: 'shop-orch', agent_status: 'idle', stage: 'main', orchestrator: '1', since: '900' };
  const blockedReport: Row = {
    root: ROOT, project: 'shop', path: '/w/shop-wt/60', issue: '60', title: 'Task 60', agent: 'shop-60',
    agent_status: 'idle', stage: 'toi', since: '1400', asks: 'Which API?', source: 'report', orchestrator: '0',
  };
  const noReport = { ...blockedReport, asks: 'The batch waits on you, blocked on #61: answer, retry or skip', since: '1600' };
  const sent: [string, string[]][] = [];
  const readers: Readers = { menu: async () => null, plan: async () => '', report: () => null };
  const verb = async (name: string, args: string[]) => { sent.push([name, args]); return 'ok'; };
  const pass = (tasks: Row[], at: number) => decisionsPass(db, tasks, [], at, { enabled: true, delay: 60 });
  const read = async (row: Row) => readPoints([companion, row], [], ROOT, readers, [], sourcePoints(db));
  const [before, after] = [await read(blockedReport), await read(noReport)];
  assert.deepEqual(before.map((point) => [point.number, point.kind, point.text, point.choices]), [[61, 'question', 'Which API?', ['v1', 'v2']]], 'one point, the item\'s: the report is the same question');
  assert.deepEqual(after.map((point) => point.id), [before[0].id], 'the same id once the report changed');

  assert.equal(pass([companion, blockedReport], 1500).summaries.length, 0);
  assert.equal(pass([companion, blockedReport], 1561).summaries[0].points, '#61 question');
  assert.deepEqual(pass([companion, noReport], 1700).summaries, [], 'told once, the report changing or not');

  companionSaid(db, ROOT, '#61: v2', 1650, KEY);
  assert.equal(await relayDecision(db, ROOT, after, { id: before[0].id, decision: 'answer', choice: 'v2', quote: '#61: v2' }, readers, verb, 1700, { key: KEY }), '#61: question answered');
  assert.deepEqual(sent, [['batch-item', [ROOT, '60', '61', 'answer', 'v2']]]);
});
