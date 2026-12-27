// omac — what omac does when an agent stops with work left (#1048): the bash side asks (proof_deliver_request, a file per
// worktree in deliver/ of the state directory) and the Core delivers (the `deliver` verb of flows.ts: commit with the guards,
// ship). This file holds what is decided in pure code: which requests are due, whether the tests leave the
// commit unconfirmed, and what a delivery came to.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { latestTest } from './testRuns.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export type Request = { path: string; asked: string };

/** The requests waiting in DIR, each taken (the file removed): one per worktree, the last asked. One DROPPED is taken and
 * never delivered: a task set aside (#1184), which Take back gives its agent again, or a free session (freeSession). */
export function takeDeliveryRequests(dir: string, dropped: (worktree: string) => boolean = () => false): Request[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith('.request'));
  } catch {
    return [];
  }
  const requests = new Map<string, Request>();
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const [worktree, asked] = fs.readFileSync(file, 'utf8').trim().split('\t');
      if (worktree) requests.set(worktree, { path: worktree, asked: /^[0-9]+$/.test(asked ?? '') ? asked : '0' });
      fs.rmSync(file, { force: true });
    } catch {}
  }
  return [...requests.values()].filter((request) => !dropped(request.path));
}

/** The worktrees whose delivery is asked in DIR and not taken yet, and those taken whose job is being started (#1868):
 * a task omac is about to deliver has not finished. */
const starting = new Set<string>();
export function deliveriesAsked(dir: string): Set<string> {
  const asked = new Set(starting);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith('.request'));
  } catch {}
  for (const name of names) {
    try {
      const worktree = fs.readFileSync(path.join(dir, name), 'utf8').split('\t')[0].trim();
      if (worktree) asked.add(worktree);
    } catch {}
  }
  return asked;
}

/** START run for the request of WORKTREE taken, the worktree counted as asked until its job is listed: the jobs are
 * stored on the next turn of the event loop, after START resolves. */
export async function startingDelivery(worktree: string, start: () => Promise<unknown>) {
  starting.add(worktree);
  try {
    await start();
  } finally {
    setImmediate(() => starting.delete(worktree));
  }
}

/** The job a request taken starts: the worktree of a batch with an item doing moves on to its next item (batch-advance, #1251),
 * any other is delivered; ASKED given unless 0. */
export const deliveryJob = (request: Request, batchItemDoing: boolean): [string, string[]] =>
  [batchItemDoing ? 'batch-advance' : 'deliver', request.asked === '0' ? [request.path] : [request.path, request.asked]];

/** The delivery of WORKTREE asked in DIR, as proof_deliver_request asks it: ASKED is when its agent last got a message, the
 * turn that ends. Asked again before it is taken, the last ask stands. */
export function askDelivery(dir: string, worktree: string, asked: string) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `core-${createHash('sha1').update(worktree).digest('hex').slice(0, 16)}.request`);
  writeAtomic(file, `${worktree}\t${/^[0-9]+$/.test(asked) ? asked : '0'}\n`);
}

/** Whether WORKTREE is a free session among the TASKS rows (tasks.tsv): started with the mode `free` (docs/FREE-SESSION.md),
 * omac never delivers it. */
export const freeSession = (tasks: Record<string, string>[], worktree: string): boolean =>
  tasks.some((task) => task.path === worktree && task.mode === 'free');

export type Prepared = {
  outcome: 'blocked' | 'nothing' | 'refused' | 'ready';
  // Why nothing is delivered: the agent still works, it reported itself blocked (question, options), omac does not deliver
  // this worktree, or there is no change.
  why?: 'working' | 'blocked' | 'off' | 'empty';
  kind?: string; reason?: string; next?: string; question?: string; options?: string[];
  message?: string; head?: string; reported?: boolean; status?: string; summary?: string; last?: string; loop?: boolean; committed?: boolean;
  tests?: { command: string; ok: boolean; stale: boolean } | null;
  precheck?: Precheck | null;
};

/** The project's fast checks before the push (proof_precheck, #1138); `failed` never comes here: it is a refusal. */
export type Precheck = { status: 'passed' | 'failed' | 'timeout'; seconds: number; output: string };

/** What the delivery's job says of the fast checks: passed, or stopped by their time limit, and each check they could not run
 * (a tool missing, past the limit: "not checked: …"), never counted as passed. Nothing without fast checks. */
export function precheckLines(precheck: Precheck | null | undefined): string[] {
  if (!precheck) return [];
  const notChecked = precheck.output.split('\n').filter((line) => line.startsWith('not checked: '));
  const head = precheck.status === 'timeout' ? `Fast checks stopped after ${precheck.seconds}s: not checked` : `Fast checks passed in ${precheck.seconds}s`;
  return [head, ...notChecked.map((line) => `Fast checks ${line}`)];
}

export type TestFacts = {
  omac: { passed: boolean } | null;
  agent: { ok: boolean; stale: boolean } | null;
};

/** Whether the tests leave the commit unconfirmed: omac's own last run on it did not pass, else the agent's (as its transcript
 * shows it) failed or is older than the commit. Information for the review, never a refusal: the Test button runs them on demand. */
export function testsUnconfirmed({ omac, agent }: TestFacts): boolean {
  if (omac) return !omac.passed;
  return agent !== null && (!agent.ok || agent.stale);
}

/** omac's own run of the tests on HEAD, finished, when there is one. */
export function omacRunAt(db: DatabaseSync, state: string, worktree: string, head: string): TestFacts['omac'] {
  const run = latestTest(db, state, worktree, head);
  if (!run || run.running || run.stale || run.sha === '') return null;
  return { passed: run.passed };
}

export type Delivered = {
  delivered: true; needsReview: boolean; reported: boolean; status: string; summary: string; last: string; loop: boolean;
};
export type NotDelivered = { delivered: false; kind: string; reason: string; next: string; loop: boolean };

export const refusal = (kind: string, reason: string, loop: boolean, next = ''): NotDelivered => ({ delivered: false, kind, reason, next, loop });

/** What a ready delivery is: shipped, to review when the tests leave the commit unconfirmed. */
export function deliveryOf(prepared: Prepared, unconfirmed: boolean): Delivered {
  const loop = prepared.loop === true;
  return {
    delivered: true, needsReview: unconfirmed, reported: prepared.reported === true,
    status: prepared.status ?? '', summary: prepared.summary ?? '', last: prepared.last ?? '', loop,
  };
}
