// The Dashboard's « À traiter maintenant » (#989): from the state alone, with no model, the few
// actions worth taking now, each ready to apply with its reason. Pure: the rows in, the cards out. What you put off or turned
// down comes from the server (packages/code/core/proposals.ts); the buttons run the cockpit's own verbs (Proposals.tsx).

import { threadGroupOf } from '@omac/cockpit/web/dashboard.ts';
import { shownStage } from '@omac/cockpit/web/model.ts';
import type { Row, Task } from '@omac/cockpit/web/types.ts';
import type { Move } from '@omac/cockpit/web/ui.ts';

export type CardKind = 'ready' | 'waiting' | 'empty' | 'stale';
// SINCE: when the subject began to wait, in seconds; the card says for how long. REVISION: what the subject was when the card
// was made, so that a refusal holds until it changes.
export type Card = { kind: CardKind; key: string; revision: string; root: string; project: string; title: string; number: string; task: Task | null; since: number };
export type Dismissal = { key: string; kind: 'later' | 'refuse'; revision: string; until: number };

export const MAX_CARDS = 3;
export const DEFAULT_STALE_DAYS = 14;
export const DEFAULT_WAIT_HOURS = 2;

// In the order they are shown: what a click settles at once first.
const ORDER: CardKind[] = ['ready', 'waiting', 'empty', 'stale'];

export type Input = {
  tasks: Task[];
  backlog: Row[];
  queue: Row[];
  loop: Row[];
  dismissals: Dismissal[];
  moves: Record<string, Move>;
  now: number;
  staleDays: number;
  waitHours: number;
  // The kinds worth a card here; the Dashboard leaves out the tasks its own tables already show (ready and waiting).
  kinds?: CardKind[];
};

const empty = (value: string | undefined) => !value || value === '-';
const issueOpen = (row: Row) => row.started !== '1' && empty(row.next);
const seconds = (iso: string | undefined) => (empty(iso) ? 0 : Math.floor(Date.parse(iso as string) / 1000) || 0);

// The issue a card can close: its own number for an issue card, the issue of its task for a PR or a task that waits (a ready
// card's number is its PR); none for a task with no issue (an orchestrator, a main row). '' when there is none.
export function closableIssue(card: Pick<Card, 'kind' | 'number' | 'task'>): string {
  const number = card.kind === 'empty' || card.kind === 'stale' ? card.number : card.task?.issue;
  return empty(number) ? '' : (number as string);
}

// What a card is about, whatever its kind: the issue, the PR or the task after the kind in its key.
const subjectOf = (key: string) => key.slice(key.indexOf(':') + 1);

// Put off for 30 days, the subject with it (an issue put off as « Next is empty » does not come back as untouched), or
// turned down on this very revision.
export function hidden(card: Pick<Card, 'key' | 'revision'>, dismissals: Dismissal[], now: number): boolean {
  return dismissals.some((one) =>
    one.kind === 'later' ? subjectOf(one.key) === subjectOf(card.key) && one.until > now : one.key === card.key && one.revision === card.revision,
  );
}

// The quota is there when the project's agents are not blocked and the queue is not full (limit 0: no limit).
function quotaFree(queue: Row[], root: string): boolean {
  const row = queue.find((one) => one.root === root);
  if (!row || !empty(row.blocked)) return false;
  const limit = Number(row.limit) || 0;
  return limit === 0 || (Number(row.running) || 0) < limit;
}

export function proposals(input: Input): Card[] {
  const { tasks, backlog, queue, loop, moves, now } = input;
  const cards: Card[] = [];
  const claimed = new Set<string>();
  const kinds = input.kinds ?? ORDER;
  const add = (card: Card) => {
    if (!kinds.includes(card.kind) || claimed.has(card.key) || hidden(card, input.dismissals, now)) return;
    claimed.add(card.key);
    cards.push(card);
  };
  const waited = (since: number, hours: number) => since > 0 && now - since >= hours * 3600;

  const readyTasks = new Set<string>();
  for (const task of tasks) {
    const stage = shownStage(task, moves);
    const since = Number(task.since) || 0;
    const green = stage === 'merge' && !!task.pr && task.ci === 'pass' && (task.mergeable ?? '').toLowerCase() === 'mergeable' && task.lane === 'waiting';
    if (!green || !waited(since, input.waitHours)) continue;
    readyTasks.add(task.path);
    add({ kind: 'ready', key: `ready:${task.root}#${task.pr}`, revision: `${task.pr}:${task.ci}:${task.mergeable}`, root: task.root, project: task.project, title: task.title || task.branch, number: task.pr, task, since });
  }
  for (const task of tasks) {
    const since = Number(task.since) || 0;
    if (readyTasks.has(task.path) || threadGroupOf(task, { moves }) !== 'waiting' || !waited(since, input.waitHours)) continue;
    add({ kind: 'waiting', key: `waiting:${task.path}`, revision: String(task.since), root: task.root, project: task.project, title: task.orchestrator === '1' ? task.project : task.title || task.branch, number: task.issue ?? '', task, since });
  }

  const issues = backlog
    .filter(issueOpen)
    .sort((a, b) => Number(a.number) - Number(b.number));
  const roots = [...new Set(backlog.map((row) => row.root))];
  for (const root of roots) {
    if (backlog.some((row) => row.root === root && !empty(row.next)) || !quotaFree(queue, root)) continue;
    const oldest = issues.find((row) => row.root === root && waited(seconds(row.updated), input.waitHours));
    if (oldest) add({ kind: 'empty', key: `empty:${root}#${oldest.number}`, revision: oldest.updated ?? '', root, project: oldest.project, title: oldest.title, number: oldest.number, task: null, since: seconds(oldest.updated) });
  }
  const limit = input.staleDays * 86400;
  for (const row of issues) {
    const since = seconds(row.updated);
    if (!since || now - since < limit) continue;
    add({ kind: 'stale', key: `stale:${row.root}#${row.number}`, revision: row.updated, root: row.root, project: row.project, title: row.title, number: row.number, task: null, since });
  }

  // One issue, one card: the stronger kind keeps it.
  const issueKey = (card: Card) => (card.task ? card.key : `${card.root}#${card.number}`);
  const seen = new Set<string>();
  const ranked = cards
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.since - b.since)
    .filter((card) => !seen.has(issueKey(card)) && !!seen.add(issueKey(card)));
  // The best of each kind first, so that a long queue of one kind never hides the others; then the rest in order. With more kinds
  // than room, the weakest kind waits, and takes the place of the first card acted on, put off or turned down.
  const best = ORDER.flatMap((kind) => ranked.find((card) => card.kind === kind) ?? []);
  const rest = ranked.filter((card) => !best.includes(card));
  return [...best, ...rest].slice(0, MAX_CARDS).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.since - b.since);
}
