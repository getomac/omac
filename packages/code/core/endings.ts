// omac — the end of each task (#1852): the one rule that says a task has come to an end the user must act on, and
// whether that end has its card. A task ends delivered (its PR ready to merge), blocked (a question waits on the user, its
// PR conflicts, its CI red a second time), failed (its agent gone without delivering, its delivery refused, its worker unable to start it: #2119) or finished
// without a PR. Each end wakes the project's companion once, with a fixed instruction (prompts/task-ending.md): review,
// test on the tree merged with the base, then post the card (a merge card, an ending card, or its opinion on the point of
// a question). The same end never wakes it twice; a new one (a new commit, another cause) replaces it, and the card of
// the old one is closed as replaced (the kind's `outdated`, #1802). An end left without a card past FALLBACK_SECONDS gets
// omac's own card: « the companion gave no opinion », with « Ask again ». A task the loop merges itself (merge on or
// auto) has no end for the user but a question or a failure.
// The only writer of `task_endings`.

import type { DatabaseSync } from 'node:sqlite';
import type { Row } from '@omac/base/state.ts';
import { AGENT_GONE } from '@omac/agents/held.ts';
import { Refused } from '@omac/conversation/agentProposals.ts';
import { opinedSince } from '@omac/conversation/decisions.ts';
import { heldBack, readMessages, taskHolds, type Messages } from './watches.ts';

export const ENDING_KINDS = ['delivered', 'blocked', 'failed', 'finished'] as const;
export type EndingKind = (typeof ENDING_KINDS)[number];
export type Cause = 'ready' | 'question' | 'conflict' | 'ci' | 'undelivered' | 'stopped' | 'start' | 'done';
export type Ending = { path: string; root: string; project: string; number: number | null; title: string; pr: string; prUrl: string; kind: EndingKind; cause: Cause; key: string; reason: string; withdrawn?: string };
export type Stored = { path: string; root: string; number: number | null; kind: EndingKind; cause: Cause; key: string; at: number; state: string; proposal: number | null; ciReds: number; ciHead: string };
export type EndingContext = { unstarted?: Set<string>; loopDecides?: boolean; undelivered?: string; messages?: Messages; delivering?: boolean };
export type EndingsOptions = { unstarted?: Set<string>; loop?: Row[]; undelivered?: (path: string) => string; projectOf?: (root: string) => string; deliveryAsked?: (path: string) => boolean; collected?: number };

export const FALLBACK_SECONDS = 900;
const present = (value: string | undefined) => !!value && value !== '-';
const OFF_STAGES = new Set(['cleanup', 'parked', 'main']);

// The short fields of a card (#1852): the verdict on one line (required, at most VERDICT_MAX), what changes for the user
// in at most three lines, one risk on one line. A paragraph where the verdict goes is refused with the reason.
export const VERDICT_MAX = 160;
export const CHANGE_MAX = 140;
export const CHANGES_MAX = 3;
export const RISK_MAX = 200;
export function checkShort(fields: Record<string, string>): Record<string, string> {
  const verdict = (fields.verdict ?? '').trim();
  if (!verdict) throw new Refused('verdict: your verdict in one line (« I recommend merging: … », « To fix: … »)');
  if (/\n/.test(verdict)) throw new Refused('verdict: one line; the detail goes in review');
  if (verdict.length > VERDICT_MAX) throw new Refused(`verdict: at most ${VERDICT_MAX} characters (${verdict.length}); the detail goes in review`);
  let changes: string[] = [];
  const given = (fields.changes ?? '').trim();
  if (given.startsWith('[')) {
    try {
      const list = JSON.parse(given) as unknown;
      if (!Array.isArray(list) || !list.every((one) => typeof one === 'string')) throw new Error('not a list');
      changes = list.map((one: string) => one.trim()).filter(Boolean);
    } catch {
      throw new Refused('changes: a JSON list of short texts, or one change per line');
    }
  } else changes = given.split('\n').map((one) => one.replace(/^\s*[-•*]\s*/, '').trim()).filter(Boolean);
  if (changes.length > CHANGES_MAX) throw new Refused(`changes: at most ${CHANGES_MAX}, what changes for the user, not for the code`);
  const long = changes.find((one) => one.length > CHANGE_MAX);
  if (long) throw new Refused(`changes: each at most ${CHANGE_MAX} characters, not ${long.length}`);
  const risk = (fields.risk ?? '').trim();
  if (/\n/.test(risk) || risk.length > RISK_MAX) throw new Refused(`risk: one risk, on one line of at most ${RISK_MAX} characters`);
  const checked: Record<string, string> = { ...fields, verdict, changes: changes.length ? JSON.stringify(changes) : '', risk };
  return Object.fromEntries(Object.entries(checked).filter(([, value]) => value !== ''));
}

// The end ROW has come to, null for none: a companion, a merged or cleaned-up task, a plan or a permission (their own
// cards), a task its agent still works on, a PR not ready yet. A question is one end however its agent's state bounces,
// another once a message reached the agent (#1868); none while a message is on its way and the agent has not moved
// since. No end finished, nor failed for an agent gone without a PR, while omac delivers the task or has not read its PRs
// again since (`delivering`, #1972).
export function taskEnding(row: Row, context: EndingContext = {}, projectOf: (root: string) => string = (root) => root): Ending | null {
  if (row.orchestrator === '1' || row.main === '1' || !present(row.path)) return null;
  if (present(row.merged_at) || OFF_STAGES.has(row.stage ?? '') || /^(asleep|parked)/.test(row.held ?? '')) return null;
  const pr = present(row.pr) ? row.pr : '';
  const working = row.agent_status === 'working';
  const head = present(row.pr_head) ? row.pr_head : present(row.head) ? row.head : '';
  const since = present(row.since) ? row.since : '';
  const make = (kind: EndingKind, cause: Cause, mark: string, reason: string): Ending => ({
    path: row.path, root: row.root, project: projectOf(row.root ?? ''), number: Number(row.issue) || null, title: present(row.title) ? row.title : '',
    pr, prUrl: present(row.pr_url) ? row.pr_url : '', kind, cause, key: [row.path, kind, cause, mark].join('|'), reason,
  });
  const planOrPermission = row.wait_kind === 'plan' || row.wait_kind === 'permission' || row.attention === 'plan' || row.attention === 'permission';
  if (present(row.start_failed)) return make('failed', 'start', since, row.start_failed);
  if (context.undelivered) return make('failed', 'undelivered', since, context.undelivered);
  if (row.held === AGENT_GONE) return make('failed', 'stopped', since, 'its agent stopped in the middle of its turn');
  if (!planOrPermission && (taskHolds('question', row) || taskHolds('blocked', row))) {
    const sent = context.messages?.get(row.path ?? '') ?? { pending: false, delivered: 0 };
    if (sent.pending || (sent.delivered > 0 && !(Number(row.since) > sent.delivered))) return null;
    return make('blocked', 'question', `${sent.delivered}|${present(row.asks) ? row.asks : ''}`, present(row.asks) ? row.asks : 'it waits on an answer');
  }
  if (working) return null;
  const loop = context.loopDecides === true;
  if (pr && !loop && taskHolds('conflict', row)) return make('blocked', 'conflict', head, 'its PR conflicts with its base');
  if (pr && !loop && row.ci === 'fail' && !context.unstarted?.has(`${row.root}#${row.pr}`)) return make('blocked', 'ci', head, 'its CI is red again');
  if (pr && taskHolds('ready', row)) {
    if (loop || heldBack({ event: 'ready', at: 0 }, row, context.messages)) return null;
    return make('delivered', 'ready', head, 'its PR is ready to merge');
  }
  if (!pr && taskHolds('failed', row)) return context.delivering ? null : make('failed', 'stopped', since, 'its agent stopped without delivering nor asking');
  if (!pr && !loop && (row.report === 'done' || row.agent_status === 'done')) {
    if (context.delivering || heldBack({ event: 'done', at: 0 }, row, context.messages)) return null;
    return make('finished', 'done', since, 'it finished without a PR');
  }
  return null;
}

const storedOf = (row: Record<string, any>): Stored => ({
  path: row.path, root: row.root, number: row.number ?? null, kind: row.kind, cause: row.cause, key: row.key, at: row.at, state: row.state,
  proposal: row.proposal ?? null, ciReds: row.ci_reds ?? 0, ciHead: row.ci_head ?? '',
});

export const storedEnding = (db: DatabaseSync, path: string): Stored | null => {
  const row = db.prepare('SELECT * FROM task_endings WHERE path = ?').get(path) as Record<string, any> | undefined;
  return row ? storedOf(row) : null;
};
export const listEndings = (db: DatabaseSync): Stored[] => (db.prepare('SELECT * FROM task_endings ORDER BY at').all() as Record<string, any>[]).map(storedOf);

// The card of an end since it came: 'pending' while it waits, 'answered' once the user decided it, '' for none. A merge
// card of the task's PR, an ending card of the task (omac's own aside), or the companion's opinion on its question.
// omac's own card refused counts as answered (the user dismissed it); accepted, it asked the companion again.
export function cardOf(db: DatabaseSync, stored: Stored, task: Row | undefined): 'pending' | 'answered' | '' {
  const rows = db.prepare("SELECT kind, state, fields FROM agent_proposals WHERE kind IN ('merge', 'ending') AND created >= ? ORDER BY id DESC").all(stored.at) as { kind: string; state: string; fields: string }[];
  for (const row of rows) {
    let fields: Record<string, string> = {};
    try {
      fields = JSON.parse(row.fields);
    } catch {}
    const mine = row.kind === 'ending' ? fields.path === stored.path : !!task && present(task.pr) && fields.pr === task.pr && fields.checkout === task.root;
    if (!mine || row.state === 'replaced') continue;
    if (row.kind === 'ending' && fields.end === 'silent') {
      if (row.state === 'refused') return 'answered';
      continue;
    }
    return row.state === 'pending' ? 'pending' : 'answered';
  }
  if (stored.cause === 'question' && opinedSince(db, stored.path, stored.at)) return 'pending';
  return '';
}

// Whether the end at PATH still waits on a card (the rule the pass and the cockpit read): woken or given omac's own card,
// and no card of the companion since.
export const awaitsCard = (stored: Stored | null): boolean => !!stored && (stored.state === 'waiting' || stored.state === 'fallback');

export type EndingsPass = { wakes: Ending[]; fallbacks: (Ending & { at: number })[]; covers: (event: { path: string; kind: string }) => boolean; next: number | null; awaitsSync: boolean };
const COVERED = new Set(['pr', 'conflict', 'ci', 'stopped']);
const DELIVERING = ['deliver', 'batch-advance'];
const MESSAGING = ['feedback', 'unpark'];

// What omac's jobs do on each task (#1868): its last delivery (running, or when it ended) and the messages its jobs send
// to the agent, merged into MESSAGES (a job running is a message on its way, one ended a message delivered then).
function jobsOn(db: DatabaseSync, messages: Messages): Map<string, { running: boolean; ended: number }> {
  const deliveries = new Map<string, { running: boolean; ended: number }>();
  const rows = db.prepare(`SELECT verb, state, finished, json_extract(args, '$[0]') AS path FROM jobs WHERE verb IN (${[...DELIVERING, ...MESSAGING].map(() => '?').join(', ')}) AND json_valid(args) ORDER BY started`)
    .all(...DELIVERING, ...MESSAGING) as { verb: string; state: string; finished: number | null; path: string | null }[];
  for (const row of rows) {
    if (!row.path) continue;
    const running = row.state === 'running';
    if (DELIVERING.includes(row.verb)) deliveries.set(row.path, { running, ended: row.finished ?? 0 });
    else {
      const sent = messages.get(row.path) ?? { pending: false, delivered: 0 };
      messages.set(row.path, { pending: sent.pending || running, delivered: running ? sent.delivered : Math.max(sent.delivered, row.finished ?? 0) });
    }
  }
  return deliveries;
}

// When omac last read the PRs of the repo at ROOT well, null when it never reads them (no GitHub).
const syncedAt = (db: DatabaseSync, root: string): number | null =>
  (db.prepare('SELECT last_success FROM sync_resources WHERE resource = ?').get(`repo:${root}`) as { last_success: number } | undefined)?.last_success ?? null;

// The merge card of the task's PR omac withdrew since AT and the companion was not told of, '' for none: said with the
// task's next end (#1868).
function withdrawnCard(db: DatabaseSync, row: Row, at: number): string {
  if (!present(row.pr)) return '';
  const last = db.prepare("SELECT id, state, by, result, answered FROM agent_proposals WHERE kind = 'merge' AND json_extract(fields, '$.pr') = ? AND json_extract(fields, '$.checkout') = ? ORDER BY id DESC LIMIT 1")
    .get(row.pr, row.root ?? '') as { id: number; state: string; by: string; result: string; answered: number | null } | undefined;
  if (!last || last.state !== 'replaced' || last.by !== 'omac' || (last.answered ?? 0) < at) return '';
  return `your merge card ${last.id} was withdrawn by omac (${last.result}): propose it again if it still holds`;
}

// The pass, at each change of the tasks: each end found is kept; a new one (no row, or another key) wakes the companion
// once and its old card goes outdated; an end whose card came is carded, then decided once the card is answered; one
// left without a card FALLBACK_SECONDS gets omac's card (the caller posts it, then markFallback). `covers`: the generic
// notice leaves out the events of a task whose end the companion is told of, and its agent gone while omac delivers it (its
// end says it afterwards). `next`: the next fallback due. `awaitsSync`:
// an end waits for omac to read the PRs again after a delivery, then for task rows collected after that read (`collected`,
// #1872: the PR is on the rows only then), the pass to run again once they are.
export function endingsPass(db: DatabaseSync, tasks: Row[], at: number, options: EndingsOptions = {}): EndingsPass {
  const wakes: Ending[] = [];
  const fallbacks: (Ending & { at: number })[] = [];
  const messages = readMessages(db);
  const deliveries = jobsOn(db, messages);
  const held = new Set<string>();
  let awaitsSync = false;
  const decides = new Set((options.loop ?? []).filter((row) => (row.merge === '1' || row.merge === 'auto') && !present(row.need) && !present(row.stopped)).map((row) => `${row.root}#${row.number}`));
  const upsert = db.prepare(`INSERT INTO task_endings (path, root, number, kind, cause, key, at, state, proposal, ci_reds, ci_head) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
    ON CONFLICT (path) DO UPDATE SET root = excluded.root, number = excluded.number, kind = excluded.kind, cause = excluded.cause, key = excluded.key, at = excluded.at, state = excluded.state, proposal = NULL, ci_reds = excluded.ci_reds, ci_head = excluded.ci_head`);
  const setState = db.prepare('UPDATE task_endings SET state = ? WHERE path = ?');
  const seen = new Set<string>();
  let next: number | null = null;
  for (const row of tasks) {
    if (!present(row.path) || row.main === '1' || row.orchestrator === '1') continue;
    seen.add(row.path);
    const delivery = deliveries.get(row.path);
    const synced = delivery && !delivery.running ? syncedAt(db, row.root ?? '') : null;
    const unread = synced !== null && (!(synced > (delivery?.ended ?? 0)) || (options.collected !== undefined && !(options.collected > synced)));
    const delivering = !!options.deliveryAsked?.(row.path) || !!delivery?.running || unread;
    const ending = taskEnding(row, { unstarted: options.unstarted, loopDecides: decides.has(`${row.root}#${row.issue}`), undelivered: options.undelivered?.(row.path) ?? '', messages, delivering }, options.projectOf);
    if (unread && !ending) awaitsSync = true;
    if (delivering && !ending) held.add(row.path);
    const stored = storedEnding(db, row.path);
    if (!ending) {
      if (stored && ['waiting', 'carded', 'fallback'].includes(stored.state)) setState.run('gone', row.path);
      continue;
    }
    const head = present(row.pr_head) ? row.pr_head : '';
    if (ending.cause === 'ci') {
      const reds = stored?.ciReds ?? 0;
      if (reds === 0) {
        upsert.run(row.path, ending.project, ending.number, ending.kind, ending.cause, ending.key, at, 'noted', 1, head);
        continue;
      }
      if (stored && stored.ciHead === head) continue;
    }
    if (!stored || stored.key !== ending.key) {
      const withdrawn = withdrawnCard(db, row, stored?.at ?? 0);
      if (withdrawn) ending.withdrawn = withdrawn;
      const reds = ending.cause === 'ci' ? (stored?.ciReds ?? 0) + 1 : stored?.ciReds ?? 0;
      upsert.run(row.path, ending.project, ending.number, ending.kind, ending.cause, ending.key, at, 'waiting', reds, ending.cause === 'ci' ? head : stored?.ciHead ?? '');
      wakes.push(ending);
      continue;
    }
    if (stored.state === 'gone') {
      setState.run('waiting', row.path);
      stored.state = 'waiting';
    }
    if (!['waiting', 'carded', 'fallback'].includes(stored.state)) continue;
    const card = cardOf(db, stored, row);
    if (card === 'answered') setState.run('decided', row.path);
    else if (card === 'pending') setState.run('carded', row.path);
    else if (stored.state === 'carded') setState.run('waiting', row.path);
    else if (stored.state === 'waiting') {
      const due = stored.at + FALLBACK_SECONDS;
      if (at >= due) fallbacks.push({ ...ending, at: stored.at });
      else next = next === null ? due : Math.min(next, due);
    }
  }
  for (const stored of listEndings(db)) if (!seen.has(stored.path)) db.prepare('DELETE FROM task_endings WHERE path = ?').run(stored.path);
  const told = new Set(listEndings(db).filter((one) => ['waiting', 'carded', 'fallback'].includes(one.state)).map((one) => one.path));
  return { wakes, fallbacks, covers: (event) => (COVERED.has(event.kind) && told.has(event.path)) || (event.kind === 'stopped' && held.has(event.path)), next, awaitsSync };
}

// omac's own card posted for an end left without one.
export function markFallback(db: DatabaseSync, path: string, proposal: number | null) {
  db.prepare("UPDATE task_endings SET state = 'fallback', proposal = ? WHERE path = ?").run(proposal, path);
}

// Whether the ending card of KEY still stands: the task's end has not moved since (#1802's rule, for the kind ending).
export function endingMoved(db: DatabaseSync, path: string, key: string): boolean {
  const stored = storedEnding(db, path);
  return !stored || stored.key !== key;
}

// One line of an end, for the companion: the task, its PR, what came, its path (the card names it).
export function endingLine(ending: Ending): string {
  const title = ending.title ? ` “${ending.title}”` : '';
  const pr = ending.pr ? ` (PR #${ending.pr})` : '';
  const name = ending.number ? `#${ending.number}` : ending.path.split('/').pop();
  return `- ${name}${title}${pr}: ${ending.kind}, ${ending.reason} — path ${ending.path}${ending.withdrawn ? ` — ${ending.withdrawn}` : ''}`;
}
