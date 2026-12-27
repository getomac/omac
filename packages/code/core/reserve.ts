// omac — one reservation of a task, a PR and a worktree for everything that changes them (#1012, F27): the cockpit's
// jobs, the CLI (`omac reserve`) and the loop take the same rows of omac.db, so that a merge and a feedback, or a clean
// and a push, started at the same time by different callers cannot both run. A reservation takes all its resources or
// none, in one transaction; it is released with its holder, and is void once its holder's process is gone or its time
// is up (a crash never leaves a task locked). Each take and each refusal is a line of the journal (packages/base/core/trace.ts).
//
// node packages/code/core/reserve.ts take STATE_DIR HOLDER VERB TTL PID RESOURCE… | release STATE_DIR HOLDER | list STATE_DIR
// Exit 0 taken, 3 held by another (its holder and verb on stdout), 1 failed.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from '@omac/base/db.ts';
import { journalEvent } from '@omac/base/store.ts';
import { runAsCommand } from '@omac/base/main.ts';

export type Reservation = { resource: string; holder: string; verb: string; pid: number; at: number; expires: number };

export const BUSY_EXIT = 3;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

// The resources a verb on a card touches: the card itself and what it is tied to. A worktree is tied to its PR and its
// issue, so a merge of the PR and a push from the worktree meet on the same rows.
export function resourcesOf(card: { path?: string; root?: string; pr?: string; issue?: string }): string[] {
  const resources: string[] = [];
  if (card.path) resources.push(`wt:${card.path}`);
  if (card.root && card.pr && card.pr !== '-') resources.push(`pr:${card.root}#${card.pr}`);
  if (card.root && card.issue && card.issue !== '-') resources.push(`task:${card.root}#${card.issue}`);
  return resources;
}

export type Taken = { ok: true } | { ok: false; by: Reservation };

// All of RESOURCES for HOLDER, or none: the first one held by someone else is the answer. A holder that takes again
// what it holds keeps it. TTL seconds from NOW.
export function reserve(db: DatabaseSync, resources: string[], holder: string, verb: string, now: number, ttl: number, pid = process.pid): Taken {
  const wanted = [...new Set(resources)].sort();
  const result = transaction(db, (): Taken => {
    const rows = db.prepare('SELECT * FROM reservations').all() as Reservation[];
    for (const row of rows) {
      if (row.expires <= now || !alive(row.pid)) db.prepare('DELETE FROM reservations WHERE resource = ?').run(row.resource);
    }
    for (const resource of wanted) {
      const held = db.prepare('SELECT * FROM reservations WHERE resource = ?').get(resource) as Reservation | undefined;
      if (held && held.holder !== holder) return { ok: false, by: held };
    }
    const upsert = db.prepare('INSERT OR REPLACE INTO reservations (resource, holder, verb, pid, at, expires) VALUES (?, ?, ?, ?, ?, ?)');
    for (const resource of wanted) upsert.run(resource, holder, verb, pid, now, now + ttl);
    return { ok: true };
  });
  const key = wanted[0] ?? holder;
  if (result.ok) journalEvent(db, 'reservation', key, 'holder', null, holder, `take ${verb}`, now, { task: wanted.find((one) => one.startsWith('wt:'))?.slice(3) ?? '' });
  else journalEvent(db, 'reservation', key, 'holder', result.by.holder, holder, `refused ${verb}: held by ${result.by.verb}`, now, { task: wanted.find((one) => one.startsWith('wt:'))?.slice(3) ?? '' });
  return result;
}

export function release(db: DatabaseSync, holder: string, now: number): number {
  const changes = Number(db.prepare('DELETE FROM reservations WHERE holder = ?').run(holder).changes);
  if (changes) journalEvent(db, 'reservation', holder, 'holder', holder, null, 'release', now);
  return changes;
}

export const heldOf = (db: DatabaseSync): Reservation[] => db.prepare('SELECT * FROM reservations ORDER BY at').all() as Reservation[];

if (runAsCommand(import.meta)) {
  const [action, dir, holder, verb, ttl, pid, ...resources] = process.argv.slice(2);
  const file = path.join(dir ?? '', 'omac.db');
  try {
    // No omac.db, no server ever ran here: nothing to share, and a command line must not create the database.
    if (!dir || !fs.existsSync(file)) process.exitCode = ['take', 'release', 'list'].includes(action ?? '') && dir ? 0 : 2;
    else {
      const db = openDatabase(file);
      try {
        const now = Date.now() / 1000;
        if (action === 'take' && holder && verb && resources.length) {
          const taken = reserve(db, resources, holder, verb, now, Number(ttl) || 900, Number(pid) || process.pid);
          if (!taken.ok) {
            console.log(`${taken.by.holder}\t${taken.by.verb}`);
            process.exitCode = BUSY_EXIT;
          }
        } else if (action === 'release' && holder) release(db, holder, now);
        else if (action === 'list') for (const row of heldOf(db)) console.log([row.resource, row.holder, row.verb, row.pid, Math.round(row.expires - now)].join('\t'));
        else process.exitCode = 2;
      } finally {
        db.close();
      }
    }
  } catch (error) {
    console.error(`reserve.ts: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
