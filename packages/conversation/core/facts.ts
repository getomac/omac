// omac — what a task's agent tells its orchestrator (#1140): a fact, never a question, a plan or a permission (those go
// to the user with `omac report`). The agent writes it with the MCP tool note_orchestrator (role task), on its own
// task only; it is kept in agent_facts, shown on the task's card, and told to the orchestrator with its next digest,
// labelled as an agent's fact: never in the middle of the orchestrator's turn, never as the user's word. This file is
// the only writer of agent_facts.

import type { DatabaseSync } from 'node:sqlite';

export class Refused extends Error {}

export const FACT_MAX_CHARS = 500;
export const FACTS_PER_TURN = 3;
const KEEP_SECONDS = 7 * 86400;

export type Fact = { id: number; root: string; path: string; text: string; at: number; told_at: number | null };

// A fact of the agent at PATH, in project ROOT. Refused when empty, too long, or over FACTS_PER_TURN since the agent's
// turn began (TURN, seconds; 0 when unknown counts the last hour).
export function noteFact(db: DatabaseSync, fact: { root: string; path: string; text: string; turn?: number }, at: number): number {
  const text = fact.text.replace(/\s+/g, ' ').trim();
  if (!text) throw new Refused('note_orchestrator: an empty fact');
  if (text.length > FACT_MAX_CHARS) throw new Refused(`note_orchestrator: ${FACT_MAX_CHARS} characters at most, a fact is short`);
  const since = fact.turn && fact.turn > 0 ? fact.turn : at - 3600;
  const recent = (db.prepare('SELECT count(*) AS n FROM agent_facts WHERE path = ? AND at >= ?').get(fact.path, since) as { n: number }).n;
  if (recent >= FACTS_PER_TURN) throw new Refused(`note_orchestrator: ${FACTS_PER_TURN} facts per turn at most; put the rest in your report`);
  db.prepare('DELETE FROM agent_facts WHERE at < ?').run(at - KEEP_SECONDS);
  return Number(db.prepare('INSERT INTO agent_facts (root, path, text, at) VALUES (?, ?, ?, ?)').run(fact.root, fact.path, text, at).lastInsertRowid);
}

// The facts of ROOT its orchestrator was not told yet, up to NOW, oldest first.
export const untoldFacts = (db: DatabaseSync, root: string, now: number): Fact[] =>
  db.prepare('SELECT id, root, path, text, at, told_at FROM agent_facts WHERE root = ? AND told_at IS NULL AND at <= ? ORDER BY at, id').all(root, now) as Fact[];

export function factsTold(db: DatabaseSync, root: string, now: number) {
  db.prepare('UPDATE agent_facts SET told_at = ? WHERE root = ? AND told_at IS NULL AND at <= ?').run(now, root, now);
}

// The last facts of the task at PATH, newest first: its card and task_summary.
export const factsOf = (db: DatabaseSync, path: string, limit = 5): Fact[] =>
  db.prepare('SELECT id, root, path, text, at, told_at FROM agent_facts WHERE path = ? ORDER BY at DESC, id DESC LIMIT ?').all(path, limit) as Fact[];

// The last facts of every task of ROOT, newest first: what the orchestrator's conversation shows.
export const factsOfRoot = (db: DatabaseSync, root: string, limit = 8): Fact[] =>
  db.prepare('SELECT id, root, path, text, at, told_at FROM agent_facts WHERE root = ? ORDER BY at DESC, id DESC LIMIT ?').all(root, limit) as Fact[];
