// omac — the chains (#1582, docs/ARCHITECTURE.md « Les chaînes »): a routine that is a fixed chain of three cards,
// source(s) → agent → omac output. A pass reads the chain's sources without any model (sources.ts, each from its own cursor,
// with its credential), then hands the items new in the buffer to the agent in its prompt (`omac routine run`, routines.ts
// brief) and its answer to a handler (triage: To do and decisions; '': the inbox; proposals). A pass without new items
// starts no run and no agent: zero token, only the state of its cards is written (routines.last_pass). The items handed
// are taken (taken_at) once the run and its output ended well; otherwise the next pass hands them again. The cron, the
// budget, routine_runs and `after` are those of every routine (routineRunner.ts).
//
// The buffer is the project's: two chains of a project naming the same source share its items (the triage's poll and its
// quiet variant). A chain naming no source reads every source card of its project; one naming a card its product does not
// declare (no triage block) declares it itself, with its filters (registerSourceSpecs, fallback).

import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { Refused, propose } from './agentProposals.ts';
import { getRoutine, registerRoutineHandler, routineHandler, startRun, nextAt, writePass, type ChainPass, type ChainSource, type Routine, type RunResult } from './routines.ts';
import { isCard } from './sourceCards.ts';
import { listWebhooks, projectSources, readSources, registerSourceSpecs, waitingItems, type ReadOptions, type ReadOutcome } from './sources.ts';

export const CHAIN_ITEMS_MAX = 50;

type Read = (root: string, options: ReadOptions) => Promise<ReadOutcome[]>;

const chains = (db: DatabaseSync) =>
  (db.prepare('SELECT id FROM routines WHERE chain = 1 ORDER BY id').all() as { id: number }[]).map((row) => getRoutine(db, row.id)).filter((routine): routine is Routine => routine !== null);

// The cards the chains name, declared for their projects after the product's (the product's filters win).
registerSourceSpecs((db) => {
  const byRoot = new Map<string, ChainSource[]>();
  for (const routine of chains(db)) {
    const known = byRoot.get(routine.root) ?? [];
    for (const source of routine.sources) if (isCard(source.name) && !known.some((one) => one.name === source.name)) known.push(source);
    byRoot.set(routine.root, known);
  }
  return [...byRoot].map(([root, sources]) => ({ root, sources }));
}, { fallback: true });

// The sources a chain reads: those it names, or every source card of its project when it names none.
export function chainSources(db: DatabaseSync, routine: Pick<Routine, 'root' | 'sources'>): string[] {
  if (routine.sources.length) return routine.sources.map((source) => source.name);
  return projectSources(db).find((project) => project.root === routine.root)?.sources.map((spec) => spec.name) ?? [];
}

// One pass of a chain: its sources read (a webhook has nothing to read: what it received waits in the buffer), what its
// handler refreshes beside them (refresh: the triage's context; a failure stops nothing, the last one known stays), then, with
// new items, its run started with them (the run id); without, only the state of its cards written (null). A scheduled pass
// moves the chain to its next time either way.
export async function passChain(db: DatabaseSync, routine: Routine, trigger: 'schedule' | 'manual', now: number, vault: Omit<ReadOptions, 'db'>, read: Read = readSources): Promise<number | null> {
  const names = chainSources(db, routine);
  const cards = names.filter(isCard);
  const outcomes = new Map<string, ReadOutcome>();
  if (cards.length) {
    const declared = new Set(projectSources(db).find((project) => project.root === routine.root)?.sources.map((spec) => spec.name) ?? []);
    const readable = cards.filter((name) => declared.has(name));
    for (const name of cards) if (!declared.has(name)) outcomes.set(name, { source: name, count: 0, error: `${name} is not a source of this project` });
    if (readable.length) {
      try {
        for (const outcome of await read(routine.root, { ...vault, db, names: readable, by: routine.id })) outcomes.set(outcome.source, outcome);
      } catch (error) {
        for (const name of readable) outcomes.set(name, { source: name, count: 0, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  try {
    await routineHandler(routine)?.refresh?.(db, routine, { ...vault, db, by: routine.id }, now);
  } catch {}
  const hooks = new Map(listWebhooks(db, routine.root).map((hook) => [hook.source, hook]));
  for (const name of names.filter((one) => !isCard(one))) {
    if (!hooks.has(name)) outcomes.set(name, { source: name, count: 0, error: `there is no webhook ${name.replace(/^webhook:/, '')} in this project` });
  }
  const items = waitingItems(db, routine.root, names, CHAIN_ITEMS_MAX);
  const waiting = (name: string) => items.filter((item) => item.source === name).length;
  const sources = names.map((name) => {
    const outcome = outcomes.get(name);
    return { name, ok: !outcome?.error, error: outcome?.error ?? '', count: outcome?.count ?? 0, waiting: waiting(name) };
  });
  const pass: ChainPass = {
    at: now,
    runId: null,
    sources,
    agent: { ok: true, error: '', items: items.map((item) => ({ id: item.id, source: item.source, subject: item.subject, from: item.lastFrom })), ran: items.length > 0, model: routine.model, answer: '', inputTokens: null, outputTokens: null, costUsd: null },
    output: { ok: true, error: '', handler: routine.handler, ran: false, count: 0, messageId: null },
  };
  if (!names.length) pass.sources = [{ name: '', ok: false, error: 'the project has no source: add a source card to the chain', count: 0, waiting: 0 }];
  if (!items.length) {
    if (trigger === 'schedule') db.prepare('UPDATE routines SET next_at = ? WHERE id = ?').run(routine.active ? nextAt(routine.cron, now) : null, routine.id);
    writePass(db, routine.id, pass);
    return null;
  }
  const runId = startRun(db, routine.id, trigger, now);
  db.prepare('UPDATE routine_runs SET items = ? WHERE id = ?').run(JSON.stringify(items.map((item) => item.id)), runId);
  writePass(db, routine.id, { ...pass, runId });
  return runId;
}

// ---- The output `proposals`: the agent's answer is a list of proposals (agentProposals.ts), each kept for the user.

const ProposalsSchema = z.object({
  proposals: z.array(z.object({
    kind: z.string().trim().min(1),
    fields: z.record(z.string(), z.unknown()).default({}),
    why: z.string().trim().min(1),
    question: z.string().trim().optional(),
    importance: z.number().int().min(0).max(3).optional(),
  })).default([]),
});

// The proposals of an answer (its one JSON object, text or a code fence around it allowed), each kept; one refused (a twin,
// an unknown kind) is skipped. Throws when the answer has no readable list.
export function finishProposals(db: DatabaseSync, routine: Pick<Routine, 'root' | 'name'>, result: RunResult, now: number): number[] {
  if (!result.ok) throw new Error(result.reason || 'the run failed');
  const answer = String(result.text ?? '');
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('its answer has no JSON object {proposals: […]}');
  let value: unknown;
  try {
    value = JSON.parse(answer.slice(start, end + 1));
  } catch (error) {
    throw new Error(`its answer is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = ProposalsSchema.safeParse(value);
  if (!parsed.success) throw new Error(`its proposals are invalid: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')}`);
  const ids: number[] = [];
  for (const proposal of parsed.data.proposals) {
    try {
      ids.push(propose(db, { ...proposal, root: routine.root, source: `routine:${routine.name}` }, now));
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
    }
  }
  return ids;
}

registerRoutineHandler('proposals', {
  finish: (db: DatabaseSync, routine: Routine, result: RunResult, now: number) => {
    finishProposals(db, routine, result, now);
    return null;
  },
});
