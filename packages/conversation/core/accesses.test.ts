import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { accessLines } from './accesses.ts';
import { addTokenCredential, setOutcome } from './credentials.ts';
import { confirmConnectors } from './sources.ts';

test("the companion's brief names the accounts omac acts with, its project's first, never a secret; none said (#1915)", (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-accesses-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const vault = { db, stateDir };
  assert.match(accessLines(db, '/shop'), /^- none: .*Settings › Accounts/);
  const common = addTokenCredential(vault, { name: 'Agency', type: 'asana', token: 'pat-common-secret' });
  setOutcome(db, common, 'ok', '', 1, 'Agence · team@agency.example');
  const own = addTokenCredential(vault, { name: 'Shop', type: 'slack', root: '/shop', token: 'xoxp-shop-secret' });
  setOutcome(db, own, 'expired', 'revoked', 1, 'Shop · me');
  const lines = accessLines(db, '/shop');
  assert.equal(lines, [
    '- Asana (Agence · team@agency.example): `propose` asana (create, update or complete a task)',
    '- Slack (Shop · me): expired, the user reconnects it in Settings › Accounts',
  ].join('\n'));
  assert.doesNotMatch(lines, /secret/);
  confirmConnectors(db, '/mails', ['gmail'], 1);
  assert.match(accessLines(db, '/mails'), /^- Gmail, through your own claude.ai connector: `propose` mail/, 'read through Claude, the calendar not (#2130)');
  assert.doesNotMatch(accessLines(db, '/other'), /Slack/, "another project's own account is not its");
});
