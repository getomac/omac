// omac — the watches (#1638): what the project's companion (the MCP tool `watch`) or the user (« Notify me » on a task)
// asked omac to watch. A watch names a target (a task, a PR, an issue), the event awaited and what
// omac does when it comes: `alert`, omac tells the user itself on the channels chosen (the inbox, the phone, Slack),
// without the companion; `wake`, omac wakes the companion with the instruction it wrote, and only with it. The match is
// read on the state of the tasks at each pass (watchHit, pure), not on the events of
// packages/code/core/events.ts, which know neither a plan nor a PR ready to review; those events serve to keep a
// watched event out of the companion's generic notice (covers). A watch serves once: fired, then kept a week.
// A message sent to the task's agent holds back its `done` and `ready` (#1710, heldBack): they wait for the turn that
// follows its delivery, a `done` report for a turn ended after the watch was set; a merge or a clean-up fires at once.
// A reminder (#1740) is a watch of event `time`: it fires when the clock passes its date (dueAt), its target (`none` for
// none) only naming what it is about, and is then a card in To do (#1923, reminderProposal.ts), alert or wake; a watch with a delay (`after`), when its event comes, sets the reminder due that
// long after instead of telling.
// The only writer of `watches`.
//
//   node packages/code/core/watches.ts STATE_DIR list ROOT   ROOT's watches, one line each, as the companion's notebook
//     shows them (orchestrator_takeover, packages/code/lib/orchestrator.sh)
//   node packages/code/core/watches.ts STATE_DIR kept ROOT   why ROOT's companion stays awake (watch), exit 1
//     when nothing keeps it (orchestrator_idle_sleep, #1689)

import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import type { Row } from '@omac/base/state.ts';
import { AGENT_GONE, HELD_LIST_MAX, atMost } from '@omac/agents/held.ts';
import { undelivered } from './settled.ts';

export const WATCH_EVENTS = ['plan', 'question', 'pr', 'ready', 'conflict', 'done', 'blocked', 'failed', 'time'] as const;
export const WATCH_TARGETS = ['task', 'pr', 'issue', 'none'] as const;
export const WATCH_ACTIONS = ['alert', 'wake'] as const;
export const WATCH_CHANNELS = ['cockpit', 'phone', 'slack', 'telegram'] as const;
// The channels that are a companion's messaging bot (companionChannel.ts's channelSay).
export const BOT_CHANNELS = ['slack', 'telegram'];
export const DEFAULT_CHANNELS = ['cockpit', 'phone'];

export type WatchEvent = (typeof WATCH_EVENTS)[number];
export type WatchTarget = (typeof WATCH_TARGETS)[number];
export type Watch = {
  id: number; root: string; targetKind: WatchTarget; target: string; event: WatchEvent; action: 'alert' | 'wake'; channels: string[];
  instruction: string; label: string; author: string; state: 'active' | 'fired' | 'removed'; at: number; firedAt: number | null; path: string; firedText: string;
  dueAt: number | null; delay: number | null;
  // The thread of the companion's chat that set it, which its wake goes to (#2073): '' or null for its main conversation.
  thread: string | null;
  // The line of the project's checklist (#2108, checklist.ts) a reminder is of, null for none.
  line: number | null;
};
export type NewWatch = { root: string; targetKind: string; target: string; event: string; action?: string; channels?: string[]; instruction?: string; label?: string; author?: string; dueAt?: number | null; delay?: number | null; thread?: string | null; line?: number | null };
export type Hit = { path: string; number: number | null; pr: number | null; title: string; url: string };
export type Messages = Map<string, { pending: boolean; delivered: number }>;
export type Fired = { watch: Watch; hit: Hit; line: string; card?: number };
export type Wake = { root: string; lines: string; ids: number[]; thread: string };

export class Refused extends Error {}

const KEEP_SECONDS = 7 * 86400;
const present = (value: string | undefined) => !!value && value !== '-';
const ASKING = new Set(['question', 'permission', 'report']);
const hasTable = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'watches'").get();

const watchOf = (row: Record<string, any>): Watch => ({
  id: row.id, root: row.root, targetKind: row.target_kind, target: row.target, event: row.event, action: row.action,
  channels: String(row.channels ?? '').split(',').filter(Boolean), instruction: row.instruction, label: row.label, author: row.author,
  state: row.state, at: row.at, firedAt: row.fired_at ?? null, path: row.path, firedText: row.fired_text,
  dueAt: row.due_at ?? null, delay: row.delay ?? null, thread: row.thread ?? null, line: row.line ?? null,
});

const UNITS: Record<string, number> = { m: 60, h: 3600, d: 86400, w: 7 * 86400 };

// A duration as one writes it, « 30m », « 3h », « 2d », « 1w », in seconds.
export function parseDuration(text: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([mhdw])\s*$/i.exec(text);
  if (!match || !Number(match[1])) throw new Refused(`unreadable duration ${text}: a number then m, h, d or w (30m, 3h, 2d, 1w)`);
  return Number(match[1]) * UNITS[match[2].toLowerCase()];
}

// When a reminder is due, in epoch seconds: AT an ISO date (alone, 9:00 local time) or date-time (local unless it says
// its offset), or IN a duration from NOW.
export function parseWhen(when: { at?: string; in?: string }, now: number): number {
  if (when.in) return now + parseDuration(when.in);
  const text = (when.at ?? '').trim();
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), 9) : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) ? new Date(text) : new Date(NaN);
  if (Number.isNaN(date.getTime()) || (day && date.getDate() !== Number(day[3]))) throw new Refused(`unreadable date ${text}: 2026-12-16 (9:00) or 2026-12-16T14:30`);
  return date.getTime() / 1000;
}

const durationSaid = (seconds: number) => {
  for (const unit of ['w', 'd', 'h'] as const) if (seconds % UNITS[unit] === 0) return `${seconds / UNITS[unit]}${unit}`;
  return `${Math.round(seconds / 60)}m`;
};
const dateSaid = (at: number) => {
  const date = new Date(at * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
};

// Whether EVENT holds on ROW, a task as the tasks domain has it, with its look (packages/code/core/taskLook.ts): a plan
// or a question holds while it waits on you (waits_on_you, wait_kind); one the loop answers itself is none.
export function taskHolds(event: WatchEvent, row: Row, unstarted: Set<string> = new Set()): boolean {
  if (event === 'time') return false;
  const pr = present(row.pr);
  const onUser = row.waits_on_you === '1';
  const failedCi = pr && row.ci === 'fail' && !unstarted.has(`${row.root}#${row.pr}`);
  switch (event) {
    case 'plan': return row.wait_kind === 'plan' && onUser;
    case 'question': return row.held !== AGENT_GONE && ((ASKING.has(row.wait_kind ?? '') && onUser) || present(row.asks));
    case 'pr': return pr;
    case 'ready': return pr && row.mergeable === 'mergeable' && (row.ci === 'pass' || row.ci === 'not_required') && row.draft !== 'true' && row.review !== 'changes_requested';
    case 'conflict': return pr && row.mergeable === 'conflicting';
    case 'done': return present(row.merged_at) || row.report === 'done' || row.stage === 'cleanup';
    case 'blocked': return row.agent_status === 'blocked' || row.report === 'blocked';
    case 'failed': return failedCi || row.held === AGENT_GONE || (!present(row.agent) && undelivered(row));
  }
}

// Whether the messages sent to ROW's agent hold back WATCH, its event holding: a message queued or being sent (a quiet
// notice opens no turn and holds nothing) will change the task, and a `done` or `ready` waits for the end of the turn
// that follows the last delivery; a `done` report counts only for a turn ended after the watch was set. A merge or a
// clean-up is never held back.
export function heldBack(watch: Pick<Watch, 'event' | 'at'>, row: Row, messages: Messages = new Map()): boolean {
  if (watch.event !== 'done' && watch.event !== 'ready') return false;
  if (watch.event === 'done' && (present(row.merged_at) || row.stage === 'cleanup')) return false;
  const sent = messages.get(row.path ?? '') ?? { pending: false, delivered: 0 };
  if (sent.pending) return true;
  const after = watch.event === 'done' ? Math.max(watch.at, sent.delivered) : sent.delivered > watch.at ? sent.delivered : -Infinity;
  if (after === -Infinity) return false;
  return row.agent_status === 'working' || !(Number(row.since) > after);
}

// Per task path, its messages not quiet: one queued or being sent, the last delivered.
export function readMessages(db: DatabaseSync): Messages {
  const rows = db.prepare("SELECT path, MAX(state IN ('queued', 'sending')) AS pending, MAX(CASE WHEN state = 'delivered' THEN sent_at END) AS delivered FROM held_messages WHERE quiet = 0 GROUP BY path").all() as { path: string; pending: number; delivered: number | null }[];
  return new Map(rows.map((row) => [row.path, { pending: !!row.pending, delivered: row.delivered ?? 0 }]));
}

// The task a watch looks at, among TASKS: its path, or the task of its PR or issue in its project.
export function watchedTask(watch: Pick<Watch, 'root' | 'targetKind' | 'target'>, tasks: Row[], projectOf: (root: string) => string = (root) => root): Row | undefined {
  const mine = (row: Row) => row.main !== '1' && row.orchestrator !== '1' && present(row.path) && (row.root === watch.root || projectOf(row.root ?? '') === watch.root);
  if (watch.targetKind === 'task') return tasks.find((row) => row.path === watch.target && row.main !== '1');
  if (watch.targetKind === 'pr') return tasks.find((row) => mine(row) && row.pr === watch.target);
  if (watch.targetKind === 'issue') return tasks.find((row) => mine(row) && row.issue === watch.target);
  return undefined;
}

// What a watch sees now: the task it fired on, null while its event has not come.
export function watchHit(watch: Watch, tasks: Row[], unstarted: Set<string> = new Set(), projectOf?: (root: string) => string, messages?: Messages, at = Infinity): Hit | null {
  if (watch.event === 'time') {
    if (watch.dueAt === null || at < watch.dueAt) return null;
    const row = watch.targetKind === 'none' ? undefined : watchedTask(watch, tasks, projectOf);
    if (!row) return { path: '', number: watch.targetKind === 'issue' ? Number(watch.target) : null, pr: watch.targetKind === 'pr' ? Number(watch.target) : null, title: '', url: '' };
    return { path: row.path, number: Number(row.issue) || null, pr: present(row.pr) ? Number(row.pr) || null : null, title: present(row.title) ? row.title : '', url: present(row.pr_url) ? row.pr_url : '' };
  }
  const row = watchedTask(watch, tasks, projectOf);
  if (!row || !taskHolds(watch.event, row, unstarted) || heldBack(watch, row, messages)) return null;
  return { path: row.path, number: Number(row.issue) || null, pr: present(row.pr) ? Number(row.pr) || null : null, title: present(row.title) ? row.title : '', url: present(row.pr_url) ? row.pr_url : '' };
}

const EVENT_WORDS: Record<WatchEvent, string> = {
  plan: 'its plan is ready and waits for a decision', question: 'it asks a question', pr: 'it opened its PR', ready: 'its PR is ready to review and merge',
  conflict: 'its PR conflicts with its base', done: 'it is done', blocked: 'it is blocked', failed: 'it failed', time: 'reminder',
};

// The target as one says it: « #12 », « PR #50 ».
export function targetName(watch: Pick<Watch, 'targetKind' | 'target' | 'label'>, hit?: Hit | null): string {
  if (watch.targetKind === 'none') return watch.label || 'a reminder';
  if (watch.targetKind === 'pr') return `PR #${watch.target}`;
  if (watch.targetKind === 'issue') return `#${watch.target}`;
  if (hit?.number) return `#${hit.number}`;
  return watch.label || watch.target.split('/').pop() || 'a task';
}

// One line of a fired watch, for the companion: the target, the event, the PR, then its instruction.
export function watchLine(watch: Watch, hit: Hit): string {
  if (watch.event === 'time') {
    const about = watch.targetKind === 'none' ? (watch.label && watch.instruction ? ` (${watch.label})` : '') : ` about ${targetName(watch, hit)}${hit.title ? ` “${hit.title}”` : ''}`;
    return `Reminder due ${dateSaid(watch.dueAt ?? 0)}${about}: ${watch.instruction || watch.label}`;
  }
  const pr = hit.pr && watch.targetKind !== 'pr' ? ` (PR #${hit.pr})` : '';
  const title = hit.title ? ` “${hit.title}”` : '';
  const said = `${targetName(watch, hit)}${title}${pr}: ${EVENT_WORDS[watch.event]}`;
  return watch.instruction ? `${said}. Your instruction: ${watch.instruction}` : said;
}

export function addWatch(db: DatabaseSync, watch: NewWatch, at: number): Watch {
  const kind = watch.targetKind as WatchTarget;
  const event = watch.event as WatchEvent;
  const action = (watch.action ?? 'alert') as Watch['action'];
  if (!WATCH_TARGETS.includes(kind)) throw new Refused(`unknown target kind ${watch.targetKind}: ${WATCH_TARGETS.join(', ')}`);
  if (!WATCH_EVENTS.includes(event)) throw new Refused(`unknown event ${watch.event}: ${WATCH_EVENTS.join(', ')}`);
  if (!WATCH_ACTIONS.includes(action)) throw new Refused(`unknown action ${watch.action}: alert or wake`);
  const reminder = event === 'time';
  if (kind === 'none' && !reminder) throw new Refused(`a watch of ${event} needs a target: ${WATCH_TARGETS.filter((one) => one !== 'none').join(', ')}`);
  if (reminder && !Number.isFinite(watch.dueAt ?? NaN)) throw new Refused('a reminder needs its date: at or in');
  if (reminder && watch.delay) throw new Refused('after waits for an event: give event and target, not a date');
  const target = kind === 'none' ? '' : String(watch.target ?? '').trim().replace(/^#/, '');
  if ((!target && kind !== 'none') || !watch.root) throw new Refused('a watch needs its project and its target');
  if (kind !== 'task' && kind !== 'none' && !/^\d+$/.test(target)) throw new Refused(`a ${kind} is named by its number`);
  const channels = action === 'alert' ? [...new Set(watch.channels?.length ? watch.channels : DEFAULT_CHANNELS)] : [];
  const unknown = channels.find((one) => !(WATCH_CHANNELS as readonly string[]).includes(one));
  if (unknown) throw new Refused(`unknown channel ${unknown}: ${WATCH_CHANNELS.join(', ')}`);
  const instruction = (watch.instruction ?? '').trim();
  if (action === 'wake' && !instruction) throw new Refused('a wake watch needs the instruction you will get, short');
  if (reminder && !instruction && !(watch.label ?? '').trim()) throw new Refused('a reminder needs what to remind: an instruction or a label');
  const dueAt = reminder ? Number(watch.dueAt) : null;
  const delay = !reminder && watch.delay ? Number(watch.delay) : null;
  const same = db.prepare("SELECT id FROM watches WHERE state = 'active' AND root = ? AND target_kind = ? AND target = ? AND event = ? AND action = ? AND due_at IS ? AND delay IS ? AND line IS ? AND (action = 'alert' OR COALESCE(thread, '') = ?)").get(watch.root, kind, target, event, action, dueAt, delay, watch.line ?? null, watch.thread ?? '') as { id: number } | undefined;
  if (same) {
    db.prepare('UPDATE watches SET channels = ?, instruction = ?, label = ?, thread = ? WHERE id = ?').run(channels.join(','), instruction, watch.label ?? '', watch.thread ?? null, same.id);
    return getWatch(db, same.id)!;
  }
  const { lastInsertRowid } = db.prepare('INSERT INTO watches (root, target_kind, target, event, action, channels, instruction, label, author, state, at, due_at, delay, thread, line) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(watch.root, kind, target, event, action, channels.join(','), instruction, watch.label ?? '', watch.author ?? 'user', 'active', at, dueAt, delay, watch.thread ?? null, watch.line ?? null);
  return getWatch(db, Number(lastInsertRowid))!;
}

export function getWatch(db: DatabaseSync, id: number): Watch | null {
  const row = db.prepare('SELECT * FROM watches WHERE id = ?').get(id) as Record<string, any> | undefined;
  return row ? watchOf(row) : null;
}

// An active watch removed; a fired one taken off the list (removed too).
export function removeWatch(db: DatabaseSync, id: number, at: number): Watch {
  const watch = getWatch(db, id);
  if (!watch || watch.state === 'removed') throw new Refused(`no watch ${id}`);
  db.prepare("UPDATE watches SET state = 'removed', fired_at = COALESCE(fired_at, ?) WHERE id = ?").run(at, id);
  return getWatch(db, id)!;
}

// The reminder of a line of ROOT's checklist: one at most, at DUEAT saying LABEL, none when DUEAT is null. The one already
// set for that date stays, even past: it is about to ring.
export function setLineReminder(db: DatabaseSync, { root, line, dueAt, label }: { root: string; line: number; dueAt: number | null; label: string }, at: number) {
  const active = (db.prepare("SELECT id, due_at FROM watches WHERE line = ? AND state = 'active'").all(line) as { id: number; due_at: number }[]);
  for (const one of active) if (one.due_at !== dueAt) removeWatch(db, one.id, at);
  if (dueAt !== null && (dueAt > at || active.some((one) => one.due_at === dueAt))) addWatch(db, { root, targetKind: 'none', target: '', event: 'time', label, dueAt, line }, at);
}

// The watches not removed, the active first then the latest fired; ROOT's alone when given.
export function listWatches(db: DatabaseSync, root?: string): Watch[] {
  if (!hasTable(db)) return [];
  const rows = db.prepare(`SELECT * FROM watches WHERE state != 'removed' ${root ? 'AND root = ?' : ''} ORDER BY state = 'active' DESC, COALESCE(fired_at, at) DESC, id DESC LIMIT 200`).all(...(root ? [root] : [])) as Record<string, any>[];
  return rows.map(watchOf);
}

export function watchesStamp(db: DatabaseSync): string {
  if (!hasTable(db)) return '';
  const row = db.prepare('SELECT COUNT(*) AS n, MAX(id) AS id, MAX(fired_at) AS fired FROM watches').get() as { n: number; id: number | null; fired: number | null };
  return `${row.n}|${row.id ?? 0}|${row.fired ?? 0}`;
}

// What keeps ROOT's companion awake past its idle delay (#1689): an active watch that is to wake it with an instruction. An alert goes to the user without it and keeps nothing, nor does a
// reminder, days away: its wake goes by --wake-asleep.
export function companionKept(db: DatabaseSync, root: string): 'watch' | '' {
  if (hasTable(db) && db.prepare("SELECT 1 FROM watches WHERE root = ? AND state = 'active' AND action = 'wake' AND event != 'time' LIMIT 1").get(root)) return 'watch';
  return '';
}

// The task events a watch answers: they leave the companion's generic notice and go by their watch.
const COVERED: Record<string, WatchEvent[]> = { pr: ['pr', 'ready'], conflict: ['conflict'], ci: ['failed'], stopped: ['blocked', 'failed'] };

// The pass: each active watch whose event holds is fired (once); the alerts go to the user, the wakes to each project's
// companion, one message per project and thread (`threadOf`, taskThreads of taskPilots.ts: a wake goes to the thread that set
// it, #2073). A reminder that fires (#1923), alert or wake, is a card in To do (CARD, its id
// told to the companion it wakes): `reminders`, never an alert. `covers` says whether a task event is answered by a watch (active, or fired
// within the week) on the same task; a wake told to another thread than the task's answers nothing for the task's. A watch with a delay sets its reminder instead of telling; a reminder fires at the
// first pass at or past its date, late ones (the machine off) once. `next`: the date of the next reminder, null for none.
export function watchesPass(db: DatabaseSync, tasks: Row[], at: number, options: { unstarted?: Set<string>; projectOf?: (root: string) => string; card?: (fired: Fired) => number | null; threadOf?: (path: string, set?: Watch) => string } = {}): { alerts: Fired[]; reminders: Fired[]; wakes: Wake[]; covers: (event: { id: string; path: string; kind: string }) => boolean; next: number | null } {
  if (!hasTable(db)) return { alerts: [], reminders: [], wakes: [], covers: () => false, next: null };
  db.prepare("DELETE FROM watches WHERE state != 'active' AND fired_at < ?").run(at - KEEP_SECONDS);
  const active = (db.prepare("SELECT * FROM watches WHERE state = 'active' ORDER BY id").all() as Record<string, any>[]).map(watchOf);
  const fire = db.prepare("UPDATE watches SET state = 'fired', fired_at = ?, path = ?, fired_text = ? WHERE id = ? AND state = 'active'");
  const fired: Fired[] = [];
  const messages = readMessages(db);
  for (const watch of active) {
    const hit = watchHit(watch, tasks, options.unstarted, options.projectOf, messages, at);
    if (!hit) continue;
    if (watch.delay) {
      const later = addWatch(db, { ...watch, event: 'time', dueAt: at + watch.delay, delay: null, label: watch.label || `${targetName(watch, hit)} ${watch.event} + ${durationSaid(watch.delay)}` }, at);
      fire.run(at, hit.path, `${watchLine(watch, hit)}: reminder ${later.id} set for ${dateSaid(at + watch.delay)}`, watch.id);
      continue;
    }
    const line = watchLine(watch, hit);
    fire.run(at, hit.path, line, watch.id);
    const one: Fired = { watch: { ...watch, state: 'fired', firedAt: at, path: hit.path, firedText: line }, hit, line };
    const card = watch.event === 'time' ? options.card?.(one) ?? null : null;
    fired.push(card === null ? one : { ...one, card, line: `${line} (its card ${card} waits in To do)` });
  }
  const groups = new Map<string, Fired[]>();
  for (const one of fired.filter((one) => one.watch.action === 'wake')) {
    const group = `${one.watch.root}\n${options.threadOf?.(one.hit.path, one.watch) ?? ''}`;
    groups.set(group, [...(groups.get(group) ?? []), one]);
  }
  const wakes = [...groups.values()].map((list) => ({ root: list[0].watch.root, lines: atMost(list.map((one) => `- ${one.line}`), HELD_LIST_MAX, (left) => `- and ${left} more: call \`watch\``).join('\n'), ids: list.map((one) => one.watch.id), thread: options.threadOf?.(list[0].hit.path, list[0].watch) ?? '' }));
  const kept = (db.prepare("SELECT * FROM watches WHERE state != 'removed'").all() as Record<string, any>[]).map(watchOf);
  const watched = new Set<string>();
  for (const watch of kept) {
    const path = watch.state === 'fired' ? watch.path : watchedTask(watch, tasks, options.projectOf)?.path;
    const elsewhere = !!path && watch.action === 'wake' && options.threadOf?.(path, watch) !== options.threadOf?.(path);
    if (path && !elsewhere) watched.add(`${path}|${watch.event}`);
  }
  const covers = (event: { id: string; path: string; kind: string }) =>
    (COVERED[event.kind] ?? []).some((kind) => watched.has(`${event.path}|${kind}`));
  const due = db.prepare("SELECT MIN(due_at) AS due FROM watches WHERE state = 'active' AND event = 'time'").get() as { due: number | null };
  return { alerts: fired.filter((one) => one.watch.action === 'alert' && one.watch.event !== 'time'), reminders: fired.filter((one) => one.watch.event === 'time'), wakes, covers, next: due.due ?? null };
}

export const wakeText = (template: string, wake: Wake) => template.replaceAll('{watches}', wake.lines).trim();

// The alert of an event as the user reads it, in the cockpit's language: TEXT is the catalog (watch.alert.EVENT, « {target} »).
export function alertText(fired: Fired, text: Record<string, string>): string {
  const target = targetName(fired.watch, fired.hit);
  const title = fired.hit.title ? ` · ${fired.hit.title}` : '';
  const template = text[`watch.alert.${fired.watch.event}`] ?? `{target}: ${EVENT_WORDS[fired.watch.event]}`;
  return `${template.replaceAll('{target}', target)}${title}`;
}

// A watch as the companion reads it: one line, its id first.
const whenSaid = (watch: Watch) =>
  watch.event === 'time' ? `${watch.targetKind === 'none' ? 'reminder' : `${targetName(watch)}: reminder`} at ${dateSaid(watch.dueAt ?? 0)}` : `${targetName(watch)}: ${watch.event}${watch.delay ? ` + ${durationSaid(watch.delay)}` : ''}`;
export const watchSaid = (watch: Watch) =>
  `${watch.id}. ${whenSaid(watch)}, ${watch.action === 'wake' ? `wake you: ${watch.instruction}` : `alert the user (${watch.channels.join(', ')})`}${watch.state === 'fired' ? ` — fired ${new Date((watch.firedAt ?? 0) * 1000).toISOString().slice(0, 16).replace('T', ' ')}` : ''}${watch.author === 'user' ? ' — set by the user' : ''}`;

if (runAsCommand(import.meta)) {
  const [stateDir, action, root] = process.argv.slice(2);
  if (!stateDir || !['list', 'kept'].includes(action ?? '') || !root) {
    process.stderr.write('usage: node packages/code/core/watches.ts STATE_DIR list|kept ROOT\n');
    process.exit(2);
  }
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    if (action === 'kept') {
      const why = companionKept(db, root);
      if (why) process.stdout.write(`${why}\n`);
      process.exitCode = why ? 0 : 1;
    } else for (const watch of listWatches(db, root)) process.stdout.write(`- ${watchSaid(watch)}\n`);
  } finally {
    db.close();
  }
}
