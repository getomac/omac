// omac — the journal of the commands an agent really ran (#1110): one row per Bash command of a task, with its exit
// code, its duration and the start and end of its output. Kept in omac.db (task_commands), written here only: the
// agent's hooks go through `node packages/agents/core/commands.ts STATE_DIR record JSON_FILE`. The bash masks the secrets before it
// calls; this file only bounds the size and keeps the last rows.
//
//   node packages/agents/core/commands.ts STATE_DIR record JSON_FILE   writes the command the file describes
//   node packages/agents/core/commands.ts STATE_DIR summary PATH       prints the summary the review reads (summarizeCommands)

import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';

export const COMMAND_MAX = 2000;
export const OUTPUT_MAX_DEFAULT = 4000;
export const KEPT_ROWS = 500;
export const KEPT_SECONDS = 30 * 86400;
const LISTED = 300;

export type NewCommand = { path: string; command: string; exitCode?: number | null; failed?: boolean; durationMs?: number | null; output?: string };

export type Command = { id: number; path: string; at: number; command: string; exitCode: number | null; failed: boolean; durationMs: number | null; output: string; cutBytes: number };

export function boundOutput(output: string, max: number): { text: string; cut: number } {
  if (output.length <= max) return { text: output, cut: 0 };
  const half = Math.floor(max / 2);
  const cut = output.length - 2 * half;
  return { text: `${output.slice(0, half)}\n… ${cut} characters cut …\n${output.slice(output.length - half)}`, cut };
}

export function recordCommand(db: DatabaseSync, entry: NewCommand, at: number, outputMax: number = OUTPUT_MAX_DEFAULT): number {
  const command = String(entry.command ?? '').trim();
  if (command === '' || !entry.path) return 0;
  const bounded = boundOutput(String(entry.output ?? ''), Math.max(2, outputMax));
  const failed = entry.failed === true || (entry.exitCode !== null && entry.exitCode !== undefined && entry.exitCode !== 0);
  const id = Number(
    db
      .prepare('INSERT INTO task_commands (path, at, command, exit_code, failed, duration_ms, output, cut_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(entry.path, at, command.slice(0, COMMAND_MAX), entry.exitCode ?? null, failed ? 1 : 0, entry.durationMs ?? null, bounded.text, bounded.cut).lastInsertRowid,
  );
  db.prepare('DELETE FROM task_commands WHERE path = ? AND (at < ? OR id <= (SELECT id FROM task_commands WHERE path = ? ORDER BY id DESC LIMIT 1 OFFSET ?))').run(entry.path, at - KEPT_SECONDS, entry.path, KEPT_ROWS);
  return id;
}

// The daily purge (#1846): every row older than KEPT_SECONDS, whatever its task (a task ended writes no more, so the rule
// at the insertion above never reaches its rows). The rows removed.
export const pruneCommands = (db: DatabaseSync, at: number): number =>
  Number(db.prepare('DELETE FROM task_commands WHERE at < ?').run(at - KEPT_SECONDS).changes);

type Row = { id: number; path: string; at: number; command: string; exit_code: number | null; failed: number; duration_ms: number | null; output: string; cut_bytes: number };

export function listCommands(db: DatabaseSync, taskPath: string, { failed = false }: { failed?: boolean } = {}): Command[] {
  const rows = db.prepare(`SELECT * FROM task_commands WHERE path = ?${failed ? ' AND failed = 1' : ''} ORDER BY id DESC LIMIT ${LISTED}`).all(taskPath) as Row[];
  return rows.map((row) => ({ id: row.id, path: row.path, at: row.at, command: row.command, exitCode: row.exit_code, failed: row.failed === 1, durationMs: row.duration_ms, output: row.output, cutBytes: row.cut_bytes }));
}

const TEST_COMMAND = /\b(npm (run )?(test|check)|pnpm (run )?(test|check)|yarn (run )?(test|check)|jest|vitest|pytest|unittest|phpunit|go test|cargo test|shellcheck|tsc|eslint|node --test|tests\/run\.sh|serve_test\.py)\b/;

export const isTestCommand = (command: string): boolean => TEST_COMMAND.test(command);

const oneLine = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

const result = (one: Command): string => (one.failed ? `FAILED${one.exitCode === null ? ' (interrupted)' : ` (exit ${one.exitCode})`}` : 'ok');

export function summarizeCommands(db: DatabaseSync, taskPath: string): string {
  const all = listCommands(db, taskPath).reverse();
  if (all.length === 0) return 'no command recorded by the agent\'s hooks';
  const tests = all.filter((one) => isTestCommand(one.command));
  const failures = all.filter((one) => one.failed);
  const lines = [`${all.length} commands run, ${failures.length} failed.`];
  if (tests.length === 0) lines.push('Test or check commands: none run.');
  else {
    lines.push('Test or check commands (last 8):');
    for (const one of tests.slice(-8)) lines.push(`- ${oneLine(one.command, 120)} → ${result(one)}`);
  }
  if (failures.length > 0) {
    lines.push('Failed commands (last 8):');
    for (const one of failures.slice(-8)) lines.push(`- ${oneLine(one.command, 120)} → ${result(one)}${one.output ? `: ${oneLine(one.output.slice(-200), 200)}` : ''}`);
  }
  return lines.join('\n');
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, argument] = process.argv.slice(2);
  if (!stateDir || !argument || (action !== 'record' && action !== 'summary')) {
    process.stderr.write('usage: node packages/agents/core/commands.ts STATE_DIR record JSON_FILE | summary PATH\n');
    process.exit(2);
  }
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    if (action === 'record') {
      recordCommand(db, JSON.parse(fs.readFileSync(argument, 'utf8')), Date.now() / 1000, OUTPUT_MAX_DEFAULT);
    } else process.stdout.write(`${summarizeCommands(db, argument)}\n`);
  } catch (error) {
    process.stderr.write(`omac commands: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  } finally {
    db.close();
  }
}
