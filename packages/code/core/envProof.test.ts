import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import {
  LOST_SECONDS, OLD_SECONDS, REASONS, anyRunning, beginProof, emptyRow, endLost, endProof, holdProof, proofDue, proofMachines, proofRow, proofSentence,
  proofState, proofView, seeKey, shotFile, startedLately,
} from './envProof.ts';

const ROOT = '/srv/shop';
const NOW = 1_766_500_000;
const DAY = 86400;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('image')]);
const text = Object.fromEntries(fs.readFileSync(path.join(import.meta.dirname, '../../../i18n/en.tsv'), 'utf-8').split('\n').filter((line) => line.includes('\t')).map((line) => line.split('\t') as [string, string]));

function base() {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return { db, state: tempDir('omac-env-proof-') };
}
const row = (values: Partial<ReturnType<typeof emptyRow>>) => ({ ...emptyRow(ROOT, 'mac'), ...values });

test('a project is never tried, then tried, then ready, old once its environment changed or its proof aged', () => {
  const { db, state } = base();
  const now = () => proofState(proofRow(db, ROOT, 'mac')!, NOW + 60);
  seeKey(db, ROOT, ['mac'], 'k1');
  assert.equal(now(), 'never');
  beginProof(db, ROOT, 'mac', { key: 'k1', order: 'o1', auto: false, now: NOW });
  assert.equal(now(), 'running');
  assert.ok(anyRunning(db, NOW));
  assert.ok(endProof(db, state, ROOT, 'mac', 'o1', { ok: true, http: 200, page: '/shop', seconds: 41, commit: 'abc1234' }, PNG, NOW + 41));
  assert.equal(now(), 'ready');
  const kept = proofRow(db, ROOT, 'mac')!;
  assert.deepEqual(fs.readFileSync(shotFile(state, kept.shot)), PNG);
  assert.equal(proofState(kept, NOW + OLD_SECONDS + 100), 'old');
  seeKey(db, ROOT, ['mac'], 'k2');
  assert.equal(now(), 'old');
});

test('an environment changed during its trial leaves an old proof, not a ready one', () => {
  const { db, state } = base();
  beginProof(db, ROOT, 'mac', { key: 'k1', order: 'o1', auto: false, now: NOW });
  seeKey(db, ROOT, ['mac'], 'k2');
  endProof(db, state, ROOT, 'mac', 'o1', { ok: true }, null, NOW + 5);
  assert.equal(proofState(proofRow(db, ROOT, 'mac')!, NOW + 6), 'old');
});

test('a failure says why and what to do, keeps no capture of the success before it, and stays until a start succeeds', () => {
  const { db, state } = base();
  beginProof(db, ROOT, 'mac', { key: 'k1', order: 'o1', auto: false, now: NOW });
  endProof(db, state, ROOT, 'mac', 'o1', { ok: true }, PNG, NOW + 5);
  const before = proofRow(db, ROOT, 'mac')!.shot;
  beginProof(db, ROOT, 'mac', { key: 'k1', order: 'o2', auto: false, now: NOW + 10 });
  endProof(db, state, ROOT, 'mac', 'o2', { ok: false, reason: 'registry_refused', registry: 'npm.pkg.github.com', status: 401, package: '@acme/ui' }, null, NOW + 20);
  const view = proofView(proofRow(db, ROOT, 'mac')!, text, NOW + OLD_SECONDS * 2);
  assert.equal(view.state, 'repair');
  assert.equal(view.why, 'The registry npm.pkg.github.com refuses @acme/ui (401) on mac.');
  assert.match(view.fix, /On mac, sign in to npm\.pkg\.github\.com/);
  assert.equal(view.shot, '');
  assert.equal(fs.existsSync(shotFile(state, before)), false);
});

test('what a machine answers is kept in closed fields: a log, a token or a foreign file never is', () => {
  const { db, state } = base();
  beginProof(db, ROOT, 'mac', { key: 'k', order: 'o', auto: false, now: NOW });
  endProof(db, state, ROOT, 'mac', 'o', { ok: false, reason: 'registry_refused', registry: 'bob:npm_secret@host', package: 'a b', log: '_authToken=npm_secret', page: '/x?token=npm_secret' }, Buffer.from('<html>'), NOW + 1);
  const kept = proofRow(db, ROOT, 'mac')!;
  assert.deepEqual(JSON.parse(kept.result), { ok: false, reason: 'registry_refused' });
  assert.equal(kept.shot, '');
  beginProof(db, ROOT, 'mac', { key: 'k', order: 'o2', auto: false, now: NOW });
  endProof(db, state, ROOT, 'mac', 'o2', 'nonsense', null, NOW + 1);
  assert.deepEqual(JSON.parse(proofRow(db, ROOT, 'mac')!.result), { ok: false, reason: 'failed' });
});

test('an answer nobody waits for is left out; a trial held keeps the last proof and says why', () => {
  const { db, state } = base();
  assert.equal(endProof(db, state, ROOT, 'mac', 'o1', { ok: true }, null, NOW), false);
  beginProof(db, ROOT, 'mac', { key: 'k', order: 'o1', auto: false, now: NOW });
  assert.equal(endProof(db, state, ROOT, 'mac', 'other', { ok: true }, null, NOW), false);
  endProof(db, state, ROOT, 'mac', 'o1', { ok: true }, null, NOW);
  beginProof(db, ROOT, 'mac', { key: 'k', order: 'o2', auto: false, now: NOW + 1 });
  holdProof(db, ROOT, 'mac', 'mac is short of memory');
  const view = proofView(proofRow(db, ROOT, 'mac')!, text, NOW + 2);
  assert.equal(view.state, 'ready');
  assert.equal(view.note, 'mac is short of memory');
});

test('a trial that never answers is lost', () => {
  const { db, state } = base();
  beginProof(db, ROOT, 'mac', { key: 'k', order: 'o', auto: false, now: NOW });
  endLost(db, state, NOW + LOST_SECONDS - 1);
  assert.equal(proofRow(db, ROOT, 'mac')!.at, null);
  endLost(db, state, NOW + LOST_SECONDS + 1);
  const kept = proofRow(db, ROOT, 'mac')!;
  assert.equal(proofState(kept, NOW + LOST_SECONDS + 2), 'repair');
  assert.equal(JSON.parse(kept.result).reason, 'lost');
});

test('omac tries by itself what was never tried, changed or failed a day ago, once a day, never on this server', () => {
  const ready = { at: NOW - 3 * DAY, ok: 1, seen_key: 'k', proof_key: 'k' };
  assert.equal(proofDue(row({}), NOW), true);
  assert.equal(proofDue(row(ready), NOW), false);
  assert.equal(proofDue(row({ ...ready, seen_key: 'k2' }), NOW), true);
  assert.equal(proofDue(row({ ...ready, seen_key: 'k2', auto_at: NOW - 3600 }), NOW), false);
  assert.equal(proofDue(row({ ...ready, ok: 0, at: NOW - 3600 }), NOW), false);
  assert.equal(proofDue(row({ ...ready, ok: 0 }), NOW), true);
  assert.equal(proofDue(row({ running_since: NOW - 60 }), NOW), false);
  assert.equal(proofDue(row({ machine: 'local' }), NOW), false);
});

test('the machines are the project\'s worker, those that ran its tasks lately, else the freest, never this server beside a worker', () => {
  const { db } = base();
  const started = (task: string, worker: string, at: number, code = 0) =>
    db.prepare("INSERT INTO worker_orders (id, worker, task, name, args, epoch, state, code, at, done_at) VALUES (?, ?, ?, 'task-start', '[]', 1, 'done', ?, ?, ?)").run(task, worker, task, code, at, at);
  started(`${ROOT}#1`, 'mac', NOW - DAY);
  started(`${ROOT}#2`, 'tour', NOW - 20 * DAY);
  started(`${ROOT}-two#3`, 'tour', NOW - 2 * DAY);
  started(`${ROOT}#4`, 'tour', NOW - DAY, 2);
  // A finished task's lease is back to local (#2059): it no longer says where the task ran.
  db.prepare("INSERT INTO task_leases (task, worker, epoch, renewed_at, state) VALUES (?, 'local', 1, ?, 'released')").run(`${ROOT}#1`, NOW - DAY);
  assert.deepEqual(startedLately(db, NOW), [{ root: ROOT, worker: 'mac' }, { root: `${ROOT}-two`, worker: 'tour' }]);
  const workers = ['tour', 'mac'];
  assert.deepEqual(proofMachines({ imposed: '', used: ['mac'], workers }), ['mac']);
  assert.deepEqual(proofMachines({ imposed: '', used: [], workers }), ['tour']);
  assert.deepEqual(proofMachines({ imposed: 'mac', used: ['tour'], workers }), ['mac']);
  assert.deepEqual(proofMachines({ imposed: 'vps', used: ['mac'], workers }), []);
  assert.deepEqual(proofMachines({ imposed: '', used: [], workers: [] }), ['local']);
});

test('every reason has its sentence and its action', () => {
  for (const reason of REASONS) {
    const { why, fix } = proofSentence({ ok: false, reason }, 'mac', text);
    assert.ok(why.length > 15 && fix.length > 15 && !/[{}]/.test(why + fix), reason);
  }
});
