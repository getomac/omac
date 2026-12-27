// omac — a project's checklist (#2108): what there is to do in a project without a repo, one line each, which the user
// writes or tells the companion, then does or hands to the companion or to an agent. Three states: todo, running, done.
// A line handed goes to done only on the word of who has it (lineDone: the MCP tools checklist and line_report), never on
// the end of a turn; otherwise it comes back to todo with why (lineBack). What follows it while it runs is checklistRuns.ts.
// A dated line has one reminder (setLineReminder, watches.ts), set again at each write (synced).
// The only writer of `checklist_lines` and `checklist_sessions`.

import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '@omac/base/db.ts';
import { hasRepo } from '@omac/base/projectFile.ts';
import { parseWhen, setLineReminder } from './watches.ts';

export class Refused extends Error {}

export const HANDS = ['user', 'companion', 'agent'] as const;
export type Hands = (typeof HANDS)[number];
// Why a line came back to do: its agent never started, was cut in its start by a stop of omac, stopped or was stopped, its
// session was removed, it ended without a word, it said it could not, the companion was never told.
export type Back = 'start' | 'cut' | 'stopped' | 'gone' | 'silent' | 'failed' | 'unsent';
export type Line = {
  id: number; root: string; title: string; note: string; due: string; remindAt: number | null; state: 'todo' | 'running' | 'done';
  author: string; created: number; hands: Hands | ''; handedAt: number | null; step: '' | 'asked' | 'starting' | 'live';
  session: string; message: string; thread: string; nudgedAt: number | null; missingAt: number | null; waits: string; doing: string;
  artifact: number | null; result: string; doneAt: number | null; back: Back | ''; backText: string; deleted: boolean; rev: number;
};

export const TITLE_MAX = 300;
export const NOTE_MAX = 20_000;
const SAID_MAX = 600;
// The done lines of each project the cockpit is given with its state; the others are read on demand (doneLines).
export const DONE_SHOWN = 20;
const KEEP_DELETED_SECONDS = 7 * 86400;

const hasTable = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'checklist_lines'").get();

const lineOf = (row: Record<string, any>): Line => ({
  id: row.id, root: row.root, title: row.title, note: row.note, due: row.due, remindAt: row.remind_at ?? null, state: row.state, author: row.author,
  created: row.created, hands: row.hands, handedAt: row.handed_at ?? null, step: row.step, session: row.session, message: row.message, thread: row.thread,
  nudgedAt: row.nudged_at ?? null, missingAt: row.missing_at ?? null, waits: row.waits, doing: row.doing, artifact: row.artifact ?? null, result: row.result,
  doneAt: row.done_at ?? null, back: row.back, backText: row.back_text, deleted: row.deleted_at !== null, rev: row.rev,
});

export function getLine(db: DatabaseSync, id: number): Line | null {
  const row = db.prepare('SELECT * FROM checklist_lines WHERE id = ?').get(id) as Record<string, any> | undefined;
  return row ? lineOf(row) : null;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const cut = (text: string) => { const all = [...oneLine(text)]; return all.length > SAID_MAX ? `${all.slice(0, SAID_MAX - 1).join('')}…` : all.join(''); };

function checkedTitle(given: string): string {
  const title = oneLine(given);
  if (!title) throw new Refused('title: what there is to do, in one line');
  if ([...title].length > TITLE_MAX) throw new Refused(`title: at most ${TITLE_MAX} characters, the rest goes in the note`);
  return title;
}

function checkedNote(given: string): string {
  if (given.length > NOTE_MAX) throw new Refused(`note: at most ${NOTE_MAX} characters`);
  return given.trimEnd();
}

const dayOf = (at: number) => {
  const date = new Date(at * 1000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

// When the line due on DUE is reminded: that day as a reminder without an hour rings (parseWhen), null once past.
function reminderOf(due: string, at: number): number | null {
  if (!due) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Refused('due: a day, YYYY-MM-DD, or empty');
  let when: number;
  try {
    when = parseWhen({ at: due }, at);
  } catch {
    throw new Refused(`due: no such day as ${due}`);
  }
  return when > at ? when : null;
}

const NO_RUN = "step = '', nudged_at = NULL, missing_at = NULL, waits = '', doing = ''";

// In the transaction under way, else in one of its own.
const once = <T>(db: DatabaseSync, work: () => T): T => (db.isTransaction ? work() : transaction(db, work));

// One write: its fields, the line's rev, then its reminder: a line to do keeps one, any other none.
function written(db: DatabaseSync, id: number, sql: string, values: (string | number | null)[], where: string, at: number): Line | null {
  return once(db, () => {
    const changed = db.prepare(`UPDATE checklist_lines SET ${sql}, rev = (SELECT MAX(rev) + 1 FROM checklist_lines) WHERE id = ? AND ${where}`).run(...values, id).changes;
    return Number(changed) ? synced(db, getLine(db, id)!, at) : null;
  });
}

function synced(db: DatabaseSync, line: Line, at: number): Line {
  setLineReminder(db, { root: line.root, line: line.id, dueAt: line.state === 'todo' && !line.deleted ? line.remindAt : null, label: line.title }, at);
  return line;
}

const refusal = (db: DatabaseSync, id: number, why: string): never => {
  const line = getLine(db, id);
  throw new Refused(!line || line.deleted ? `no line ${id}` : why);
};

export type NewLine = { root: string; title: string; note?: string; due?: string; author?: 'user' | 'companion' };
export function addLine(db: DatabaseSync, given: NewLine, at: number): Line {
  const [title, note, due] = [checkedTitle(given.title), checkedNote(given.note ?? ''), given.due ?? ''];
  const remind = reminderOf(due, at);
  return once(db, () => {
    const { lastInsertRowid } = db.prepare(`INSERT INTO checklist_lines (root, title, note, due, remind_at, author, created, rev)
      VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(rev), 0) + 1 FROM checklist_lines))`).run(given.root, title, note, due, remind, given.author ?? 'user', at);
    return synced(db, getLine(db, Number(lastInsertRowid))!, at);
  });
}

// REMINDAT: another hour than the day's usual one (« Later » on its reminder's card), which gives the day too.
export function editLine(db: DatabaseSync, id: number, given: { title?: string; note?: string; due?: string; remindAt?: number }, at: number): Line {
  const line = getLine(db, id);
  if (!line || line.deleted) throw new Refused(`no line ${id}`);
  const title = given.title === undefined ? line.title : checkedTitle(given.title);
  const note = given.note === undefined ? line.note : checkedNote(given.note);
  const due = given.remindAt !== undefined ? dayOf(given.remindAt) : given.due ?? line.due;
  const remind = given.remindAt ?? (due === line.due ? line.remindAt : reminderOf(due, at));
  return written(db, id, 'title = ?, note = ?, due = ?, remind_at = ?', [title, note, due, remind], 'deleted_at IS NULL', at)!;
}

// Ticked by you, or unticked: back to do, whoever did it; its document stays on the line.
export function tickLine(db: DatabaseSync, id: number, done: boolean, at: number): Line {
  const line = done
    ? written(db, id, `state = 'done', done_at = ?, hands = 'user', back = '', back_text = '', result = '', ${NO_RUN}`, [at], "deleted_at IS NULL AND (state = 'todo' OR (state = 'running' AND hands = 'user'))", at)
    : written(db, id, `state = 'todo', done_at = NULL, hands = '', handed_at = NULL, result = '', ${NO_RUN}`, [], "deleted_at IS NULL AND state = 'done'", at);
  return line ?? refusal(db, id, done ? `line ${id} is not to do: it is done, or someone has it` : `line ${id} is not done`);
}

// Removed, for a week: restoreLine brings it back as it was. One under way is taken back first (takeLine).
export function removeLine(db: DatabaseSync, id: number, at: number): Line {
  return written(db, id, 'deleted_at = ?', [at], "deleted_at IS NULL AND (state != 'running' OR hands = 'user')", at) ?? refusal(db, id, `line ${id} is under way: take it back first`);
}
export function restoreLine(db: DatabaseSync, id: number, at: number): Line {
  return written(db, id, 'deleted_at = NULL', [], 'deleted_at IS NOT NULL', at) ?? refusal(db, id, `line ${id} is not removed`);
}

// Handed: to you it is under way at once; to the companion or an agent it is asked, and checklistRuns.ts launches it.
export function handLine(db: DatabaseSync, id: number, hands: Hands, at: number): Line {
  return written(db, id, `state = 'running', hands = ?, handed_at = ?, back = '', back_text = '', session = '', message = '', thread = '', artifact = NULL, result = '', ${NO_RUN.replace("step = ''", 'step = ?')}`,
    [hands, at, hands === 'user' ? '' : 'asked'], "deleted_at IS NULL AND state = 'todo'", at) ?? refusal(db, id, `line ${id} is not to do: it is done, or someone has it`);
}

// The marks of a run, each only on the run it was read on (HANDEDAT): a line taken back, or handed again since, moves by none.
const RUNS = "state = 'running' AND deleted_at IS NULL AND handed_at = ";
const onRun = (db: DatabaseSync, line: Line, sql: string, values: (string | number | null)[], at: number, more = '') =>
  written(db, line.id, sql, values, `${RUNS}${Number(line.handedAt)}${more}`, at);

// Taken to be launched: whether it was this caller's to launch.
export const lineStarting = (db: DatabaseSync, line: Line, at: number) => onRun(db, line, "step = 'starting'", [], at, " AND step = 'asked'");
export function lineLive(db: DatabaseSync, line: Line, by: { session?: string; message?: string; thread?: string }, at: number): Line | null {
  if (by.session) db.prepare('INSERT OR REPLACE INTO checklist_sessions (session, line) VALUES (?, ?)').run(by.session, line.id);
  return onRun(db, line, "step = 'live', session = ?, message = ?, thread = ?", [by.session ?? '', by.message ?? '', by.thread ?? ''], at);
}
export const lineNudged = (db: DatabaseSync, line: Line, message: string, at: number) => onRun(db, line, 'nudged_at = ?, message = ?', [at, message], at);
export const lineMissing = (db: DatabaseSync, line: Line, since: number | null, at: number) => onRun(db, line, 'missing_at = ?', [since], at);
export const lineThread = (db: DatabaseSync, line: Line, thread: string, at: number) => onRun(db, line, 'thread = ?', [thread], at);
export const lineWaits = (db: DatabaseSync, line: Line, waits: string, at: number) => onRun(db, line, `waits = ?${waits ? ', nudged_at = NULL' : ''}`, [waits], at);
export const lineDoing = (db: DatabaseSync, line: Line, doing: string, at: number) => onRun(db, line, 'doing = ?', [doing], at);
export const lineBack = (db: DatabaseSync, line: Line, back: Back, text: string, artifact: number | null, at: number) =>
  onRun(db, line, `state = 'todo', hands = '', back = ?, back_text = ?, artifact = ?, ${NO_RUN}`, [back, cut(text), artifact], at);
export const lineDone = (db: DatabaseSync, line: Line, result: string, artifact: number | null, at: number) =>
  onRun(db, line, `state = 'done', done_at = ?, result = ?, artifact = ?, ${NO_RUN}`, [at, cut(result), artifact], at);

// Taken back by you: to do again, without a reason to say. The line as it was, for its agent to be stopped.
export function takeLine(db: DatabaseSync, id: number, at: number): { was: Line; line: Line } {
  const was = getLine(db, id);
  if (!was || was.deleted) throw new Refused(`no line ${id}`);
  const line = was.state === 'running' ? onRun(db, was, `state = 'todo', hands = '', handed_at = NULL, ${NO_RUN}`, [], at) : null;
  return { was, line: line ?? refusal(db, id, `nobody has line ${id}`) };
}

const rowsOf = (db: DatabaseSync, where: string, ...values: (string | number)[]) => (db.prepare(`SELECT * FROM checklist_lines WHERE ${where}`).all(...values) as Record<string, any>[]).map(lineOf);

// The lines the companion or an agent has now.
export const runningLines = (db: DatabaseSync): Line[] => rowsOf(db, "state = 'running' AND hands IN ('companion', 'agent') AND deleted_at IS NULL ORDER BY handed_at");
export const lineOfSession = (db: DatabaseSync, session: string): Line | null => rowsOf(db, "session = ? AND session != '' ORDER BY handed_at DESC", session)[0] ?? null;
// The folders of the sessions lines were handed to, former runs included: their ends are told by their line alone.
export const lineSessions = (db: DatabaseSync): Set<string> =>
  new Set(hasTable(db) ? (db.prepare('SELECT session FROM checklist_sessions').all() as { session: string }[]).map((row) => row.session) : []);

const OPEN_ORDER = "ORDER BY state = 'todo', CASE WHEN state = 'todo' AND due = '' THEN 1 ELSE 0 END, due, id";
export const openLines = (db: DatabaseSync, root: string): Line[] => rowsOf(db, `root = ? AND state != 'done' AND deleted_at IS NULL ${OPEN_ORDER}`, root);
export const doneLines = (db: DatabaseSync, root: string, limit = 500): Line[] => rowsOf(db, `root = ? AND state = 'done' AND deleted_at IS NULL ORDER BY done_at DESC, id DESC LIMIT ${Math.trunc(limit)}`, root);

// The projects that have a checklist: those without any repo, and any other as long as it holds a line, so that a repo
// added later loses nothing. The one rule: the cockpit and the companion read it here.
export function checklistRoots(db: DatabaseSync): string[] {
  if (!hasTable(db)) return [];
  const rows = db.prepare(`SELECT s.root, EXISTS (SELECT 1 FROM checklist_lines c WHERE c.root = s.root AND c.deleted_at IS NULL) AS lines,
    EXISTS (SELECT 1 FROM project_resources r WHERE r.root = s.root AND r.kind = 'repo') AS repo FROM project_settings s ORDER BY s.root`).all() as { root: string; lines: number; repo: number }[];
  return rows.filter((row) => row.lines || !(row.repo || hasRepo(row.root))).map((row) => row.root);
}

// What the cockpit is given: the projects, their lines open and last done, how many are done in all, the lines removed,
// which the chat that wrote them says so, and the sessions lines were handed to, which the panel leaves to their lines.
export type ChecklistView = { roots: string[]; lines: Line[]; done: Record<string, number>; removed: number[]; sessions: string[] };
export function checklistView(db: DatabaseSync): ChecklistView {
  const roots = checklistRoots(db);
  const done: Record<string, number> = {};
  if (!hasTable(db)) return { roots, lines: [], done, removed: [], sessions: [] };
  for (const row of db.prepare("SELECT root, COUNT(*) AS n FROM checklist_lines WHERE state = 'done' AND deleted_at IS NULL GROUP BY root").all() as { root: string; n: number }[]) done[row.root] = row.n;
  return { roots, lines: roots.flatMap((root) => [...openLines(db, root), ...(done[root] ? doneLines(db, root, DONE_SHOWN) : [])]), done, removed: (db.prepare('SELECT id FROM checklist_lines WHERE deleted_at IS NOT NULL').all() as { id: number }[]).map((row) => row.id), sessions: [...lineSessions(db)] };
}

export function checklistStamp(db: DatabaseSync): string {
  if (!hasTable(db)) return '';
  const row = db.prepare('SELECT COUNT(*) AS n, MAX(rev) AS rev FROM checklist_lines').get() as { n: number; rev: number | null };
  return `${row.n}|${row.rev ?? 0}|${checklistRoots(db).join('|')}`;
}

export const pruneChecklist = (db: DatabaseSync, at: number): number =>
  Number(db.prepare('DELETE FROM checklist_lines WHERE deleted_at < ?').run(at - KEEP_DELETED_SECONDS).changes);
