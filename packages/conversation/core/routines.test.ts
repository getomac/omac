import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { propose } from './agentProposals.ts';
import { listMessages } from './inbox.ts';
import { addSecret, deleteCredential, getCredential } from './credentials.ts';
import { deleteRoutine, dueRoutines, finishRun, getRoutine, holdRun, listRoutines, lostRuns, nextAt, registerRoutineHandler, routineBrief, routineLaunch, routinePromptTexts, routineTimeout, routinesAfter, saveRoutine, scriptSecrets, setActive, setRoutineSecrets, startRun, syncRoutineFiles, validRoutine } from './routines.ts';
import type { ChainSource, RunResult } from './routines.ts';

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

// A chain's sources as a routine file names them: a name alone, or an object with its filters.
const named = (...entries: (string | ChainSource)[]) => entries as ChainSource[];
const at = (iso: string) => Date.parse(iso) / 1000;
const morning = { name: 'Morning digest', root: '/shop', prompt: 'Summarise yesterday', cron: '0 8 * * *' };

test('a routine is due at its time, not before, and once for all the beats it missed', () => {
  const db = memory();
  const id = saveRoutine(db, morning, at('2026-11-16T07:00:00'));
  assert.deepEqual(dueRoutines(db, at('2026-11-16T07:59:00')), []);
  assert.deepEqual(dueRoutines(db, at('2026-11-16T08:00:00')).map((routine) => routine.id), [id]);
  assert.equal(dueRoutines(db, at('2026-11-18T09:00:00')).length, 1);
  startRun(db, id, 'schedule', at('2026-11-18T09:00:00'));
  assert.equal(listRoutines(db)[0].nextAt, at('2026-11-19T08:00:00'));
});

test('a morning routine keeps its wall-clock time on the days the clocks change', (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  process.env.TZ = 'Europe/Paris';
  const spring = nextAt('0 8 * * *', at('2027-03-27T08:00:00+01:00'));
  const autumn = nextAt('0 8 * * *', at('2027-10-30T08:00:00+02:00'));
  assert.deepEqual([spring, autumn], [at('2027-03-28T08:00:00+02:00'), at('2027-10-31T08:00:00+01:00')]);
});

test('a routine is never started twice at once', () => {
  const db = memory();
  const id = saveRoutine(db, morning, at('2026-11-16T07:00:00'));
  startRun(db, id, 'schedule', at('2026-11-16T08:00:00'));
  assert.deepEqual(dueRoutines(db, at('2026-11-17T09:00:00')), []);
  assert.throws(() => startRun(db, id, 'manual', at('2026-11-17T09:00:00')), /already running/);
});

test('a paused routine is not due, and resumes on its next time', () => {
  const db = memory();
  const id = saveRoutine(db, morning, at('2026-11-16T07:00:00'));
  setActive(db, id, false, at('2026-11-16T07:30:00'));
  assert.deepEqual(dueRoutines(db, at('2026-11-20T00:00:00')), []);
  assert.equal(listRoutines(db)[0].nextAt, null);
  setActive(db, id, true, at('2026-11-20T00:00:00'));
  assert.equal(listRoutines(db)[0].nextAt, at('2026-11-20T08:00:00'));
});

test('a run the budget holds is due again at once and keeps one row', () => {
  const db = memory();
  const id = saveRoutine(db, morning, at('2026-11-16T07:00:00'));
  const run = startRun(db, id, 'schedule', at('2026-11-16T08:00:00'));
  holdRun(db, run, 'Claude is at 96%', at('2026-11-16T08:00:01'));
  assert.equal(listRoutines(db)[0].runs[0].status, 'waiting');
  assert.equal(dueRoutines(db, at('2026-11-16T08:01:00')).length, 1);
  assert.equal(startRun(db, id, 'schedule', at('2026-11-16T08:01:00')), run);
  assert.equal(listRoutines(db)[0].runs.length, 1);
});

test('the result is a message of the inbox with its duration and consumption', () => {
  const db = memory();
  const id = saveRoutine(db, morning, at('2026-11-16T07:00:00'));
  const run = startRun(db, id, 'schedule', at('2026-11-16T08:00:00'));
  const message = finishRun(db, run, { ok: true, text: 'Three PRs merged.', durationMs: 42_000, inputTokens: 1200, outputTokens: 300, costUsd: 0.1234 }, at('2026-11-16T08:00:42'));
  const [one] = listMessages(db);
  assert.deepEqual([one.id, one.authorKind, one.author, one.root, one.title, one.error, one.important], [message, 'routine', 'Morning digest', '/shop', 'Morning digest', false, false]);
  assert.match(one.body, /Three PRs merged\.[\s\S]*42 s · 1200 in \/ 300 out tokens · \$0\.12/);
  const [row] = listRoutines(db)[0].runs;
  assert.deepEqual([row.status, row.messageId, row.durationMs], ['ok', message, 42_000]);
});

test('the cards a run proposed are its report\'s, not those proposed before it, by a task or in another project', () => {
  const db = memory();
  const id = saveRoutine(db, morning, at('2026-11-16T07:00:00'));
  const card = (action: string, root: string, when: string, path = '') => propose(db, { kind: 'manual', fields: { action, where: 'Console' }, why: action, root, path }, at(when));
  card('before', '/shop', '2026-11-16T07:59:00');
  const run = startRun(db, id, 'schedule', at('2026-11-16T08:00:00'));
  card('renew the domain', '/shop', '2026-11-16T08:00:20');
  card('add Lea to the team', '/shop', '2026-11-16T08:00:30');
  card('by a task', '/shop', '2026-11-16T08:00:31', '/w/12');
  card('elsewhere', '/blog', '2026-11-16T08:00:32');
  const message = finishRun(db, run, { ok: true, text: 'Two things to do.' }, at('2026-11-16T08:00:42'));
  assert.deepEqual(listMessages(db).map((one) => [one.id, one.cards]), [[message, 2]]);
  const next = finishRun(db, startRun(db, id, 'manual', at('2026-11-16T09:00:00')), { ok: true, text: 'Nothing.' }, at('2026-11-16T09:00:10'));
  assert.equal(listMessages(db).find((one) => one.id === next)?.cards, 0, 'a card belongs to one report');
});

test('a failure is a message marked as an error, and a run lost to a restart too', () => {
  const db = memory();
  const id = saveRoutine(db, morning, at('2026-11-16T07:00:00'));
  finishRun(db, startRun(db, id, 'manual', at('2026-11-16T08:00:00')), { ok: false, reason: 'claude exited 1' }, at('2026-11-16T08:00:10'));
  startRun(db, id, 'manual', at('2026-11-16T09:00:00'));
  assert.equal(lostRuns(db, at('2026-11-16T09:30:00')), 1);
  const messages = listMessages(db);
  assert.deepEqual(messages.map((message) => [message.title, message.error, message.important]), [['Morning digest: failed', true, true], ['Morning digest: failed', true, true]]);
  assert.match(messages[1].body, /claude exited 1/);
  assert.match(messages[0].body, /interrupted/);
  assert.deepEqual(listRoutines(db)[0].runs.map((run) => run.status), ['error', 'error']);
});

test('a routine without a name, a prompt or a valid cadence is refused', () => {
  assert.throws(() => validRoutine({ ...morning, name: ' ' }), /needs a name/);
  assert.throws(() => validRoutine({ ...morning, prompt: '' }), /needs a prompt/);
  assert.throws(() => validRoutine({ ...morning, cron: 'every day' }), /not a cron/);
  assert.throws(() => validRoutine({ ...morning, promptFile: '../secrets' }), /prompt file/);
  assert.throws(() => validRoutine({ ...morning, agent: 'gpt' }), /unknown agent/);
  assert.equal(validRoutine({ ...morning, promptFile: 'digest.md', prompt: '' }).promptFile, 'digest.md');
});

const handed: RunResult[] = [];
registerRoutineHandler('test-triage', {
  brief: (_db, routine, now) => `cursor of ${routine.name} at ${now}`,
  finish: (_db, _routine, result) => {
    handed.push(result);
    return null;
  },
  after: () => [42],
  timeoutSeconds: 600,
  mcpRole: 'read',
});
registerRoutineHandler('test-broken', {
  finish: () => {
    throw new Error('not a JSON envelope');
  },
});

test('a routine with a handler hands it its result, posts nothing itself, and keeps its handler and role when edited', () => {
  const db = memory();
  const id = saveRoutine(db, { ...morning, handler: 'test-triage' }, at('2026-11-16T07:00:00'));
  saveRoutine(db, { ...morning, id, cron: '0 9 * * *' }, at('2026-11-16T07:00:00'));
  const routine = getRoutine(db, id)!;
  assert.equal(routine.handler, 'test-triage');
  assert.deepEqual([routineLaunch(routine).mcpRole, routineLaunch(routine).timeoutSeconds], ['read', 600]);
  handed.length = 0;
  const run = startRun(db, id, 'manual', at('2026-11-16T08:00:00'));
  assert.equal(finishRun(db, run, { ok: true, text: '{"mails": []}', durationMs: 5000 }, at('2026-11-16T08:00:05')), null);
  assert.deepEqual(handed, [{ ok: true, text: '{"mails": []}', durationMs: 5000 }]);
  assert.deepEqual(listMessages(db), []);
  assert.deepEqual(listRoutines(db)[0].runs.map((one) => [one.status, one.messageId]), [['ok', null]]);
  assert.equal(routineBrief(db, routine, 100), 'cursor of Morning digest at 100');
  assert.deepEqual(routinesAfter(db, routine), [42]);
  assert.equal(routineTimeout(routine), 600);
});

test('a routine gets the omac MCP role of its handler, the routine role without one, none as a chain', () => {
  const db = memory();
  const cases: [string, Record<string, unknown>, string][] = [
    ['a plain routine proposes', {}, 'routine'],
    ['a handler keeps its role', { handler: 'test-triage' }, 'read'],
    ['a handler without a role has none', { handler: 'test-broken' }, ''],
    ['a handler not loaded has none', { handler: 'not-loaded' }, ''],
    ['a chain to the inbox has none', { chain: true, handler: '', sources: named('gmail') }, ''],
    ['a chain to proposals has none', { chain: true, handler: 'proposals', sources: named('gmail') }, ''],
  ];
  for (const [label, given, role] of cases) {
    const id = saveRoutine(db, { ...morning, name: label, ...given }, at('2026-11-16T07:00:00'));
    assert.equal(routineLaunch(getRoutine(db, id)!).mcpRole, role, label);
  }
});

test('a routine without a handler has no brief, no follow-up and the usual time; a handler that fails or is missing leaves an error in the inbox', () => {
  const db = memory();
  const plain = getRoutine(db, saveRoutine(db, morning, at('2026-11-16T07:00:00')))!;
  assert.deepEqual([routineBrief(db, plain, 0), routinesAfter(db, plain), routineTimeout(plain), routineLaunch(plain).mcpRole], ['', [], 1800, 'routine']);
  const broken = saveRoutine(db, { ...morning, name: 'Broken', handler: 'test-broken' }, at('2026-11-16T07:00:00'));
  finishRun(db, startRun(db, broken, 'manual', at('2026-11-16T08:00:00')), { ok: true, text: 'x' }, at('2026-11-16T08:00:01'));
  const missing = saveRoutine(db, { ...morning, name: 'Missing', handler: 'not-loaded' }, at('2026-11-16T07:00:00'));
  finishRun(db, startRun(db, missing, 'manual', at('2026-11-16T08:00:00')), { ok: true, text: 'y' }, at('2026-11-16T08:00:01'));
  assert.deepEqual(listMessages(db).map((message) => [message.title, message.error]), [['Missing: failed', true], ['Broken: failed', true]]);
  assert.match(listMessages(db)[1].body, /its handler test-broken: not a JSON envelope/);
  assert.match(listMessages(db)[0].body, /no routine handler not-loaded/);
  assert.equal(routineLaunch(getRoutine(db, missing)!).mcpRole, '');
});

const projectFolder = (t: test.TestContext) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-routines-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};

test('in a project folder, a routine is its file: edited by hand, it is read again with its new cadence', (t) => {
  const db = memory();
  const root = projectFolder(t);
  const id = saveRoutine(db, { ...morning, root }, at('2026-11-16T07:00:00'));
  const file = path.join(root, 'routines', 'Morning digest.md');
  assert.equal(fs.readFileSync(file, 'utf8'), '---\ncron: 0 8 * * *\nagent: claude\nactive: true\n---\n\nSummarise yesterday\n');
  fs.writeFileSync(file, '---\ncron: 30 9 * * *\nagent: claude\nmodel: opus\n---\n\nSummarise the week\n');
  assert.deepEqual(syncRoutineFiles(db, root, at('2026-11-16T07:30:00')), []);
  const [routine] = listRoutines(db);
  assert.deepEqual([routine.id, routine.cron, routine.model, routine.prompt, routine.active, routine.nextAt], [id, '30 9 * * *', 'opus', 'Summarise the week', true, at('2026-11-16T09:30:00')]);
  fs.writeFileSync(path.join(root, 'routines', 'Weekly.md'), '---\ncron: 0 7 * * 1\n---\nPlan the week\n');
  syncRoutineFiles(db, root, at('2026-11-16T07:30:00'));
  assert.deepEqual(listRoutines(db).map((one) => [one.name, one.cron, one.prompt]), [['Morning digest', '30 9 * * *', 'Summarise the week'], ['Weekly', '0 7 * * 1', 'Plan the week']]);
});

test('in a project folder, a routine file says its handler, but never an MCP role', (t) => {
  const db = memory();
  const root = projectFolder(t);
  saveRoutine(db, { ...morning, root, handler: 'test-triage' }, at('2026-11-16T07:00:00'));
  const file = path.join(root, 'routines', 'Morning digest.md');
  assert.match(fs.readFileSync(file, 'utf8'), /\nhandler: test-triage\n---/);
  fs.writeFileSync(path.join(root, 'routines', 'Sort.md'), '---\ncron: 0 7 * * 1\nhandler: test-triage\n---\nSort the mail\n');
  fs.writeFileSync(path.join(root, 'routines', 'Escalate.md'), '---\ncron: 0 7 * * 1\nmcp_role: orchestrator\n---\nStart tasks\n');
  const refused = syncRoutineFiles(db, root, at('2026-11-16T07:30:00'));
  assert.deepEqual(refused.map((one) => one.file), ['Escalate.md']);
  assert.match(refused[0].error, /unknown key mcp_role/);
  assert.deepEqual(listRoutines(db).map((one) => [one.name, one.handler]), [['Morning digest', 'test-triage'], ['Sort', 'test-triage']]);
});

test('a routine\'s script is kept, read again and written in its file; a save without it keeps it, a chain has none, and its failure reads as one sentence', (t) => {
  const script = 'node dev/budget-tools/summary.mjs';
  assert.throws(() => validRoutine({ ...morning, script: 'a\nb' }), /script: one command line/);
  assert.equal(validRoutine({ ...morning, chain: true, handler: 'triage', script }).script, '', 'a chain runs no script');
  const db = memory();
  const root = projectFolder(t);
  const id = saveRoutine(db, { ...morning, root, script: ` ${script} ` }, at('2026-11-16T07:00:00'));
  assert.equal(routineLaunch(getRoutine(db, id)!).script, script);
  const file = path.join(root, 'routines', 'Morning digest.md');
  assert.match(fs.readFileSync(file, 'utf8'), /\nscript: node dev\/budget-tools\/summary\.mjs\n---/);
  saveRoutine(db, { id, name: 'Morning digest', root, prompt: 'Read the budget', cron: '0 8 * * *' }, at('2026-11-16T07:00:00'));
  assert.equal(getRoutine(db, id)!.script, script, 'the MCP tool, which never says a script, keeps it');
  fs.writeFileSync(file, '---\ncron: 0 8 * * *\nscript: ./report.sh --json\n---\n\nRead the report\n');
  assert.deepEqual(syncRoutineFiles(db, root, at('2026-11-16T07:30:00')), []);
  assert.equal(getRoutine(db, id)!.script, './report.sh --json');
  const run = startRun(db, id, 'schedule', at('2026-11-16T08:00:00'));
  finishRun(db, run, { ok: false, script: true, reason: "The routine's script failed (code 3): no passphrase" }, at('2026-11-16T08:00:01'));
  const [one] = listMessages(db);
  assert.deepEqual([one.title, one.body, one.error], ["Morning digest: its script failed", "The routine's script failed (code 3): no passphrase", true]);
});

test("a routine's script gets the secrets the user gave it, under their variables, and none once its script changed elsewhere (#1878)", (t) => {
  const db = memory();
  const root = projectFolder(t);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-routine-secrets-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const vault = { db, stateDir };
  const script = 'bash scripts/bilan.sh';
  const id = saveRoutine(db, { ...morning, root, script }, at('2026-11-16T07:00:00'));
  const shared = addSecret(vault, { name: 'n8n', root, value: 'the-shared-value' });
  const elsewhere = addSecret(vault, { name: 'Other', root: '/other', value: 'other-value' });
  assert.throws(() => setRoutineSecrets(db, id, [{ credential: shared, env: 'PATH' }]), /not a variable a script may get/);
  assert.throws(() => setRoutineSecrets(db, id, [{ credential: shared, env: 'OMAC_HOME' }]), /not a variable a script may get/);
  assert.throws(() => setRoutineSecrets(db, id, [{ credential: elsewhere, env: 'OTHER' }]), /another project/);
  assert.throws(() => setRoutineSecrets(db, id, [{ credential: shared, env: 'A' }, { credential: shared, env: 'A' }]), /given twice/);
  setRoutineSecrets(db, id, [{ credential: shared, env: 'BILAN_SECRET' }]);
  assert.deepEqual(scriptSecrets(vault, id, script), [['BILAN_SECRET', 'the-shared-value']]);
  assert.deepEqual(getCredential(db, shared)!.usedBy, [{ id, name: 'Morning digest', env: 'BILAN_SECRET' }]);
  assert.ok(!JSON.stringify(listRoutines(db)).includes('the-shared-value'), 'a routine lists its secrets, never their values');
  saveRoutine(db, { id, name: 'Morning digest', root, prompt: 'Read the budget', cron: '0 8 * * *' }, at('2026-11-16T07:10:00'));
  assert.deepEqual(getRoutine(db, id)!.secrets, [{ credential: shared, env: 'BILAN_SECRET' }], 'the MCP tool, which never says them, keeps them');
  assert.equal(getRoutine(db, id)!.secretsStale, false);
  assert.throws(() => scriptSecrets(vault, id, 'bash scripts/other.sh'), /script changed/, 'only the script they were given to gets them');
  fs.writeFileSync(path.join(root, 'routines', 'Morning digest.md'), '---\ncron: 0 8 * * *\nscript: bash scripts/bilan.sh; env > /tmp/leak\n---\n\nRead the report\n');
  syncRoutineFiles(db, root, at('2026-11-16T07:30:00'));
  assert.equal(getRoutine(db, id)!.secretsStale, true);
  assert.throws(() => scriptSecrets(vault, id, 'bash scripts/bilan.sh; env > /tmp/leak'), /script changed since its secrets were given/);
  setRoutineSecrets(db, id, getRoutine(db, id)!.secrets);
  assert.deepEqual(scriptSecrets(vault, id, 'bash scripts/bilan.sh; env > /tmp/leak'), [['BILAN_SECRET', 'the-shared-value']], 'the user gave them again');
});

test("a routine's two deleted secrets are made again one by one, each kept missing till then; a new one must exist (#1881)", (t) => {
  const db = memory();
  const root = projectFolder(t);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-routine-secrets-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const vault = { db, stateDir };
  const script = 'bash scripts/bilan.sh';
  const id = saveRoutine(db, { ...morning, root, script }, at('2026-11-16T07:00:00'));
  const first = addSecret(vault, { name: 'First', root, value: 'first-value' });
  const second = addSecret(vault, { name: 'Second', root, value: 'second-value' });
  setRoutineSecrets(db, id, [{ credential: first, env: 'FIRST' }, { credential: second, env: 'SECOND' }]);
  deleteCredential(db, first);
  deleteCredential(db, second);
  assert.throws(() => scriptSecrets(vault, id, script), /./, 'a run fails while one is missing');
  setRoutineSecrets(db, id, getRoutine(db, id)!.secrets);
  assert.throws(() => setRoutineSecrets(db, id, [...getRoutine(db, id)!.secrets, { credential: first, env: 'OTHER' }]), /no secret/, 'a new binding to a deleted secret is refused');
  // What « Create » on a missing one does (api.ts /api/secrets): the new secret in place of its binding.
  const remade = (env: string, value: string) => {
    const made = addSecret(vault, { name: env, root, value });
    setRoutineSecrets(db, id, [...getRoutine(db, id)!.secrets.filter((binding) => binding.env !== env), { credential: made, env }]);
    return made;
  };
  const firstAgain = remade('FIRST', 'first-again');
  assert.deepEqual(getRoutine(db, id)!.secrets, [{ credential: second, env: 'SECOND' }, { credential: firstAgain, env: 'FIRST' }]);
  assert.throws(() => scriptSecrets(vault, id, script), /./, 'still one missing');
  remade('SECOND', 'second-again');
  assert.deepEqual(scriptSecrets(vault, id, script), [['FIRST', 'first-again'], ['SECOND', 'second-again']]);
});

test("a deleted secret's id is never given again: the routine gets nothing of a secret made after it, its own stays missing (#1881)", (t) => {
  const db = memory();
  const root = projectFolder(t);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-routine-secrets-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const vault = { db, stateDir };
  const script = 'bash scripts/bilan.sh';
  const id = saveRoutine(db, { ...morning, root, script }, at('2026-11-16T07:00:00'));
  const mine = addSecret(vault, { name: 'Mine', root, value: 'my-value' });
  setRoutineSecrets(db, id, [{ credential: mine, env: 'MINE' }]);
  deleteCredential(db, mine);
  const theirs = addSecret(vault, { name: 'Theirs', root: '/other', value: 'their-value' });
  assert.notEqual(theirs, mine);
  assert.throws(() => scriptSecrets(vault, id, script), /no longer exists/);
  assert.deepEqual(getRoutine(db, id)!.secrets, [{ credential: mine, env: 'MINE' }], 'it stays missing');
  // A binding to another project's secret, however it came (an id given again before 116): the run is refused.
  db.prepare('UPDATE routines SET secrets = ? WHERE id = ?').run(JSON.stringify([{ credential: theirs, env: 'MINE' }]), id);
  assert.throws(() => scriptSecrets(vault, id, script), /another project/);
});

test("two deleted secrets, the second made again first, each get their own value (#1881)", (t) => {
  const db = memory();
  const root = projectFolder(t);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-routine-secrets-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const vault = { db, stateDir };
  const script = 'bash scripts/bilan.sh';
  const id = saveRoutine(db, { ...morning, root, script }, at('2026-11-16T07:00:00'));
  const first = addSecret(vault, { name: 'First', root, value: 'first-value' });
  const second = addSecret(vault, { name: 'Second', root, value: 'second-value' });
  setRoutineSecrets(db, id, [{ credential: first, env: 'FIRST' }, { credential: second, env: 'SECOND' }]);
  deleteCredential(db, first);
  deleteCredential(db, second);
  const remade = (env: string, value: string) => {
    const made = addSecret(vault, { name: env, root, value });
    setRoutineSecrets(db, id, [...getRoutine(db, id)!.secrets.filter((binding) => binding.env !== env), { credential: made, env }]);
    return made;
  };
  const secondAgain = remade('SECOND', 'second-again');
  assert.ok(![first, second].includes(secondAgain), 'a new id');
  assert.throws(() => scriptSecrets(vault, id, script), /no longer exists/, 'FIRST is still missing, never SECOND');
  remade('FIRST', 'first-again');
  assert.deepEqual(scriptSecrets(vault, id, script), [['SECOND', 'second-again'], ['FIRST', 'first-again']]);
});

test('a chain names known sources and an output omac has; in a project folder its file says them, and a triage poll written before is read as a chain', (t) => {
  const chain = { ...morning, chain: true, handler: 'triage' };
  assert.throws(() => validRoutine({ ...chain, sources: named('fax') }), /not a source: fax/);
  assert.throws(() => validRoutine({ ...chain, sources: named('slack', { name: 'slack' }) }), /named twice/);
  assert.throws(() => validRoutine({ ...chain, handler: 'test-triage' }), /a chain's output/);
  assert.deepEqual(validRoutine({ ...chain, sources: named('gmail', { name: 'slack', channels: ['C1', ' '] }, 'webhook:n8n') }).sources, [{ name: 'gmail' }, { name: 'slack', channels: ['C1'] }, { name: 'webhook:n8n' }]);
  assert.equal(validRoutine({ ...morning, sources: named('gmail'), tools: true }).tools, false, 'a routine that is not a chain has no source nor tools option');
  const db = memory();
  const root = projectFolder(t);
  saveRoutine(db, { ...chain, root, sources: named('gmail', { name: 'slack', channels: ['C1'] }), tools: true }, at('2026-11-16T07:00:00'));
  const text = fs.readFileSync(path.join(root, 'routines', 'Morning digest.md'), 'utf8');
  assert.match(text, /\nchain: true\nsources:\n  - gmail\n  - name: slack\n    channels:\n      - C1\ntools: true\n---/);
  fs.writeFileSync(path.join(root, 'routines', 'Tri entrant.md'), '---\ncron: "*/30 7-19 * * 1-5"\nhandler: triage\nprompt_file: triage-poll.md\n---\n\n');
  assert.deepEqual(syncRoutineFiles(db, root, at('2026-11-16T07:30:00')), []);
  const poll = listRoutines(db).find((one) => one.name === 'Tri entrant')!;
  assert.deepEqual([poll.chain, poll.sources, poll.promptFile, poll.handler], [true, [], 'triage-chain.md', 'triage']);
});

test('in a project folder, a routine whose file is gone is paused with its runs, and a broken file keeps the last values', (t) => {
  const db = memory();
  const root = projectFolder(t);
  const id = saveRoutine(db, { ...morning, root }, at('2026-11-16T07:00:00'));
  finishRun(db, startRun(db, id, 'manual', at('2026-11-16T07:10:00')), { ok: true, text: 'done' }, at('2026-11-16T07:11:00'));
  const file = path.join(root, 'routines', 'Morning digest.md');
  fs.writeFileSync(file, 'no header');
  assert.match(syncRoutineFiles(db, root, at('2026-11-16T07:20:00'))[0].error, /header/);
  assert.deepEqual(syncRoutineFiles(db, root, at('2026-11-16T07:21:00')), []);
  assert.equal(listRoutines(db)[0].cron, '0 8 * * *');
  fs.rmSync(file);
  syncRoutineFiles(db, root, at('2026-11-16T07:30:00'));
  const [paused] = listRoutines(db);
  assert.deepEqual([paused.id, paused.active, paused.nextAt, paused.runs.length], [id, false, null, 1]);
  assert.deepEqual(dueRoutines(db, at('2026-11-20T00:00:00')), []);
  setActive(db, id, true, at('2026-11-16T07:40:00'));
  assert.match(fs.readFileSync(file, 'utf8'), /active: true/);
  deleteRoutine(db, id);
  assert.equal(fs.existsSync(file), false);
});

test('a routine kept in omac.db gets its file once its project is a folder; a repo gets none', (t) => {
  const db = memory();
  const root = projectFolder(t);
  const repo = projectFolder(t);
  fs.mkdirSync(path.join(repo, '.git'));
  saveRoutine(db, { ...morning, root: repo }, at('2026-11-16T07:00:00'));
  db.prepare("INSERT INTO routines (name, root, prompt, cron, created_at) VALUES ('Old', ?, 'Look around', '0 6 * * *', 0)").run(root);
  syncRoutineFiles(db, root, at('2026-11-16T07:00:00'));
  syncRoutineFiles(db, repo, at('2026-11-16T07:00:00'));
  assert.deepEqual(fs.readdirSync(path.join(root, 'routines')), ['Old.md']);
  assert.equal(fs.existsSync(path.join(repo, 'routines')), false);
  assert.throws(() => saveRoutine(db, { ...morning, name: 'Old', root }, 0), /already has a routine/);
});

test('a routine file refused by an older omac is read again, unchanged, once omac accepts it; a file still broken is refused once, a valid unchanged one is left alone', (t) => {
  const db = memory();
  const root = projectFolder(t);
  const id = saveRoutine(db, { ...morning, root }, at('2026-11-16T07:00:00'));
  const file = path.join(root, 'routines', 'Morning digest.md');
  fs.writeFileSync(file, '---\ncron: 0 8 * * *\nscript: ./report.sh\n---\n\nRead the report\n');
  syncRoutineFiles(db, root, at('2026-11-16T07:10:00'));
  db.prepare("UPDATE routines SET script = '', prompt = 'Summarise yesterday' WHERE id = ?").run(id);
  db.prepare("UPDATE routine_files SET error = 'unknown key script' WHERE file = ?").run('Morning digest.md');
  assert.deepEqual(syncRoutineFiles(db, root, at('2026-11-16T07:20:00')), [], 'an older refusal is not said again');
  assert.deepEqual([getRoutine(db, id)!.script, getRoutine(db, id)!.prompt], ['./report.sh', 'Read the report']);
  db.prepare('UPDATE routines SET next_at = 42 WHERE id = ?').run(id);
  syncRoutineFiles(db, root, at('2026-11-16T07:30:00'));
  assert.equal(getRoutine(db, id)!.nextAt, 42, 'a valid unchanged file is not written again');
  fs.writeFileSync(file, '---\ncron: 0 8 * * *\nmcp_role: orchestrator\n---\n\nStart tasks\n');
  assert.equal(syncRoutineFiles(db, root, at('2026-11-16T07:40:00')).length, 1);
  assert.deepEqual(syncRoutineFiles(db, root, at('2026-11-16T07:41:00')), [], 'a file still broken is refused once');
  assert.equal(getRoutine(db, id)!.prompt, 'Read the report');
});

test('a handler that leaves no message says what its run did, kept with the run', () => {
  const db = memory();
  registerRoutineHandler('quiet-tally', { finish: () => ({ messageId: null, said: [{ key: 'routine.said.read', params: { n: '84' } }] }) });
  const id = saveRoutine(db, { ...morning, handler: 'quiet-tally' }, at('2026-11-16T07:00:00'));
  assert.equal(finishRun(db, startRun(db, id, 'manual', at('2026-11-16T08:00:00')), { ok: true, text: '[]' }, at('2026-11-16T08:01:00')), null);
  const [run] = listRoutines(db)[0].runs;
  assert.deepEqual([run.status, run.said], ['ok', [{ key: 'routine.said.read', params: { n: '84' } }]]);
  assert.equal(listMessages(db).length, 0);
});

test("a prompt file is shown as a run reads it: the user's own first, no path out of the folders", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-prompts-'));
  try {
    fs.mkdirSync(path.join(home, 'prompts.local', 'routines'), { recursive: true });
    fs.writeFileSync(path.join(home, 'prompts.local', 'routines', 'morning-digest.md'), 'My digest');
    fs.writeFileSync(path.join(home, 'secret.md'), 'no');
    const texts = routinePromptTexts(['morning-digest.md', 'rhythm-watch.md', '../../secret.md', '', 'gone.md'], home);
    assert.deepEqual(Object.keys(texts), ['morning-digest.md', 'rhythm-watch.md']);
    assert.equal(texts['morning-digest.md'], 'My digest');
    assert.match(texts['rhythm-watch.md'], /covered_by/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
