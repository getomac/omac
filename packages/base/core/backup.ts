// omac — the copies of omac.db (#1390): one before each migration (omac.db.before-NNN, NNN the version it leaves,
// kept until two more versions have passed), one a day (STATE/backups/omac-YYYY-MM-DD.db, the last 7 kept), and the
// PRAGMA quick_check of omac serve's start, written to STATE/backups/quick-check for omac doctor. A copy is a
// VACUUM INTO: a read of a snapshot, that WAL writers do not wait on. Nothing is restored or blocked by itself.
// `node packages/base/core/backup.ts daily STATE` takes the day's copy in its own process, off omac serve's event loop.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DAILY_KEPT = 7;
export const MOVE_COPIES_KEPT_DAYS = 7;
export const MIGRATION_COPIES_KEPT_VERSIONS = 2;

const pad = (version: number) => String(version).padStart(3, '0');

// Written to a temporary name and renamed: two processes migrating at once never leave a half copy under the real name.
export function vacuumInto(db: DatabaseSync, target: string) {
  if (fs.existsSync(target)) return false;
  const partial = `${target}.partial-${process.pid}`;
  fs.rmSync(partial, { force: true });
  try {
    db.prepare('VACUUM INTO ?').run(partial);
    if (fs.existsSync(target)) return false;
    fs.renameSync(partial, target);
    return true;
  } finally {
    fs.rmSync(partial, { force: true });
  }
}

export function copyBeforeMigration(db: DatabaseSync, file: string, fromVersion: number) {
  if (fromVersion <= 0) return null;
  const target = `${file}.before-${pad(fromVersion)}`;
  return vacuumInto(db, target) ? target : null;
}

export function pruneMigrationCopies(file: string, currentVersion: number) {
  const folder = path.dirname(file);
  const prefix = `${path.basename(file)}.before-`;
  const removed: string[] = [];
  for (const name of fs.readdirSync(folder)) {
    if (!name.startsWith(prefix)) continue;
    const version = Number(name.slice(prefix.length));
    if (!/^[0-9]{3}$/.test(name.slice(prefix.length)) || version >= currentVersion - MIGRATION_COPIES_KEPT_VERSIONS) continue;
    fs.rmSync(path.join(folder, name), { force: true });
    removed.push(name);
  }
  return removed;
}

export const backupsDir = (stateDir: string) => path.join(stateDir, 'backups');

const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function dailyCopies(stateDir: string) {
  try {
    return fs.readdirSync(backupsDir(stateDir)).filter((name) => /^omac-[0-9]{4}-[0-9]{2}-[0-9]{2}\.db$/.test(name)).sort();
  } catch {
    return [];
  }
}

export function dailyBackup(db: DatabaseSync, stateDir: string, date = new Date()) {
  const folder = backupsDir(stateDir);
  fs.mkdirSync(folder, { recursive: true });
  const target = dailyCopyOf(stateDir, date);
  const started = Date.now();
  const made = vacuumInto(db, target);
  const ms = Date.now() - started;
  const copies = dailyCopies(stateDir);
  const removed = copies.slice(0, Math.max(0, copies.length - DAILY_KEPT));
  for (const name of removed) fs.rmSync(path.join(folder, name), { force: true });
  return { target, made, ms, removed };
}

// The copies a project move takes (omac-move-<stamp>.db, projectMove.ts): kept MOVE_COPIES_KEPT_DAYS days by their date
// on disk, then removed by the daily purge (#1846). The names removed.
export function pruneMoveCopies(stateDir: string, at: number) {
  const folder = backupsDir(stateDir);
  const removed: string[] = [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (!/^omac-move-[A-Za-z0-9._-]+\.db$/.test(name)) continue;
    const file = path.join(folder, name);
    if (fs.statSync(file).mtimeMs / 1000 >= at - MOVE_COPIES_KEPT_DAYS * 86400) continue;
    fs.rmSync(file, { force: true });
    removed.push(name);
  }
  return removed;
}

export const dailyCopyOf = (stateDir: string, date = new Date()) => path.join(backupsDir(stateDir), `omac-${localDay(date)}.db`);

// omac serve's daily copy: a minute after it starts, then each hour, a process takes the day's copy when it is missing.
// AFTER_COPY runs once that copy is taken (the daily purges, purge.ts): nothing is removed without a copy of the day before.
export function startDailyBackups(stateDir: string, { firstAfterMs = 60_000, everyMs = 3_600_000, afterCopy = () => {} } = {}) {
  let running = false;
  const take = () => {
    if (running || fs.existsSync(dailyCopyOf(stateDir))) return;
    running = true;
    execFile(process.execPath, [import.meta.filename, 'daily', stateDir], { timeout: 600_000 }, (error, stdout, stderr) => {
      running = false;
      if (stdout.trim()) console.log(stdout.trim());
      if (error) console.error(`omac serve: daily copy of omac.db: ${stderr.trim() || error.message}`);
      else if (fs.existsSync(dailyCopyOf(stateDir))) afterCopy();
    });
  };
  setTimeout(take, firstAfterMs).unref();
  setInterval(take, everyMs).unref();
}

export const quickCheckFile = (stateDir: string) => path.join(backupsDir(stateDir), 'quick-check');

// The result as SQLite says it ("ok", or one line per problem); a base that cannot even be read says why.
export function quickCheck(db: DatabaseSync) {
  try {
    const rows = db.prepare('PRAGMA quick_check').all() as Record<string, unknown>[];
    const lines = rows.map((row) => String(Object.values(row)[0] ?? ''));
    return { ok: lines.length === 1 && lines[0] === 'ok', lines };
  } catch (error) {
    return { ok: false, lines: [(error as Error).message] };
  }
}

export function recordQuickCheck(stateDir: string, result: { ok: boolean; lines: string[] }, at = new Date()) {
  fs.mkdirSync(backupsDir(stateDir), { recursive: true });
  fs.writeFileSync(quickCheckFile(stateDir), `${at.toISOString()}\t${result.ok ? 'ok' : 'failed'}\n${result.lines.slice(0, 20).join('\n')}\n`);
}

if (import.meta.main) {
  const [verb, stateDir] = process.argv.slice(2);
  if (verb !== 'daily' || !stateDir) {
    console.error('usage: node packages/base/core/backup.ts daily STATE');
    process.exit(2);
  }
  const db = new DatabaseSync(path.join(stateDir, 'omac.db'), { readOnly: true });
  const { target, made, ms, removed } = dailyBackup(db, stateDir);
  db.close();
  if (made) console.log(`omac serve: omac.db copied to ${target} in ${ms} ms${removed.length ? `, removed ${removed.join(' ')}` : ''}`);
}
