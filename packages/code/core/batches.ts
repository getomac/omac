// omac — the state of each item of a batch of tasks (#1250, docs/BATCH.md § 1): an ordered list of issues done one at a time
// in one worktree, kept in the rows of issue_groups (kind='batch'). The only writer of their state columns: the pure
// decisions (nextItem, transition, batchState), their writes, the projection `batches` and a CLI for the bash.

import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { openDatabase, transaction } from '@omac/base/db.ts';
import { groupOf, leasedTask, type Member } from './issueGroups.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { applyRows, type Row } from '@omac/base/store.ts';
import { Refusal, criticalOf, fingerprint, type Point, type Relay } from '@omac/conversation/decisions.ts';

export type ItemState = 'todo' | 'doing' | 'done' | 'blocked' | 'skipped';
export type Item = Pick<Member, 'number' | 'position' | 'after' | 'base' | 'head' | 'summary' | 'question' | 'answer' | 'at'> & { state: ItemState | string };
export type BatchState = 'running' | 'waiting' | 'ready' | 'shipped';

export const Question = z.object({ text: z.string().min(1), options: z.array(z.string()).default([]), by: z.string().default('agent') });

export type BatchEvent =
  | { kind: 'begin'; base: string }
  | { kind: 'resume'; base: string }
  | { kind: 'done'; head: string; summary: string }
  | { kind: 'blocked'; question: z.input<typeof Question> }
  | { kind: 'stop' }
  | { kind: 'answer'; answer: string }
  | { kind: 'retry' }
  | { kind: 'skip' }
  | { kind: 'move'; position: number };  // position: the item's rank among the todo items, which alone move

const waitsOn = (item: Item) => item.after.split(/\s+/).filter(Boolean);

// The item to start next: the first `todo` by position whose `after` are all `done`. A number of `after` outside the batch
// holds nothing back; one `blocked` or `skipped` holds its item `todo`.
export function nextItem<T extends Item>(items: T[]): T | undefined {
  const states = new Map(items.map((item) => [item.number, item.state]));
  return [...items].sort((a, b) => a.position - b.position)
    .find((item) => item.state === 'todo' && waitsOn(item).every((number) => !states.has(number) || states.get(number) === 'done'));
}

// The numbers a `todo` item still waits for (the card's « waits for #N »).
export function waitingFor(items: Item[], item: Item): string[] {
  const states = new Map(items.map((other) => [other.number, other.state]));
  return waitsOn(item).filter((number) => states.has(number) && states.get(number) !== 'done');
}

// The state of the batch, read from its items and its task's PR: shipped once a PR exists, running while an item is
// `doing` or one can be started, ready once every item is `done` or `skipped`, else waiting (on a blocked item, or on a
// dependency the user skipped).
export function batchState(items: Item[], task: { pr?: string } = {}): BatchState {
  if (task.pr && task.pr !== '-') return 'shipped';
  if (items.some((item) => item.state === 'doing') || nextItem(items)) return 'running';
  if (items.every((item) => item.state === 'done' || item.state === 'skipped')) return 'ready';
  return 'waiting';
}

const ALLOWED: Record<BatchEvent['kind'], string[]> = {
  begin: ['todo'], resume: ['blocked'], done: ['doing'], blocked: ['doing'], stop: ['doing'], answer: ['blocked'], retry: ['blocked', 'skipped'], skip: ['todo', 'blocked'], move: ['todo'],
};

// The items once EVENT happened to item NUMBER at AT (seconds), in position order; throws when the table of docs/BATCH.md
// § 1 does not allow it. `done` is terminal.
export function transition<T extends Item>(items: T[], number: string, event: BatchEvent, at: number): T[] {
  const sorted = [...items].sort((a, b) => a.position - b.position).map((item) => ({ ...item }));
  const item = sorted.find((row) => row.number === number);
  if (!item) throw new Error(`#${number} is not in the batch`);
  if (!ALLOWED[event.kind].includes(item.state)) throw new Error(`#${number} is ${item.state}: cannot ${event.kind}`);
  const changed = (fields: Partial<Item>) => Object.assign(item, fields, { at });
  switch (event.kind) {
    case 'begin':
      if (sorted.some((row) => row.state === 'doing')) throw new Error('an item of the batch is already doing');
      if (nextItem(sorted)?.number !== number) throw new Error(`#${number} waits for #${waitingFor(sorted, item).join(', #')}`);
      changed({ state: 'doing', base: event.base, head: '' });
      break;
    case 'resume':
      if (sorted.some((row) => row.state === 'doing')) throw new Error('an item of the batch is already doing');
      changed({ state: 'doing', base: event.base });
      break;
    case 'done':
      changed({ state: 'done', head: event.head, summary: event.summary, question: '' });
      break;
    case 'blocked':
      changed({ state: 'blocked', question: JSON.stringify(Question.parse(event.question)) });
      break;
    case 'stop':
      changed({ state: 'todo' });
      break;
    case 'answer':
      changed({ state: 'todo', answer: event.answer, question: '' });
      break;
    case 'retry':
      changed({ state: 'todo', question: '' });
      break;
    case 'skip':
      changed({ state: 'skipped' });
      break;
    case 'move': {
      const slots = sorted.filter((row) => row.state === 'todo');
      const positions = slots.map((row) => row.position);
      const order = slots.filter((row) => row !== item);
      order.splice(Math.max(0, Math.min(Math.trunc(event.position), order.length)), 0, item);
      order.forEach((row, index) => { row.position = positions[index]; });
      item.at = at;
      return sorted.sort((x, y) => x.position - y.position);
    }
  }
  return sorted;
}

// What the user may do to an item (verb batch-item, docs/BATCH.md § 4); the order is the card's.
export const ITEM_OPS = ['skip', 'retry', 'answer', 'move', 'add', 'stop', 'ship-blocked'] as const;
export type ItemOp = (typeof ITEM_OPS)[number];

// Why OP on item NUMBER of the batch ITEMS (VALUE: the answer, the new rank among the todo items, the issue added) is refused,
// null when it may go on. Retry also takes up a `todo` item again when no item is doing (after stop).
export function itemRefusal(items: Item[], number: string, op: string, value = ''): string | null {
  if (!(ITEM_OPS as readonly string[]).includes(op)) return `op: one of ${[...ITEM_OPS].sort().join(', ')}`;
  const doing = items.some((row) => row.state === 'doing');
  if (op === 'ship-blocked') {
    if (doing) return 'an item of the batch is in progress: stop it first';
    return items.some((row) => row.state === 'blocked') ? null : 'no item of the batch is blocked';
  }
  if (op === 'add') {
    if (!/^[1-9][0-9]*$/.test(value)) return 'add: the number of the issue to add';
    return items.some((row) => row.number === value) ? `#${value} is already in the batch` : null;
  }
  const item = items.find((row) => row.number === number);
  if (!item) return `#${number} is not in the batch`;
  if (op === 'answer' && !value.trim()) return 'answer: empty';
  if (op === 'move' && !/^[0-9]+$/.test(value)) return 'move: the rank among the items to do';
  if (op === 'retry' && item.state === 'todo' && !doing) return null;
  return ALLOWED[op as BatchEvent['kind']].includes(item.state) ? null : `#${number} is ${item.state}: cannot ${op}`;
}

// The commit the next item starts from: the head of the item done last, '' before any.
export function lastHead(items: Item[]): string {
  return items.filter((item) => item.state === 'done' && item.head).sort((a, b) => b.at - a.at || b.position - a.position)[0]?.head ?? '';
}

export const batchOf = (db: DatabaseSync, root: string, number: string) => {
  const batch = groupOf(db, root, number);
  if (!batch.length || batch[0].kind !== 'batch') throw new Error(`#${number} is not in a batch`);
  return batch;
};

const STATE_COLUMNS = ['position', 'state', 'base', 'head', 'summary', 'question', 'answer', 'at'] as const;

// EVENT on item ITEM of the batch of NUMBER (any of its numbers), written in one transaction, then the projection.
export function applyTransition(db: DatabaseSync, dir: string | null, root: string, number: string, item: string, event: BatchEvent, at = Math.trunc(Date.now() / 1000)): Item[] {
  const after = transaction(db, () => {
    const before = batchOf(db, root, number);
    const next = transition(before, item, event, at);
    const update = db.prepare(`UPDATE issue_groups SET ${STATE_COLUMNS.map((column) => `${column} = ?`).join(', ')} WHERE root = ? AND number = ?`);
    for (const row of next) {
      const old = before.find((member) => member.number === row.number)!;
      if (STATE_COLUMNS.some((column) => old[column] !== row[column])) update.run(...STATE_COLUMNS.map((column) => row[column]), root, row.number);
    }
    return next;
  });
  if (dir) projectBatches(db, dir, `batch-${event.kind}`);
  return after;
}

// The items of the batch attached to the worktree PATH, in position order; null outside a batch.
export function batchAt(db: DatabaseSync, path: string): Member[] | null {
  if (!path || !hasTable(db, 'issue_groups')) return null;
  const row = db.prepare("SELECT root, primary_number FROM issue_groups WHERE kind = 'batch' AND path = ? LIMIT 1").get(path) as { root: string; primary_number: string } | undefined;
  return row ? groupOf(db, row.root, String(row.primary_number)) : null;
}

// The `after` of each item from TEXT, pairs "N:M" separated by spaces (N waits for M), both items of NUMBERS; '' or '-' for
// none. Throws on a pair that names an item outside the batch or an item waiting for itself.
export function parseAfter(text: string, numbers: string[]): Map<string, string> {
  const after = new Map<string, string>();
  for (const pair of text === '-' ? [] : text.split(/\s+/).filter(Boolean)) {
    const match = /^([0-9]+):([0-9]+)$/.exec(pair);
    if (!match) throw new Error(`after: ${pair} is not N:M`);
    const [, item, waited] = match;
    if (!numbers.includes(item) || !numbers.includes(waited)) throw new Error(`after: #${item} and #${waited} must both be in the batch`);
    if (item === waited) throw new Error(`after: #${item} cannot wait for itself`);
    after.set(item, [...(after.get(item) ?? '').split(' ').filter(Boolean), waited].join(' '));
  }
  return after;
}

// The `after` of the items of the batch of NUMBER declared (verb batch-start), the others left as they are.
export function declareAfter(db: DatabaseSync, root: string, number: string, after: Map<string, string>): void {
  const batch = batchOf(db, root, number);
  const update = db.prepare('UPDATE issue_groups SET after = ? WHERE root = ? AND number = ?');
  transaction(db, () => {
    for (const item of batch) if (after.has(item.number) && after.get(item.number) !== item.after) update.run(after.get(item.number)!, root, item.number);
  });
}

// The item of a batch `doing` in the worktree PATH, with its batch's root and primary number; null outside a batch. PATH may be
// the worktree on a worker of a batch whose start that worker had not answered yet (#1256): its lease root#PRIMARY says which.
export function doingAt(db: DatabaseSync, path: string): { root: string; primary: string; number: string; base: string } | null {
  if (!path || !db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'issue_groups'").get()) return null;
  type Doing = { root: string; primary_number: string; number: string; base: string };
  let row = db.prepare("SELECT root, primary_number, number, base FROM issue_groups WHERE kind = 'batch' AND state = 'doing' AND path = ? LIMIT 1").get(path) as Doing | undefined;
  const leased = row ? undefined : leasedTask(db, path);
  if (leased) {
    const cut = leased.lastIndexOf('#');
    row = db.prepare("SELECT root, primary_number, number, base FROM issue_groups WHERE kind = 'batch' AND state = 'doing' AND root = ? AND primary_number = ? LIMIT 1")
      .get(leased.slice(0, cut), leased.slice(cut + 1)) as Doing | undefined;
  }
  return row ? { root: row.root, primary: row.primary_number, number: row.number, base: row.base } : null;
}

// The domain `batches` (key root#number): one row per item of every batch, for the cockpit and the bash.
export function batchRows(db: DatabaseSync): Row[] {
  const items = db.prepare("SELECT * FROM issue_groups WHERE kind = 'batch' ORDER BY root, primary_number, position").all() as Member[];
  const dash = (value: string | number) => (value === '' ? '-' : String(value));
  return items.map((item) => ({
    root: item.root, number: item.number, primary: item.primary_number, position: String(item.position), state: item.state,
    after: dash(item.after.trim().replace(/\s+/g, ',')), branch: dash(item.branch), path: dash(item.path), base: dash(item.base), head: dash(item.head), at: String(item.at),
  }));
}

export function projectBatches(db: DatabaseSync, dir: string, reason = 'batch', action: string | null = null): void {
  applyRows(db, 'batches', batchRows(db), Date.now() / 1000, reason, action);
}

// The items of every batch for the cockpit's card (domain `batches` of the state, docs/BATCH.md § 6), in position order, each
// with its issue's title, what it waits for and its question parsed; the stamp changes with any of them.
export type CockpitItem = {
  root: string; primary: string; path: string; number: string; position: number; state: string; title: string;
  after: string[]; head: string; summary: string; question: { text: string; options: string[]; by: string } | null; answer: string; at: number;
};
const hasTable = (db: DatabaseSync, name: string) => !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

export function cockpitBatches(db: DatabaseSync): CockpitItem[] {
  if (!hasTable(db, 'issue_groups')) return [];
  const titled = hasTable(db, 'issues');
  const rows = db.prepare(`SELECT g.*, ${titled ? "COALESCE(i.title, '')" : "''"} AS title FROM issue_groups g
    ${titled ? 'LEFT JOIN issues i ON i.root = g.root AND i.number = g.number' : ''}
    WHERE g.kind = 'batch' ORDER BY g.root, g.primary_number, g.position`).all() as (Member & { title: string })[];
  const question = (text: string) => {
    try {
      const parsed = Question.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  };
  return rows.map((row) => ({
    root: row.root, primary: String(row.primary_number), path: row.path, number: String(row.number), position: row.position, state: row.state, title: row.title,
    after: waitsOn(row), head: row.head, summary: row.summary, question: row.question ? question(row.question) : null, answer: row.answer, at: row.at,
  }));
}

// The question of each blocked item of a batch (#1327), a source of the decisions that wait on the user
// (registerPointSource, packages/code/core/register.ts): one point per item, its id kept while the item stays blocked (its `at` moves
// only on a transition), whatever the report of the worktree says. The report point of a worktree with a blocked item is
// this question, or a report gone stale: it is left out. Answered through the batch (batch-item), with no agent session.
const folded = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
export function batchPoints(db: DatabaseSync, denies: RegExp[]): (Point & { batch: { primary: string; by: string } })[] {
  return cockpitBatches(db).filter((item) => item.state === 'blocked' && item.question).map((item) => {
    const { text, options, by } = item.question!;
    const answer = (relay: Relay) => {
      const typed = (relay.text ?? '').trim();
      const op = by === 'omac' && !typed ? ({ retry: 'retry', skip: 'skip' } as Record<string, string>)[folded(relay.choice ?? '')] : undefined;
      const said = relay.choice && typed ? `${relay.choice}: ${typed}` : relay.choice || typed;
      if (!op && !said) throw new Refusal('answer: give the choice or the text of the answer');
      const args = [item.root, item.primary, item.number, ...(op ? [op] : ['answer', said])];
      return { verb: 'batch-item', args, sent: `batch-item ${args.slice(2).join(' ')}`, outcome: op ? `#${item.number} ${op === 'retry' ? 'retried' : 'skipped'}` : 'question answered' };
    };
    return {
      id: fingerprint(['batch', item.root, item.number, item.at]), path: item.path, root: item.root, number: Number(item.number), title: item.title, agent: '',
      kind: 'question' as const, text, choices: options, since: item.at, critical: criticalOf('question', text, options, null, denies), batch: { primary: item.primary, by }, answer,
    };
  });
}

export function cockpitBatchesStamp(db: DatabaseSync): string {
  if (!hasTable(db, 'issue_groups')) return '';
  const row = db.prepare(`SELECT COUNT(*) AS n, MAX(at) AS at, TOTAL(position * CAST(number AS INTEGER) + LENGTH(state) + LENGTH(question) + LENGTH(summary) + LENGTH(path) + LENGTH(head)) AS size
    FROM issue_groups WHERE kind = 'batch'`).get() as { n: number; at: number | null; size: number };
  return `${row.n}|${row.at ?? 0}|${row.size}`;
}

// What a brief needs of the batch of NUMBER: its state and each item with what passes to the next ones.
export function briefFacts(db: DatabaseSync, root: string, number: string, task: { pr?: string } = {}) {
  const batch = batchOf(db, root, number);
  return {
    state: batchState(batch, task),
    next: nextItem(batch)?.number ?? '',
    items: batch.map((item) => ({
      number: item.number, position: item.position, state: item.state, after: waitsOn(item), waiting: waitingFor(batch, item),
      head: item.head, summary: item.summary, question: item.question ? JSON.parse(item.question) : null, answer: item.answer,
    })),
  };
}

// node packages/code/core/batches.ts DIR begin ROOT NUMBER BASE            starts the next item: prints its number, nothing when none can start
// node packages/code/core/batches.ts DIR done ROOT NUMBER HEAD [SUMMARY]    the doing item is done: prints its number
// node packages/code/core/batches.ts DIR blocked ROOT NUMBER QUESTION_JSON  the doing item is blocked: prints its number
// node packages/code/core/batches.ts DIR brief-facts ROOT NUMBER            the facts of briefFacts, as JSON
if (runAsCommand(import.meta)) {
  const [dir, command, root, number, ...rest] = process.argv.slice(2);
  const db = openDatabase(`${dir}/omac.db`);
  const doing = () => {
    const item = batchOf(db, root, number).find((row) => row.state === 'doing');
    if (!item) throw new Error(`no item of the batch of #${number} is doing`);
    return item.number;
  };
  try {
    if (command === 'begin') {
      const item = nextItem(batchOf(db, root, number));
      if (item) {
        applyTransition(db, dir, root, number, item.number, { kind: 'begin', base: rest[0] ?? '' });
        console.log(item.number);
      }
    } else if (command === 'done') {
      const item = doing();
      applyTransition(db, dir, root, number, item, { kind: 'done', head: rest[0] ?? '', summary: rest[1] ?? '' });
      console.log(item);
    } else if (command === 'blocked') {
      const item = doing();
      applyTransition(db, dir, root, number, item, { kind: 'blocked', question: JSON.parse(rest[0] ?? '{}') });
      console.log(item);
    } else if (command === 'brief-facts') {
      console.log(JSON.stringify(briefFacts(db, root, number)));
    } else throw new Error('unknown batch command');
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
