// omac — whether a project's environment really starts for an agent (#2059, docs/ENVIRONMENTS.md § 10): the last real start of
// each repo on each machine where its tasks run (omac prim env-prove: dependencies installed, services up, its page opened
// and captured), the one source the project's page, the agents' briefs and the merge cards read. It informs, it never holds
// a task, a delivery nor a merge. What starts a trial and what its machine answers: envProofRun.ts.
// The only writer of `env_proofs`; the captures are in STATE/env-proof/.
//
//   node packages/code/core/envProof.ts brief STATE_DIR CATALOG ROOT MACHINE   what a brief is told: ready, broken or unproved,
//                                      then its date, page, why and fix, tab separated (env_proof_block, lib/envproof.sh)

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';
import { HERE } from '@omac/workers/workers.ts';

const DAY = 86400;
// A trial has 20 minutes on its machine (PROVE_SECONDS, packages/workers/core/workers.ts); one not answered after this is lost.
export const LOST_SECONDS = 25 * 60;
export const OLD_SECONDS = 14 * DAY;
export const ACTIVE_SECONDS = 14 * DAY;
export const SHOT_MAX_BYTES = 3_000_000;

export const REASONS = ['registry_refused', 'install_failed', 'setup_failed', 'docker_off', 'stack_failed', 'service_failed', 'env_missing', 'system_missing',
  'registry_login', 'front_undeclared', 'front_silent', 'page_error', 'page_empty', 'page_broken', 'clone_failed', 'omac_old', 'lost', 'failed'] as const;
// Why a page that answers has no capture: it stays ready, its answer and its content decide.
export const SHOT_WHYS = ['timeout', 'failed', 'too_big', 'no_browser'] as const;
export type Reason = (typeof REASONS)[number];

// What a trial says, as its machine gives it: closed fields only, never a line of a log (packages/code/core/installFailure.ts).
const field = (pattern: RegExp) => z.string().regex(pattern).optional().catch(undefined);
const ResultSchema = z.object({
  ok: z.boolean(),
  reason: z.enum(REASONS).optional().catch('failed'),
  registry: field(/^[A-Za-z0-9.-]{1,200}(:[0-9]{1,5})?$/),
  status: z.union([z.literal(401), z.literal(403)]).optional().catch(undefined),
  package: field(/^[A-Za-z0-9@/._~-]{1,214}$/),
  name: field(/^[A-Za-z0-9_.+:-]{1,120}$/),
  http: z.int().min(0).max(599).optional().catch(undefined),
  shotWhy: z.enum(SHOT_WHYS).optional().catch(undefined),
  page: field(/^\/[A-Za-z0-9._~/%:@+-]{0,300}$/),
  seconds: z.number().min(0).max(1e5).optional().catch(undefined),
  commit: field(/^[0-9a-f]{7,40}$/),
});
export type ProofResult = z.infer<typeof ResultSchema>;

export type ProofRow = {
  root: string; machine: string; seen_key: string; by_hand: string; running_since: number | null; running_key: string; running_order: string;
  auto_at: number | null; note: string; at: number | null; ok: number; proof_key: string; result: string; shot: string;
};
export type ProofState = 'never' | 'running' | 'ready' | 'repair' | 'old';

export const lost = (row: Pick<ProofRow, 'running_since'>, now: number) => row.running_since !== null && now - row.running_since > LOST_SECONDS;
export const running = (row: Pick<ProofRow, 'running_since'>, now: number) => row.running_since !== null && !lost(row, now);

// The last trial that ended, whatever runs now: a failure stays one until a start succeeds; a success is old once the
// environment changed or after OLD_SECONDS.
export function provedState(row: ProofRow, now: number): Exclude<ProofState, 'running'> {
  if (row.at === null) return 'never';
  if (!row.ok) return 'repair';
  return (row.seen_key && row.seen_key !== row.proof_key) || now - row.at > OLD_SECONDS ? 'old' : 'ready';
}
export const proofState = (row: ProofRow, now: number): ProofState => (running(row, now) ? 'running' : provedState(row, now));

// Whether omac tries ROW's environment by itself: never when its setup may write in a database others use (by_hand); once a day at most, never tried, changed since, or failed a day ago.
export function proofDue(row: ProofRow, now: number): boolean {
  if (row.machine === HERE || row.by_hand || running(row, now)) return false;
  if (row.auto_at !== null && now - row.auto_at < DAY) return false;
  return row.at === null || (!!row.seen_key && row.seen_key !== row.proof_key) || (!row.ok && now - row.at > DAY);
}

// The machines a repo's environment is tried on, pure. IMPOSED: its PROJECT_WORKER ('' for none, vps for this server);
// USED: the workers that ran its tasks lately; ROOMS: the workers paired, the most free first. Never this server once it
// has a worker; without any, this server, when the user asks (proofDue).
export function proofMachines({ imposed, used, workers }: { imposed: string; used: string[]; workers: string[] }): string[] {
  if (!workers.length) return [HERE];
  if (imposed === 'vps' || imposed === HERE) return [];
  if (imposed) return workers.includes(imposed) ? [imposed] : [];
  const known = workers.filter((worker) => used.includes(worker));
  return known.length ? known : workers.slice(0, 1);
}

// The projects that had a task started on a worker lately, and that worker, the latest first: from the task-start orders,
// since the lease of a finished task goes back to local and no longer says where it ran.
export function startedLately(db: DatabaseSync, now: number): { root: string; worker: string }[] {
  const rows = db.prepare("SELECT worker, task, MAX(at) AS last FROM worker_orders WHERE name = 'task-start' AND state = 'done' AND code = 0 AND at > ? AND instr(task, '#') > 0 GROUP BY worker, task ORDER BY last DESC")
    .all(now - ACTIVE_SECONDS) as { worker: string; task: string }[];
  const pairs = new Map(rows.map(({ worker, task }) => {
    const root = task.slice(0, task.lastIndexOf('#'));
    return [`${worker} ${root}`, { root, worker }];
  }));
  return [...pairs.values()];
}

export const proofRow = (db: DatabaseSync, root: string, machine: string): ProofRow | null =>
  (db.prepare('SELECT * FROM env_proofs WHERE root = ? AND machine = ?').get(root, machine) as ProofRow | undefined) ?? null;
export const anyRunning = (db: DatabaseSync, now: number): boolean =>
  (db.prepare('SELECT running_since FROM env_proofs WHERE running_since IS NOT NULL').all() as Pick<ProofRow, 'running_since'>[]).some((row) => running(row, now));

const ensure = (db: DatabaseSync, root: string, machine: string) =>
  db.prepare('INSERT INTO env_proofs (root, machine) VALUES (?, ?) ON CONFLICT DO NOTHING').run(root, machine);

// The environment of ROOT as it is now, on MACHINES: what makes their proofs old, and what keeps omac from trying it by
// itself (SHARED, `KIND:NAME` of sharedData.ts, '' for nothing).
export function seeKey(db: DatabaseSync, root: string, machines: string[], key: string, shared = '') {
  for (const machine of machines) {
    ensure(db, root, machine);
    db.prepare('UPDATE env_proofs SET seen_key = ?, by_hand = ? WHERE root = ? AND machine = ?').run(key, shared, root, machine);
  }
}

export function beginProof(db: DatabaseSync, root: string, machine: string, { key, order, auto, now }: { key: string; order: string; auto: boolean; now: number }) {
  ensure(db, root, machine);
  db.prepare(`UPDATE env_proofs SET seen_key = ?, running_since = ?, running_key = ?, running_order = ?, note = '', auto_at = CASE WHEN ? THEN ? ELSE auto_at END WHERE root = ? AND machine = ?`)
    .run(key, now, key, order, auto ? 1 : 0, now, root, machine);
}

const shotName = (root: string, machine: string) => `${createHash('sha256').update(`${root}\n${machine}`).digest('hex').slice(0, 24)}.png`;
export const shotFile = (state: string, name: string) => path.join(state, 'env-proof', 'shots', name);

const isPng = (body: Buffer) => body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

// The trial ORDER under way for ROOT on MACHINE ended with RESULT and its capture; one no longer awaited is left out.
export function endProof(db: DatabaseSync, state: string, root: string, machine: string, order: string, result: unknown, shot: Buffer | null, now: number): boolean {
  const row = proofRow(db, root, machine);
  if (!row || row.running_since === null || row.running_order !== order) return false;
  const read = ResultSchema.safeParse(result);
  const said: ProofResult = read.success ? read.data : { ok: false, reason: 'failed' };
  if (!said.ok && !said.reason) said.reason = 'failed';
  let kept = '';
  if (shot && shot.length <= SHOT_MAX_BYTES && isPng(shot)) {
    kept = shotName(root, machine);
    writeAtomic(shotFile(state, kept), shot, { mode: 0o600, mkdir: true });
  } else fs.rmSync(shotFile(state, shotName(root, machine)), { force: true });
  db.prepare(`UPDATE env_proofs SET at = ?, ok = ?, proof_key = running_key, result = ?, shot = ?, note = '', running_since = NULL, running_key = '', running_order = '' WHERE root = ? AND machine = ?`)
    .run(now, said.ok ? 1 : 0, JSON.stringify(said), kept, root, machine);
  return true;
}

// The trial asked for did not run (its machine full or offline): the last proof stays, NOTE says why.
export function holdProof(db: DatabaseSync, root: string, machine: string, note: string) {
  ensure(db, root, machine);
  db.prepare(`UPDATE env_proofs SET running_since = NULL, running_key = '', running_order = '', note = ? WHERE root = ? AND machine = ?`).run(note, root, machine);
}

export function endLost(db: DatabaseSync, state: string, now: number) {
  for (const row of db.prepare('SELECT * FROM env_proofs WHERE running_since IS NOT NULL').all() as ProofRow[]) {
    if (lost(row, now)) endProof(db, state, row.root, row.machine, row.running_order, { ok: false, reason: 'lost' }, null, now);
  }
}

export const resultOf = (row: ProofRow): ProofResult => {
  try {
    const read = ResultSchema.safeParse(JSON.parse(row.result));
    if (read.success) return read.data;
  } catch {}
  return { ok: !!row.ok, ...(row.ok ? {} : { reason: 'failed' as const }) };
};

type Text = Record<string, string>;
const fill = (phrase: string, values: Record<string, string>) => phrase.replace(/\{([a-z]+)\}/g, (mark, name: string) => values[name] ?? mark);
export const machineLabel = (machine: string, text: Text) => (machine === HERE ? text['envproof.here'] ?? 'this server' : machine);

// Why the environment does not start, and what to do about it, a sentence each in the catalog's language.
export function proofSentence(result: ProofResult, machine: string, text: Text): { why: string; fix: string } {
  if (result.ok) return { why: '', fix: '' };
  const reason = result.reason ?? 'failed';
  const values = {
    machine: machineLabel(machine, text), registry: result.registry ?? '?', status: String(result.status ?? ''), package: result.package ?? '?',
    name: result.name ?? '?', http: String(result.http ?? ''), page: result.page ?? '/',
  };
  const why = reason === 'registry_refused' && !result.package ? text['envproof.why.registry_refused_any'] : text['envproof.why.' + reason];
  return { why: fill(why ?? reason, values), fix: fill(text['envproof.fix.' + reason] ?? '', values) };
}

// Why omac does not try by itself: the setup may write in SHARED, a database others use.
function byHandSentence(shared: string, text: Text): string {
  if (!shared) return '';
  const at = shared.indexOf(':');
  const [kind, name] = [shared.slice(0, at), shared.slice(at + 1)];
  return fill(text['envproof.by_hand.' + (kind === 'unsure' && !name ? 'unknown' : kind)] ?? '', { name });
}

export type ProofView = {
  machine: string; label: string; state: ProofState; proved: Exclude<ProofState, 'running'>; at: number | null; since: number | null;
  reason: Reason | ''; why: string; fix: string; note: string; page: string; http: number | null; seconds: number | null; shot: string; shotWhy: string; byHand: string; changed: boolean;
};
export function proofView(row: ProofRow, text: Text, now: number): ProofView {
  const result = resultOf(row);
  return {
    machine: row.machine, label: machineLabel(row.machine, text), state: proofState(row, now), proved: provedState(row, now), at: row.at, since: running(row, now) ? row.running_since : null,
    reason: result.ok || row.at === null ? '' : result.reason ?? 'failed', ...(row.at === null ? { why: '', fix: '' } : proofSentence(result, row.machine, text)), note: row.note, page: result.page ?? '', http: result.http ?? null, seconds: result.seconds ?? null, shot: row.shot,
    shotWhy: result.shotWhy ? text['envproof.shot_why.' + result.shotWhy] ?? result.shotWhy : '', byHand: byHandSentence(row.by_hand, text),
    changed: !!row.seen_key && row.at !== null && row.seen_key !== row.proof_key,
  };
}

export const emptyRow = (root: string, machine: string): ProofRow =>
  ({ root, machine, seen_key: '', by_hand: '', running_since: null, running_key: '', running_order: '', auto_at: null, note: '', at: null, ok: 0, proof_key: '', result: '{}', shot: '' });
export const proofRows = (db: DatabaseSync, root: string, machines: string[]): ProofRow[] =>
  machines.map((machine) => proofRow(db, root, machine) ?? emptyRow(root, machine));

// What the brief of an agent that starts on ROW's machine is told: a proof that is old says nothing sure any more.
export function briefFacts(row: ProofRow | null, text: Text, now: number): string[] {
  const state = row ? provedState(row, now) : 'never';
  if (!row || row.at === null || state === 'never' || state === 'old') return ['unproved', '', '', '', ''];
  const result = resultOf(row);
  const { why, fix } = proofSentence(result, row.machine, text);
  return [state === 'ready' ? 'ready' : 'broken', `${new Date(row.at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`, result.page ?? '/', why, fix];
}

if (runAsCommand(import.meta) && process.argv[2] === 'brief') {
  const [, , , state, language, root, machine] = process.argv;
  const text = Object.fromEntries(fs.readFileSync(language, 'utf-8').split('\n').filter((line) => line.startsWith('envproof.') && line.includes('\t')).map((line) => [line.slice(0, line.indexOf('\t')), line.slice(line.indexOf('\t') + 1)]));
  const db = openDatabase(path.join(state, 'omac.db'), { migrating: false });
  process.stdout.write(`${briefFacts(proofRow(db, root, machine), text, Date.now() / 1000).join('\t')}\n`);
  db.close();
}
