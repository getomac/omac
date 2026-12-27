// omac — the state omac decides on, in omac.db (#542, #577): one row of state_rows per task,
// backlog issue, review, queue and loop row, agent seen, PR need, Next issue and anomaly,
// keyed as below, its fields as JSON in the order of the domain's columns (state_puts.header); and transitions, one
// row per change of a field that says where something stands (TRACKED), or a row that
// appeared (field "", before null) or went (after null). The bash hands its rows to
// packages/base/core/put.ts (state_put, packages/code/lib/state.sh), which brings each change in with applyRows, in one
// transaction, and reads them with sqlite3 (state_rows): omac.db is the one copy, no file is written back (#1378).
// A collection carries its sequence and an older one is refused in the transaction (applyRows, #1010), so that a slow
// collection never undoes what the fast lane wrote meanwhile (patchRow). transition() is the one way the Core changes a field itself.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from './db.ts';

export type Row = Record<string, string>;

export const CANONICAL = ['tasks', 'backlog', 'reviews', 'queue', 'loop'];

// The other domains omac.db keeps (#577), which the bash reads with state_rows: what you last saw of each agent and when its status began, what each of your
// PRs needs and the CI fixes sent for it, the tasks a notification said wait on you (attention-told, packages/code/lib/watch.sh), the Starts held for the project's stack (stack-held), the agents being started (agent-starting), the tasks set
// aside (parked, written by the Core itself: packages/code/core/parked.ts), the tasks and stacks put to sleep for being idle (asleep, packages/code/core/asleep.ts), what each task's branch changed and its last report said (task-facts, #1140), the tasks a worker runs (remote-tasks, written by the Core itself: packages/workers/core/workers.ts, #1156), the state of each item of a batch of tasks (batches, packages/code/core/batches.ts, #1250), a project's Next list (next-<label>, one domain per project) and the anomalies. A HEADLESS domain is read without a header line (state_rows): these are its columns.
export const HEADLESS: Record<string, string[]> = {
  'agent-since': ['key', 'status', 'since', 'turn'],
  'agent-seen': ['key', 'at'],
  'pr-needs': ['key', 'need'],
  'attention-told': ['path', 'attention'],
  'ci-fixes': ['key', 'count'],
  'stack-held': ['path', 'root', 'number', 'title', 'branch', 'env', 'agent', 'mode', 'chrome', 'auto', 'change', 'handoff', 'state', 'reason', 'since', 'tries'],
  'agent-starting': ['path', 'since', 'number', 'title', 'branch', 'env', 'agent', 'mode', 'chrome', 'auto'],
  parked: ['path', 'root', 'branch', 'pr', 'drafted', 'since'],
  asleep: ['path', 'root', 'branch', 'kind', 'since', 'activity'],
  next: ['number'],
  checkouts: ['project', 'root', 'branch', 'base', 'ahead', 'behind', 'dirty', 'origin', 'served', 'pending'],
  'task-facts': ['path', 'root', 'files', 'summary'],
  'remote-tasks': ['path', 'root', 'branch', 'issue', 'worker', 'epoch', 'lease', 'session', 'ahead', 'added', 'removed', 'dirty', 'unpushed', 'upstream', 'head', 'front', 'dev', 'stack', 'port', 'unpublished', 'title', 'since', 'agent'],
  batches: ['root', 'number', 'primary', 'position', 'state', 'after', 'branch', 'path', 'base', 'head', 'at'],
};

const KEYS: Record<string, (row: Row) => string> = {
  tasks: (row) => row.path,
  backlog: (row) => `${row.root}#${row.number}`,
  reviews: (row) => `${row.root}#${row.number}`,
  queue: (row) => row.root,
  loop: (row) => `${row.root}#${row.number}`,
  'agent-since': (row) => row.key,
  'agent-seen': (row) => row.key,
  'pr-needs': (row) => row.key,
  'attention-told': (row) => row.path,
  'ci-fixes': (row) => row.key,
  'stack-held': (row) => row.path,
  'agent-starting': (row) => row.path,
  parked: (row) => row.path,
  asleep: (row) => row.path,
  next: (row) => row.number,
  checkouts: (row) => row.root,
  'task-facts': (row) => row.path,
  'remote-tasks': (row) => row.path,
  batches: (row) => `${row.root}#${row.number}`,
  anomalies: (row) => `${row.kind} ${row.key}`,
};

export const TRACKED: Record<string, string[]> = {
  tasks: ['stage', 'agent_status', 'pr', 'ci', 'review', 'mergeable', 'attention'],
  backlog: ['started', 'mine', 'title'],
  reviews: ['ci', 'review', 'mergeable', 'draft'],
  queue: ['running', 'blocked'],
  loop: ['step', 'need', 'pr', 'stopped'],
  'agent-since': [],
  'agent-seen': [],
  'pr-needs': ['need'],
  'attention-told': [],
  'ci-fixes': ['count'],
  'stack-held': ['state', 'reason'],
  'agent-starting': [],
  parked: ['drafted'],
  asleep: [],
  next: [],
  checkouts: ['ahead', 'behind', 'dirty', 'origin', 'served', 'pending'],
  'task-facts': [],
  'remote-tasks': ['lease'],
  batches: ['state'],
  anomalies: ['status'],
};

// The kind of a domain: itself, or "next" for a project's next-<label>.
export const family = (domain: string) => (/^next-[A-Za-z0-9_]+$/.test(domain) ? 'next' : domain);

export const isPutDomain = (domain: string) => family(domain) in KEYS;

const TRANSITIONS_KEEP_SECONDS = 30 * 86400;

// A TSV table, its fields as written: a header line, then one row per line. The database keeps them so, "-" included,
// so that the bash reads back what it put (state_rows).
export function parseRawTable(text: string): Row[] {
  const lines = text.split('\n');
  const header = lines[0].split('\t');
  const rows: Row[] = [];
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const values = line.split('\t');
    rows.push(Object.fromEntries(header.map((key, i) => [key, values[i] ?? ''])));
  }
  return rows;
}

// The rows as the cockpit reads them: "-" is an empty field.
export const cleanRows = (rows: Row[]): Row[] =>
  rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value === '-' ? '' : value])));

export const parseTable = (text: string): Row[] => cleanRows(parseRawTable(text));

const plain = (value: string | undefined) => (value === undefined || value === '-' ? '' : value);

// Each row's key; a key seen twice in one file keeps the first row's, the next ones get #2, #3.
function keyed(domain: string, rows: Row[]): [string, Row][] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = KEYS[family(domain)](row) || '-';
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return [count === 1 ? base : `${base}#${count}`, row];
  });
}

// The TSV table of rows kept as written (parseRawTable): the header, then one line per row.
export function formatTable(header: string[], rows: Row[]): string {
  return [header, ...rows.map((row) => header.map((column) => row[column] ?? '-'))].map((fields) => fields.join('\t') + '\n').join('');
}

// DOMAIN as the bash reads it (state_rows, packages/code/lib/state.sh, the same with sqlite3): its header line (none for a HEADLESS
// domain), then its rows in the order of its columns, "-" for a field a row lacks.
export function tableText(db: DatabaseSync, domain: string): string {
  const header = metaOf(db, domain).header;
  if (!header) return '';
  const text = formatTable(header.split('\t'), tableRows(db, domain));
  return family(domain) in HEADLESS ? text.slice(text.indexOf('\n') + 1) : text;
}

// DOMAIN as tableText says it, from the omac.db of the state dir DIR, opened for this read; empty without omac.db.
export function domainText(dir: string, domain: string): string {
  const file = path.join(dir, 'omac.db');
  if (!fs.existsSync(file)) return '';
  const db = openDatabase(file);
  try {
    return tableText(db, domain);
  } finally {
    db.close();
  }
}

export const domainLines = (dir: string, domain: string): string[] => domainText(dir, domain).split('\n').filter((line) => line !== '');

export function tableRows(db: DatabaseSync, domain: string): Row[] {
  const rows = db.prepare('SELECT data FROM state_rows WHERE domain = ? ORDER BY position, key').all(domain) as { data: string }[];
  return rows.map((row) => JSON.parse(row.data));
}

// What caused a transition (#1012, F34): where it came from, the build of omac that decided it, the event, the task, the
// session and turn of the agent, the PR with its head and the CI run. Read from the row and from the environment the
// action or the hook ran with.
export type Cause = { source: string; build: string; event: string; task: string; session: string; turn: string; pr: string; head: string; run: string };

let BUILD: string | undefined;
export function buildOf(): string {
  if (BUILD !== undefined) return BUILD;
  try {
    BUILD = execFileSync('git', ['-C', path.join(import.meta.dirname, '..', '..', '..'), 'rev-parse', '--short', 'HEAD'], { encoding: 'utf-8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    BUILD = '';
  }
  return BUILD;
}

export function causeOf(row: Row | null, extra: Partial<Cause> = {}): Cause {
  const env = process.env;
  const taskKey = row?.path || '';
  const prNumber = row?.pr && row.pr !== '-' ? row.pr : '';
  return {
    source: env.OMAC_ORIGIN || '',
    build: buildOf(),
    event: env.OMAC_EVENT || '',
    task: taskKey,
    session: row?.session || env.OMAC_SESSION_ID || '',
    turn: row?.turn || env.OMAC_TURN_ID || '',
    pr: row?.root && prNumber ? `${row.root}#${prNumber}` : '',
    head: row?.pr_head && row.pr_head !== '-' ? row.pr_head : '',
    run: env.OMAC_RUN_ID || '',
    ...extra,
  };
}

// ROW: the row the change is about, for its project (a removed worktree's changes are still found by project) and its cause.
function record(db: DatabaseSync, domain: string, key: string, field: string, before: string | null, after: string | null, reason: string, action: string | null, at: number, row: Row | null = null, extra: Partial<Cause> = {}) {
  const cause = causeOf(row, extra);
  db.prepare(`INSERT INTO transitions (domain, key, field, before, after, reason, action, at, root, source, build, event, task, session, turn, pr, head, run)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(domain, key, field, before, after, reason, action, at, row?.root ?? null, cause.source, cause.build, cause.event, cause.task, cause.session, cause.turn, cause.pr, cause.head, cause.run);
}

// A change that is no row of a table (a reservation taken, a flow's deadline, a message held, a sleep refused) goes into
// the same journal, so that one trace tells how a task got where it is.
export function journalEvent(db: DatabaseSync, domain: string, key: string, field: string, before: string | null, after: string | null, reason: string, at: number, extra: Partial<Cause> & { root?: string; action?: string } = {}) {
  const { root, action, ...cause } = extra;
  record(db, domain, key, field, before, after, reason, action ?? process.env.OMAC_ACTION_ID ?? null, at, root ? { root } : null, cause);
}

// What omac.db knows of a domain besides its rows (state_puts): rev, every change that reached the rows (what tells the
// cockpit a domain changed); puts, how many puts took; seq, the last collection applied; issued, the collections handed
// out; header, its columns, in the order state_rows prints them.
export type Meta = { rev: number; puts: number; seq: number; issued: number; header: string };

function ensureMeta(db: DatabaseSync, domain: string) {
  db.prepare('INSERT OR IGNORE INTO state_puts (domain, at_ms) VALUES (?, 0)').run(domain);
}

export function metaOf(db: DatabaseSync, domain: string): Meta {
  return (db.prepare('SELECT rev, puts, seq, issued, header FROM state_puts WHERE domain = ?').get(domain) as Meta | undefined)
    ?? { rev: 0, puts: 0, seq: 0, issued: 0, header: '' };
}

// A collection of DOMAIN starts: its sequence, in order of start. Applying it later is refused when a collection that
// started after it was applied first (applyRows), so that the slower, older one never wins.
export function beginCollect(db: DatabaseSync, domain: string): number {
  return transaction(db, () => {
    ensureMeta(db, domain);
    db.prepare('UPDATE state_puts SET issued = issued + 1 WHERE domain = ?').run(domain);
    return metaOf(db, domain).issued;
  });
}

export const revisionOf = (db: DatabaseSync, domain: string): number => metaOf(db, domain).rev;

// The generation of a row: 1 when it appeared, one more for each change of its data.
export function generationOf(db: DatabaseSync, domain: string, key: string): number {
  return ((db.prepare('SELECT gen FROM state_rows WHERE domain = ? AND key = ?').get(domain, key) as { gen: number } | undefined)?.gen) ?? 0;
}

// SEQ: the collection the rows come from (beginCollect), refused when an older one is applied after a newer.
// KEEP_ROOTS: the projects whose collection was incomplete: their rows that are not in ROWS stay, marked stale,
// instead of being taken for deleted. HEADER: the domain's columns (a HEADLESS domain's by default).
export type Collect = { seq?: number; keepRoots?: string[]; header?: string };
export type Applied = { stale: boolean; changes: number; rev: number };

// The rows as the file holds them now: what changed is written, the transitions of TRACKED
// fields recorded, the revision moved, all or nothing in one transaction.
export function applyRows(db: DatabaseSync, domain: string, rows: Row[], at: number, reason = 'import', action: string | null = null, collect: Collect = {}): Applied {
  const tracked = TRACKED[family(domain)];
  const header = collect.header || HEADLESS[family(domain)]?.join('\t') || '';
  const keepRoots = new Set(collect.keepRoots ?? []);
  return transaction(db, () => {
    ensureMeta(db, domain);
    const meta = metaOf(db, domain);
    if (collect.seq !== undefined && collect.seq <= meta.seq) return { stale: true, changes: 0, rev: meta.rev };
    const before = new Map((db.prepare('SELECT key, position, data FROM state_rows WHERE domain = ?').all(domain) as { key: string; position: number; data: string }[])
      .map((row) => [row.key, row]));
    const upsert = db.prepare('INSERT INTO state_rows (domain, key, position, data) VALUES (?, ?, ?, ?) ON CONFLICT (domain, key) DO UPDATE SET position = excluded.position, data = excluded.data, gen = gen + 1');
    const remove = db.prepare('DELETE FROM state_rows WHERE domain = ? AND key = ?');
    let changes = 0;
    let touched = false;
    keyed(domain, rows).forEach(([key, row], position) => {
      const data = JSON.stringify(row);
      const old = before.get(key);
      before.delete(key);
      if (old && old.data === data && old.position === position) return;
      upsert.run(domain, key, position, data);
      touched = true;
      if (!old) {
        record(db, domain, key, '', null, plain(row[tracked[0]]), reason, action, at, row);
        changes += 1;
        return;
      }
      if (old.data === data) return;
      const was = JSON.parse(old.data) as Row;
      for (const field of tracked) {
        if (plain(was[field]) === plain(row[field])) continue;
        record(db, domain, key, field, plain(was[field]), plain(row[field]), reason, action, at, row);
        changes += 1;
      }
    });
    for (const [key, old] of before) {
      const gone = JSON.parse(old.data) as Row;
      if (keepRoots.has(gone.root ?? '\0')) {
        if (gone.stale !== '1') {
          db.prepare('UPDATE state_rows SET data = ?, gen = gen + 1 WHERE domain = ? AND key = ?').run(JSON.stringify({ ...gone, stale: '1' }), domain, key);
          touched = true;
        }
        continue;
      }
      remove.run(domain, key);
      touched = true;
      record(db, domain, key, '', plain(gone[tracked[0]]), null, reason, action, at, gone);
      changes += 1;
    }
    db.prepare('DELETE FROM transitions WHERE at < ?').run(at - TRANSITIONS_KEEP_SECONDS);
    const rev = meta.rev + (touched ? 1 : 0);
    db.prepare('UPDATE state_puts SET rev = ?, puts = puts + ?, seq = MAX(seq, ?), at_ms = ?, header = CASE WHEN ? != \'\' THEN ? ELSE header END WHERE domain = ?')
      .run(rev, 1, collect.seq ?? 0, Date.now(), header, header, domain);
    return { stale: false, changes, rev };
  });
}

// A put of rows without collection (a test's state, an import): returns how many transitions it recorded.
export const syncTable = (db: DatabaseSync, domain: string, rows: Row[], at: number, reason = 'import', action: string | null = null, header = ''): number =>
  applyRows(db, domain, rows, at, reason, action, { header: header || Object.keys(rows[0] ?? {}).join('\t') }).changes;

// The files omac wrote back from omac.db before #1378 (tasks.tsv, stack-held, next-<label>.tsv…), removed at the start
// of omac serve: nothing reads them any more. Returns their names.
export function removeProjections(dir: string): string[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const projected = (name: string) => [...CANONICAL, 'anomalies'].some((domain) => name === `${domain}.tsv`)
    || (name in HEADLESS && name !== 'next') || /^next-[A-Za-z0-9_]+\.tsv$/.test(name) || /\.[0-9]+\.[0-9a-f]{8}\.put$/.test(name);
  const removed = names.filter(projected).sort();
  for (const name of removed) fs.rmSync(path.join(dir, name), { force: true });
  return removed;
}

// The Core changes FIELD of one row itself: the row and its transition in one transaction.
// False when there is no such row.
export function transition(db: DatabaseSync, domain: string, key: string, field: string, to: string, reason: string, action: string | null, at: number): boolean {
  let done = false;
  transaction(db, () => {
    const found = db.prepare('SELECT data FROM state_rows WHERE domain = ? AND key = ?').get(domain, key) as { data: string } | undefined;
    if (!found) return;
    const row = JSON.parse(found.data) as Row;
    const was = plain(row[field]);
    done = true;
    if (was === to) return;
    row[field] = to;
    db.prepare('UPDATE state_rows SET data = ?, gen = gen + 1 WHERE domain = ? AND key = ?').run(JSON.stringify(row), domain, key);
    ensureMeta(db, domain);
    db.prepare('UPDATE state_puts SET rev = rev + 1 WHERE domain = ?').run(domain);
    record(db, domain, key, field, was, to, reason, action, at, row);
  });
  return done;
}

// The Core sets several FIELDS of one row at once, from what it read of one task alone (the fast lane, packages/agents/core/lane.ts):
// the row, its transitions and the revision in one transaction, and the collection sequence moved up to the newest
// one handed out, so that a rebuild of the whole domain that began before it, and read the task before, is refused
// instead of writing the old row back (#1010). False when there is no such row or nothing changes.
export function patchRow(db: DatabaseSync, domain: string, key: string, fields: Row, reason: string, at: number): boolean {
  const tracked = TRACKED[family(domain)];
  return transaction(db, () => {
    const found = db.prepare('SELECT data FROM state_rows WHERE domain = ? AND key = ?').get(domain, key) as { data: string } | undefined;
    if (!found) return false;
    const row = JSON.parse(found.data) as Row;
    const changed = Object.keys(fields).filter((field) => plain(row[field]) !== plain(fields[field]));
    if (!changed.length) return false;
    ensureMeta(db, domain);
    const was = { ...row };
    Object.assign(row, fields);
    db.prepare('UPDATE state_rows SET data = ?, gen = gen + 1 WHERE domain = ? AND key = ?').run(JSON.stringify(row), domain, key);
    db.prepare('UPDATE state_puts SET issued = issued + 1 WHERE domain = ?').run(domain);
    db.prepare('UPDATE state_puts SET rev = rev + 1, puts = puts + 1, seq = issued, at_ms = ? WHERE domain = ?').run(Date.now(), domain);
    for (const field of changed.filter((name) => tracked.includes(name))) record(db, domain, key, field, plain(was[field]), plain(row[field]), reason, null, at, row);
    return true;
  });
}

export function transitionsOf(db: DatabaseSync, domain: string, key: string): Record<string, unknown>[] {
  return (db.prepare('SELECT field, before, after, reason, action, at FROM transitions WHERE domain = ? AND key = ? ORDER BY id').all(domain, key) as Record<string, unknown>[]).map((row) => ({ ...row }));
}
