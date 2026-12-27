// omac — `node packages/base/core/trace.ts STATE_DIR KEY [--json]` (#1012, F34): one chronology that explains how a task, a PR, an
// agent session or an action got where it is. It starts from KEY (a worktree path, `root#pr`, an agent session or an
// action id) and follows what the transitions link to it, round after round: the task of a PR, the session of a turn,
// the action that moved a row. It reads omac.db only: the transitions with their cause, the actions, what ran after
// them, the held messages and the reservations.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './db.ts';
import { runAsCommand } from './main.ts';

export type TraceEvent = { at: number; kind: 'transition' | 'action' | 'follow' | 'message'; key: string; summary: string; cause: Record<string, string> };

const ROUNDS = 4;
const LINKS = ['key', 'task', 'pr', 'session', 'action', 'head'] as const;

const marks = (values: Iterable<string>) => [...values].map(() => '?').join(', ');
const shown = (value: unknown) => (value === null || value === undefined || value === '' ? '∅' : String(value));

export function trace(db: DatabaseSync, start: string): TraceEvent[] {
  const known = new Set<string>([start]);
  const transitions = new Map<number, Record<string, any>>();
  for (let round = 0; round < ROUNDS; round++) {
    const ids = [...known];
    const sql = `SELECT * FROM transitions WHERE key IN (${marks(ids)}) OR task IN (${marks(ids)}) OR pr IN (${marks(ids)}) OR session IN (${marks(ids)}) OR action IN (${marks(ids)}) OR head IN (${marks(ids)}) ORDER BY id`;
    const rows = db.prepare(sql).all(...ids, ...ids, ...ids, ...ids, ...ids, ...ids) as Record<string, any>[];
    const before = known.size;
    for (const row of rows) {
      transitions.set(row.id, row);
      for (const link of LINKS) if (row[link] && row.domain !== 'agent-seen') known.add(String(row[link]));
    }
    if (known.size === before) break;
  }
  const ids = [...known];
  const events: TraceEvent[] = [];
  for (const row of transitions.values()) {
    const cause: Record<string, string> = {};
    for (const name of ['source', 'build', 'event', 'task', 'session', 'turn', 'pr', 'head', 'run', 'action']) if (row[name]) cause[name] = String(row[name]);
    const change = row.field ? `${row.field}: ${shown(row.before)} → ${shown(row.after)}` : row.after === null ? 'gone' : `appeared (${shown(row.after)})`;
    events.push({ at: row.at, kind: 'transition', key: `${row.domain} ${row.key}`, summary: `${change} (${row.reason})`, cause });
  }
  const actions = db.prepare(`SELECT * FROM actions WHERE id IN (${marks(ids)}) OR key IN (${marks(ids)}) ORDER BY started`).all(...ids, ...ids) as Record<string, any>[];
  for (const action of actions) {
    events.push({ at: action.started, kind: 'action', key: `action ${action.id}`, summary: `${action.verb} ${action.key} began`, cause: { action: action.id } });
    if (action.finished !== null) events.push({ at: action.finished, kind: 'action', key: `action ${action.id}`, summary: `${action.verb} ended with code ${action.code}`, cause: { action: action.id } });
  }
  const follows = db.prepare(`SELECT * FROM follows WHERE job IN (${marks(ids)}) OR id IN (${marks(ids)}) ORDER BY at`).all(...ids, ...ids) as Record<string, any>[];
  for (const follow of follows) {
    events.push({ at: follow.done_at ?? follow.at, kind: 'follow', key: `follow ${follow.id}`, summary: `${follow.verb} ${follow.state}${follow.attempts > 1 ? ` after ${follow.attempts} attempts` : ''}${follow.error ? `: ${follow.error}` : ''}`, cause: { action: follow.job } });
  }
  const messages = db.prepare(`SELECT * FROM held_messages WHERE path IN (${marks(ids)}) ORDER BY at`).all(...ids) as Record<string, any>[];
  for (const message of messages) {
    events.push({ at: message.sent_at ?? message.at, kind: 'message', key: `message ${message.id}`, summary: `held message ${message.state}${message.receipt ? ` (${message.receipt})` : ''}`, cause: { task: message.path } });
  }
  return events.sort((one, other) => one.at - other.at);
}

export function formatTrace(events: TraceEvent[]): string {
  return events.map((event) => {
    const cause = Object.entries(event.cause).map(([name, value]) => `${name}=${value}`).join(' ');
    return `${new Date(event.at * 1000).toISOString()}\t${event.kind}\t${event.key}\t${event.summary}${cause ? `\t${cause}` : ''}\n`;
  }).join('');
}

if (runAsCommand(import.meta)) {
  const args = process.argv.slice(2).filter((arg) => arg !== '--json');
  const [dir, key] = args;
  if (!dir || !key) {
    console.error('usage: trace.ts STATE_DIR KEY [--json]');
    process.exitCode = 2;
  } else if (!fs.existsSync(path.join(dir, 'omac.db'))) {
    console.error('omac journal --trace: no omac.db yet');
    process.exitCode = 1;
  } else {
    const db = openDatabase(path.join(dir, 'omac.db'), { migrating: false });
    try {
      const events = trace(db, key);
      process.stdout.write(process.argv.includes('--json') ? JSON.stringify(events) + '\n' : formatTrace(events));
    } finally {
      db.close();
    }
  }
}
