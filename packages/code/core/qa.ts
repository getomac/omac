// omac — `node packages/code/core/qa.ts STATE_DIR PATH < VERDICT.json` (#795): the verdict the QA agent hands to
// `omac qa verdict PATH -` (packages/code/lib/qa.sh). It is validated against a strict schema, routed by a table
// with no model (decideQa, the n8n "Décider" node) and kept in omac.db (qa_verdicts), one row per
// run, with the head and the content fingerprint of the QA run (`--start`, then `--run ID`) that tested
// them. The route is only stored here: acting on it belongs to the loop. Exit 0 stored, 1 invalid
// (the reason on stderr, nothing written), 2 PATH is not a task of omac with an issue.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { type Contract, contractOf, guardContract, Invalid, markPassed, NoTask } from './contract.ts';
import { accountKeys } from './testAccount.ts';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import { tableRows } from '@omac/base/store.ts';

const criterion = z.strictObject({
  id: z.string().optional(),
  criterion: z.string(),
  status: z.enum(['ok', 'ko', 'unknown']),
  proof: z.string(),
});

export const VerdictSchema = z.strictObject({
  number: z.number().int(),
  verdict: z.enum(['fixed', 'not fixed', 'unclear']),
  confidence: z.enum(['high', 'medium', 'low']),
  criteria: z.array(criterion),
  proofs: z.array(z.string()),
  question: z.string(),
  summary: z.string(),
  needs_account: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).optional(),
});
export type Verdict = z.infer<typeof VerdictSchema>;

export type Route = 'ignore' | 'unclear' | 'pass' | 'back';
export type Decision = { route: Route; reason: string };

// A login the QA could not pass (#842): the keys it asks for, in the project's test account, and a run again.
export const accountReason = (keys: string[]) => `needs a test account: ${keys.join(', ')} in the project's test account (Projects › QA), then run QA again`;

export function decideQa(input: unknown, expectedNumber: number): Decision {
  const parsed = VerdictSchema.safeParse(input);
  if (!parsed.success) return { route: 'ignore', reason: 'no valid verdict' };
  const verdict = parsed.data;
  if (verdict.number !== expectedNumber) return { route: 'ignore', reason: `verdict is for issue ${verdict.number}, not ${expectedNumber}` };
  if (verdict.needs_account?.length) return { route: 'unclear', reason: accountReason(verdict.needs_account) };
  if (verdict.criteria.length === 0) return { route: 'unclear', reason: 'no acceptance criteria' };
  if (verdict.verdict === 'unclear') return { route: 'unclear', reason: 'the agent could not decide' };
  if (verdict.confidence === 'low') return { route: 'unclear', reason: 'low confidence' };
  if (verdict.verdict === 'fixed') {
    return verdict.confidence === 'high'
      ? { route: 'pass', reason: 'fixed with high confidence' }
      : { route: 'unclear', reason: 'fixed with medium confidence, a human validates' };
  }
  const proven = verdict.proofs.some((proof) => proof.trim()) || verdict.criteria.some((one) => one.proof.trim());
  return proven
    ? { route: 'back', reason: 'not fixed, with proof' }
    : { route: 'unclear', reason: 'not fixed without any proof' };
}

export { NoTask, Invalid };

const LOGIN_TOOLS = /mcp__omac-browser__browser_(type|fill_form)/;

// A login the QA never tried (#856): needs_account naming only keys the project's test account already holds, while the
// run's log shows no browser_type / browser_fill_form. Key names only, never values.
function knownKeysUntried(db: DatabaseSync, stateDir: string, root: string, asked: string[]): boolean {
  const files = [root, projectOf(db, root)].map((one) => path.join(stateDir, `.env.qa-${one.replace(/[^A-Za-z0-9]/g, '_')}`));
  const known = new Set(files.map((file) => (fs.existsSync(file) ? accountKeys(fs.readFileSync(file, 'utf-8')) : [])).find((keys) => keys.length) ?? []);
  if (!asked.every((key) => known.has(key))) return false;
  const log = process.env.OMAC_QA_LOG;
  return !log || !fs.existsSync(log) || !LOGIN_TOOLS.test(fs.readFileSync(log, 'utf-8'));
}

function headOf(dir: string): string {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '-';
  }
}

const gitOut = (dir: string, args: string[]): string => {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return '';
  }
};

// What a QA run tests: HEAD, the uncommitted diff against it and the names of the untracked files. Two runs on the
// same fingerprint tested the same content.
export function fingerprintOf(dir: string): string {
  const head = headOf(dir);
  if (head === '-') return '-';
  return createHash('sha256').update(head).update('\0').update(gitOut(dir, ['diff', 'HEAD'])).update('\0').update(gitOut(dir, ['ls-files', '--others', '--exclude-standard'])).digest('hex');
}

// A QA run starts on the head and the content of the worktree now: its verdict is for those, whenever it comes in.
export function startRun(stateDir: string, worktree: string, at: number): number {
  const db = openDatabase(path.join(stateDir, 'omac.db'));
  try {
    return Number(db.prepare('INSERT INTO qa_runs (path, head, fingerprint, started_at) VALUES (?, ?, ?, ?)').run(worktree, headOf(worktree), fingerprintOf(worktree), at).lastInsertRowid);
  } finally {
    db.close();
  }
}

// The status the verdict gives each criterion of an agreed contract. Every criterion of the contract must be in it, and
// an id that is not in the contract is refused: a criterion of the issue the contract lacks goes in without an id.
export function contractStatus(db: DatabaseSync, worktree: string, verdict: Verdict): Map<string, string> {
  const row = contractOf(db, worktree);
  const status = new Map<string, string>();
  if (row?.state !== 'agreed') return status;
  const ids = (JSON.parse(row.contract) as Contract).map((one) => one.id);
  const given = verdict.criteria.flatMap((one) => (one.id === undefined ? [] : [one.id]));
  const unknown = given.filter((id) => !ids.includes(id));
  if (unknown.length) throw new Invalid(`criteria.id: not in the contract: ${unknown.join(', ')}`);
  const missing = ids.filter((id) => !given.includes(id));
  if (missing.length) throw new Invalid(`criteria: the contract's ${missing.join(', ')} must be checked first, with their id`);
  for (const one of verdict.criteria) if (one.id !== undefined) status.set(one.id, one.status);
  return status;
}

export function recordVerdict(stateDir: string, worktree: string, text: string, at: number, runId?: number): Decision {
  const db = openDatabase(path.join(stateDir, 'omac.db'));
  try {
    const task = tableRows(db, 'tasks').find((row) => row.path === worktree);
    const expected = Number(task?.issue);
    if (!task || !Number.isInteger(expected)) throw new NoTask(`no QA running on ${worktree}`);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new Invalid(`not JSON: ${(error as Error).message}`);
    }
    const parsed = VerdictSchema.safeParse(json);
    if (!parsed.success) throw new Invalid(parsed.error.issues.map((issue) => `${issue.path.join('.') || 'verdict'}: ${issue.message}`).join('; '));
    const asked = parsed.data.needs_account ?? [];
    if (asked.length && knownKeysUntried(db, stateDir, String(task.root), asked))
      throw new Invalid(`needs_account: ${asked.join(', ')} are in the project's test account and you did not try to log in: open the login page and type them with browser_type or browser_fill_form, then send the verdict`);
    if (guardContract(db, worktree) === 'restored') throw new Invalid('acceptance.json was edited after the agreement: restored, send the verdict again');
    const status = contractStatus(db, worktree, parsed.data);
    const decision = decideQa(parsed.data, expected);
    let head = headOf(worktree);
    let fingerprint = fingerprintOf(worktree);
    if (runId !== undefined) {
      const run = db.prepare('SELECT id, head, fingerprint FROM qa_runs WHERE id = ? AND path = ?').get(runId, worktree) as { id: number; head: string; fingerprint: string } | undefined;
      if (!run) throw new Invalid(`run ${runId}: no such QA run on ${worktree}`);
      const latest = db.prepare('SELECT max(id) AS id FROM qa_runs WHERE path = ?').get(worktree) as { id: number };
      if (latest.id !== run.id) throw new Invalid(`run ${runId}: superseded by run ${latest.id}, its verdict is for another content`);
      ({ head, fingerprint } = run);
    }
    db.prepare('INSERT INTO qa_verdicts (root, number, path, head, verdict, route, reason, ts, run_id, fingerprint) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(task.root, parsed.data.number, worktree, head, JSON.stringify(parsed.data), decision.route, decision.reason, at, runId ?? null, fingerprint);
    markPassed(db, worktree, status);
    return decision;
  } finally {
    db.close();
  }
}

export function recordIgnore(stateDir: string, worktree: string, reason: string, since: number, at: number): Decision & { written: boolean } {
  const db = openDatabase(path.join(stateDir, 'omac.db'));
  try {
    const task = tableRows(db, 'tasks').find((row) => row.path === worktree);
    const number = Number(task?.issue);
    if (!task || !Number.isInteger(number)) throw new NoTask(`no QA running on ${worktree}`);
    const stored = db.prepare('SELECT route, reason FROM qa_verdicts WHERE path = ? AND ts >= ? ORDER BY ts DESC, id DESC LIMIT 1').get(worktree, since) as Decision | undefined;
    if (stored) return { route: stored.route, reason: stored.reason, written: false };
    db.prepare('INSERT INTO qa_verdicts (root, number, path, head, verdict, route, reason, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(task.root, number, worktree, headOf(worktree), '{}', 'ignore', reason, at);
    return { route: 'ignore', reason, written: true };
  } finally {
    db.close();
  }
}

if (runAsCommand(import.meta)) {
  const [stateDir, worktree, flag, reason, since] = process.argv.slice(2);
  if (stateDir && worktree && flag === '--start') {
    console.log(startRun(stateDir, fs.existsSync(worktree) ? fs.realpathSync(worktree) : worktree, Date.now() / 1000));
    process.exit(0);
  }
  if (!stateDir || !worktree) {
    console.error('usage: qa.ts STATE_DIR PATH < VERDICT.json | qa.ts STATE_DIR PATH --ignore REASON SINCE');
    process.exitCode = 2;
  } else if (flag === '--ignore') {
    try {
      const real = fs.existsSync(worktree) ? fs.realpathSync(worktree) : worktree;
      const decision = recordIgnore(stateDir, real, reason ?? '', Number(since) || 0, Date.now() / 1000);
      console.log(`${decision.route}\t${decision.reason}`);
    } catch (error) {
      console.error(`omac qa run: ${(error as Error).message}`);
      process.exitCode = error instanceof NoTask ? 2 : 1;
    }
  } else {
    try {
      const run = flag === '--run' && /^\d+$/.test(reason ?? '') ? Number(reason) : undefined;
      const decision = recordVerdict(stateDir, fs.existsSync(worktree) ? fs.realpathSync(worktree) : worktree, fs.readFileSync(0, 'utf-8'), Date.now() / 1000, run);
      console.log(`${decision.route}\t${decision.reason}`);
    } catch (error) {
      console.error(`omac qa verdict: ${(error as Error).message}`);
      process.exitCode = error instanceof NoTask ? 2 : 1;
    }
  }
}
