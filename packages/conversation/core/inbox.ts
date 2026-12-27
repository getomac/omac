// omac — the inbox (#1085): messages that block nothing, left by the agent of a task, the orchestrator or a routine and
// read when the user has time. Kept in omac.db (inbox_messages), written here only: the bash and the MCP tool go
// through this file. Attachments are copied to STATE_DIR/inbox/ID/NAME.
//
//   node packages/conversation/core/inbox.ts STATE_DIR post JSON_FILE   writes the message described by the file and prints its id;
//     exit 1 with the reason on stderr when it is refused (an empty title)

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { warnExpiring, type Notify } from '@omac/agents/tokens.ts';
import { omacCard } from './agentProposals.ts';

export const AUTHOR_KINDS = ['task', 'orchestrator', 'routine', 'omac'] as const;
export type AuthorKind = (typeof AUTHOR_KINDS)[number];

export type NewMessage = {
  authorKind: string;
  author?: string;
  root?: string;
  path?: string;
  number?: number | null;
  title: string;
  body?: string;
  important?: boolean;
  importance?: number | null;
  dueAt?: number | null;
  error?: boolean;
  files?: string[];
  lessonId?: number;
};

export type Message = {
  id: number;
  at: number;
  authorKind: AuthorKind;
  author: string;
  root: string;
  path: string;
  number: number | null;
  title: string;
  body: string;
  files: { name: string }[];
  important: boolean;
  importance: number;
  dueAt: number | null;
  error: boolean;
  read: boolean;
  archived: boolean;
  lesson: { id: number; state: string; text: string } | null;
  cards: number;
};

const LIMIT = 300;

export class Refused extends Error {}

// The names the attachments keep: each file's own, made unique in the message (bilan.pdf, bilan-2.pdf…).
export function attachmentNames(files: string[]): string[] {
  const taken = new Set<string>();
  return files.map((file) => {
    const base = path.basename(file);
    const extension = path.extname(base);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base.slice(0, base.length - extension.length)}-${n}${extension}`;
    taken.add(name);
    return name;
  });
}

// The attachments are copied first, into a folder of their own; the message is then written and the folder given its
// id in one step, so a copy that fails leaves nothing behind, and a send again no double. A folder already under the
// new id belongs to no message (one deleted): it gives way.
export function postMessage(db: DatabaseSync, message: NewMessage, at: number, stateDir?: string): number {
  const title = String(message.title ?? '').trim();
  if (title === '') throw new Refused('an inbox message needs a title');
  if (!(AUTHOR_KINDS as readonly string[]).includes(message.authorKind)) throw new Refused(`unknown author kind: ${message.authorKind}`);
  const files = message.files ?? [];
  const names = attachmentNames(files);
  let staged = '';
  if (stateDir && names.length > 0) {
    fs.mkdirSync(path.join(stateDir, 'inbox'), { recursive: true });
    staged = fs.mkdtempSync(path.join(stateDir, 'inbox', '.new-'));
    try {
      files.forEach((file, index) => fs.copyFileSync(file, path.join(staged, names[index])));
    } catch (error) {
      fs.rmSync(staged, { recursive: true, force: true });
      throw error;
    }
  }
  db.exec('SAVEPOINT inbox_post');
  try {
    const id = Number(
      db
        .prepare('INSERT INTO inbox_messages (at, author_kind, author, root, path, number, title, body, files, important, importance, due_at, error, lesson_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(at, message.authorKind, message.author ?? '', message.root ?? '', message.path ?? '', message.number ?? null, title, message.body ?? '', JSON.stringify(names.map((name) => ({ name }))), message.important ? 1 : 0, message.importance ?? null, message.dueAt ?? null, message.error ? 1 : 0, message.lessonId ?? null).lastInsertRowid,
    );
    if (staged) {
      const folder = path.join(stateDir!, 'inbox', String(id));
      fs.rmSync(folder, { recursive: true, force: true });
      fs.renameSync(staged, folder);
    }
    db.exec('RELEASE inbox_post');
    return id;
  } catch (error) {
    db.exec('ROLLBACK TO inbox_post');
    db.exec('RELEASE inbox_post');
    if (staged) fs.rmSync(staged, { recursive: true, force: true });
    throw error;
  }
}

// The attachments a row lists; none when its column does not read (a line cut short), so the message stays readable.
function filesOf(text: string): { name: string }[] {
  try {
    const files: unknown = JSON.parse(text);
    return Array.isArray(files) ? files.filter((file) => typeof file?.name === 'string').map((file) => ({ name: file.name })) : [];
  } catch {
    return [];
  }
}

type Row = { id: number; at: number; author_kind: string; author: string; root: string; path: string; number: number | null; title: string; body: string; files: string; important: number; importance: number | null; due_at: number | null; error: number; read_at: number | null; archived_at: number | null; lesson_id: number | null; lesson_state: string | null; lesson_text: string | null; cards: number };

// An important message the author gave no importance counts as 2, any other as 1.
export const messageImportance = (importance: number | null | undefined, important: boolean): number => importance ?? (important ? 2 : 1);

export function listMessages(db: DatabaseSync, { archived = false }: { archived?: boolean } = {}): Message[] {
  const rows = db.prepare(`SELECT m.*, l.state AS lesson_state, l.text AS lesson_text, (SELECT COUNT(*) FROM agent_proposals p WHERE p.message_id = m.id) AS cards FROM inbox_messages m LEFT JOIN lessons l ON l.id = m.lesson_id WHERE m.archived_at IS ${archived ? 'NOT ' : ''}NULL ORDER BY m.at DESC, m.id DESC LIMIT ${LIMIT}`).all() as Row[];
  return rows.map((row) => ({
    id: row.id,
    at: row.at,
    authorKind: row.author_kind as AuthorKind,
    author: row.author,
    root: row.root,
    path: row.path,
    number: row.number,
    title: row.title,
    body: row.body,
    files: filesOf(row.files),
    important: row.important === 1,
    importance: messageImportance(row.importance, row.important === 1),
    dueAt: row.due_at,
    error: row.error === 1,
    read: row.read_at !== null,
    archived: row.archived_at !== null,
    lesson: row.lesson_id === null || row.lesson_state === null ? null : { id: row.lesson_id, state: row.lesson_state, text: row.lesson_text ?? '' },
    cards: Number(row.cards),
  }));
}

const placeholders = (ids: number[]) => ids.map(() => '?').join(',');

export function markRead(db: DatabaseSync, ids: number[], read: boolean, at: number): void {
  if (ids.length === 0) return;
  db.prepare(`UPDATE inbox_messages SET read_at = ? WHERE id IN (${placeholders(ids)})`).run(read ? at : null, ...ids);
}

export function archive(db: DatabaseSync, ids: number[], archived: boolean, at: number): void {
  if (ids.length === 0) return;
  db.prepare(`UPDATE inbox_messages SET archived_at = ? WHERE id IN (${placeholders(ids)})`).run(archived ? at : null, ...ids);
}

export function inboxStamp(db: DatabaseSync): string {
  const row = db.prepare('SELECT COUNT(*) AS n, MAX(at) AS at, MAX(COALESCE(read_at, 0)) AS read, MAX(COALESCE(archived_at, 0)) AS archived, SUM(read_at IS NULL) AS unread FROM inbox_messages').get() as { n: number; at: number | null; read: number; archived: number; unread: number | null };
  return `${row.n}|${row.at ?? 0}|${row.read}|${row.archived}|${row.unread ?? 0}`;
}

export function attachmentPath(db: DatabaseSync, stateDir: string, id: number, name: string): string | null {
  const row = db.prepare('SELECT files FROM inbox_messages WHERE id = ?').get(id) as { files: string } | undefined;
  if (!row || !filesOf(row.files).some((file) => file.name === name)) return null;
  const file = path.join(stateDir, 'inbox', String(id), name);
  return fs.existsSync(file) ? file : null;
}

// What the agents brick says to the user (the setup-tokens about to expire, tokens.ts): an important message of omac in
// the inbox, once per title, read, archived or not.
export function inboxNotify(db: DatabaseSync, at: number): Notify {
  return (title, body) => {
    if (db.prepare("SELECT 1 FROM inbox_messages WHERE author_kind = 'omac' AND title = ?").get(title)) return false;
    postMessage(db, { authorKind: 'omac', author: 'omac', title, body, important: true }, at);
    return true;
  };
}

// `card JSON_FILE`: omac's own card of a situation (agentProposals.ts omacCard), `new ID` when posted, `kept ID` when it
// waits already.
if (runAsCommand(import.meta)) {
  const [stateDir, action, jsonFile] = process.argv.slice(2);
  if (!stateDir || !(((action === 'post' || action === 'card') && jsonFile) || action === 'tokens-warn')) {
    process.stderr.write('usage: node packages/conversation/core/inbox.ts STATE_DIR post JSON_FILE | STATE_DIR card JSON_FILE | STATE_DIR tokens-warn < {tokens, now}\n');
    process.exit(2);
  }
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    if (action === 'tokens-warn') {
      const input = JSON.parse(fs.readFileSync(0, 'utf8'));
      const now = input.now ?? Date.now() / 1000;
      process.stdout.write(`${warnExpiring(input.tokens ?? [], now, inboxNotify(db, now))}\n`);
    } else if (action === 'card') {
      const card = omacCard(db, JSON.parse(fs.readFileSync(jsonFile, 'utf8')), Date.now() / 1000);
      process.stdout.write(`${card.fresh ? 'new' : 'kept'} ${card.id}\n`);
    } else process.stdout.write(`${postMessage(db, JSON.parse(fs.readFileSync(jsonFile, 'utf8')), Date.now() / 1000, stateDir)}\n`);
  } catch (error) {
    process.stderr.write(`omac inbox: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  } finally {
    db.close();
  }
}
