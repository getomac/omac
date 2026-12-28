// omac — tests: her first triage (packages/code/core/firstTriage.ts, #1896): what is read, sorted and prepared, in the
// order the state asks for it, with no network, no agent and no real state.
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import type { ReadOutcome } from '@omac/conversation/sources.ts';
import type { SourceItem } from '@omac/conversation/sourceCards.ts';
import type { TriageFacts, TriageHands } from './firstTriage.ts';

const state = tempDir('omac-first-triage-');
delete process.env.OMAC_HOME;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_BIN = path.join(state, 'omac');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { finishRun, listRoutines, lostRuns, saveRoutine, setActive, startRun, holdRun } = await import('@omac/conversation/routines.ts');
const { confirmConnectors, keepItems, registerSourceSpecs, waitingItems } = await import('@omac/conversation/sources.ts');
const { settleItem, listItems } = await import('@omac/conversation/triage.ts');
const { askTriage, finish, setRoot, setUsage } = await import('./firstStart.ts');
const { advanceTriage, nextMove, readFailure, restReports, triageProgress, wakeReports } = await import('./firstTriage.ts');

const ROOT = '/home/camille/Projets/mes-clients';
const T0 = Date.parse('2026-12-17T09:00:00Z') / 1000;
registerSourceSpecs(() => [{ root: ROOT, sources: [{ name: 'gmail' }, { name: 'asana' }] }]);

const facts = (given: Partial<TriageFacts>): TriageFacts => ({ readAt: 1, error: '', total: 10, sorted: 10, pending: 0, poll: 'ok', prepare: 'ok', ...given });

test('the one next step, from the state alone', () => {
  const cases: [string, Partial<TriageFacts>, [string, string, string | null]][] = [
    ['not read yet', { readAt: null }, ['reading', '', 'read']],
    ['the read refused', { error: 'refused', total: 0 }, ['failed', 'refused', null]],
    ['nothing new', { total: 0, sorted: 0 }, ['empty', '', null]],
    ['read, never sorted', { sorted: 0, poll: null }, ['sorting', '', 'sort']],
    ['sorting', { sorted: 0, poll: 'running' }, ['sorting', '', null]],
    ['a batch sorted, one left', { sorted: 5 }, ['sorting', '', 'sort']],
    ['a sort that failed is not run again', { sorted: 5, poll: 'error' }, ['failed', 'stopped', null]],
    ['held by the usage limit', { sorted: 5, poll: 'waiting' }, ['held', '', 'sort']],
    ['sorted, not prepared', { pending: 2, prepare: null }, ['preparing', '', 'prepare']],
    ['preparing', { pending: 2, prepare: 'running' }, ['preparing', '', null]],
    ['a preparation that failed ends it', { pending: 2, prepare: 'error' }, ['done', '', null]],
    ['all prepared', {}, ['done', '', null]],
  ];
  for (const [name, given, [phase, cause, move]] of cases) assert.deepEqual(nextMove(facts(given)), { phase, cause, move }, name);
});

test('a read fails for her when her mails could not be read, or nothing could', () => {
  const ok = (source: string): ReadOutcome => ({ source, count: 0, error: '' });
  const ko = (source: string, cause: ReadOutcome['cause']): ReadOutcome => ({ source, count: 0, error: 'x', cause });
  assert.equal(readFailure([]), 'absent');
  assert.equal(readFailure([ko('gmail', 'refused'), ok('asana')]), 'refused');
  assert.equal(readFailure([ok('gmail'), ko('asana', 'refused')]), '');
  assert.equal(readFailure([ko('asana', 'quota')]), 'quota');
});

const mail = (n: number): SourceItem => ({ source: 'gmail', externalId: `t${n}`, lastId: `m${n}`, link: '', subject: `Sujet ${n}`, lastFrom: 'Inès <ines@solene.example>', addressed: 'to', at: T0 - 3600 - n, text: '', labels: n === 1 ? ['Clients/Solène'] : [] });

function started(mails: number) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const clock = { now: T0 };
  db.prepare("INSERT INTO credentials (name, type, root, secret, created_at) VALUES ('Google', 'google', '', 'x', ?)").run(T0);
  setRoot(db, ROOT, T0);
  db.prepare('UPDATE first_start SET clients = ?').run(JSON.stringify([{ name: 'Kermadec', label: '' }, { name: 'Maison Solène', label: 'Clients/Solène' }]));
  db.prepare("INSERT INTO project_resources (root, kind, ref, label, position) VALUES (?, 'gmail', 'Clients/Solène', 'Maison Solène', 0)").run(ROOT);
  saveRoutine(db, { name: 'Sort', root: ROOT, cron: '0 9 * * *', promptFile: 'triage-chain.md', handler: 'triage', chain: true, sources: [] }, T0);
  saveRoutine(db, { name: 'Prepare', root: ROOT, cron: '0 9 * * *', promptFile: 'triage-prepare.md', handler: 'triage-prepare' }, T0);
  askTriage(db, T0);
  const reads: [string[], number][] = [];
  const runs: string[] = [];
  const hands: TriageHands = {
    db: () => db,
    now: () => clock.now,
    read: async (root, names, from) => {
      reads.push([names, from]);
      keepItems(db, root, Array.from({ length: mails }, (_, index) => mail(index + 1)), clock.now);
      return [{ source: 'gmail', count: mails, error: '' }];
    },
    run: (id) => runs.push(listRoutines(db).find((routine) => routine.id === id)!.handler),
  };
  const run = (handler: string) => startRun(db, listRoutines(db).find((routine) => routine.handler === handler)!.id, 'manual', ++clock.now);
  const sort = (limit: number, decide: number) => {
    const batch = waitingItems(db, ROOT, ['gmail', 'asana'], limit);
    const id = run('triage');
    db.prepare('UPDATE routine_runs SET items = ? WHERE id = ?').run(JSON.stringify(batch.map((item) => item.id)), id);
    const text = JSON.stringify({ items: batch.map((item, index) => ({ source: item.source, id: item.externalId, verdict: index < decide ? 'decide' : 'ignore', confidence: 1 })) });
    finishRun(db, id, { ok: true, text }, ++clock.now);
  };
  return { db, hands, clock, reads, runs, run, sort };
}

test('from her click to the decisions: three days read once, every batch sorted, then the decisions prepared', async () => {
  const { db, hands, clock, reads, runs, run, sort } = started(72);
  assert.equal(triageProgress(db)!.phase, 'reading');
  await Promise.all([advanceTriage({}, hands), advanceTriage({}, hands)]);
  assert.deepEqual(reads, [[['gmail'], T0 - 3 * 86_400]], 'the connected account alone, once');
  assert.deepEqual(runs, ['triage']);
  sort(50, 2);
  const half = triageProgress(db)!;
  assert.deepEqual([half.phase, half.sorted, half.total, half.tally], ['sorting', 50, 72, { decide: 2, inform: 0, ignore: 48 }]);
  await advanceTriage({}, hands);
  assert.deepEqual(runs, ['triage', 'triage'], 'the next batch follows at once');
  sort(50, 0);
  await advanceTriage({}, hands);
  assert.equal(runs.at(-1), 'triage-prepare');
  const preparing = run('triage-prepare');
  const [first] = listItems(db, ROOT).filter((item) => item.verdict === 'decide');
  settleItem(db, ROOT, first.id, 'inform', 'done already', clock.now);
  const progress = triageProgress(db)!;
  assert.deepEqual([progress.phase, progress.prepared, progress.toPrepare], ['preparing', 1, 2]);
  finishRun(db, preparing, { ok: true, text: '' }, ++clock.now);
  keepItems(db, ROOT, [mail(900)], clock.now + 60);
  const done = triageProgress(db)!;
  assert.deepEqual([done.phase, done.total, done.mails], ['done', 72, true], 'a mail that comes later does not start it again');
  await advanceTriage({ heldToo: true }, hands);
  assert.equal(runs.length, 3);
});

test('the mails sorted carry the client their label names', async () => {
  const { db, hands, sort } = started(2);
  await advanceTriage({}, hands);
  sort(50, 0);
  assert.deepEqual(triageProgress(db)!.latest.map((one) => [one.title, one.client]).sort(), [['Inès : Sujet 2', null], ['Maison Solène : Sujet 1', 1]]);
});

test('a sort that failed waits for her, one the usage limit holds for the pass of a minute', async () => {
  const { db, hands, clock, reads, runs, run } = started(3);
  await advanceTriage({}, hands);
  holdRun(db, run('triage'), 'held', clock.now);
  assert.equal(triageProgress(db)!.phase, 'held');
  await advanceTriage({}, hands);
  assert.equal(runs.length, 1, 'her screen, read every two seconds, does not run it again');
  await advanceTriage({ heldToo: true }, hands);
  assert.equal(runs.length, 2);
  finishRun(db, run('triage'), { ok: false, reason: 'boom' }, ++clock.now);
  await advanceTriage({ heldToo: true }, hands);
  assert.deepEqual([triageProgress(db)!.phase, triageProgress(db)!.cause, runs.length], ['failed', 'stopped', 2]);
  askTriage(db, ++clock.now);
  await advanceTriage({}, hands);
  assert.deepEqual([reads.length, runs.length, triageProgress(db)!.phase], [2, 3, 'sorting'], 'Réessayer reads and sorts again');
});

test('no account to read, an empty mailbox and a refused access end it, each said', async () => {
  const { db, hands, clock } = started(0);
  await advanceTriage({}, hands);
  assert.equal(triageProgress(db)!.phase, 'empty');
  askTriage(db, ++clock.now);
  await advanceTriage({}, { ...hands, read: async () => [{ source: 'gmail', count: 0, error: 'x', cause: 'refused' }] });
  assert.deepEqual([triageProgress(db)!.phase, triageProgress(db)!.cause], ['failed', 'refused']);
  db.exec('DELETE FROM credentials');
  askTriage(db, ++clock.now);
  await advanceTriage({}, hands);
  assert.equal(triageProgress(db)!.cause, 'absent');
});

test('omac stopped while it sorted: the sort is run again, never said failed', async () => {
  const { db, hands, clock, runs, run } = started(3);
  await advanceTriage({}, hands);
  run('triage');
  lostRuns(db, ++clock.now);
  assert.equal(triageProgress(db)!.phase, 'sorting');
  await advanceTriage({}, hands);
  assert.deepEqual(runs, ['triage', 'triage']);
});

test('for her code alone, without an account, the reports of the metier rest, whatever the language they were kept in; the triage stays', () => {
  const active = (usage: string[], account = false) => {
    const db = new DatabaseSync(':memory:');
    migrate(db);
    setRoot(db, ROOT, T0);
    for (const [name, handler] of [['Point du matin', ''], ['Friday review', ''], ['Tri entrant', 'triage'], ['La mienne', '']]) saveRoutine(db, { name, root: ROOT, cron: '0 8 * * 1', prompt: 'x', handler }, T0);
    if (account) db.prepare("INSERT INTO credentials (name, type, root, secret, status, created_at) VALUES ('Asana', 'asana', '', 'x', 'ok', ?)").run(T0);
    restReports(db, setUsage(db, usage, T0), T0);
    return listRoutines(db).filter((routine) => routine.active).map((routine) => routine.name).sort();
  };
  assert.deepEqual(active(['code']), ['La mienne', 'Tri entrant']);
  assert.deepEqual(active(['code', 'daily']), ['Friday review', 'La mienne', 'Point du matin', 'Tri entrant']);
  assert.deepEqual(active(['code'], true), ['Friday review', 'La mienne', 'Point du matin', 'Tri entrant']);
});

test('the reports omac paused start again with the first account, never those the user stopped', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  setRoot(db, ROOT, T0);
  const ids = Object.fromEntries(['Plan de la semaine', 'Point du matin', 'Revue du vendredi'].map((name) => [name, saveRoutine(db, { name, root: ROOT, cron: '0 8 * * 1', prompt: 'x' }, T0)]));
  const active = () => listRoutines(db).filter((routine) => routine.active).map((routine) => routine.name);
  setActive(db, ids['Plan de la semaine'], false, T0);
  setUsage(db, ['code'], T0);
  for (let twice = 0; twice < 2; twice++) restReports(db, finish(db, T0), T0);
  wakeReports(db, T0 + 60);
  assert.deepEqual(active(), [], 'no account yet');
  setActive(db, ids['Revue du vendredi'], true, T0 + 61);
  wakeReports(db, T0 + 120);
  setActive(db, ids['Revue du vendredi'], false, T0 + 121);
  db.prepare("INSERT INTO credentials (name, type, root, secret, status, created_at) VALUES ('Asana', 'asana', '', 'x', 'ok', ?)").run(T0);
  wakeReports(db, T0 + 180);
  assert.deepEqual(active(), ['Point du matin'], 'stopped before, or turned on then stopped since: hers');
  setActive(db, ids['Point du matin'], false, T0 + 181);
  wakeReports(db, T0 + 240);
  assert.deepEqual(active(), [], 'started again once only');
});

test('without a Google account, the mails Claude reads are sorted the same; its access gone says so (#2130)', async () => {
  const { db, hands, reads, runs } = started(3);
  db.exec("DELETE FROM credentials");
  await advanceTriage({}, hands);
  assert.deepEqual([reads, triageProgress(db)!.cause], [[], 'absent'], 'nothing connected: never « no mail »');
  confirmConnectors(db, ROOT, ['gmail'], T0);
  askTriage(db, T0 + 10);
  await advanceTriage({}, hands);
  assert.deepEqual([reads[0][0], runs, triageProgress(db)!.total], [['gmail'], ['triage'], 3]);
  askTriage(db, T0 + 20);
  await advanceTriage({}, { ...hands, read: async () => [{ source: 'gmail', count: 0, error: 'x', cause: 'claude_refused' }] });
  const { phase, cause } = triageProgress(db)!;
  assert.deepEqual([phase, cause], ['failed', 'claude_refused']);
});
