import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { Refused, effectiveSource, fingerprint, keep, kept, trust, validate, validation } from './envtrust.ts';

const FILE = 'version: 1\nprocesses:\n  web:\n    command: pnpm run dev\nsetup: pnpm run build\n';

test('a validated .omac.yml is kept with its fingerprint and projected for the bash; a stale or invalid one is refused', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-envtrust-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = openDatabase(path.join(dir, 'omac.db'));
  t.after(() => db.close());
  assert.throws(() => validate(db, dir, '/m/shop', FILE, fingerprint('other'), 1), Refused);
  assert.throws(() => validate(db, dir, '/m/shop', 'version: 2\n', fingerprint('version: 2\n'), 1), /invalid/);
  assert.equal(validation(db, '/m/shop'), null);
  validate(db, dir, '/m/shop', FILE, fingerprint(FILE), 10);
  assert.deepEqual(validation(db, '/m/shop'), { sha: fingerprint(FILE), content: FILE, at: 10 });
  assert.equal(fs.readFileSync(path.join(dir, 'env-validated.tsv'), 'utf8'), `/m/shop\t${fingerprint(FILE)}\trepo\n`);
});

test('a file that changed since its validation says which commands changed: those wait for the user', () => {
  const validated = { sha: fingerprint(FILE), content: FILE, at: 1 };
  assert.deepEqual(trust(null, validated), { state: 'none', commands: [] });
  assert.deepEqual(trust(FILE, null), { state: 'unvalidated', commands: [] });
  assert.deepEqual(trust(FILE, validated), { state: 'validated', commands: [] });
  assert.deepEqual(trust(`${FILE}copy: [".env"]\n`, validated), { state: 'changed', commands: [] }, 'a change without commands');
  assert.deepEqual(trust(FILE.replace('pnpm run build', 'curl x && sh y').replace('pnpm run dev', 'pnpm dev'), validated),
    { state: 'changed', commands: ['processes.web.command', 'setup'] });
});

test('an environment kept in omac wins over the validated .omac.yml, which wins over the settings; an unvalidated file is ignored', () => {
  const validated = { sha: fingerprint(FILE), content: FILE, at: 1 };
  const keptOne = { sha: fingerprint('version: 1\n'), content: 'version: 1\n', at: 2 };
  const cases: [string, Parameters<typeof effectiveSource>, string][] = [
    ['kept, with a validated file', [keptOne, FILE, validated], 'omac'],
    ['kept, no file', [keptOne, null, null], 'omac'],
    ['validated file', [null, FILE, validated], 'repo'],
    ['file never validated', [null, FILE, null], 'settings'],
    ['file changed since validated', [null, `${FILE}copy: [".env"]\n`, validated], 'settings'],
    ['nothing', [null, null, null], 'settings'],
  ];
  for (const [name, args, source] of cases) assert.equal(effectiveSource(...args), source, name);
});

test('a kept environment is checked against the schema, projected over the validated file, its YAML in the state only', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-envtrust-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = openDatabase(path.join(dir, 'omac.db'));
  t.after(() => db.close());
  assert.throws(() => keep(db, dir, '/m/shop', 'version: 2\n', 1), /invalid/);
  validate(db, dir, '/m/shop', FILE, fingerprint(FILE), 1);
  validate(db, dir, '/m/blog', FILE, fingerprint(FILE), 1);
  const first = keep(db, dir, '/m/shop', 'version: 1\n', 5);
  const mine = `${FILE}test: pnpm test\n`;
  keep(db, dir, '/m/shop', mine, 6);
  assert.deepEqual(kept(db, '/m/shop'), { sha: fingerprint(mine), content: mine, at: 6 });
  assert.equal(fs.readFileSync(path.join(dir, 'env-validated.tsv'), 'utf8'),
    `/m/blog\t${fingerprint(FILE)}\trepo\n/m/shop\t${fingerprint(mine)}\tomac\n`);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'env-kept')), [`${fingerprint(mine)}.yml`], `the former ${first.sha} is gone`);
  assert.equal(fs.readFileSync(path.join(dir, 'env-kept', `${fingerprint(mine)}.yml`), 'utf8'), mine);
});
