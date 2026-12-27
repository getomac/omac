// omac — a message you send an agent while it works, held until its turn ends (Queue, after T3 Code)
// rather than given to it at its next step: kept in omac.db, then sent as the chat's feedback once
// its agent is idle or done, one per turn, oldest first (a companion also once only work in the background is left, #1863: turnOver). An agent that waits on you (a question, in its status or in
// its report) keeps it held: it never answers a question.
//
// A message goes queued, sending (a job has it), delivered (the job ended done: its receipt) or failed (the job
// failed, or the server stopped while it sent). It leaves the queue the page shows with its receipt only: a delivered
// one is kept a day to say when the agent was last given one. A failed one is tried again, up to HELD_ATTEMPTS times; one
// the server lost while sending is never sent again (the agent may have read it), it waits for you (#1012, F30).

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { journalEvent } from '@omac/base/store.ts';

export type HeldState = 'queued' | 'sending' | 'delivered' | 'failed';
// THREAD: the thread of the companion of PATH it goes to (#1801, packages/code/core/companionThreads.ts), '' for PATH's agent.
export type Held = { id: string; path: string; text: string; at: number; state: HeldState; attempts: number; receipt: string; job: string; sent_at: number | null; thread: string };
// ORCHESTRATOR '1' for a project's companion; ACTIVITY the kind of what its agent does now (activity/NAME), `waiting` on
// work it left in the background (packages/agents/core/backgroundWork.ts).
// HELD agent-gone (AGENT_GONE): its agent died in its turn, on a worker (#1964).
type Task = { path?: string; agent?: string; agent_status?: string; since?: string | number; asks?: string; held?: string; orchestrator?: string; activity?: string };
// A thread's fork as heldDue reads it: its thread and what its agent does.
export type ForkAgent = Omit<Task, 'path'> & { thread: string };

// The hold of a task whose agent a worker saw die in its turn (packages/code/core/observe.ts): the next message starts it again.
export const AGENT_GONE = 'agent-gone';

export const HELD_ATTEMPTS = 3;
// A text the agent is sent stays under the 20 000 characters a job takes (boardValue): a recap omac queues lists this
// many lines at most, then says how many more and where to read them (#1656); the quiet notices keep their last ones.
export const HELD_LIST_MAX = 40;
const QUIET_KEPT = 10;
const KEEP_DELIVERED_SECONDS = 86400;
// A turn shorter than the watch's pass leaves since before the delivery: an agent still ended this long after it took it.
const SETTLED_SECONDS = 60;
const ENDED = new Set(['idle', 'done']);
const COLUMNS = 'id, path, text, at, state, attempts, receipt, job, sent_at, thread';
const asking = (task: Task) => !!task.asks && task.asks !== '-';

// Whether the agent's turn is over for what it is sent: idle or done; for a companion, also a turn that ended on work in
// the background only (#1863), so that it answers you while its sub-agents work. A task's agent waits for that work (#1842).
export const turnOver = (task: Task) => ENDED.has(task.agent_status ?? '')
  || (task.orchestrator === '1' && task.agent_status === 'working' && task.activity === 'waiting');

// A setting of the agent's session (#1764): its model or its effort, typed as the agent's own slash command between two
// turns (Claude Code's /model and /effort). It opens no turn: the next held message does not wait for one to end, and
// it goes as typed, nothing joined to it (withDigest). A newer one of the same kind replaces the one not sent yet.
const SETTING = /^\/(model|effort) [a-z0-9][a-z0-9.\[\]-]{0,60}$/;
export const isSetting = (text: string) => SETTING.test(text);
const NOT_SETTING = "text NOT LIKE '/model %' AND text NOT LIKE '/effort %'";

// QUIET (#1613): a notice that needs nothing of the agent (a card done without it). It never opens a turn by itself: it
// waits for the next text the agent is sent, which carries it (heldQuiet, quietSaid, heldQuietJoined).
// THREAD: for that thread's fork of PATH's companion rather than PATH's agent.
export function holdMessage(db: DatabaseSync, path: string, text: string, at: number, quiet = false, thread = ''): Held {
  const id = randomUUID().replaceAll('-', '').slice(0, 16);
  db.prepare('INSERT INTO held_messages (id, path, text, at, quiet, thread) VALUES (?, ?, ?, ?, ?, ?)').run(id, path, text, at, quiet ? 1 : 0, thread);
  return { id, path, text, at, state: 'queued', attempts: 0, receipt: '', job: '', sent_at: null, thread };
}

// The model and the effort the agent's next turn runs on, held until its turn ends (or sent at once to an agent idle):
// the change applies from the agent's next turn, the task not restarted. A setting not sent yet of the same kind goes.
export function holdSettings(db: DatabaseSync, path: string, settings: { model?: string; effort?: string }, at: number): Held[] {
  const texts = (['model', 'effort'] as const).filter((kind) => settings[kind]).map((kind) => `/${kind} ${settings[kind]}`);
  const refused = texts.find((text) => !isSetting(text));
  if (refused) throw new Error(`not a model or an effort: ${refused}`);
  return texts.map((text) => {
    db.prepare("DELETE FROM held_messages WHERE path = ? AND state = 'queued' AND text LIKE ?").run(path, `${text.split(' ')[0]} %`);
    return holdMessage(db, path, text, at);
  });
}

// Whether a message saying TEXT was held for PATH since AT, sent or not (#1988: a request cut by a stop was handed).
export const heldSince = (db: DatabaseSync, path: string, text: string, at: number): boolean =>
  !!db.prepare('SELECT 1 FROM held_messages WHERE path = ? AND at >= ? AND instr(text, ?) > 0').get(path, at, text);

// What the page shows: everything not delivered yet, but the quiet notices.
export const heldOf = (db: DatabaseSync, path: string): Held[] =>
  db.prepare(`SELECT ${COLUMNS} FROM held_messages WHERE path = ? AND state != 'delivered' AND quiet = 0 ORDER BY at, rowid`).all(path) as Held[];

// The quiet notices of a worktree not given yet, oldest first.
export const heldQuiet = (db: DatabaseSync, path: string, thread = ''): Held[] =>
  db.prepare(`SELECT ${COLUMNS} FROM held_messages WHERE path = ? AND thread = ? AND state = 'queued' AND quiet = 1 ORDER BY at, rowid`).all(path, thread) as Held[];

// The threads of PATH's companion with a message waiting to go (queued, or failed and tried again).
export const heldThreads = (db: DatabaseSync, path: string): Set<string> =>
  new Set((db.prepare(`SELECT DISTINCT thread FROM held_messages WHERE path = ? AND thread != '' AND state IN ('queued', 'failed', 'sending') AND quiet = 0 AND attempts < ?`).all(path, HELD_ATTEMPTS) as { thread: string }[]).map((row) => row.thread));

// The messages waiting for THREAD given back to PATH's agent (its fork could not start), NOTE joined to the first: how many.
export function heldToMain(db: DatabaseSync, thread: string, note: string): number {
  const rows = db.prepare(`SELECT id FROM held_messages WHERE thread = ? AND state IN ('queued', 'failed') AND quiet = 0 AND attempts < ? ORDER BY at, rowid`).all(thread, HELD_ATTEMPTS) as { id: string }[];
  for (const [index, { id }] of rows.entries()) {
    db.prepare("UPDATE held_messages SET thread = '', state = 'queued', attempts = 0, text = text || ? WHERE id = ?").run(index === 0 && note ? `\n\n${note}` : '', id);
  }
  return rows.length;
}

// When the last message for THREAD went, null before any.
export const heldThreadDelivered = (db: DatabaseSync, thread: string): number | null =>
  (db.prepare("SELECT MAX(sent_at) AS at FROM held_messages WHERE thread = ? AND state = 'delivered'").get(thread) as { at: number | null }).at ?? null;

// The first MAX of LINES, then MORE(n) for the N left out.
export const atMost = (lines: string[], max: number, more: (left: number) => string): string[] =>
  lines.length > max ? [...lines.slice(0, max), more(lines.length - max)] : lines;

// The line a text sent to the agent carries for its quiet notices, one line of omac, the last QUIET_KEPT of them; '' when
// there is none.
export function quietSaid(quiet: Held[]): string {
  if (!quiet.length) return '';
  const earlier = quiet.length > QUIET_KEPT ? `${quiet.length - QUIET_KEPT} earlier ones, then: ` : '';
  return `[omac] Since your last turn, done without you, nothing to do: ${earlier}${quiet.slice(-QUIET_KEPT).map((one) => one.text.replace(/\s*\n\s*/g, ' ').trim()).join(' · ')}`;
}

// The quiet notices given with a text that went: delivered, with it.
export function heldQuietJoined(db: DatabaseSync, ids: string[], at: number) {
  for (const id of ids) {
    if (Number(db.prepare("UPDATE held_messages SET state = 'delivered', receipt = 'given with the next text', sent_at = ? WHERE id = ? AND state = 'queued' AND quiet = 1").run(at, id).changes)) {
      mark(db, id, 'queued', 'delivered', 'given with the next text', at);
    }
  }
}

// The message ID as it stands: null once purged or cancelled.
export const heldById = (db: DatabaseSync, id: string): Held | null =>
  (db.prepare(`SELECT ${COLUMNS} FROM held_messages WHERE id = ?`).get(id) as Held | undefined) ?? null;

// The last messages of a worktree, delivered ones included (kept a day), newest first: what task_summary tells of them.
export const heldRecent = (db: DatabaseSync, path: string, limit = 5): Held[] =>
  db.prepare(`SELECT ${COLUMNS} FROM held_messages WHERE path = ? ORDER BY at DESC, rowid DESC LIMIT ?`).all(path, limit) as Held[];

// Cancelled by you: not while a job is typing it.
export const heldCancel = (db: DatabaseSync, id: string): boolean =>
  Number(db.prepare("DELETE FROM held_messages WHERE id = ? AND state IN ('queued', 'failed')").run(id).changes) > 0;

function mark(db: DatabaseSync, id: string, from: HeldState, to: HeldState, reason: string, at: number) {
  const row = db.prepare('SELECT path FROM held_messages WHERE id = ?').get(id) as { path: string } | undefined;
  if (row) journalEvent(db, 'message', id, 'state', from, to, reason, at, { task: row.path });
}

export function heldSending(db: DatabaseSync, id: string, at: number): boolean {
  const changed = Number(db.prepare("UPDATE held_messages SET state = 'sending', attempts = attempts + 1 WHERE id = ? AND state IN ('queued', 'failed')").run(id).changes) > 0;
  if (changed) mark(db, id, 'queued', 'sending', 'job started', at);
  return changed;
}

// The job could not start (its card was busy): the message goes back, the attempt not counted.
export function heldBack(db: DatabaseSync, id: string, at: number) {
  if (Number(db.prepare("UPDATE held_messages SET state = 'queued', attempts = MAX(attempts - 1, 0) WHERE id = ? AND state = 'sending'").run(id).changes)) mark(db, id, 'sending', 'queued', 'card busy', at);
}

export function heldDelivered(db: DatabaseSync, id: string, receipt: string, at: number) {
  if (!Number(db.prepare("UPDATE held_messages SET state = 'delivered', receipt = ?, sent_at = ? WHERE id = ? AND state = 'sending'").run(receipt, at, id).changes)) return;
  mark(db, id, 'sending', 'delivered', receipt, at);
  db.prepare("DELETE FROM held_messages WHERE state = 'delivered' AND sent_at < ?").run(at - KEEP_DELIVERED_SECONDS);
}

// REFUSED: the text itself was refused (too long…): sent again it would be refused again, so it is not tried again.
export function heldFailed(db: DatabaseSync, id: string, reason: string, at: number, refused = false) {
  const said = refused ? `refused: ${reason}` : reason;
  if (Number(db.prepare(`UPDATE held_messages SET state = 'failed', receipt = ?${refused ? ', attempts = ?' : ''} WHERE id = ? AND state = 'sending'`).run(said, ...(refused ? [HELD_ATTEMPTS] : []), id).changes)) mark(db, id, 'sending', 'failed', said, at);
}

// At the start of the server: what was being sent is not known to have been taken. It is not sent again.
export function heldRecover(db: DatabaseSync, at: number): number {
  const rows = db.prepare("SELECT id FROM held_messages WHERE state = 'sending'").all() as { id: string }[];
  for (const { id } of rows) {
    db.prepare("UPDATE held_messages SET state = 'failed', attempts = ?, receipt = ? WHERE id = ?").run(HELD_ATTEMPTS, 'interrupted while sending: not sent again, check the chat', id);
    mark(db, id, 'sending', 'failed', 'server stopped while sending', at);
  }
  return rows.length;
}

// The daily purge (#1846): a message queued (or failed) more than ORPHAN_SECONDS ago for a path that is no task any more
// (TASKS: every task of the snapshot, those a worker runs included) and no folder here (EXISTS) can never go: a free
// session ended, a task removed. Removed, each said in the journal. An empty TASKS (a snapshot not read yet) removes none.
export const ORPHAN_SECONDS = 86400;
export function pruneOrphanHeld(db: DatabaseSync, tasks: Set<string>, exists: (path: string) => boolean, at: number): number {
  if (!tasks.size) return 0;
  const rows = db.prepare("SELECT id, path, state FROM held_messages WHERE state IN ('queued', 'failed') AND at < ?").all(at - ORPHAN_SECONDS) as { id: string; path: string; state: string }[];
  let removed = 0;
  for (const row of rows) {
    if (tasks.has(row.path) || exists(row.path)) continue;
    db.prepare('DELETE FROM held_messages WHERE id = ?').run(row.id);
    journalEvent(db, 'message', row.id, 'state', row.state, null, 'purged: its path is no task any more', at, { task: row.path });
    removed++;
  }
  return removed;
}

// The message to send now for each worktree whose agent ended its turn: its oldest that can still be sent. The agent
// must have changed status since the last one was delivered (it took that one and ended that turn), else the next
// would land in the same turn, unless it stayed ended SETTLED_SECONDS after it; a question it asks (asks) keeps every
// message held. An agent that died in its turn (AGENT_GONE) has ended it: its message starts it again.
// A thread's message waits on its fork (FORKS), not on PATH's agent: each fork takes one per turn, beside the others.
export function heldDue(db: DatabaseSync, tasks: Task[], now = Date.now() / 1000, forks: ForkAgent[] = []): Held[] {
  const keyOf = (row: { path: string; thread: string }) => (row.thread ? `thread:${row.thread}` : row.path);
  const delivered = new Map((db.prepare(`SELECT path, thread, MAX(sent_at) AS at FROM held_messages WHERE state = 'delivered' AND ${NOT_SETTING} GROUP BY path, thread`).all() as { path: string; thread: string; at: number }[]).map((row) => [keyOf(row), row.at]));
  const sending = new Set((db.prepare("SELECT DISTINCT path, thread FROM held_messages WHERE state = 'sending'").all() as { path: string; thread: string }[]).map(keyOf));
  const agents = [...tasks, ...forks.map(({ thread, ...fork }) => ({ ...fork, path: `thread:${thread}` }))];
  const takes = (task: Task) => task.held === AGENT_GONE || (!!task.agent && turnOver(task) && !asking(task));
  const turnEnded = (task: Task) => !!task.path && takes(task) && !sending.has(task.path)
    && (Number(task.since ?? 0) > (delivered.get(task.path) ?? -Infinity) || now - (delivered.get(task.path) ?? -Infinity) >= SETTLED_SECONDS);
  const ended = new Set(agents.filter(turnEnded).map((task) => task.path));
  const rows = db.prepare(`SELECT ${COLUMNS} FROM held_messages WHERE state IN ('queued', 'failed') AND quiet = 0 AND attempts < ? ORDER BY at, rowid`).all(HELD_ATTEMPTS) as Held[];
  const due = new Map<string, Held>();
  for (const row of rows) if (ended.has(keyOf(row)) && !due.has(keyOf(row))) due.set(keyOf(row), row);
  return [...due.values()];
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, target, file] = process.argv.slice(2);
  if (!stateDir || action !== 'hold' || !target || !file) {
    process.stderr.write('usage: node packages/agents/core/held.ts STATE_DIR hold PATH TEXT_FILE\n');
    process.exit(2);
  }
  const db = openDatabase(path.join(stateDir, 'omac.db'));
  try {
    holdMessage(db, target, fs.readFileSync(file, 'utf8'), Date.now() / 1000);
  } finally {
    db.close();
  }
  fs.writeFileSync(path.join(stateDir, 'held.request'), '');
}
