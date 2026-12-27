// omac — a project or one of its repos moved from one path to another in omac.db (#1528, `omac project move OLD NEW`): the
// key of a project is its path, so every row that names OLD, or a path under it, names NEW instead, in one transaction,
// after a copy of the base in STATE/backups/ (omac-move-<stamp>.db). Moving NEW back to OLD gives the rows they had. The
// journal (transitions, task_commands, the texts, companion_said whose rows are signed with their root) is not rewritten.
//
// This file names the generic tables (COLUMNS) and the state rows (whose JSON fields are rewritten); a brick above gives
// its own as a module (OMAC_PROJECT_MOVE_MODULES, packages/code/core/repoMove.ts) that exports `columns` and maybe
// `afterMove(db, stateDir)`, which writes its projections again. The shell calls it as
// `node packages/base/core/projectMove.ts STATE_DIR OLD NEW [MODULE…]` (prints {backup, rows}); the files themselves are
// moved by the shell (project_move, packages/base/lib/project.sh).

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { backupsDir, vacuumInto } from './backup.ts';
import { openDatabase, transaction } from './db.ts';
import { runAsCommand } from './main.ts';
import { writeProjection } from './projectSettings.ts';

// path: the value is a path (OLD or under it); task: a task's key `ROOT#number`, or a path.
export type Column = { table: string; column: string; kind: 'path' | 'task' };
export type MoveModule = { columns?: Column[]; afterMove?: (db: DatabaseSync, stateDir: string) => void };

const paths = (table: string, ...columns: string[]): Column[] => columns.map((column) => ({ table, column, kind: 'path' }));

// project_settings last: its triggers (project_resources_move, project_files_move) then find nothing left under OLD.
export const COLUMNS: Column[] = [
  ...paths('project_resources', 'root', 'ref', 'repo'),
  ...paths('project_files', 'root'),
  ...paths('project_repos', 'path'),
  ...paths('project_colors', 'project'),
  ...paths('project_pins', 'root'),
  ...paths('routines', 'root'),
  ...paths('routine_files', 'root'),
  ...paths('inbox_messages', 'root', 'path'),
  ...paths('lessons', 'root', 'path'),
  ...paths('lesson_tidies', 'root'),
  ...paths('artifacts', 'root', 'path'),
  ...paths('agent_proposals', 'root', 'path'),
  ...paths('decision_points', 'root', 'path'),
  ...paths('user_decisions', 'root', 'path'),
  ...paths('agent_facts', 'root', 'path'),
  ...paths('agent_choices', 'root', 'path'),
  ...paths('recaps', 'root'),
  ...paths('orchestrator_digests', 'root'),
  ...paths('objectives', 'root'),
  ...paths('jobs', 'root'),
  ...paths('held_messages', 'path'),
  ...paths('watches', 'root'),
  ...paths('checklist_lines', 'root', 'session'),
  ...paths('checklist_sessions', 'session'),
  ...paths('project_settings', 'root'),
];

const trimmed = (folder: string) => (folder.length > 1 ? folder.replace(/\/+$/, '') : folder);

export function movedPath(value: string, from: string, to: string): string {
  if (value === from) return to;
  return value.startsWith(`${from}/`) ? to + value.slice(from.length) : value;
}

export function movedTask(value: string, from: string, to: string): string {
  const hash = value.lastIndexOf('#');
  if (hash > 0 && /^[0-9]+$/.test(value.slice(hash + 1))) return movedPath(value.slice(0, hash), from, to) + value.slice(hash);
  return movedPath(value, from, to);
}

const movedJson = (value: unknown, from: string, to: string): unknown => {
  if (typeof value === 'string') return movedTask(value, from, to);
  if (Array.isArray(value)) return value.map((item) => movedJson(item, from, to));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, movedJson(item, from, to)]));
  return value;
};

const hasColumn = (db: DatabaseSync, table: string, column: string) =>
  (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table) as { name: string }[]).some((row) => row.name === column);

const quoted = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`not a table or column name: ${name}`);
  return `"${name}"`;
};

const LIKE_ESCAPED = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`);

function moveColumn(db: DatabaseSync, { table, column, kind }: Column, from: string, to: string): number {
  if (!hasColumn(db, table, column)) return 0;
  const [t, c] = [quoted(table), quoted(column)];
  const prefix = `${LIKE_ESCAPED(from)}/%`;
  const exact = kind === 'task' ? `${LIKE_ESCAPED(from)}#%` : null;
  const rows = db.prepare(`SELECT rowid AS id, ${c} AS value FROM ${t} WHERE ${c} = ? OR ${c} LIKE ? ESCAPE '\\'${exact ? ` OR ${c} LIKE ? ESCAPE '\\'` : ''}`)
    .all(...(exact ? [from, prefix, exact] : [from, prefix])) as { id: number; value: string }[];
  const update = db.prepare(`UPDATE ${t} SET ${c} = ? WHERE rowid = ?`);
  let changed = 0;
  for (const row of rows) {
    const next = kind === 'task' ? movedTask(row.value, from, to) : movedPath(row.value, from, to);
    if (next === row.value) continue;
    update.run(next, row.id);
    changed += 1;
  }
  return changed;
}

function moveStateRows(db: DatabaseSync, from: string, to: string): number {
  const rows = db.prepare(`SELECT domain, key, data FROM state_rows WHERE key = ? OR key LIKE ? ESCAPE '\\' OR instr(data, ?) > 0`)
    .all(from, `${LIKE_ESCAPED(from)}/%`, JSON.stringify(from).slice(1, -1)) as { domain: string; key: string; data: string }[];
  const update = db.prepare('UPDATE state_rows SET key = ?, data = ?, gen = gen + 1 WHERE domain = ? AND key = ?');
  let changed = 0;
  for (const row of rows) {
    let data = row.data;
    try {
      data = JSON.stringify(movedJson(JSON.parse(row.data), from, to));
    } catch {}
    const key = movedTask(row.key, from, to);
    if (key === row.key && data === row.data) continue;
    update.run(key, data, row.domain, row.key);
    changed += 1;
  }
  return changed;
}

// Every row of DB under FROM rewritten under TO, the generic tables and the modules' in one transaction; a copy of the
// base first when it is a file. Returns the copy and the number of rows changed.
export function moveProject(db: DatabaseSync, stateDir: string, from: string, to: string, modules: MoveModule[] = [], now = new Date()) {
  const [old, next] = [trimmed(from), trimmed(to)];
  if (!old.startsWith('/') || !next.startsWith('/')) throw new Error('both paths must be absolute');
  if (old === next || next.startsWith(`${old}/`) || old.startsWith(`${next}/`)) throw new Error(`cannot move ${old} to ${next}`);
  let backup = '';
  if (db.location()) {
    fs.mkdirSync(backupsDir(stateDir), { recursive: true });
    const stamp = now.toISOString().replace(/[-:.]/g, '');
    backup = path.join(backupsDir(stateDir), `omac-move-${stamp}.db`);
    if (!vacuumInto(db, backup)) throw new Error(`no copy of omac.db at ${backup}`);
  }
  const columns = [...modules.flatMap((module) => module.columns ?? []), ...COLUMNS];
  const rows = transaction(db, () => columns.reduce((sum, column) => sum + moveColumn(db, column, old, next), moveStateRows(db, old, next)));
  writeProjection(db, stateDir);
  for (const module of modules) module.afterMove?.(db, stateDir);
  return { backup, rows };
}

if (runAsCommand(import.meta)) {
  const [stateDir, from, to, ...files] = process.argv.slice(2);
  if (!stateDir || !from || !to) {
    console.error('usage: projectMove.ts STATE_DIR OLD NEW [MODULE…]');
    process.exitCode = 2;
  } else {
    const modules = (await Promise.all(files.map((file) => import(pathToFileURL(path.resolve(file)).href)))) as MoveModule[];
    const db = openDatabase(path.join(stateDir, 'omac.db'));
    try {
      console.log(JSON.stringify(moveProject(db, stateDir, from, to, modules)));
    } catch (error) {
      console.error(`omac: ${(error as Error).message}`);
      process.exitCode = 1;
    } finally {
      db.close();
    }
  }
}
