// omac — the lessons of a project (#1131): short sentences the agents learned, proposed by an agent (omac report --lesson, the
// MCP tool lesson_propose), accepted by the user in the inbox, then added to the brief of every agent of the project. Kept in
// omac.db (lessons), written here only. A lesson belongs to its root and is never shown to another project.
// Where a lesson applies is one rule (lessonRoots, #1906): a lesson kept at a repo's checkout is that repo's, one at a project's
// root the whole project's; a project's tab shows its own and its repos', a repo's brief gets its own and its project's.
// The agent of a task on a worker proposes it with its report, which the Core applies (packages/workers/core/relay.ts).
// In a project folder that has no repo at its root (#1524), the accepted lessons are its lessons.md, one a line, the source of
// which are active: a line added by hand is an active lesson, a line removed archives it. The proposed and refused ones and the
// counters stay in omac.db, tied to a line by its text. A project whose root is a repo keeps them in omac.db alone.
// A lesson has a scope (#1508): '' for every agent of the project, 'triage' for the incoming triage's poll and preparation
// alone (a preference, seeded by the metier or learned from the answers); each scope has its own budget of bytes.
//
//   node packages/conversation/core/lessons.ts STATE_DIR propose JSON_FILE   proposes the lesson described by the file, prints its id (nothing when it is a duplicate)
//   node packages/conversation/core/lessons.ts STATE_DIR inject ROOT MAX     prints the active lessons of ROOT of scope '' within MAX bytes and counts the injection
//   node packages/conversation/core/lessons.ts STATE_DIR list ROOT           prints one line per lesson: id, state, injections, last injection, text
//   node packages/conversation/core/lessons.ts STATE_DIR check JSON_FILE     checks the lesson described by the file as a proposal would, writes nothing

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { folderWritten, useFolderCommits } from '@omac/base/folderGit.ts';
import { isProjectFolder } from '@omac/base/projectFile.ts';
import { roleOf } from '@omac/base/projectResources.ts';
import { postMessage } from './inbox.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export const SOURCES = ['review', 'ci', 'user', 'agent', 'triage'] as const;
export const SCOPES = ['', 'triage'] as const;
export const STATES = ['proposed', 'active', 'archived', 'refused'] as const;
export type Source = (typeof SOURCES)[number];
export type State = (typeof STATES)[number];
export type Scope = (typeof SCOPES)[number];

export type Lesson = {
  id: number;
  root: string;
  text: string;
  source: Source;
  scope: Scope;
  path: string;
  number: number | null;
  state: State;
  at: number;
  decidedAt: number | null;
  lastInjectedAt: number | null;
  injections: number;
};

export type NewLesson = { root: string; text: string; source: string; scope?: string; path?: string; number?: number | null };

export const MAX_CHARS = 300;
export const DEFAULT_MAX_BYTES = 8000;
const SIMILAR = 0.8;

export class Refused extends Error {}

const SECRET_PATTERNS = [
  /github_pat_[A-Za-z0-9_]+/,
  /sk-(ant-)?[A-Za-z0-9_-]{16,}/,
  /(A3T[A-Z0-9]|AKIA|ASIA)[A-Z0-9]{16}/,
  /gh[pousr]_[A-Za-z0-9]{8,}/,
  /Bearer +[A-Za-z0-9._~+/=-]{8,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /[A-Za-z0-9_.-]*(secret|token|password|passwd|api[_-]?key|private[_-]?key)[A-Za-z0-9_.-]*\s*[=:]\s*\S{6,}/i,
];

export const looksLikeSecret = (text: string): boolean => SECRET_PATTERNS.some((pattern) => pattern.test(text));

const clean = (text: string): string => String(text ?? '').replace(/\s+/g, ' ').trim();

const words = (text: string): Set<string> =>
  new Set(
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );

export const normalized = (text: string): string => [...words(text)].join(' ');

export function similarity(a: string, b: string): number {
  const left = words(a);
  const right = words(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / (left.size + right.size - shared);
}

type Row = { id: number; root: string; text: string; source: string; scope: string; path: string; number: number | null; state: string; at: number; decided_at: number | null; last_injected_at: number | null; injections: number };

const toLesson = (row: Row): Lesson => ({
  id: row.id,
  root: row.root,
  text: row.text,
  source: row.source as Source,
  scope: row.scope as Scope,
  path: row.path,
  number: row.number,
  state: row.state as State,
  at: row.at,
  decidedAt: row.decided_at,
  lastInjectedAt: row.last_injected_at,
  injections: row.injections,
});

const byId = (db: DatabaseSync, id: number): Lesson => {
  const row = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new Refused(`no lesson ${id}`);
  return toLesson(row);
};

const marks = (values: readonly unknown[]) => values.map(() => '?').join(',');

// The roots whose lessons apply at ROOT (#1906): ROOT itself, the repos of the project at ROOT, and the projects that have
// ROOT as a repo. The brief, the project's tab, the To-do card and the duplicate check all read this one rule.
export function lessonRoots(db: DatabaseSync, root: string): string[] {
  const rows = db.prepare("SELECT ref AS one FROM project_resources WHERE kind = 'repo' AND root = ? UNION SELECT root FROM project_resources WHERE kind = 'repo' AND ref = ?").all(root, root) as { one: string }[];
  return [...new Set([root, ...rows.map((row) => row.one)])];
}

const lessonsAt = (db: DatabaseSync, roots: readonly string[], states: readonly State[]): Lesson[] =>
  (db.prepare(`SELECT * FROM lessons WHERE root IN (${marks(roots)}) AND state IN (${marks(states)}) ORDER BY at DESC, id DESC`).all(...roots, ...states) as Row[]).map(toLesson);

// The lessons kept at ROOT itself.
export function listLessons(db: DatabaseSync, root: string, states: readonly State[] = ['active', 'archived']): Lesson[] {
  return lessonsAt(db, [root], states);
}

// A lesson as a project shows it: REPO, the role of the repo it was kept at, '' for the project itself.
export type ProjectLesson = Lesson & { repo: string };
const STATE_ORDER: State[] = ['proposed', 'active', 'archived'];

// The lessons of the project at ROOT and of its repos for its tab: the proposed ones first (to accept or refuse), then the
// active, then the archived, newest first in each; the refused ones are left out.
export function projectLessons(db: DatabaseSync, root: string): ProjectLesson[] {
  return lessonsAt(db, lessonRoots(db, root), STATE_ORDER)
    .sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state))
    .map((lesson) => ({ ...lesson, repo: lesson.root === root ? '' : roleOf(lesson.root) }));
}

// The project a lesson kept at ROOT shows under: a project that has ROOT as a repo (one other than ROOT first), else ROOT.
export function lessonProject(db: DatabaseSync, root: string): string {
  const row = db.prepare("SELECT root FROM project_resources WHERE kind = 'repo' AND ref = ? ORDER BY root = ref, position, id LIMIT 1").get(root) as { root: string } | undefined;
  return row?.root ?? root;
}

// Every proposed lesson, with its project and its repo, for the To-do feed.
export function proposedLessons(db: DatabaseSync): (ProjectLesson & { project: string })[] {
  return (db.prepare("SELECT * FROM lessons WHERE state = 'proposed' ORDER BY at DESC, id DESC").all() as Row[]).map(toLesson).map((lesson) => {
    const project = lessonProject(db, lesson.root);
    return { ...lesson, project, repo: lesson.root === project ? '' : roleOf(lesson.root) };
  });
}

// The lessons an agent of a task proposed on this machine and that wait there (#1906): on a worker, those of before its
// report carried them to the Core, sent there once.
export function strandedLessons(db: DatabaseSync): Lesson[] {
  return (db.prepare("SELECT * FROM lessons WHERE state = 'proposed' AND source = 'agent' AND path != '' ORDER BY id").all() as Row[]).map(toLesson);
}

// The one rule of the budget (#2086), read by the brief, the project's tab and the tidying asked of the companion: the lessons
// decided last come first, as many as fit in maxBytes; the others stay active and are left out of the brief.
function withinBudget(lessons: readonly Lesson[], maxBytes: number): { given: Lesson[]; left: Lesson[]; used: number } {
  const newest = [...lessons].sort((a, b) => (b.decidedAt ?? b.at) - (a.decidedAt ?? a.at) || b.id - a.id);
  let used = 0;
  let fits = 0;
  for (const [index, lesson] of newest.entries()) {
    used += Buffer.byteLength(lesson.text) + 3;
    if (used <= maxBytes) fits = index + 1;
  }
  return { given: newest.slice(0, fits), left: newest.slice(fits), used };
}

// What the lessons of the project at ROOT take of the budget: USED, the bytes of its fullest brief (each of its repos has its
// own, else ROOT's; each scope too), and LEFT, the active lessons a brief leaves out.
export type LessonsBudget = { used: number; max: number; left: number[] };
export function lessonsBudget(db: DatabaseSync, root: string, max = DEFAULT_MAX_BYTES): LessonsBudget {
  const repos = (db.prepare("SELECT ref FROM project_resources WHERE kind = 'repo' AND root = ?").all(root) as { ref: string }[]).map((row) => row.ref);
  const left = new Set<number>();
  let used = 0;
  for (const brief of repos.length ? repos : [root]) {
    const active = lessonsAt(db, lessonRoots(db, brief), ['active']);
    for (const scope of SCOPES) {
      const budget = withinBudget(active.filter((lesson) => lesson.scope === scope), max);
      used = Math.max(used, budget.used);
      for (const lesson of budget.left) left.add(lesson.id);
    }
  }
  return { used, max, left: [...left] };
}

const validate = (text: string): string => {
  const sentence = clean(text);
  if (sentence === '') throw new Refused('a lesson needs a text');
  if (sentence.length > MAX_CHARS) throw new Refused(`a lesson is one sentence of ${MAX_CHARS} characters at most`);
  return sentence;
};

// LESSON checked as a proposal is: its text, its project, its source, its scope, no secret. Its sentence and scope.
export function checkLesson(lesson: NewLesson): { text: string; scope: string } {
  const text = validate(lesson.text);
  if (!lesson.root) throw new Refused('a lesson needs its project');
  if (!(SOURCES as readonly string[]).includes(lesson.source)) throw new Refused(`unknown source: ${lesson.source}`);
  const scope = lesson.scope ?? '';
  if (!(SCOPES as readonly string[]).includes(scope)) throw new Refused(`unknown scope: ${scope}`);
  if (looksLikeSecret(text)) throw new Refused('a lesson cannot hold a secret');
  return { text, scope };
}

// Whether the project at ROOT has a lesson saying TEXT, or nearly, whatever its state.
export function lessonKnown(db: DatabaseSync, root: string, text: string): boolean {
  const roots = lessonRoots(db, root);
  const known = db.prepare(`SELECT text FROM lessons WHERE root IN (${marks(roots)})`).all(...roots) as { text: string }[];
  return known.some((row) => normalized(row.text) === normalized(text) || similarity(row.text, text) >= SIMILAR);
}

// A lesson is proposed, never active: the user accepts it from the inbox. Returns its id, or null when the project already has
// it (active, proposed, archived or refused, same words or nearly, at any of its lessonRoots).
export function proposeLesson(db: DatabaseSync, lesson: NewLesson, at: number): number | null {
  const { text, scope } = checkLesson(lesson);
  if (lessonKnown(db, lesson.root, text)) return null;
  const id = Number(
    db.prepare('INSERT INTO lessons (root, text, source, scope, path, number, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(lesson.root, text, lesson.source, scope, lesson.path ?? '', lesson.number ?? null, 'proposed', at).lastInsertRowid,
  );
  postMessage(
    db,
    { authorKind: 'task', author: lesson.source, root: lesson.root, path: lesson.path ?? '', number: lesson.number ?? null, title: text, body: '', lessonId: id },
    at,
  );
  return id;
}

const settleCard = (db: DatabaseSync, id: number, at: number) => {
  db.prepare('UPDATE inbox_messages SET read_at = COALESCE(read_at, ?), archived_at = COALESCE(archived_at, ?) WHERE lesson_id = ?').run(at, at, id);
};

// Accepting and editing are one verb: the text given, when there is one, replaces the proposal. The secret is checked here,
// so that nothing active escapes it. The budget refuses nothing (#2086): past it, the oldest leave the brief (withinBudget).
export function acceptLesson(db: DatabaseSync, id: number, at: number, text?: string): Lesson {
  syncLessonsFile(db, byId(db, id).root, at);
  const lesson = byId(db, id);
  if (lesson.state === 'refused') throw new Refused('this lesson was refused');
  const sentence = validate(text ?? lesson.text);
  if (looksLikeSecret(sentence)) throw new Refused('a lesson cannot hold a secret');
  db.prepare("UPDATE lessons SET text = ?, state = 'active', decided_at = ? WHERE id = ?").run(sentence, at, id);
  settleCard(db, id, at);
  writeLessonsFile(db, lesson.root, { from: lesson.text, to: sentence });
  return byId(db, id);
}

export function refuseLesson(db: DatabaseSync, id: number, at: number): void {
  const lesson = byId(db, id);
  if (lesson.state !== 'proposed') throw new Refused('only a proposed lesson is refused');
  db.prepare("UPDATE lessons SET state = 'refused', decided_at = ? WHERE id = ?").run(at, id);
  settleCard(db, id, at);
}

export function archiveLesson(db: DatabaseSync, id: number, at: number): void {
  syncLessonsFile(db, byId(db, id).root, at);
  const lesson = byId(db, id);
  if (lesson.state !== 'active') throw new Refused('only an active lesson is archived');
  db.prepare("UPDATE lessons SET state = 'archived', decided_at = ? WHERE id = ?").run(at, id);
  writeLessonsFile(db, lesson.root);
}

export function restoreLesson(db: DatabaseSync, id: number, at: number): Lesson {
  syncLessonsFile(db, byId(db, id).root, at);
  if (byId(db, id).state !== 'archived') throw new Refused('only an archived lesson is restored');
  return acceptLesson(db, id, at);
}

// The active lessons IDS of the project at ROOT made one, TEXT, at the root they share, else the project's; its sources
// archived after it is active, so that a merge cut or done twice loses and repeats nothing. TEXT may be one of theirs, kept.
export function mergeLessons(db: DatabaseSync, root: string, ids: readonly number[], text: string, at: number): void {
  const sources = ids.map((id) => byId(db, id));
  const roots = new Set(sources.map((lesson) => lesson.root));
  const home = roots.size === 1 ? sources[0].root : root;
  const { text: sentence, scope } = checkLesson({ root: home, text, source: 'agent', scope: sources[0].scope });
  syncLessonsFile(db, home, at);
  const same = db.prepare("SELECT id, state FROM lessons WHERE root = ? AND text = ? ORDER BY state != 'active', id LIMIT 1").get(home, sentence) as { id: number; state: string } | undefined;
  const kept = same?.id ?? Number(db.prepare("INSERT INTO lessons (root, text, source, scope, path, number, state, at, decided_at) VALUES (?, ?, 'agent', ?, '', NULL, 'active', ?, ?)").run(home, sentence, scope, at, at).lastInsertRowid);
  if (same && same.state !== 'active') db.prepare("UPDATE lessons SET state = 'active', decided_at = ? WHERE id = ?").run(at, same.id);
  writeLessonsFile(db, home);
  for (const id of ids) if (id !== kept && byId(db, id).state === 'active') archiveLesson(db, id, at);
}

// The active lessons of SCOPE that apply at ROOT (lessonRoots) as bullets, those the budget lets in (withinBudget); each one
// shown is counted as injected.
export function injectLessons(db: DatabaseSync, root: string, maxBytes: number, at: number, scope: Scope = ''): string {
  const roots = lessonRoots(db, root);
  for (const one of roots) syncLessonsFile(db, one, at);
  const { given } = withinBudget(lessonsAt(db, roots, ['active']).filter((one) => one.scope === scope), maxBytes);
  if (given.length === 0) return '';
  db.prepare(`UPDATE lessons SET injections = injections + 1, last_injected_at = ? WHERE id IN (${marks(given)})`).run(at, ...given.map((lesson) => lesson.id));
  return given.map((lesson) => `- ${lesson.text}`).join('\n');
}

// A project folder's lessons.md (#1524).
export const LESSONS_FILE = 'lessons.md';
const HEADER = "# Lessons\n\n<!-- The lessons this project's agents follow, one a line, added to their brief (omac, #1524). Edit them here or in the cockpit: a line removed is archived. -->\n";
const LESSON_LINE = /^\s*[-*]\s+(.*\S)\s*$/;

const readOr = (file: string): string | null => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
};

// The lessons a lessons.md says: each `- ` line, in its order, once.
export function parseLessonsFile(text: string): string[] {
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const lesson = LESSON_LINE.exec(line);
    if (lesson) seen.add(clean(lesson[1]));
  }
  return [...seen];
}

const activeTexts = (db: DatabaseSync, root: string): string[] =>
  (db.prepare("SELECT text FROM lessons WHERE root = ? AND state = 'active' ORDER BY decided_at, id").all(root) as { text: string }[]).map((row) => row.text);

// The lessons.md of ROOT written from omac.db's active lessons, on the user's text: its other lines and its order kept, a line
// no longer active removed, a new lesson added at its end (EDITED, a lesson whose text changed in the cockpit, keeps its place).
export function writeLessonsFile(db: DatabaseSync, root: string, edited?: { from: string; to: string }): void {
  if (!isProjectFolder(root)) return;
  const file = path.join(root, LESSONS_FILE);
  const current = readOr(file);
  const active = activeTexts(db, root);
  if (current === null && !active.length) return;
  const wanted = new Set(active);
  const placed = new Set<string>();
  const lines: string[] = [];
  for (const line of (current ?? HEADER).replace(/\n$/, '').split('\n')) {
    const lesson = LESSON_LINE.exec(line);
    if (!lesson) {
      lines.push(line);
      continue;
    }
    let text = clean(lesson[1]);
    if (edited && text === edited.from) text = edited.to;
    if (!wanted.has(text) || placed.has(text)) continue;
    placed.add(text);
    lines.push(`- ${text}`);
  }
  for (const text of active) if (!placed.has(text)) lines.push(`- ${text}`);
  const text = `${lines.join('\n')}\n`;
  if (text === current) return;
  writeAtomic(file, text, { mode: 0o600 });
  void folderWritten(root, edited ? `Edit the lesson: ${edited.to}` : 'Update the accepted lessons', [LESSONS_FILE]);
}

// The lessons.md of the project folder ROOT read into omac.db: a line is an active lesson (the row of the same text made
// active, else a new one from the user), an active lesson without its line is archived. A missing file is written from omac.db.
export function syncLessonsFile(db: DatabaseSync, root: string, at: number): void {
  if (!isProjectFolder(root)) return;
  const text = readOr(path.join(root, LESSONS_FILE));
  if (text === null) {
    writeLessonsFile(db, root);
    return;
  }
  const lines = parseLessonsFile(text);
  const said = new Set(lines);
  const rows = db.prepare('SELECT id, text, state FROM lessons WHERE root = ? ORDER BY id').all(root) as { id: number; text: string; state: string }[];
  for (const row of rows) {
    if (row.state === 'active' && !said.has(row.text)) db.prepare("UPDATE lessons SET state = 'archived', decided_at = ? WHERE id = ?").run(at, row.id);
  }
  for (const line of lines) {
    const row = rows.find((one) => one.text === line);
    if (row?.state === 'active') continue;
    if (row) {
      db.prepare("UPDATE lessons SET state = 'active', decided_at = ? WHERE id = ?").run(at, row.id);
      settleCard(db, row.id, at);
    } else db.prepare("INSERT INTO lessons (root, text, source, path, number, state, at, decided_at) VALUES (?, ?, 'user', '', NULL, 'active', ?, ?)").run(root, line, at, at);
  }
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, first, second] = process.argv.slice(2);
  useFolderCommits();
  if (!stateDir || !['propose', 'inject', 'list', 'check'].includes(action ?? '') || !first) {
    process.stderr.write('usage: node packages/conversation/core/lessons.ts STATE_DIR propose JSON_FILE | inject ROOT MAX | list ROOT | check JSON_FILE\n');
    process.exit(2);
  }
  if (action === 'check') {
    try {
      checkLesson(JSON.parse(fs.readFileSync(first, 'utf8')));
    } catch (error) {
      process.stderr.write(`omac lessons: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    }
    process.exit(0);
  }
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    const now = Date.now() / 1000;
    if (action === 'propose') {
      const id = proposeLesson(db, JSON.parse(fs.readFileSync(first, 'utf8')), now);
      process.stdout.write(id === null ? '' : `${id}\n`);
    } else if (action === 'inject') {
      const text = injectLessons(db, first, Number(second) > 0 ? Number(second) : DEFAULT_MAX_BYTES, now);
      if (text) process.stdout.write(`${text}\n`);
    } else {
      for (const lesson of listLessons(db, first, ['proposed', 'active', 'archived'])) {
        process.stdout.write(`${lesson.id}\t${lesson.state}\t${lesson.injections}\t${lesson.lastInjectedAt ?? ''}\t${lesson.text}\n`);
      }
    }
  } catch (error) {
    process.stderr.write(`omac lessons: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  } finally {
    db.close();
  }
}
