import { tempDir } from './tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { DAILY_KEPT, MOVE_COPIES_KEPT_DAYS, dailyBackup, dailyCopies, pruneMoveCopies, quickCheck, quickCheckFile, recordQuickCheck } from './backup.ts';
import { migrate, openDatabase } from './db.ts';

const MIGRATIONS = path.join(import.meta.dirname, '..', 'migrations');

function migrationsUpTo(version: number) {
  const folder = tempDir('omac-migrations-');
  for (const name of fs.readdirSync(MIGRATIONS)) {
    if (Number(name.slice(0, 3)) <= version) fs.copyFileSync(path.join(MIGRATIONS, name), path.join(folder, name));
  }
  return folder;
}

const versionOf = (db: DatabaseSync) => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

test('a migration of a base on disk first copies it as omac.db.before-NNN, and drops it once two more migrations have passed', () => {
  const file = path.join(tempDir('omac-backup-'), 'omac.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF');
  migrate(db, migrationsUpTo(66));
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.before-')), []);
  db.prepare('INSERT INTO state_rows (domain, key, position, data) VALUES (?, ?, ?, ?)').run('tasks', '/w/a', 0, '{}');
  for (const version of [67, 68, 69, 70]) migrate(db, migrationsUpTo(version));
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.before-')).sort(), ['omac.db.before-068', 'omac.db.before-069']);
  const copy = new DatabaseSync(`${file}.before-069`, { readOnly: true });
  assert.equal(versionOf(copy), 69);
  assert.deepEqual(copy.prepare('SELECT key FROM state_rows').all().map((row: any) => row.key), ['/w/a']);
  copy.close();
  migrate(db, migrationsUpTo(70));
  assert.ok(fs.existsSync(`${file}.before-069`), 'no migration, no copy taken nor removed');
  db.close();
});

test('a new base is not copied before its first migration', () => {
  const file = path.join(tempDir('omac-backup-'), 'omac.db');
  openDatabase(file).close();
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name !== 'omac.db' && !name.startsWith('omac.db-')), []);
});

test('the daily copy is taken once a day and the last seven are kept', () => {
  const state = tempDir('omac-backup-');
  const db = new DatabaseSync(path.join(state, 'omac.db'));
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE notes (body TEXT); INSERT INTO notes VALUES ('kept')");
  for (let day = 1; day <= 10; day++) {
    const first = dailyBackup(db, state, new Date(2026, 10, day, 3));
    assert.equal(first.made, true);
    assert.equal(dailyBackup(db, state, new Date(2026, 10, day, 15)).made, false);
  }
  assert.equal(DAILY_KEPT, 7);
  assert.deepEqual(dailyCopies(state), [4, 5, 6, 7, 8, 9, 10].map((day) => `omac-2026-11-${String(day).padStart(2, '0')}.db`));
  assert.deepEqual(fs.readdirSync(path.join(state, 'backups')).filter((name) => name.includes('partial')), []);
  const copy = new DatabaseSync(path.join(state, 'backups', 'omac-2026-11-10.db'), { readOnly: true });
  assert.equal(quickCheck(copy).ok, true);
  copy.close();
  db.close();
});

test('a damaged base fails its quick_check without throwing, and the result is recorded for omac doctor', () => {
  const state = tempDir('omac-backup-');
  const file = path.join(state, 'omac.db');
  const healthy = new DatabaseSync(file);
  healthy.exec('PRAGMA page_size = 1024; CREATE TABLE notes (body TEXT); CREATE INDEX notes_body ON notes (body)');
  healthy.exec(`INSERT INTO notes (body) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) SELECT 'note ' || i || ' ${'x'.repeat(50)}' FROM n`);
  healthy.close();
  const bytes = fs.readFileSync(file);
  bytes.fill(0xa5, 1024 * 10, 1024 * 20);
  fs.writeFileSync(file, bytes);
  const result = quickCheck(new DatabaseSync(file));
  assert.equal(result.ok, false);
  assert.ok(result.lines.length > 0 && result.lines[0] !== 'ok');
  recordQuickCheck(state, result, new Date('2026-11-26T10:00:00Z'));
  assert.match(fs.readFileSync(quickCheckFile(state), 'utf-8'), /^2026-11-26T10:00:00\.000Z\tfailed\n/);
  fs.writeFileSync(file, 'not a database at all, and long enough to be read as one header');
  assert.equal(quickCheck(new DatabaseSync(file)).ok, false);
});

test('the daily purge removes the copies of a project move older than their kept days, never the daily ones', () => {
  const state = tempDir('omac-backup-');
  const folder = path.join(state, 'backups');
  fs.mkdirSync(folder, { recursive: true });
  const at = Date.now() / 1000;
  const aged = (name: string, days: number) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, '');
    const when = at - days * 86400;
    fs.utimesSync(file, when, when);
  };
  aged('omac-move-20261201-101010.db', MOVE_COPIES_KEPT_DAYS + 1);
  aged('omac-move-20261213-101010.db', 1);
  aged('omac-2026-12-01.db', MOVE_COPIES_KEPT_DAYS + 1);
  aged('quick-check', MOVE_COPIES_KEPT_DAYS + 1);
  assert.deepEqual(pruneMoveCopies(state, at), ['omac-move-20261201-101010.db']);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['omac-2026-12-01.db', 'omac-move-20261213-101010.db', 'quick-check']);
  assert.deepEqual(pruneMoveCopies(tempDir('omac-backup-'), at), [], 'no backups folder, nothing to do');
});
