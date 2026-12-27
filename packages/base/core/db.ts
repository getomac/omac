// omac — OMAC Core's database: omac.db in the state dir, in WAL mode, for what
// the Core writes itself (the jobs, the usage). The schema is the migrations
// in packages/base/migrations (NNN.sql, applied in order, PRAGMA user_version says how
// far). Before a base on disk climbs a version, a copy of it is taken (backup.ts).

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { copyBeforeMigration, pruneMigrationCopies } from './backup.ts';

export const MIGRATIONS = path.join(import.meta.dirname, '..', 'migrations');

export function migrate(db: DatabaseSync, folder = MIGRATIONS) {
  const userVersion = () => Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  const files = fs.readdirSync(folder).filter((name) => /^[0-9]{3}\.sql$/.test(name)).sort();
  const file = db.location();
  const before = userVersion();
  if (file && files.some((name) => Number(name.slice(0, 3)) > before)) {
    try {
      copyBeforeMigration(db, file, before);
    } catch (error) {
      console.error(`omac: no copy of ${file} before its migration: ${(error as Error).message}`);
    }
  }
  for (const name of files) {
    const version = Number(name.slice(0, 3));
    if (version <= userVersion()) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (version <= userVersion()) {
        db.exec('ROLLBACK');
        continue;
      }
      db.exec(fs.readFileSync(path.join(folder, name), 'utf-8'));
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  if (file && userVersion() > before) pruneMigrationCopies(file, userVersion());
}

// A preview (`omac serve --dev`) opens the running server's base as it is: a
// migration of its branch would move it past what main's next one expects.
export function openDatabase(file: string, { migrating = true } = {}): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  if (migrating) migrate(db);
  return db;
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
