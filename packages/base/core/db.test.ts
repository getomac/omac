import { tempDir } from './tempdir.ts';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from './db.ts';

const MIGRATIONS = path.join(import.meta.dirname, '..', 'migrations');

function schemaOf(db: DatabaseSync) {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const objects = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  return { version, objects };
}

function upTo(version: number) {
  const folder = tempDir('omac-migrations-');
  for (const name of fs.readdirSync(MIGRATIONS)) {
    if (Number(name.slice(0, 3)) <= version) fs.copyFileSync(path.join(MIGRATIONS, name), path.join(folder, name));
  }
  return folder;
}

const latest = Math.max(...fs.readdirSync(MIGRATIONS).map((name) => Number(name.slice(0, 3))));

test('migrations are numbered without a gap', () => {
  const numbers = fs.readdirSync(MIGRATIONS).map((name) => Number(name.slice(0, 3))).sort((a, b) => a - b);
  assert.deepEqual(numbers, numbers.map((_, index) => index + 1));
});

test('an empty database and a database one version behind reach the same schema', () => {
  const empty = new DatabaseSync(':memory:');
  migrate(empty);
  assert.equal(schemaOf(empty).version, latest);
  for (let behind = 0; behind < latest; behind++) {
    const partial = new DatabaseSync(':memory:');
    migrate(partial, upTo(behind));
    assert.equal(schemaOf(partial).version, behind);
    migrate(partial);
    assert.deepEqual(schemaOf(partial), schemaOf(empty));
  }
});

test('a failed migration leaves the database at its previous version', () => {
  const folder = upTo(1);
  fs.writeFileSync(path.join(folder, '002.sql'), 'CREATE TABLE half (id INTEGER); NOT SQL;');
  const db = new DatabaseSync(':memory:');
  assert.throws(() => migrate(db, folder));
  const after = schemaOf(db);
  assert.equal(after.version, 1);
  assert.ok(!after.objects.some((object: any) => object.name === 'half'));
});

test('migrating twice changes nothing', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const once = schemaOf(db);
  migrate(db);
  assert.deepEqual(schemaOf(db), once);
});

test('adding shell runs after the issue groups migration preserves existing groups', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, upTo(23));
  db.prepare('INSERT INTO issue_groups (root, number, primary_number, position, action) VALUES (?, ?, ?, ?, ?)').run('/w/shop', '815', '815', 0, 'group-action');
  migrate(db);
  assert.deepEqual(db.prepare('SELECT number, action FROM issue_groups').all().map((row: any) => ({ ...row })), [{ number: '815', action: 'group-action' }]);
  assert.equal((db.prepare('SELECT count(*) AS count FROM shell_runs').get() as { count: number }).count, 0);
  db.close();
});

test('two simultaneous openings of a new database both succeed', async () => {
  const file = path.join(tempDir('omac-open-'), 'omac.db');
  const script = `import { openDatabase } from ${JSON.stringify(path.join(import.meta.dirname, 'db.ts'))}; openDatabase(process.argv[1]);`;
  const opening = () => new Promise<number | null>((resolve) => {
    spawn(process.execPath, ['--input-type=module', '-e', script, file], { stdio: 'inherit' }).on('close', resolve);
  });
  const codes = await Promise.all(Array.from({ length: 6 }, opening));
  assert.deepEqual(codes, codes.map(() => 0));
});

test('a database from before the QA verdicts keeps its rows and gains the qa_verdicts table', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, upTo(19));
  db.prepare('INSERT INTO state_rows (domain, key, position, data) VALUES (?, ?, ?, ?)').run('tasks', '/w/a', 0, '{"stage":"working"}');
  migrate(db);
  assert.equal(schemaOf(db).version, latest);
  assert.deepEqual(db.prepare('SELECT key FROM state_rows').all().map((row: any) => row.key), ['/w/a']);
  assert.equal((db.prepare('SELECT count(*) AS count FROM qa_verdicts').get() as { count: number }).count, 0);
});

test('a database from before the QA calibration keeps its verdicts and gains the qa_outcomes table', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, upTo(24));
  db.prepare('INSERT INTO qa_verdicts (root, number, path, head, verdict, route, reason, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('/p', 7, '/w/a', 'abc', '{}', 'pass', 'why', 1);
  migrate(db);
  assert.equal(schemaOf(db).version, latest);
  assert.equal((db.prepare('SELECT count(*) AS count FROM qa_verdicts').get() as { count: number }).count, 1);
  assert.equal((db.prepare('SELECT count(*) AS count FROM qa_outcomes').get() as { count: number }).count, 0);
});

test('a database from before the objectives keeps its rows and gains the objectives tables', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, upTo(17));
  db.prepare('INSERT INTO state_rows (domain, key, position, data) VALUES (?, ?, ?, ?)').run('tasks', '/w/a', 0, '{"stage":"working"}');
  migrate(db);
  assert.equal(schemaOf(db).version, latest);
  assert.deepEqual(db.prepare('SELECT key FROM state_rows').all().map((row: any) => row.key), ['/w/a']);
  assert.equal((db.prepare('SELECT count(*) AS count FROM objectives').get() as { count: number }).count, 0);
});

test('a database from before the Asana and dedicated WordPress removal loses their settings and column, keeps the rest', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, upTo(70));
  db.prepare('INSERT INTO project_settings (label, root, position, settings) VALUES (?, ?, 0, ?)').run('demo', '/w/demo', JSON.stringify({ PROJECT_DEV: 'x', PROJECT_ASANA: 'https://app.asana.com/0/1/list', PROJECT_WP_WORKTREE: '0', PROJECT_WP_SHARED: '1' }));
  db.prepare("INSERT INTO issues (root, number, title, assignees, labels, position, revision, asana_tasks) VALUES ('/w/demo', 1, 'Title', '', '', 0, '', '42')").run();
  migrate(db, upTo(71));
  assert.deepEqual(JSON.parse((db.prepare('SELECT settings FROM project_settings').get() as { settings: string }).settings), { PROJECT_DEV: 'x' });
  assert.deepEqual(db.prepare('SELECT number, title FROM issues').all().map((row) => ({ ...row })), [{ number: 1, title: 'Title' }]);
  assert.ok(!(db.prepare('PRAGMA table_info(issues)').all() as { name: string }[]).some((column) => column.name === 'asana_tasks'));
});

test('the triage polls become chains of every source card of their project; the other routines stay as they are', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, upTo(97));
  const insert = db.prepare('INSERT INTO routines (name, root, prompt_file, prompt, agent, model, cron, active, handler, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0)');
  insert.run('Tri entrant', '/agency', 'triage-poll.md', '', 'claude', '', '*/30 7-19 * * 1-5', 'triage');
  insert.run('Préparer les décisions', '/agency', 'triage-prepare.md', '', 'claude', '', '15 8-18 * * 1-5', 'triage-prepare');
  insert.run('Morning', '/agency', '', 'Say hello', 'claude', 'sonnet', '0 8 * * *', '');
  migrate(db);
  assert.deepEqual(db.prepare('SELECT name, chain, sources, prompt_file, model, handler FROM routines ORDER BY id').all().map((row: any) => ({ ...row })), [
    { name: 'Tri entrant', chain: 1, sources: '[]', prompt_file: 'triage-chain.md', model: '', handler: 'triage' },
    { name: 'Préparer les décisions', chain: 0, sources: '[]', prompt_file: 'triage-prepare.md', model: '', handler: 'triage-prepare' },
    { name: 'Morning', chain: 0, sources: '[]', prompt_file: '', model: 'sonnet', handler: '' },
  ]);
  db.close();
});
