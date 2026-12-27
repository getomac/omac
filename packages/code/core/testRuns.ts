// omac — what the Test button of a task found (#1046): each run of the project's test command is a row of test_runs
// in omac.db, a fact of the task (the command, its exit code and duration, the commit it tested), read by the context
// of the task and by what delivers it. A commit newer than the one tested makes it stale (`stale`). The command's
// output stays in tests/ID/output of the state directory, read from its end.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { readable } from '@omac/agents/shell.ts';

export type TestRun = {
  id: string; path: string; command: string; sha: string; started: number; finished: number | null;
  code: number | null; seconds: number | null; error: string;
};

const OUTPUT_CHARS = 20_000;
export const TIMED_OUT = 124;

export function testStarted(db: DatabaseSync, id: string, taskPath: string) {
  db.prepare('INSERT INTO test_runs (id, path, command, started) VALUES (?, ?, ?, ?)').run(id, taskPath, '', Date.now() / 1000);
}

export function testFinished(db: DatabaseSync, id: string, result: { command: string; sha: string; code: number; seconds: number; error?: string }) {
  db.prepare('UPDATE test_runs SET command = ?, sha = ?, code = ?, seconds = ?, finished = ?, error = ? WHERE id = ?')
    .run(result.command, result.sha, result.code, result.seconds, Date.now() / 1000, result.error ?? '', id);
}

export function testFailed(db: DatabaseSync, id: string, error: string) {
  db.prepare('UPDATE test_runs SET error = ?, finished = ? WHERE id = ? AND finished IS NULL').run(error, Date.now() / 1000, id);
}

/** The last run of the task's worktree, with the end of its output and whether a newer commit than the one tested exists (HEAD). */
export function latestTest(db: DatabaseSync, state: string, taskPath: string, head: string) {
  const run = db.prepare('SELECT * FROM test_runs WHERE path = ? ORDER BY started DESC, rowid DESC LIMIT 1').get(taskPath) as TestRun | undefined;
  if (!run) return null;
  let error = run.error;
  let running = run.finished === null;
  if (running) {
    const job = db.prepare('SELECT state FROM jobs WHERE id = ?').get(run.id) as { state: string } | undefined;
    if (!job || job.state !== 'running') {
      error = 'The run was interrupted before it ended';
      running = false;
    }
  }
  let output = '';
  try {
    const text = fs.readFileSync(path.join(state, 'tests', run.id, 'output'), 'utf8');
    output = readable(text.length > OUTPUT_CHARS ? `[…]\n${text.slice(-OUTPUT_CHARS)}` : text);
  } catch {}
  const tested = run.sha !== '';
  return {
    id: run.id, command: run.command, sha: run.sha, started: run.started, finished: run.finished, seconds: run.seconds, code: run.code,
    error, running, timedOut: run.code === TIMED_OUT, passed: run.code === 0 && !error,
    stale: tested && !!head && head !== '-' && !head.startsWith(run.sha) && !run.sha.startsWith(head), output,
  };
}
