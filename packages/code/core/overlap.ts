// omac — the tasks of a project that change the same files (#1140): seen before their PRs conflict (packages/code/core/loop.ts only
// sees the conflict once GitHub says so). Each pass keeps the files each task's branch changed against its base
// (task-facts, written by state_tasks); the pairs are computed here, from those rows only. Lockfiles and generated
// files are left out: two tasks that add a dependency both touch the lockfile, and that is no overlap of their work.

import fs from 'node:fs';
import path from 'node:path';
import { runAsCommand } from '@omac/base/main.ts';
import { HEADLESS, domainLines } from '@omac/base/store.ts';
import type { Row } from '@omac/base/state.ts';

export type Overlap = { a: string; b: string; files: string[] };

const IGNORED_NAMES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock', 'composer.lock',
  'Gemfile.lock', 'Cargo.lock', 'poetry.lock', 'uv.lock', 'Pipfile.lock', 'go.sum', 'mix.lock', 'pubspec.lock', 'Podfile.lock',
]);
const IGNORED_DIRS = /(^|\/)(node_modules|vendor|dist|build|\.next|\.nuxt|coverage|__snapshots__)\//;
const IGNORED_SUFFIX = /\.(min\.js|min\.css|map|snap|lock)$|\.generated\.[A-Za-z0-9]+$/;

export const ignoredFile = (file: string): boolean =>
  IGNORED_NAMES.has(file.split('/').at(-1) ?? '') || IGNORED_DIRS.test(file) || IGNORED_SUFFIX.test(file);

export const filesOf = (row: Row): string[] =>
  !row.files || row.files === '-' ? [] : row.files.split(',').filter((file) => file && !ignoredFile(file));

// The pairs of tasks of one root whose branches change at least one same file, each pair once, in the rows' order.
export function overlaps(rows: Row[]): Overlap[] {
  const found: Overlap[] = [];
  const sets = rows.map((row) => ({ row, files: new Set(filesOf(row)) }));
  sets.forEach((one, i) => {
    for (const other of sets.slice(i + 1)) {
      if (one.row.root !== other.row.root || one.row.path === other.row.path) continue;
      const files = [...one.files].filter((file) => other.files.has(file)).sort();
      if (files.length) found.push({ a: one.row.path, b: other.row.path, files });
    }
  });
  return found;
}

// The overlaps of the task at PATH: the other task and the files they share.
export const overlapsOf = (all: Overlap[], path: string): { with: string; files: string[] }[] =>
  all.filter((pair) => pair.a === path || pair.b === path).map((pair) => ({ with: pair.a === path ? pair.b : pair.a, files: pair.files }));

const BRIEF_TASKS = 8;
const BRIEF_FILES = 12;

// What a task's brief says of the other tasks of ROOT (all but SELF): one line per task that changes files, the issue and
// the first files. Read from the task-facts omac.db has.
export function briefLines(rows: Row[], root: string, self: string): string[] {
  return rows.filter((row) => row.root === root && row.path !== self).map((row) => ({ row, files: filesOf(row) })).filter(({ files }) => files.length)
    .slice(0, BRIEF_TASKS)
    .map(({ row, files }) => {
      const name = path.basename(row.path);
      const more = files.length > BRIEF_FILES ? ` (+${files.length - BRIEF_FILES} more)` : '';
      return `- ${/^[0-9]+-/.test(name) ? `#${name.split('-')[0]} (${name})` : name}: ${files.slice(0, BRIEF_FILES).join(', ')}${more}`;
    });
}

// node packages/code/core/overlap.ts --brief STATE_DIR ROOT SELF
if (runAsCommand(import.meta) && process.argv[2] === '--brief') {
  const [, , , dir, root, self] = process.argv;
  const columns = HEADLESS['task-facts'];
  const rows = domainLines(dir, 'task-facts').map((line) => Object.fromEntries(columns.map((column, i) => [column, line.split('\t')[i] ?? ''])));
  const lines = briefLines(rows, root, self ?? '');
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
}
