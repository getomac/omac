// omac — her first triage (#1896, docs/COCKPIT.md § Premiers pas): the sources of her project read once over their last
// three days, whatever the scheduled triage already read, then the project's own triage routines run one after the other
// until everything read is sorted and its decisions prepared. nextMove decides alone from what the state holds
// (triageFacts), so it goes on after « Plus tard », a reload or a restart: it is asked when she starts it, each time her
// screen reads it and by the server's pass of a minute (register.ts, first-triage). What it counts is fixed when the read
// ends (triage_read_at): a mail that comes later never starts the screen again. A run that failed is never run again by
// itself; one the usage limit holds, once a minute.

import type { DatabaseSync } from 'node:sqlite';
import { senderName } from '@omac/cockpit/home.ts';
import { credentialFor } from '@omac/conversation/credentials.ts';
import { ROUTINES } from '@omac/conversation/routineRunner.ts';
import { INTERRUPTED, listRoutines, setActive, type Run } from '@omac/conversation/routines.ts';
import { CARD_CREDENTIAL, isCard } from '@omac/conversation/sourceCards.ts';
import { connectorOf, projectSources, readSources, type ReadCause, type ReadOutcome } from '@omac/conversation/sources.ts';
import { itemClient, listItems, pendingItems, type Item, type Verdict } from '@omac/conversation/triage.ts';
import { STATE, db, now } from '@omac/base/state.ts';
import { firstStartOf, keepRested, triageRead, type FirstStart } from './firstStart.ts';
import { TRIAGE_HANDLER, TRIAGE_PREPARE_HANDLER, findMetier, projectScope, routineNames, seedTriage } from './metiers.ts';

export const FIRST_DAYS = 3;
const DAY = 86_400;
const LATEST = 8;

// absent: no account to read; stopped: Claude ended without sorting.
export type Cause = ReadCause | 'absent' | 'stopped';
type LastRun = Run['status'] | null;
export type TriageFacts = { readAt: number | null; error: string; total: number; sorted: number; pending: number; poll: LastRun; prepare: LastRun };
export type Phase = 'reading' | 'sorting' | 'preparing' | 'held' | 'done' | 'empty' | 'failed';
export type Move = 'read' | 'sort' | 'prepare' | null;

export function nextMove(facts: TriageFacts): { phase: Phase; cause: Cause | ''; move: Move } {
  const at = (phase: Phase, move: Move = null, cause: Cause | '' = '') => ({ phase, cause, move });
  if (facts.readAt === null) return at('reading', 'read');
  if (facts.error) return at('failed', null, facts.error as Cause);
  if (!facts.total) return at('empty');
  if (facts.sorted < facts.total) {
    if (facts.poll === 'running') return at('sorting');
    if (facts.poll === 'waiting') return at('held', 'sort');
    if (facts.poll === 'error') return at('failed', null, 'stopped');
    return at('sorting', 'sort');
  }
  if (!facts.pending || facts.prepare === 'error') return at('done');
  if (facts.prepare === 'running') return at('preparing');
  return at(facts.prepare === 'waiting' ? 'held' : 'preparing', 'prepare');
}

// The sources of ROOT whose account is connected, or that Claude reads by its connector (#2130).
function connectedSources(database: DatabaseSync, root: string): string[] {
  const sources = projectSources(database).find((project) => project.root === root)?.sources ?? [];
  return sources.map(({ name }) => name).filter((name) => isCard(name) && !!(credentialFor(database, root, CARD_CREDENTIAL[name]) ?? connectorOf(database, root, name)));
}

// Why the read of the connected sources gives nothing to sort: her mails could not be read, or no source could.
export function readFailure(outcomes: ReadOutcome[]): Cause | '' {
  if (!outcomes.length) return 'absent';
  const failed = outcomes.filter((outcome) => outcome.cause);
  const mails = failed.find((outcome) => outcome.source === 'gmail');
  return (mails ?? (failed.length === outcomes.length ? failed[0] : undefined))?.cause ?? '';
}

type Counted = { facts: TriageFacts; items: Item[]; sources: string[] };

export function triageFacts(database: DatabaseSync, state: FirstStart): Counted {
  const { root, triageAt, triageReadAt } = state;
  const asked = triageAt ?? 0;
  // A run omac's own stop cut is not a failure: it is run again.
  const lastRun = (handler: string): LastRun => {
    const run = database.prepare(`SELECT runs.status, runs.reason FROM routine_runs runs JOIN routines ON routines.id = runs.routine_id
      WHERE routines.root = ? AND routines.handler = ? AND (runs.started_at >= ? OR runs.status = 'running') ORDER BY runs.started_at DESC, runs.id DESC LIMIT 1`).get(root, handler, asked) as { status: Run['status']; reason: string } | undefined;
    return !run || (run.status === 'error' && run.reason.includes(INTERRUPTED)) ? null : run.status;
  };
  const rows = (database.prepare('SELECT source, external_id, taken_at FROM source_items WHERE root = ? AND at >= ? AND read_at <= ?')
    .all(root, asked - FIRST_DAYS * DAY, triageReadAt ?? 0) as { source: string; external_id: string; taken_at: number | null }[]).filter(({ source }) => isCard(source));
  const keyOf = (source: string, id: string) => `${source}\u0000${id}`;
  // One thread read again on a newer message has two rows: it counts once, sorted when every row is.
  const threads = new Map<string, boolean>();
  for (const row of rows) threads.set(keyOf(row.source, row.external_id), (threads.get(keyOf(row.source, row.external_id)) ?? true) && row.taken_at !== null);
  const items = listItems(database, root).filter((item) => threads.has(keyOf(item.source, item.externalId)));
  const pending = new Set(pendingItems(database, root));
  return {
    items,
    sources: [...new Set(rows.map(({ source }) => source))],
    facts: {
      readAt: triageReadAt, error: state.triageError, total: threads.size, sorted: [...threads.values()].filter(Boolean).length,
      pending: items.filter((item) => pending.has(item.id)).length, poll: lastRun(TRIAGE_HANDLER), prepare: lastRun(TRIAGE_PREPARE_HANDLER),
    },
  };
}

export type TriageProgress = {
  phase: Phase; cause: Cause | ''; mails: boolean; total: number; sorted: number; tally: Record<Verdict, number>;
  toPrepare: number; prepared: number; unprepared: number; decisions: number;
  // client: its place in her list, which gives its colour; null for a message of none.
  latest: { id: number; client: number | null; title: string; verdict: Verdict }[];
};

// What her screen shows, every figure counted in the state. Null before she asked for it.
export function triageProgress(database: DatabaseSync): TriageProgress | null {
  const state = firstStartOf(database);
  if (!state || state.triageAt === null) return null;
  const { facts, items, sources } = triageFacts(database, state);
  const { phase, cause } = nextMove(facts);
  const tally: Record<Verdict, number> = { decide: 0, inform: 0, ignore: 0 };
  for (const item of items) tally[item.verdict]++;
  const prepared = items.filter((item) => item.state === 'prepared' && item.settledBy !== 'poll').length;
  const waiting = new Set((database.prepare("SELECT item_id FROM agent_proposals WHERE root = ? AND state = 'pending' AND item_id IS NOT NULL").all(state.root) as { item_id: number }[]).map((row) => row.item_id));
  const latest = [...items].sort((a, b) => b.updated - a.updated || b.at - a.at || b.id - a.id).slice(0, LATEST).map((item) => {
    const client = itemClient(database, item);
    const place = client ? state.clients.findIndex(({ name }) => client === name || client.startsWith(`${name}, `)) : -1;
    const who = client || (item.lastFrom && item.lastFrom !== 'me' ? senderName(item.lastFrom) : '');
    const about = item.subject || item.summary;
    return { id: item.id, client: place < 0 ? null : place, title: who && !about.toLowerCase().includes(who.toLowerCase()) ? `${who} : ${about}` : about, verdict: item.verdict };
  });
  return {
    phase, cause, mails: sources.every((source) => source === 'gmail'), total: facts.total, sorted: facts.sorted, tally,
    toPrepare: prepared + facts.pending, prepared, unprepared: facts.pending, decisions: items.filter((item) => waiting.has(item.id)).length, latest,
  };
}

export type TriageHands = {
  db: () => DatabaseSync;
  read: (root: string, names: string[], from: number) => Promise<ReadOutcome[]>;
  run: (routine: number) => unknown;
  now: () => number;
};
const HANDS: TriageHands = {
  db,
  read: (root, names, from) => readSources(root, { db: db(), stateDir: STATE, names, from }),
  run: (routine) => ROUTINES.runNow(routine),
  now,
};

// The routine of ROOT that sorts or prepares: its own, else the metier's put back (seedTriage).
function routineOf(database: DatabaseSync, root: string, handler: string, at: number): number | null {
  const own = () => listRoutines(database).filter((routine) => routine.root === root && routine.handler === handler).sort((a, b) => a.id - b.id)[0]?.id ?? null;
  const known = own();
  if (known !== null) return known;
  const scope = projectScope(database, root);
  const found = findMetier(root, 'chef-de-projet', scope.folders, scope.changes);
  if (found.ok) seedTriage(database, root, found.metier, at);
  return own();
}

let reading: number | null = null;

async function readOnce(hands: TriageHands, root: string, askedAt: number): Promise<void> {
  if (reading === askedAt) return;
  reading = askedAt;
  let error: Cause | '' = 'unreachable';
  try {
    const names = connectedSources(hands.db(), root);
    error = readFailure(names.length ? await hands.read(root, names, askedAt - FIRST_DAYS * DAY) : []);
  } catch (caught) {
    console.error(`omac serve: first triage: ${caught}`);
  } finally {
    if (reading === askedAt) reading = null;
    triageRead(hands.db(), askedAt, error, hands.now());
  }
}

// One step of it, when it has one to make; HELD_TOO: the pass of a minute, for a day at most, the only one to try again
// what the usage limit held. The read is awaited: a caller that answers a screen leaves it going.
export async function advanceTriage({ heldToo = false }: { heldToo?: boolean } = {}, hands: TriageHands = HANDS): Promise<void> {
  for (;;) {
    const database = hands.db();
    const state = firstStartOf(database);
    if (!state || state.triageAt === null || !state.root) return;
    if (heldToo && hands.now() - state.triageAt > DAY) return;
    const { phase, move } = nextMove(triageFacts(database, state).facts);
    if (move === 'read') {
      if (reading === state.triageAt) return;
      await readOnce(hands, state.root, state.triageAt);
      continue;
    }
    if (!move || (phase === 'held' && !heldToo)) return;
    const routine = routineOf(database, state.root, move === 'sort' ? TRIAGE_HANDLER : TRIAGE_PREPARE_HANDLER, hands.now());
    if (routine !== null) hands.run(routine);
    return;
  }
}

// She reached her home for her code alone, without an account to read: the reports of her assistant's metier (its week, its
// morning) would call Claude to say nothing. Paused until her first account; the triage stays, it calls no model without a
// message and starts by itself with an account.
export function restReports(database: DatabaseSync, state: FirstStart, at: number): void {
  const { root, usage, rested } = state;
  if (!root || usage?.join() !== 'code' || connectedSources(database, root).length) return;
  const scope = projectScope(database, root);
  const found = findMetier(root, 'chef-de-projet', scope.folders, scope.changes);
  const reports = new Set(found.ok ? found.metier.routines.flatMap((routine) => routineNames(found.metier, routine.name)) : []);
  const paused = listRoutines(database).filter((routine) => routine.root === root && routine.active && reports.has(routine.name)).map(({ id }) => id);
  if (!paused.length) return;
  keepRested(database, [...rested, ...paused]);
  for (const id of paused) setActive(database, id, false, at);
}

// The reports omac paused, started again once with her first account (the pass of a minute). One she turned on or removed
// meanwhile is hers from then on, whatever she does with it.
export function wakeReports(database: DatabaseSync, at: number): void {
  const state = firstStartOf(database);
  if (!state?.rested.length) return;
  const asleep = listRoutines(database).filter((routine) => state.rested.includes(routine.id) && !routine.active).map(({ id }) => id);
  const awake = connectedSources(database, state.root).length > 0;
  if (awake) for (const id of asleep) setActive(database, id, true, at);
  if (awake || asleep.length < state.rested.length) keepRested(database, awake ? [] : asleep);
}
