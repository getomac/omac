// omac — the devices file of a push channel (webpush.tsv, apns.tsv): one line per device, tab-separated columns, 0600,
// rewritten whole under a lock directory, so the server and lib/phone.sh's sends never lose each other's change.

import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

const LOCK_WAIT_MS = 10000;
const LOCK_STALE_MS = 30000;

// The lock is waited for without holding the server's event loop: another request runs meanwhile. WAIT_MS for a lock
// held across a network call.
export async function locked<T>(file: string, work: () => T | Promise<T>, waitMs = LOCK_WAIT_MS): Promise<T> {
  const lock = file + '.lockdir';
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.rmdirSync(lock);
      } catch {}
      if (Date.now() > deadline) throw new Error(`${path.basename(file)} is locked`);
      await delay(20);
    }
  }
  try {
    return await work();
  } finally {
    fs.rmdirSync(lock);
  }
}

// The lines with at least MINIMUM fields, by column name; a column the line does not have yet is ''. A file not there
// has none; any other read error throws, so a rewrite never starts from an empty list it did not read.
export function readRows<C extends string>(file: string, columns: readonly C[], minimum: number): Record<C, string>[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter((line) => line.split('\t').length >= minimum).map((line) => {
    const fields = line.split('\t');
    return Object.fromEntries(columns.map((column, i) => [column, fields[i] ?? ''])) as Record<C, string>;
  });
}

export function writeRows<C extends string>(file: string, columns: readonly C[], rows: Record<C, string>[]) {
  writeAtomic(file, rows.map((row) => columns.map((column) => row[column] ?? '').join('\t') + '\n').join(''), { mode: 0o600 });
}

export function today(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
