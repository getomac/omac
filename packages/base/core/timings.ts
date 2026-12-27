// omac — how long each action of the cockpit takes (#541): one row per POST /api/act in
// omac.db (actions: when it began, when its main result came, its exit code). Its id goes
// to omac as OMAC_ACTION_ID, so that what the bash does for it carries it too (sent.tsv,
// and action-follows.tsv when a follow-up left in the background ends). Every change is
// exported to actions.tsv in the state dir, which `omac journal` reads (lib/journal.sh):
// started, finished, id, verb, key, code, the latest KEEP actions. omac.db keeps every action for 30 days (#1012: a trace
// of an old transition still finds its action).

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { writeAtomic } from './writeAtomic.ts';

const KEEP = 500;
const ACTIONS_KEEP_SECONDS = 30 * 86400;

export const newActionId = () => randomUUID().replaceAll('-', '').slice(0, 12);

const clean = (text: string) => text.replace(/[\t\r\n]+/g, ' ');

export function actionBegan(db: DatabaseSync, id: string, verb: string, key: string, at: number) {
  db.prepare('INSERT OR REPLACE INTO actions (id, verb, key, started) VALUES (?, ?, ?, ?)').run(id, verb, key, at);
}

export function actionEnded(db: DatabaseSync, dir: string, id: string, code: number, at: number) {
  db.prepare('UPDATE actions SET finished = ?, code = ? WHERE id = ?').run(at, code, id);
  db.prepare('DELETE FROM actions WHERE started < ?').run(at - ACTIONS_KEEP_SECONDS);
  try {
    exportActions(db, dir);
  } catch (error) {
    console.error(`omac: actions.tsv could not be written: ${error}`);
  }
}

export function exportActions(db: DatabaseSync, dir: string) {
  const rows = (db.prepare('SELECT started, finished, id, verb, key, code FROM actions WHERE finished IS NOT NULL ORDER BY started DESC LIMIT ?').all(KEEP) as Record<string, any>[]).reverse();
  const text = rows.map((row) => [row.started.toFixed(3), row.finished.toFixed(3), row.id, clean(row.verb), clean(row.key) || '-', row.code].join('\t') + '\n').join('');
  const file = path.join(dir, 'actions.tsv');
  writeAtomic(file, text);
}

// ── The same action asked twice (#543) ──────────────────────────────────────

// POST /api/act with a key: the page sends the same key again when it did not get the
// answer (a network that dropped it), and gets the answer of the first time instead of a
// second merge or ship. While the first one runs, the second waits for it; its answer is
// kept KEY_KEEP_SECONDS. A refused or busy action is not kept: asked again, it is checked again.
const KEY_KEEP_SECONDS = 86400;
const running = new Map<string, Promise<unknown>>();

export const KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function once<T>(db: DatabaseSync, key: string, at: number, work: () => Promise<T>): Promise<T> {
  const inflight = running.get(key);
  if (inflight) return inflight as Promise<T>;
  const kept = db.prepare('SELECT response FROM action_keys WHERE key = ? AND at >= ?').get(key, at - KEY_KEEP_SECONDS) as { response: string } | undefined;
  if (kept) return Promise.resolve(JSON.parse(kept.response) as T);
  const answer = work().then((response) => {
    try {
      db.prepare('INSERT OR REPLACE INTO action_keys (key, response, at) VALUES (?, ?, ?)').run(key, JSON.stringify(response), at);
      db.prepare('DELETE FROM action_keys WHERE at < ?').run(at - KEY_KEEP_SECONDS);
    } catch (error) {
      console.error(`omac: the answer of action key ${key} could not be kept: ${error}`);
    }
    return response;
  }).finally(() => running.delete(key));
  running.set(key, answer);
  return answer;
}
