// omac — the incoming triage (#1502, docs/TRIAGE.md): a light routine (Haiku, handler `triage`, prompt triage-poll.md) polls
// Gmail, the calendar, Asana and Slack through the claude.ai connectors and answers one JSON envelope. Since #1582 the poll is a
// chain (chain.ts): the source cards read the services without any model and its agent, without any tool, gets the new items in
// its prompt (triage-chain.md), its envelope completed from the buffer; what follows describes the former poll, still run by a
// routine that is not a chain. None of these
// connectors has an incremental cursor: each source keeps a coarse one (gmail: the day of `after:AAAA/MM/JJ`, moved on once
// that day is whole; calendar: the largest `updated` seen; asana: the largest `modified_at` seen; slack: the largest message
// `ts` seen), and the key (root, source, external_id) with last_id, the item's last message, keeps each thread, event or
// task once (a Slack thread is its channel and thread_ts, or the message alone; two entries of one key in an envelope are
// one item, its latest). A new last message triages it
// again: its row is rewritten and its state is new again. The envelope is checked whole (zod) before anything is written,
// and written in one transaction: an unreadable one fails the run (its error in the inbox) and moves nothing. A source the
// poll could not read keeps its cursor and says its error; the others go on. The context the preparation will cross
// (open Asana deadlines within 14 days, the calendar for 7 days) is replaced when the envelope carries it; ignored and
// informative items older than PURGE_DAYS are dropped.
//
// The preparation (#1505, handler `triage-prepare`, MCP role triage, prompt triage-prepare.md) is a Sonnet routine one-shot
// run after a poll that left items to prepare (an item to decide, or one the poll was not sure of: its confidence under
// OMAC_TRIAGE_CONFIDENCE), and on its own cadence only when new informative items or a changed context wait. Its brief
// (prepareBrief) gives the items to prepare, the informative ones new since its last run in one line, the context and the
// load (overload: overdue deadlines and crowded days, computed here, never guessed). It settles an item without a card
// (settleItem) or proposes its decision (proposeItem): either way the item is prepared, once per last message. At the end
// of a run the items left are prepared too; a failed run marks them failed (tried again on the next run) and posts its
// error. A chain's pass reads the context again (refreshContext, at most hourly): no chain's envelope carries it. An item to
// decide whose project is sure goes to that project's companion instead (#1885, routeItems and what follows it). The
// only writer of triage_sources, triage_items, triage_context.
//
//   node packages/conversation/core/routines.ts STATE_DIR brief ID   the poll's brief (its routine names the handler triage)

import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { languages, spokenLang, wordsIn, type Words } from '@omac/base/catalog.ts';
import { transaction } from '@omac/base/db.ts';
import { projectRepos } from '@omac/base/projectResources.ts';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { tableRows } from '@omac/base/store.ts';
import { Refused, getProposal, itemProposals, propose, proposalKind, type Fields, type Proposal } from './agentProposals.ts';
import { keptIn, outsideBlock, unmarked } from './outsideText.ts';
import { DEFAULT_MAX_BYTES, injectLessons, lessonKnown, proposeLesson } from './lessons.ts';
import { handedItems, registerRoutineHandler, type Routine, type RunResult } from './routines.ts';
import { credential, type Vault } from './credentials.ts';
import { readDayEvents, readDueTasks, type DayEvent, type DueTask } from './sourceCards.ts';
import { connectorOf, labelsOf, projectSources, type BufferedItem } from './sources.ts';

export const SOURCES = ['gmail', 'calendar', 'asana', 'slack'];
export const VERDICTS = ['ignore', 'inform', 'decide'] as const;
export const CONFIDENCE_DEFAULT = 0.8;
export const PURGE_DAYS = 30;
export const POLL_TIMEOUT_SECONDS = 300;
export const PREPARE_TIMEOUT_SECONDS = 900;
export const PREPARE_HANDLER = 'triage-prepare';
const SEEN_LIMIT = 300;
const INFORM_LIMIT = 60;
const RELATED_LIMIT = 5;
const HOUR = 3600;
const DAY = 86_400;

export type Verdict = (typeof VERDICTS)[number];

export type Source = { root: string; source: string; cursor: string; polledAt: number | null; error: string };

export type Item = {
  id: number;
  root: string;
  source: string;
  externalId: string;
  lastId: string;
  link: string;
  subject: string;
  lastFrom: string;
  addressed: string;
  summary: string;
  at: number;
  verdict: Verdict;
  confidence: number;
  category: string;
  importance: number;
  dueAt: number | null;
  reason: string;
  state: string;
  settledBy: string;
  created: number;
  updated: number;
  // The project whose companion it was handed to (#1885), '' while the triage's own project prepares it.
  handedTo: string;
  handedAt: number | null;
  deliveredAt: number | null;
  // The names of a mail's Gmail labels (#1885): a label a project declares tells that project.
  labels: string[];
};

const instant = z.union([z.number(), z.string().min(1)]).transform((value, context) => {
  const number = typeof value === 'number' ? value : /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : null;
  const seconds = number !== null ? (number > 1e11 ? number / 1000 : number) : Date.parse(String(value)) / 1000;
  if (!Number.isFinite(seconds)) {
    context.addIssue({ code: 'custom', message: `not a date: ${value}` });
    return z.NEVER;
  }
  return seconds;
});
const text = (max: number) => z.string().trim().max(max).default('');

const ItemSchema = z.object({
  source: z.string().trim().min(1),
  id: z.union([z.string(), z.number()]).transform(String).pipe(z.string().trim().min(1)),
  last_id: z.union([z.string(), z.number()]).transform(String).pipe(z.string().trim().min(1)),
  link: text(2000),
  subject: text(500),
  last_from: text(300),
  addressed: z.enum(['to', 'cc', 'none', '']).default(''),
  at: instant,
  verdict: z.enum(VERDICTS),
  confidence: z.number().min(0).max(1).default(1),
  category: text(100),
  importance: z.number().int().min(0).max(3).default(1),
  due: z.preprocess((value) => (value === '' ? null : value), instant.nullable().optional()),
  summary: text(500),
  reason: text(500),
  labels: z.array(z.string().trim().min(1).max(225)).max(50).default([]),
});

const SourceSchema = z.object({
  source: z.string().trim().min(1),
  cursor: z.string().trim().default(''),
  error: z.string().trim().default(''),
});

const ContextSchema = z.object({
  deadlines: z.array(z.record(z.string(), z.unknown())).optional(),
  events: z.array(z.record(z.string(), z.unknown())).optional(),
});

export const EnvelopeSchema = z.object({
  sources: z.array(SourceSchema).default([]),
  items: z.array(ItemSchema).default([]),
  context: ContextSchema.optional(),
});

export type Envelope = z.infer<typeof EnvelopeSchema>;

// The fields of an answered item the buffer already knows (#1582): a chain's agent may give only its source, id and verdict.
// Its labels are always the read's, never the agent's: they route the item to a project (#1885).
function completed(value: unknown, handed: BufferedItem[]): unknown {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { items?: unknown }).items)) return value;
  const byKey = new Map(handed.map((item) => [`${item.source}\u0000${item.externalId}`, item]));
  const items = ((value as { items: unknown[] }).items).map((entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const answered = entry as Record<string, unknown>;
    const known = byKey.get(`${String(answered.source ?? '')}\u0000${String(answered.id ?? '')}`);
    if (!known) return { ...answered, labels: [] };
    const given = (key: string) => answered[key] !== undefined && answered[key] !== null && answered[key] !== '';
    const defaults: Record<string, unknown> = { last_id: known.lastId, link: known.link, subject: known.subject, last_from: known.lastFrom, addressed: known.addressed, at: known.at };
    return { ...Object.fromEntries(Object.entries(defaults).filter(([key]) => !given(key))), ...Object.fromEntries(Object.entries(answered).filter(([key]) => given(key))), labels: known.labels ?? [] };
  });
  return { ...(value as object), items };
}

// The envelope in a poll's answer: its one JSON object, text or a code fence around it allowed, completed from the items a
// chain handed (HANDED). Throws a readable error.
export function readEnvelope(answer: string, handed: BufferedItem[] = []): Envelope {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('its answer has no JSON envelope');
  let value: unknown;
  try {
    value = JSON.parse(answer.slice(start, end + 1));
  } catch (error) {
    throw new Error(`its envelope is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = EnvelopeSchema.safeParse(completed(value, handed));
  if (!parsed.success) throw new Error(`its envelope is invalid: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')}`);
  return parsed.data;
}

const pad = (value: number) => String(value).padStart(2, '0');
export const gmailDay = (at: number) => {
  const date = new Date(at * 1000);
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
};
const gmailDayStart = (day: string) => {
  const [year, month, date] = day.split('/').map(Number);
  return new Date(year, month - 1, date).getTime() / 1000;
};
const isoOf = (at: number) => new Date(Math.floor(at) * 1000).toISOString().replace(/\.000Z$/, 'Z');
export const slackTs = (at: number) => at.toFixed(6);
const SLACK_TS = /^\d+(\.\d+)?$/;

// The instant a cursor stands for (the start of its day for gmail, a message ts for slack), null when it is empty or unreadable.
export function cursorInstant(source: string, cursor: string): number | null {
  if (!cursor) return null;
  if (source === 'slack') return SLACK_TS.test(cursor) ? Number(cursor) : null;
  const at = source === 'gmail' && /^\d{4}\/\d{2}\/\d{2}$/.test(cursor) ? gmailDayStart(cursor) : Date.parse(cursor) / 1000;
  return Number.isFinite(at) ? at : null;
}

// The cursor a first poll starts from: yesterday for gmail, a day back for the others (a ts for slack).
export const firstCursor = (source: string, now: number) => (source === 'gmail' ? gmailDay(now - DAY) : source === 'slack' ? slackTs(now - DAY) : isoOf(now - DAY));

// The cursor after a poll that read SOURCE: gmail moves to the day the poll began (every earlier day is whole), the others
// to the latest of their cursor, the envelope's and their items' last change, never past now nor backwards.
export function nextCursor(source: string, current: string, given: string, itemTimes: number[], now: number): string {
  if (source === 'gmail') {
    const day = gmailDay(now - POLL_TIMEOUT_SECONDS);
    return current && current > day ? current : day;
  }
  const times = [cursorInstant(source, current), cursorInstant(source, given), ...itemTimes].filter((at): at is number => at !== null).map((at) => Math.min(at, now));
  if (!times.length) return current;
  const latest = Math.max(...times);
  return latest === cursorInstant(source, current) ? current : source === 'slack' ? slackTs(latest) : isoOf(latest);
}

const sourceOf = (row: Record<string, unknown>): Source => ({ root: String(row.root), source: String(row.source), cursor: String(row.cursor), polledAt: (row.polled_at as number | null) ?? null, error: String(row.error) });

export function listSources(db: DatabaseSync, root: string): Source[] {
  return (db.prepare('SELECT * FROM triage_sources WHERE root = ? ORDER BY source').all(root) as Record<string, unknown>[]).map(sourceOf);
}

const itemOf = (row: Record<string, unknown>): Item => ({
  id: Number(row.id),
  root: String(row.root),
  source: String(row.source),
  externalId: String(row.external_id),
  lastId: String(row.last_id),
  link: String(row.link),
  subject: String(row.subject),
  lastFrom: String(row.last_from),
  addressed: String(row.addressed),
  summary: String(row.summary),
  at: Number(row.at),
  verdict: row.verdict as Verdict,
  confidence: Number(row.confidence),
  category: String(row.category),
  importance: Number(row.importance),
  dueAt: (row.due_at as number | null) ?? null,
  reason: String(row.reason),
  state: String(row.state),
  settledBy: String(row.settled_by),
  created: Number(row.created),
  updated: Number(row.updated),
  handedTo: String(row.handed_to ?? ''),
  handedAt: (row.handed_at as number | null) ?? null,
  deliveredAt: (row.delivered_at as number | null) ?? null,
  labels: labelsOf(row.labels),
});

export function listItems(db: DatabaseSync, root: string): Item[] {
  return (db.prepare('SELECT * FROM triage_items WHERE root = ? ORDER BY at DESC, id DESC').all(root) as Record<string, unknown>[]).map(itemOf);
}

export function getContext(db: DatabaseSync, root: string, kind: string): { body: unknown[]; at: number } | null {
  const row = db.prepare('SELECT body, at FROM triage_context WHERE root = ? AND kind = ?').get(root, kind) as { body: string; at: number } | undefined;
  return row ? { body: JSON.parse(row.body) as unknown[], at: row.at } : null;
}

export const CONTEXT_KINDS = ['deadlines', 'events'] as const;
export type ContextKind = (typeof CONTEXT_KINDS)[number];

// The context of ROOT replaced: changed moves only when its body did (the preparation's cadence reads it).
export function writeContext(db: DatabaseSync, root: string, kind: ContextKind, body: unknown[], now: number): void {
  db.prepare(`INSERT INTO triage_context (root, kind, body, at, changed) VALUES (?, ?, ?, ?, ?) ON CONFLICT (root, kind) DO UPDATE SET
    changed = CASE WHEN body = excluded.body THEN changed ELSE excluded.at END, body = excluded.body, at = excluded.at`).run(root, kind, JSON.stringify(body), now, now);
}

export const CONTEXT_REFRESH_SECONDS = HOUR;
export const CONTEXT_STALE_SECONDS = DAY;
export const EVENTS_DAYS = 7;
export const DEADLINES_DAYS = 14;

export type ContextReaders = {
  token: (root: string, type: 'google' | 'asana', vault: Vault & { by?: number }) => Promise<string>;
  events: (token: string, from: number, to: number, calendars: string[], fetcher: typeof fetch) => Promise<DayEvent[]>;
  deadlines: (token: string, until: string, fetcher: typeof fetch) => Promise<DueTask[]>;
};
const READ_CONTEXT: ContextReaders = { token: credential, events: readDayEvents, deadlines: readDueTasks };

// The context of ROOT read again (#1885: since the poll became a chain no envelope carried it, and the preparation
// crossed a calendar weeks old): the calendar for EVENTS_DAYS and the open deadlines for DEADLINES_DAYS, each once its
// copy is CONTEXT_REFRESH_SECONDS old, with the project's credentials, GET only, or the calendar as Claude's connector last gave it (#2130). A kind that cannot be read (no
// credential, an error) keeps its last copy, whose age the brief says. The kinds written.
export async function refreshContext(db: DatabaseSync, root: string, vault: Vault & { by?: number }, now: number, readers: ContextReaders = READ_CONTEXT): Promise<ContextKind[]> {
  const fetcher = vault.fetcher ?? fetch;
  const due = (kind: ContextKind) => {
    const known = getContext(db, root, kind);
    return !known || now - known.at >= CONTEXT_REFRESH_SECONDS;
  };
  const written: ContextKind[] = [];
  if (due('events')) {
    try {
      const calendars = projectSources(db).find((project) => project.root === root)?.sources.find((source) => source.name === 'calendar')?.calendars ?? [];
      const connector = connectorOf(db, root, 'calendar');
      if (connector && (connector.cause || connector.readAt === null)) throw new Error(connector.error);
      const events = connector ? connector.events.filter((event) => event.end >= now && event.start <= now + EVENTS_DAYS * DAY)
        : await readers.events(await readers.token(root, 'google', vault), now, now + EVENTS_DAYS * DAY, calendars, fetcher);
      writeContext(db, root, 'events', events.map((event) => ({ event: event.id, title: event.title, start: event.allDay ? event.day : isoOf(event.start), end: event.allDay ? '' : isoOf(event.end), who: event.who, link: event.link })), now);
      written.push('events');
    } catch {}
  }
  if (due('deadlines')) {
    try {
      const tasks = await readers.deadlines(await readers.token(root, 'asana', vault), localDay(now + DEADLINES_DAYS * DAY), fetcher);
      writeContext(db, root, 'deadlines', tasks.map((task) => ({ task: task.gid, name: task.name, due: task.due, project: task.project?.name ?? '', link: task.link })), now);
      written.push('deadlines');
    } catch {}
  }
  return written;
}

// OMAC_TRIAGE_CONFIDENCE as config.sh sets it last (a comment is not a setting): under it, an item goes to the preparation
// whatever its verdict. Unset, empty or not a number from 0 to 1: CONFIDENCE_DEFAULT.
export function confidenceSetting(config: string): number {
  let value = '';
  for (const line of config.split('\n')) {
    const match = /^\s*(?:export\s+)?OMAC_TRIAGE_CONFIDENCE=["']?([^"'#\s]*)["']?\s*(?:#.*)?$/.exec(line);
    if (match) value = match[1];
  }
  const number = /^(0(\.\d+)?|1(\.0+)?|\.\d+)$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : CONFIDENCE_DEFAULT;
}

// The threshold of this machine's config.sh, read each time so that Settings applies at once.
export function confidenceThreshold(): number {
  const home = process.env.OMAC_HOME;
  if (!home) return CONFIDENCE_DEFAULT;
  try {
    return confidenceSetting(fs.readFileSync(path.join(home, 'config.sh'), 'utf8'));
  } catch {
    return CONFIDENCE_DEFAULT;
  }
}

// The items the preparation still has to see: those to decide, or of any verdict when the poll was not sure, not prepared
// for their last message yet (new), or whose preparation failed.
const PENDING = `state IN ('new', 'failed') AND (verdict = 'decide' OR confidence < ?)`;

export function pendingItems(db: DatabaseSync, root: string, threshold = confidenceThreshold()): number[] {
  return (db.prepare(`SELECT id FROM triage_items WHERE root = ? AND ${PENDING} ORDER BY id`).all(root, threshold) as { id: number }[]).map((row) => row.id);
}

// What a poll of ROOT adds to its prompt: the time, then per source its cursor, its last error and the (external_id,
// last_id) already kept since that cursor, so that it reads again only what is new or changed; then the age of the context
// and the triage's preferences.
export function triageBrief(db: DatabaseSync, root: string, now: number): string {
  const known = new Map(listSources(db, root).map((source) => [source.source, source]));
  const names = [...new Set([...SOURCES, ...known.keys()])];
  const lines = [`Now: ${isoOf(now)} (local day ${gmailDay(now)}).`, ''];
  for (const name of names) {
    const source = known.get(name);
    const cursor = source?.cursor || firstCursor(name, now);
    lines.push(`## ${name}`, `cursor: ${cursor}${source?.cursor ? '' : ' (first poll)'}`);
    if (source?.error) lines.push(`last error: ${source.error}`);
    const since = cursorInstant(name, cursor) ?? now - DAY;
    const seen = db.prepare('SELECT external_id, last_id FROM triage_items WHERE root = ? AND source = ? AND at >= ? ORDER BY at DESC LIMIT ?').all(root, name, since, SEEN_LIMIT) as { external_id: string; last_id: string }[];
    lines.push(seen.length ? 'already seen (id last_id), skip them unless their last_id changed:' : 'already seen: none');
    for (const row of seen) lines.push(`- ${row.external_id} ${row.last_id}`);
    lines.push('');
  }
  for (const kind of CONTEXT_KINDS) {
    const context = getContext(db, root, kind);
    lines.push(`context ${kind}: ${context ? `refreshed ${isoOf(context.at)}${now - context.at > HOUR ? ' (over an hour ago)' : ''}` : 'never refreshed'}`);
  }
  lines.push(...preferencesBlock(db, root, now));
  return lines.join('\n').trimEnd();
}

// The envelope of a poll of ROOT written in one transaction: items inserted, or triaged again when their last_id changed;
// cursors moved on for the sources read without error; the context replaced when carried; old ignored and informative
// items purged. The ids of the items inserted or triaged again. Two entries of one item (two messages of a Slack thread)
// are one, triaged on the latest.
export function ingest(db: DatabaseSync, root: string, envelope: Envelope, now: number): number[] {
  const latest = new Map<string, Envelope['items'][number]>();
  for (const item of envelope.items) {
    const key = `${item.source}\u0000${item.id}`;
    const kept = latest.get(key);
    if (!kept || item.at >= kept.at) latest.set(key, item);
  }
  return transaction(db, () => {
    const changed: number[] = [];
    const find = db.prepare('SELECT id, last_id FROM triage_items WHERE root = ? AND source = ? AND external_id = ?');
    const insert = db.prepare(`INSERT INTO triage_items (root, source, external_id, last_id, link, subject, last_from, addressed, summary, at, verdict,
      confidence, category, importance, due_at, reason, labels, state, settled_by, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', 'poll', ?, ?)`);
    const retriage = db.prepare(`UPDATE triage_items SET last_id = ?, link = ?, subject = ?, last_from = ?, addressed = ?, summary = ?, at = ?, verdict = ?,
      confidence = ?, category = ?, importance = ?, due_at = ?, reason = ?, labels = ?, state = 'new', settled_by = 'poll', corrected_at = NULL, handed_to = '', handed_at = NULL, delivered_at = NULL, updated = ? WHERE id = ?`);
    const times = new Map<string, number[]>();
    for (const item of envelope.items) times.set(item.source, [...(times.get(item.source) ?? []), item.at]);
    for (const item of latest.values()) {
      const values = [item.link, item.subject, item.last_from, item.addressed, item.summary, item.at, item.verdict, item.confidence, item.category, item.importance, item.due ?? null, item.reason, JSON.stringify(item.labels ?? [])] as const;
      const known = find.get(root, item.source, item.id) as { id: number; last_id: string } | undefined;
      if (!known) changed.push(Number(insert.run(root, item.source, item.id, item.last_id, ...values, now, now).lastInsertRowid));
      else if (known.last_id !== item.last_id) {
        retriage.run(item.last_id, ...values, now, known.id);
        changed.push(known.id);
      }
    }
    const reported = new Map(envelope.sources.map((source) => [source.source, source]));
    for (const name of times.keys()) if (!reported.has(name)) reported.set(name, { source: name, cursor: '', error: '' });
    for (const source of reported.values()) {
      const current = db.prepare('SELECT cursor FROM triage_sources WHERE root = ? AND source = ?').get(root, source.source) as { cursor: string } | undefined;
      const cursor = source.error ? (current?.cursor ?? '') : nextCursor(source.source, current?.cursor ?? '', source.cursor, times.get(source.source) ?? [], now);
      db.prepare(`INSERT INTO triage_sources (root, source, cursor, polled_at, error) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (root, source) DO UPDATE SET cursor = excluded.cursor, polled_at = excluded.polled_at, error = excluded.error`).run(root, source.source, cursor, now, source.error);
    }
    for (const kind of CONTEXT_KINDS) {
      const body = envelope.context?.[kind];
      if (body) writeContext(db, root, kind, body, now);
    }
    purge(db, root, now);
    return changed;
  });
}

// Ignored and informative items untouched for PURGE_DAYS are dropped: nothing waits on them any more.
export function purge(db: DatabaseSync, root: string, now: number): number {
  return Number(db.prepare("DELETE FROM triage_items WHERE root = ? AND verdict IN ('ignore', 'inform') AND updated < ?").run(root, now - PURGE_DAYS * DAY).changes);
}

// The run of a poll ended: its envelope ingested and no message; a failed run or an unreadable envelope throws, so that
// finishRun marks the run as an error and posts it, nothing moved.
export function finishPoll(db: DatabaseSync, root: string, result: RunResult, now: number, handed: BufferedItem[] = []): number[] {
  if (!result.ok) throw new Error(result.reason || 'the run failed');
  const changed = ingest(db, root, readEnvelope(String(result.text ?? ''), handed), now);
  handBack(db, now);
  routeItems(db, root, now);
  learnPreferences(db, root, now);
  return changed;
}

// The project's preparation routines to run after a poll that left items to prepare.
export function preparationAfter(db: DatabaseSync, root: string, threshold = confidenceThreshold()): number[] {
  if (!pendingItems(db, root, threshold).length && !pendingEdits(db, root).length) return [];
  return (db.prepare('SELECT id FROM routines WHERE root = ? AND handler = ? AND active = 1 ORDER BY id').all(root, PREPARE_HANDLER) as { id: number }[]).map((row) => row.id);
}

// ---- The preparation (#1505).

// An open deadline of the context: its id (the task) and its instant, the start of its day for a date alone.
export type Deadline = { id: string; name: string; dueAt: number };
export type Load = { overdue: Deadline[]; crowded: { day: string; deadlines: Deadline[] }[] };

const localDay = (at: number) => {
  const date = new Date(at * 1000);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const dayStart = (at: number, plus = 0) => {
  const date = new Date(at * 1000);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + plus).getTime() / 1000;
};

// The instant of a deadline as the context gives it: a date alone is the start of that local day.
export function dueInstant(value: unknown): number | null {
  if (typeof value === 'number') return value > 1e11 ? value / 1000 : value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const at = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() / 1000 : Date.parse(value) / 1000;
  return Number.isFinite(at) ? at : null;
}

// The deadlines of a context body ({task, name, due} rows, due_on or due_at taken too); a row without a readable due is left out.
export function deadlinesOf(body: unknown[]): Deadline[] {
  const deadlines: Deadline[] = [];
  for (const row of body) {
    if (!row || typeof row !== 'object') continue;
    const fields = row as Record<string, unknown>;
    const dueAt = dueInstant(fields.due ?? fields.due_on ?? fields.due_at);
    if (dueAt === null) continue;
    const name = String(fields.name ?? fields.title ?? '');
    deadlines.push({ id: String(fields.task ?? fields.gid ?? fields.id ?? name), name, dueAt });
  }
  return deadlines;
}

// The load of the open deadlines: those already past (before today), and each of the next DAYS days (today included)
// holding more than PER_DAY of them. A decision to reschedule is worth preparing when either is not empty.
export function overload(deadlines: Deadline[], now: number, { days = 4, perDay = 3 } = {}): Load {
  const today = dayStart(now);
  const overdue = deadlines.filter((one) => one.dueAt < today);
  const crowded: Load['crowded'] = [];
  for (let index = 0; index < days; index++) {
    const start = dayStart(now, index);
    const end = dayStart(now, index + 1);
    const due = deadlines.filter((one) => one.dueAt >= start && one.dueAt < end);
    if (due.length > perDay) crowded.push({ day: localDay(start), deadlines: due });
  }
  return { overdue, crowded };
}

// When the project's preparation last began a run that ended well (null: never): what is new is counted from it.
export function lastPrepared(db: DatabaseSync, root: string): number | null {
  const row = db.prepare(`SELECT MAX(runs.started_at) AS at FROM routine_runs runs JOIN routines ON routines.id = runs.routine_id
    WHERE routines.root = ? AND routines.handler = ? AND runs.status = 'ok'`).get(root, PREPARE_HANDLER) as { at: number | null };
  return row.at ?? null;
}

// The informative items the poll was sure of, new since SINCE (a day back when the preparation never ran).
export function newInforms(db: DatabaseSync, root: string, since: number | null, now: number, threshold = confidenceThreshold()): Item[] {
  return (db.prepare(`SELECT * FROM triage_items WHERE root = ? AND verdict = 'inform' AND confidence >= ? AND updated > ? ORDER BY at DESC, id DESC LIMIT ${INFORM_LIMIT}`)
    .all(root, threshold, since ?? now - DAY) as Record<string, unknown>[]).map(itemOf);
}

const contextChangedSince = (db: DatabaseSync, root: string, since: number | null) =>
  !!db.prepare('SELECT 1 FROM triage_context WHERE root = ? AND COALESCE(changed, at) > ? LIMIT 1').get(root, since ?? 0);

// Whether the preparation has anything to do on its own cadence: items to prepare, informative ones new since its last
// run, or a context changed since then.
export function preparationWanted(db: DatabaseSync, root: string, now: number, threshold = confidenceThreshold()): boolean {
  const since = lastPrepared(db, root);
  return pendingItems(db, root, threshold).length > 0 || pendingEdits(db, root).length > 0 || newInforms(db, root, since, now, threshold).length > 0 || contextChangedSince(db, root, since);
}

const subjectKey = (subject: string) => subject.toLowerCase().replace(/^\s*((re|fwd?|tr|aw|wg)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim();

export type ToPrepare = Item & { related: Item[]; proposals: Pick<Proposal, 'id' | 'kind' | 'state' | 'why' | 'fields' | 'question' | 'created'>[] };

// The items to prepare, each with the other items of the same thread across the sources (the same subject, Re: and Fwd:
// aside) and the proposals that already cover it or them.
export function itemsToPrepare(db: DatabaseSync, root: string, threshold = confidenceThreshold()): ToPrepare[] {
  const ids = pendingItems(db, root, threshold);
  if (!ids.length) return [];
  const all = listItems(db, root);
  const byId = new Map(all.map((item) => [item.id, item]));
  return ids.map((id) => {
    const item = byId.get(id)!;
    const key = subjectKey(item.subject);
    const related = key ? all.filter((other) => other.id !== id && subjectKey(other.subject) === key).slice(0, RELATED_LIMIT) : [];
    const proposals = itemProposals(db, root, [id, ...related.map((other) => other.id)]).filter((one) => one.state !== 'replaced')
      .map(({ id: proposalId, kind, state, why, fields, question, created }) => ({ id: proposalId, kind, state, why, fields, question, created }));
    return { ...item, related, proposals };
  });
}

const when = (at: number | null) => (at === null ? '' : isoOf(at));
const itemLine = (item: Item) => `item ${item.id} · ${item.source} · ${item.verdict}${item.confidence < 1 ? ` (confidence ${item.confidence})` : ''} · importance ${item.importance}${item.dueAt === null ? '' : ` · due ${when(item.dueAt)}`}`;

// The triage's preferences (#1508): the active lessons of ROOT of scope triage, those the metier seeded and those learned,
// which the poll and the preparation follow; none said when there is none.
function preferencesBlock(db: DatabaseSync, root: string, now: number): string[] {
  const lessons = injectLessons(db, root, DEFAULT_MAX_BYTES, now, 'triage');
  return ['', '## Preferences the user validated (follow them)', lessons || 'none yet'];
}

export type CodeProject = { label: string; root: string; repos: { role: string; main: boolean }[] };

// The declared projects a task card may name (#1602): those with at least one repo on disk, their repos by role.
export function codeProjects(db: DatabaseSync): CodeProject[] {
  return declaredProjects(db).map(({ label, root }) => ({
    label, root, repos: projectRepos(db, root).filter((repo) => !repo.missing).map(({ role, main }) => ({ role, main })),
  })).filter((project) => project.repos.length > 0);
}

// The projects a task card may name, when a brick registered the kind task; nothing otherwise.
function codeProjectsBlock(db: DatabaseSync): string[] {
  if (!proposalKind('task')) return [];
  const projects = codeProjects(db);
  const lines = ['', `## Code projects, the only ones a task card may name (${projects.length})`];
  if (!projects.length) lines.push('none: no task card');
  for (const project of projects) {
    lines.push(`- ${project.label} · ${project.root} · repos: ${project.repos.map((repo) => `${repo.role}${repo.main ? ' (main)' : ''}`).join(', ')}`);
  }
  return lines;
}

export type CompanionProject = { label: string; root: string };

// The declared projects a companion card may name (#1751): those whose companion omac knows (a row of tasks marked
// orchestrator), whatever their repos. The one list of them: the brief shows it, the card's check reads it.
export function companionProjects(db: DatabaseSync): CompanionProject[] {
  const companions = new Set(tableRows(db, 'tasks').filter((task) => task.orchestrator === '1').map((task) => String(task.root)));
  return declaredProjects(db).filter(({ root }) => companions.has(root)).map(({ label, root }) => ({ label, root }));
}

// The projects a companion card may name, when a brick registered the kind companion; nothing otherwise.
function companionProjectsBlock(db: DatabaseSync): string[] {
  if (!proposalKind('companion')) return [];
  const projects = companionProjects(db);
  const lines = ['', `## Project companions, the only ones a companion card may name (${projects.length})`];
  if (!projects.length) lines.push('none: no companion card');
  for (const project of projects) lines.push(`- ${project.label} · ${project.root}`);
  return lines;
}

// What the preparation of ROOT adds to its prompt: the time, the items to prepare (their thread, the proposals covering
// them), the informative items new since its last run in one line, the context, the load, the code projects a task card
// may name, the projects whose companion a card may hand work to and the triage's preferences.
export function prepareBrief(db: DatabaseSync, root: string, now: number, threshold = confidenceThreshold()): string {
  const lines = [`Now: ${isoOf(now)} (local day ${localDay(now)}).`, ''];
  const items = itemsToPrepare(db, root, threshold);
  lines.push(`## To prepare (${items.length})`);
  if (!items.length) lines.push('none: look only for conflicts between the informative items, the deadlines and the calendar');
  for (const item of items) {
    lines.push(`- ${itemLine(item)}${item.state === 'failed' ? ' · its last preparation failed' : ''}`);
    lines.push(`  subject: ${item.subject || '(none)'}`);
    lines.push(`  last message: ${item.lastFrom || '?'}${item.addressed ? ` (user ${item.addressed})` : ''} at ${isoOf(item.at)}, id ${item.lastId}`);
    lines.push(`  id in ${item.source}: ${item.externalId}`);
    if (item.link) lines.push(`  link: ${item.link}`);
    if (item.summary) lines.push(`  summary: ${item.summary}`);
    if (item.reason) lines.push(`  poll's reason: ${item.reason}`);
    lines.push(...projectLines(db, root, item));
    for (const other of item.related) lines.push(`  same thread: ${itemLine(other)} · ${other.summary || other.subject}`);
    for (const proposal of item.proposals) lines.push(`  covered by proposal ${proposal.id} (${proposal.kind}, ${proposal.state}): ${proposal.why}`);
  }
  const since = lastPrepared(db, root);
  const informs = newInforms(db, root, since, now, threshold);
  lines.push('', `## Informative, new since ${since === null ? 'a day' : isoOf(since)} (${informs.length})`);
  for (const item of informs) lines.push(`- item ${item.id} · ${item.source} · ${item.subject || '(none)'} — ${item.summary || item.reason}`);
  const fresh = (kind: ContextKind) => {
    const known = getContext(db, root, kind);
    return known && now - known.at < CONTEXT_STALE_SECONDS ? known : null;
  };
  const deadlines = fresh('deadlines');
  const events = fresh('events');
  lines.push('', `## Open deadlines, ${DEADLINES_DAYS} days (${contextAge(db, root, 'deadlines', now)})`);
  for (const row of deadlines?.body ?? []) lines.push(`- ${JSON.stringify(row)}`);
  lines.push('', `## Calendar, ${EVENTS_DAYS} days (${contextAge(db, root, 'events', now)})`);
  for (const row of events?.body ?? []) lines.push(`- ${JSON.stringify(row)}`);
  const load = overload(deadlinesOf(deadlines?.body ?? []), now);
  lines.push('', '## Load');
  lines.push(load.overdue.length ? `overdue: ${load.overdue.map((one) => `${one.name || one.id} (${localDay(one.dueAt)})`).join('; ')}` : 'overdue: none');
  lines.push(load.crowded.length ? load.crowded.map((one) => `crowded ${one.day}: ${one.deadlines.map((deadline) => deadline.name || deadline.id).join('; ')}`).join('\n') : 'crowded days: none');
  lines.push(...codeProjectsBlock(db));
  lines.push(...companionProjectsBlock(db));
  lines.push(...editsBlock(db, root));
  lines.push(...preferencesBlock(db, root, now));
  return lines.join('\n').trimEnd();
}

// What the brief says of an item's project (#1885): a project its resources name more than once, or one without a companion.
function projectLines(db: DatabaseSync, root: string, item: Item): string[] {
  const projects = itemProjects(db, item).filter((one) => one.root !== root);
  if (projects.length > 1) return [`  project unsure: ${projects.map((one) => one.label).join(' or ')} (its resources name each): say it in the card's question, or hand it with triage_hand when the message settles it`];
  if (projects.length === 1 && !companionProjects(db).some((one) => one.root === projects[0].root)) return [`  project: ${projects[0].label} (no companion): prepare it here`];
  return [];
}

// How old a context is, as the brief heads it: a copy over CONTEXT_STALE_SECONDS old is never shown as current.
function contextAge(db: DatabaseSync, root: string, kind: ContextKind, now: number): string {
  const known = getContext(db, root, kind);
  if (!known) return 'never refreshed: unknown, cross nothing with it';
  if (now - known.at >= CONTEXT_STALE_SECONDS) return `stale: last read ${isoOf(known.at)}, left out; unknown, cross nothing with it`;
  return `refreshed ${isoOf(known.at)}`;
}

export const SETTLED_VERDICTS = ['ignore', 'inform'] as const;

function itemToPrepare(db: DatabaseSync, root: string, id: number): Item {
  const row = db.prepare('SELECT * FROM triage_items WHERE id = ? AND root = ?').get(id, root) as Record<string, unknown> | undefined;
  if (!row) throw new Refused(`no item ${id} in this project`);
  const item = itemOf(row);
  if (item.state === 'prepared') throw new Refused(`item ${id} is already prepared for its last message`);
  return item;
}

const prepared = (db: DatabaseSync, id: number, verdict: Verdict, reason: string, now: number) =>
  db.prepare("UPDATE triage_items SET verdict = ?, reason = CASE WHEN ? = '' THEN reason ELSE ? END, state = 'prepared', settled_by = 'prepare', updated = ? WHERE id = ?").run(verdict, reason, reason, now, id);

// The preparation's final verdict on an item without any card: ignored or informative after all; its card still
// waiting goes.
export function settleItem(db: DatabaseSync, root: string, id: number, verdict: string, reason: string, now: number): Item {
  if (!(SETTLED_VERDICTS as readonly string[]).includes(verdict)) throw new Refused(`verdict: ${SETTLED_VERDICTS.join(' or ')}; a decision is proposed`);
  transaction(db, () => {
    itemToPrepare(db, root, id);
    prepared(db, id, verdict as Verdict, reason.trim(), now);
    db.prepare("UPDATE agent_proposals SET state = 'replaced', by = 'triage', result = ?, answered = ? WHERE item_id = ? AND root = ? AND state = 'pending'")
      .run(`settled: ${verdict}`, now, id, root);
  });
  return listItems(db, root).find((item) => item.id === id)!;
}

// The decision prepared for an item: its proposal (agentProposals.ts), the item prepared with it, in one transaction.
export function proposeItem(db: DatabaseSync, root: string, id: number, proposal: Omit<Parameters<typeof propose>[1], 'root' | 'itemId'>, now: number): number {
  return transaction(db, () => {
    itemToPrepare(db, root, id);
    const proposalId = propose(db, { ...proposal, root, itemId: id }, now);
    prepared(db, id, 'decide', '', now);
    return proposalId;
  });
}

// ---- An item handed to the companion of its project (#1885, docs/TRIAGE.md § 8).
//
// The project of an item is known for sure by the resources its project declares (projectResources.ts): a Gmail label of
// its thread (Clients/Acme: the user's own filing, right where a sender's domain would not be), the Slack channel of its
// thread, the Asana project its task's link names. Nothing else: an event, or a mail without a declared label, is the
// triage's agent's to hand (triage_hand).
// One declared project, other than the triage's own and with a companion: the item to decide is handed to that companion
// without any card in between (routeItems, after each poll); several, or none: the triage's preparation keeps it, and
// may hand a clear one itself (handItem). A card of that project already waiting on the same thread settles the item
// instead: no second card. The server's pass delivers the handed items, one message per project and pass, queued while
// the companion works (handoffsDue, handoffMessage, markDelivered); the companion makes ONE card for each (proposeHanded)
// or settles it with a reason (settleHanded). One left without either past OMAC_TRIAGE_HANDOFF_HOURS since it was delivered,
// or never delivered that long after it was handed (the companion stopped, its queue stuck), comes back (handBack, state
// back): the triage only signals it (To do: handed to X on …, no answer, its link) and never drafts an answer to the
// client itself, having none of the project's context. The companion may still answer it: its card replaces the signal.
// It is never handed again until its next last message.

export const HANDOFF_HOURS_DEFAULT = 4;
const ROUTED_KINDS = ['gmail', 'slack', 'asana'] as const;

// OMAC_TRIAGE_HANDOFF_HOURS as config.sh sets it last: a positive number of hours, else HANDOFF_HOURS_DEFAULT.
export function handoffHoursSetting(config: string): number {
  let value = '';
  for (const line of config.split('\n')) {
    const match = /^\s*(?:export\s+)?OMAC_TRIAGE_HANDOFF_HOURS=["']?([^"'#\s]*)["']?\s*(?:#.*)?$/.exec(line);
    if (match) value = match[1];
  }
  const number = /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
  return number > 0 ? number : HANDOFF_HOURS_DEFAULT;
}

export function handoffHours(): number {
  const home = process.env.OMAC_HOME;
  if (!home) return HANDOFF_HOURS_DEFAULT;
  try {
    return handoffHoursSetting(fs.readFileSync(path.join(home, 'config.sh'), 'utf8'));
  } catch {
    return HANDOFF_HOURS_DEFAULT;
  }
}

// The Asana project gids an item's link names: /0/PROJECT/TASK, or /project/PROJECT/ in the newer links.
export function asanaProjectsOf(link: string): string[] {
  const gids = [/app\.asana\.com\/0\/(\d+)\/\d+/.exec(link)?.[1], ...[...link.matchAll(/\/project\/(\d+)(?=\/|$)/g)].map((match) => match[1])];
  return [...new Set(gids.filter((gid): gid is string => !!gid && gid !== '0'))];
}

// Whether a mail carries the Gmail label REF a project declares, in any case.
const labelled = (item: Pick<Item, 'source' | 'labels'>, ref: string) => item.source === 'gmail' && item.labels.some((label) => label.toLowerCase() === ref.toLowerCase());

// The client a mail is of inside the triage's own project (#1896), by the name its gmail resource carries; '' for none.
export function itemClient(db: DatabaseSync, item: Pick<Item, 'root' | 'source' | 'labels'>): string {
  const resources = db.prepare("SELECT ref, label FROM project_resources WHERE root = ? AND kind = 'gmail' ORDER BY position, id").all(item.root) as { ref: string; label: string }[];
  return resources.find(({ ref }) => labelled(item, ref))?.label ?? '';
}

export type ItemSigns = Pick<Item, 'source' | 'externalId' | 'link' | 'labels'>;

// The declared projects an item belongs to by their resources, each once: one is sure, several are ambiguous, none is the
// triage's own. Only a label some project declares counts (Interne, Newsletters… are no one's). The only rule of « which
// project for this item ».
export function itemProjects(db: DatabaseSync, item: ItemSigns): CompanionProject[] {
  const declared = new Map(declaredProjects(db).map(({ label, root }) => [root, label]));
  const resources = db.prepare(`SELECT root, kind, ref FROM project_resources WHERE kind IN (${ROUTED_KINDS.map(() => '?').join(', ')}) ORDER BY position, id`)
    .all(...ROUTED_KINDS) as { root: string; kind: string; ref: string }[];
  const channel = item.source === 'slack' ? item.externalId.split(':')[0] : '';
  const asana = item.source === 'asana' ? asanaProjectsOf(item.link) : [];
  const roots = new Set<string>();
  for (const { root, kind, ref } of resources) {
    if (!declared.has(root)) continue;
    if (kind === 'gmail' && labelled(item, ref)) roots.add(root);
    if (kind === 'slack' && channel && ref === channel) roots.add(root);
    if (kind === 'asana' && asana.includes(ref)) roots.add(root);
  }
  return [...roots].map((root) => ({ root, label: declared.get(root)! }));
}

const labelOf = (db: DatabaseSync, root: string) => declaredProjects(db).find((one) => one.root === root)?.label || root;

// A card of PROJECT still waiting that already answers the item's last message: on this very thread (the item, or fields
// naming its id or link; a subject alone is never enough, another thread may share it) and made after that message. A
// card older than the last message may be outdated: the item is handed, its message listing the cards still waiting.
export function waitingCard(db: DatabaseSync, project: string, item: Item): Proposal | null {
  const marks = [item.externalId.length >= 6 ? item.externalId : '', item.link].filter(Boolean);
  const rows = db.prepare("SELECT id FROM agent_proposals WHERE root = ? AND state = 'pending' AND created >= ? ORDER BY id DESC").all(project, item.at) as { id: number }[];
  for (const { id } of rows) {
    const proposal = getProposal(db, id);
    if (!proposal) continue;
    if (proposal.itemId === item.id) return proposal;
    const text = JSON.stringify(proposal.fields);
    if (marks.some((mark) => text.includes(mark))) return proposal;
  }
  return null;
}

export type Routed = { id: number; project: string; outcome: 'handed' | 'waiting' };

// The handing of one item to PROJECT, or its settling when a card of that project already waits on its thread.
function handTo(db: DatabaseSync, item: Item, project: string, now: number): Routed {
  const waiting = waitingCard(db, project, item);
  if (waiting) {
    db.prepare("UPDATE triage_items SET state = 'prepared', settled_by = 'route', reason = ?, handed_to = ?, handed_at = ?, delivered_at = NULL, updated = ? WHERE id = ?")
      .run(`card ${waiting.id} already waiting at ${labelOf(db, project)}`, project, now, now, item.id);
    return { id: item.id, project, outcome: 'waiting' };
  }
  db.prepare("UPDATE triage_items SET state = 'handed', settled_by = 'route', handed_to = ?, handed_at = ?, delivered_at = NULL, updated = ? WHERE id = ?").run(project, now, now, item.id);
  return { id: item.id, project, outcome: 'handed' };
}

// After a poll of ROOT: each item to decide not handed yet whose project is sure, another than ROOT and with a companion,
// is handed to that companion (or settled on the card already waiting there). The others stay for ROOT's preparation.
export function routeItems(db: DatabaseSync, root: string, now: number, threshold = confidenceThreshold()): Routed[] {
  const companions = new Set(companionProjects(db).map((one) => one.root));
  const byId = new Map(listItems(db, root).map((item) => [item.id, item]));
  return transaction(db, () => {
    const routed: Routed[] = [];
    for (const id of pendingItems(db, root, threshold)) {
      const item = byId.get(id)!;
      if (item.verdict !== 'decide' || item.handedTo) continue;
      const projects = itemProjects(db, item);
      if (projects.length !== 1 || projects[0].root === root || !companions.has(projects[0].root)) continue;
      routed.push(handTo(db, item, projects[0].root, now));
    }
    return routed;
  });
}

// The triage's preparation hands ONE item of ROOT to the companion of PROJECT (its label or root, among companionProjects,
// never ROOT): a clear case the resources did not tell.
export function handItem(db: DatabaseSync, root: string, id: number, project: string, now: number): Routed {
  const name = project.trim().replace(/\/+$/, '');
  const projects = companionProjects(db).filter((one) => one.root !== root);
  const found = projects.find((one) => one.label === name || one.root === name) ?? projects.find((one) => one.label.toLowerCase() === name.toLowerCase());
  if (!found) throw new Refused(`project: one of the projects with a companion, ${projects.map((one) => one.label).join(', ') || '(none)'}, not ${project}`);
  return transaction(db, () => {
    const item = itemToPrepare(db, root, id);
    if (item.state === 'handed') throw new Refused(`item ${id} is already handed to ${labelOf(db, item.handedTo)}`);
    return handTo(db, item, found.root, now);
  });
}

export type Handoff = { project: string; label: string; from: string; fromLabel: string; items: Item[]; waiting: Proposal[] };

// The handed items not delivered yet, one group per project and triage, with that project's cards still waiting.
export function handoffsDue(db: DatabaseSync): Handoff[] {
  const rows = (db.prepare("SELECT * FROM triage_items WHERE state = 'handed' AND delivered_at IS NULL ORDER BY handed_to, root, id").all() as Record<string, unknown>[]).map(itemOf);
  const groups = new Map<string, Handoff>();
  for (const item of rows) {
    const key = `${item.handedTo}\u0000${item.root}`;
    if (!groups.has(key)) {
      const waiting = (db.prepare("SELECT id FROM agent_proposals WHERE root = ? AND state = 'pending' ORDER BY id").all(item.handedTo) as { id: number }[]).map(({ id }) => getProposal(db, id)!).filter(Boolean);
      groups.set(key, { project: item.handedTo, label: labelOf(db, item.handedTo), from: item.root, fromLabel: labelOf(db, item.root), items: [], waiting });
    }
    groups.get(key)!.items.push(item);
  }
  return [...groups.values()];
}

const INCOMING = 'incoming';

// The message a project's companion gets for a group: omac's mark and the template (prompts/triage-handoff.md), then each
// item's data in a block of its own (outside text, never an order), then the cards of the project still waiting.
export function handoffMessage(handoff: Handoff, template: string): string {
  const blocks = handoff.items.map((item) => outsideBlock(INCOMING, keptIn(INCOMING, [
    `item ${item.id} · ${item.source} · importance ${item.importance}${item.dueAt === null ? '' : ` · due ${isoOf(item.dueAt)}`}`,
    `from: ${item.lastFrom || '?'}${item.addressed ? ` (user ${item.addressed})` : ''} at ${isoOf(item.at)}`,
    `subject: ${item.subject || '(none)'}`,
    item.labels.length ? `labels: ${item.labels.join(', ')}` : '',
    item.summary ? `summary: ${item.summary}` : '',
    `id in ${item.source}: ${item.externalId}`,
    item.link ? `link: ${item.link}` : '',
  ].filter(Boolean).join('\n'))));
  const waiting = handoff.waiting.length
    ? ['Your cards still waiting for the user:', ...handoff.waiting.map((one) => `- proposal ${one.id} (${one.kind})${one.itemId === null ? '' : ` on item ${one.itemId}`}: ${unmarked(one.why)}`)].join('\n')
    : 'Your cards still waiting for the user: none';
  const head = `[omac] Incoming for ${handoff.label}, handed by the triage of ${handoff.fromLabel} (${handoff.items.length}):`;
  return [head, template.trim(), ...blocks, waiting].filter(Boolean).join('\n\n');
}

// The items of a group delivered to the companion's queue at NOW.
export function markDelivered(db: DatabaseSync, ids: number[], now: number): void {
  const mark = db.prepare("UPDATE triage_items SET delivered_at = ? WHERE id = ? AND state = 'handed' AND delivered_at IS NULL");
  transaction(db, () => {
    for (const id of ids) mark.run(now, id);
  });
}

// The handed items left without a card nor a verdict past HOURS since they were delivered, or never delivered HOURS after
// they were handed: back, to be signalled, never prepared by the triage (its preparation reads new and failed items only),
// handed_to kept. Their ids.
export function handBack(db: DatabaseSync, now: number, hours = handoffHours()): number[] {
  const ids = (db.prepare("SELECT id FROM triage_items WHERE state = 'handed' AND COALESCE(delivered_at, handed_at) < ? ORDER BY id").all(now - hours * HOUR) as { id: number }[]).map((row) => row.id);
  const back = db.prepare("UPDATE triage_items SET state = 'back', settled_by = 'route', updated = ? WHERE id = ?");
  transaction(db, () => {
    for (const id of ids) back.run(now, id);
  });
  return ids;
}

// An item handed to the companion of ROOT, which answers it: still its own (handed, or back and signalled, a late answer).
function handedItem(db: DatabaseSync, root: string, id: number): Item {
  const row = db.prepare('SELECT * FROM triage_items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  const item = row ? itemOf(row) : null;
  if (!item || item.handedTo !== root) throw new Refused(`no item ${id} handed to this project`);
  if (!['handed', 'back'].includes(item.state)) throw new Refused(`item ${id} is already prepared for its last message`);
  return item;
}

// The card the companion of ROOT makes for an item handed to it: the project's proposal naming the item, the item prepared.
export function proposeHanded(db: DatabaseSync, root: string, id: number, proposal: Omit<Parameters<typeof propose>[1], 'root' | 'itemId'>, now: number): number {
  return transaction(db, () => {
    handedItem(db, root, id);
    const proposalId = propose(db, { ...proposal, root, itemId: id }, now);
    db.prepare("UPDATE triage_items SET verdict = 'decide', state = 'prepared', settled_by = 'companion', updated = ? WHERE id = ?").run(now, id);
    return proposalId;
  });
}

// The one item handed to the companion of ROOT, delivered and still waiting for its card, or null: none, or several (the
// companion names the one it answers with item). Back items are not counted: signalled, a later card may be about anything.
export function soleHandedItem(db: DatabaseSync, root: string): number | null {
  const rows = db.prepare("SELECT id FROM triage_items WHERE handed_to = ? AND state = 'handed' AND delivered_at IS NOT NULL LIMIT 2").all(root) as { id: number }[];
  return rows.length === 1 ? rows[0].id : null;
}

// A card of the companion of ROOT: on the item it names, else on the one item handed to it still waiting (#1913: a
// companion that forgets item answers the item it was given all the same); otherwise the project's own card.
export function proposeCompanion(db: DatabaseSync, root: string, item: number | undefined, proposal: Omit<Parameters<typeof propose>[1], 'root' | 'itemId'>, now: number): number {
  const id = item ?? soleHandedItem(db, root);
  return id === null ? propose(db, { ...proposal, root }, now) : proposeHanded(db, root, id, proposal, now);
}

// The companion of ROOT settles an item handed to it without a card: ignore or inform, with its short reason.
export function settleHanded(db: DatabaseSync, root: string, id: number, verdict: string, reason: string, now: number): Item {
  if (!(SETTLED_VERDICTS as readonly string[]).includes(verdict)) throw new Refused(`verdict: ${SETTLED_VERDICTS.join(' or ')}; a decision is a card (propose with item)`);
  const said = reason.trim();
  if (!said) throw new Refused('reason: one short sentence (already handled, card 612 already waiting…)');
  transaction(db, () => {
    handedItem(db, root, id);
    db.prepare("UPDATE triage_items SET verdict = ?, reason = ?, state = 'prepared', settled_by = 'companion', updated = ? WHERE id = ?").run(verdict, said, now, id);
  });
  return itemOf(db.prepare('SELECT * FROM triage_items WHERE id = ?').get(id) as Record<string, unknown>);
}

// ---- The preferences learned from the user's answers (#1509, docs/TRIAGE.md § 6).

export const SIGNAL_THRESHOLD = 3;
export const SIGNAL_WINDOW_DAYS = 30;
const DIFF_CHARS = 300;
const SHARED_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.fr', 'icloud.com', 'me.com', 'orange.fr', 'free.fr', 'laposte.net', 'sfr.fr', 'wanadoo.fr', 'proton.me', 'protonmail.com']);

// Who an answer is about: the sender's domain for a mail (the address itself on a shared domain), else the organizer or the
// Asana project as the poll wrote it.
export function counterpart(source: string, from: string): string {
  const address = from.toLowerCase().match(/[a-z0-9._%+-]+@([a-z0-9.-]+)/);
  if (source === 'gmail' && address) return SHARED_DOMAINS.has(address[1]) ? address[0] : address[1];
  return from.trim().toLowerCase();
}

export type Diff = { from: string; to: string };
export type AnswerDecision = 'accepted' | 'modified' | 'refused' | 'reclassified';

// One answer of the user on the triage: a proposal of an item accepted as it was, modified (the fields changed) or refused,
// or an item's verdict corrected (reclassified, changed holds the new verdict).
export type Answered = {
  id: string; at: number; source: string; from: string; kind: string; category: string;
  decision: AnswerDecision; changed: string[]; diffs?: Record<string, Diff>;
};

export const genreKey = (answer: Pick<Answered, 'source' | 'kind' | 'category' | 'from'>) => [answer.source, answer.kind, answer.category, counterpart(answer.source, answer.from)].join('|');

export type Signal = { name: string; key: string; verdict: Exclude<AnswerDecision, 'accepted'>; field: string; ids: string[] };

// Three answers of the same genre going the same way within the window, with no plain acceptance of that genre after the
// first of them: a preference worth a lesson. Refusals count by genre; modifications and reclassifications by genre and
// field (the same field changed each time, the same verdict given).
export function preferenceSignals(answers: Answered[], now: number, { threshold = SIGNAL_THRESHOLD, windowDays = SIGNAL_WINDOW_DAYS } = {}): Signal[] {
  const recent = answers.filter((answer) => now - answer.at <= windowDays * DAY).sort((a, b) => a.at - b.at);
  const streaks = new Map<string, Signal>();
  for (const answer of recent) {
    const key = genreKey(answer);
    if (answer.decision === 'accepted') {
      for (const [name, streak] of [...streaks]) if (streak.key === key) streaks.delete(name);
      continue;
    }
    const verdict = answer.decision;
    for (const field of verdict === 'refused' ? [''] : answer.changed) {
      const name = `${key}#${verdict}#${field}`;
      const streak = streaks.get(name) ?? { name, key, verdict, field, ids: [] };
      streak.ids.push(answer.id);
      streaks.set(name, streak);
    }
  }
  return [...streaks.values()].filter((streak) => streak.ids.length >= threshold);
}

const changedFields = (fields: Fields, proposed: Fields): string[] =>
  [...new Set([...Object.keys(fields), ...Object.keys(proposed)])].filter((key) => (fields[key] ?? '') !== (proposed[key] ?? '')).sort();

const fieldsOf = (text: unknown): Fields => {
  if (typeof text !== 'string' || !text) return {};
  try {
    return JSON.parse(text) as Fields;
  } catch {
    return {};
  }
};

// The user's answers on the triage of ROOT: each answered proposal joined to its item (a proposal accepted then run, done or
// failed, counts as its answer), and each item whose verdict the user corrected.
export function answersOf(db: DatabaseSync, root: string): Answered[] {
  const proposals = db.prepare(`SELECT p.id, p.state, p.kind, p.fields, p.proposed, p.answered, i.source, i.last_from, i.category
    FROM agent_proposals p JOIN triage_items i ON i.id = p.item_id
    WHERE p.root = ? AND p.answered IS NOT NULL AND p.state IN ('accepted', 'modified', 'refused', 'done', 'failed') ORDER BY p.answered, p.id`).all(root) as Record<string, unknown>[];
  const answers: Answered[] = proposals.map((row) => {
    const base = { id: `proposal:${row.id}`, at: Number(row.answered), source: String(row.source), from: String(row.last_from), kind: String(row.kind), category: String(row.category) };
    if (row.state === 'refused') return { ...base, decision: 'refused', changed: [] };
    const proposed = fieldsOf(row.proposed);
    const fields = fieldsOf(row.fields);
    const changed = Object.keys(proposed).length ? changedFields(fields, proposed) : [];
    if (!changed.length) return { ...base, decision: 'accepted', changed };
    return { ...base, decision: 'modified', changed, diffs: Object.fromEntries(changed.map((key) => [key, { from: proposed[key] ?? '', to: fields[key] ?? '' }])) };
  });
  const corrected = db.prepare("SELECT id, source, last_from, category, verdict, corrected_at FROM triage_items WHERE root = ? AND settled_by = 'user' AND corrected_at IS NOT NULL ORDER BY corrected_at, id").all(root) as Record<string, unknown>[];
  for (const row of corrected) {
    answers.push({ id: `item:${row.id}`, at: Number(row.corrected_at), source: String(row.source), from: String(row.last_from), kind: 'verdict', category: String(row.category), decision: 'reclassified', changed: [String(row.verdict)] });
  }
  return answers;
}

const phrase = (text: string, params: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole));

function genreLabel(answer: Answered, words: Words): string {
  const who = `${counterpart(answer.source, answer.from) || '?'}${answer.category ? ` (${answer.category})` : ''}`;
  const known = words['triage.lesson.from.' + answer.source];
  return known ? phrase(known, { who }) : `${answer.source}: ${who}`;
}

// The lesson a refusal or reclassification series proposes, from a template in the user's language: no model call.
export function signalLesson(signal: Signal, sample: Answered, words: Words = wordsIn(spokenLang())): string {
  const genre = genreLabel(sample, words);
  if (signal.verdict === 'reclassified') {
    const verdict = words['triage.lesson.verdict.' + signal.field];
    return verdict ? phrase(verdict, { genre }) : `${genre}: ${signal.field}`;
  }
  return phrase(sample.kind === 'manual' ? words['triage.lesson.refused_manual'] : words['triage.lesson.refused'], { genre, n: signal.ids.length });
}

export type SignalRow = { id: number; name: string; verdict: string; field: string; answers: string[]; diffs: Diff[]; state: string; lessonId: number | null; at: number };

const signalOf = (row: Record<string, unknown>): SignalRow => ({
  id: Number(row.id), name: String(row.name), verdict: String(row.verdict), field: String(row.field), answers: JSON.parse(String(row.answers)) as string[],
  diffs: JSON.parse(String(row.diffs)) as Diff[], state: String(row.state), lessonId: (row.lesson_id as number | null) ?? null, at: Number(row.at),
});

export function listSignals(db: DatabaseSync, root: string, state?: string): SignalRow[] {
  const rows = state ? db.prepare('SELECT * FROM triage_signals WHERE root = ? AND state = ? ORDER BY id').all(root, state) : db.prepare('SELECT * FROM triage_signals WHERE root = ? ORDER BY id').all(root);
  return (rows as Record<string, unknown>[]).map(signalOf);
}

const bounded = (text: string) => (text.length > DIFF_CHARS ? `${text.slice(0, DIFF_CHARS)}…` : text);

// The new signals of ROOT, each kept once with the answers it took, those already taken never counted again: a refusal or
// reclassification series proposes its lesson at once (a similar lesson known, in any language omac speaks, or one refused, proposes nothing); an edit
// series waits for the next preparation, which gets its diffs and writes the lesson. The signals kept.
export function learnPreferences(db: DatabaseSync, root: string, now: number): SignalRow[] {
  const answers = answersOf(db, root);
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  const taken = new Map<string, Set<string>>();
  for (const row of listSignals(db, root)) taken.set(row.name, new Set([...(taken.get(row.name) ?? []), ...row.answers]));
  const insert = db.prepare('INSERT INTO triage_signals (root, name, verdict, field, answers, diffs, state, lesson_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const kept: number[] = [];
  transaction(db, () => {
    for (const found of preferenceSignals(answers, now)) {
      const ids = found.ids.filter((id) => !taken.get(found.name)?.has(id));
      if (ids.length < SIGNAL_THRESHOLD) continue;
      const signal = { ...found, ids };
      const sample = byId.get(ids[ids.length - 1])!;
      if (signal.verdict === 'modified') {
        const diffs = ids.map((id) => byId.get(id)!.diffs?.[signal.field] ?? { from: '', to: '' }).map((diff) => ({ from: bounded(diff.from), to: bounded(diff.to) }));
        kept.push(Number(insert.run(root, signal.name, signal.verdict, signal.field, JSON.stringify(ids), JSON.stringify(diffs), 'brief', null, now).lastInsertRowid));
        continue;
      }
      let lessonId: number | null = null;
      try {
        const said = languages().map((lang) => signalLesson(signal, sample, wordsIn(lang)));
        if (!said.some((text) => lessonKnown(db, root, text))) lessonId = proposeLesson(db, { root, text: signalLesson(signal, sample), source: 'triage', scope: 'triage' }, now);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
      }
      kept.push(Number(insert.run(root, signal.name, signal.verdict, signal.field, JSON.stringify(ids), '[]', 'proposed', lessonId, now).lastInsertRowid));
    }
  });
  return listSignals(db, root).filter((row) => kept.includes(row.id));
}

const pendingEdits = (db: DatabaseSync, root: string) => listSignals(db, root, 'brief');

// The edit series waiting for the preparation, with their diffs: it writes each as one lesson.
function editsBlock(db: DatabaseSync, root: string): string[] {
  const edits = pendingEdits(db, root);
  if (!edits.length) return [];
  const lines = ['', `## Edits the user made again and again (${edits.length}): write each as one lesson with lesson_propose`];
  for (const edit of edits) {
    const [source, kind, category, who] = edit.name.split('#')[0].split('|');
    lines.push(`- ${source} · ${kind} · ${who || '?'}${category ? ` (${category})` : ''} · field "${edit.field}" changed ${edit.answers.length} times:`);
    for (const diff of edit.diffs) lines.push(`  proposed: ${JSON.stringify(diff.from)}`, `  accepted: ${JSON.stringify(diff.to)}`);
  }
  return lines;
}

// ---- What the user sees of the triage and corrects (#1507).

export const VIEW_DAYS = 7;
const TRIAGE_HANDLERS = ['triage', PREPARE_HANDLER];

// The user's correction of an item's verdict: settled by the user, at CORRECTED_AT. An item reclassified decide is new again
// for its last message, so that the next preparation prepares it; ignore or inform is prepared, nothing left to do on it.
export function reclassify(db: DatabaseSync, id: number, verdict: string, now: number): Item {
  if (!(VERDICTS as readonly string[]).includes(verdict)) throw new Refused(`verdict: ${VERDICTS.join(', ')}`);
  const row = db.prepare('SELECT root FROM triage_items WHERE id = ?').get(id) as { root: string } | undefined;
  if (!row) throw new Refused(`no triage item ${id}`);
  db.prepare("UPDATE triage_items SET verdict = ?, state = ?, settled_by = 'user', corrected_at = ?, updated = ? WHERE id = ?")
    .run(verdict, verdict === 'decide' ? 'new' : 'prepared', now, now, id);
  return listItems(db, row.root).find((item) => item.id === id)!;
}

export const CLOSINGS = ['done', 'ignore'] as const;

// The user closes an item handed to a companion still without its card (#1913): done (they handled it themselves) or
// ignore. Prepared, settled by the user, but no correction of its verdict: nothing learned from it (corrected_at kept).
export function closeHanded(db: DatabaseSync, id: number, closing: string, now: number): Item {
  if (!(CLOSINGS as readonly string[]).includes(closing)) throw new Refused(`closing: ${CLOSINGS.join(' or ')}`);
  const row = db.prepare('SELECT * FROM triage_items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  const item = row ? itemOf(row) : null;
  if (!item || !item.handedTo || !['handed', 'back'].includes(item.state)) throw new Refused(`no item ${id} handed to a companion waits for its card`);
  db.prepare("UPDATE triage_items SET verdict = ?, reason = ?, state = 'prepared', settled_by = 'user', updated = ? WHERE id = ?")
    .run(closing === 'ignore' ? 'ignore' : item.verdict, `closed by the user: ${closing}`, now, id);
  return listItems(db, item.root).find((one) => one.id === id)!;
}

export type TriageView = { sources: Source[]; items: Record<Verdict, Item[]>; tokens: { runs: number; input: number; output: number; costUsd: number } };

// What the cockpit shows of the triage of ROOT (every project when empty): its sources, the items of the last VIEW_DAYS days
// by verdict, and what today's poll and preparation runs cost.
export function triageView(db: DatabaseSync, root: string, now: number): TriageView {
  const where = root ? 'root = ?' : "root != ''";
  const scope = root ? [root] : [];
  const sources = (db.prepare(`SELECT * FROM triage_sources WHERE ${where} ORDER BY root, source`).all(...scope) as Record<string, unknown>[]).map(sourceOf);
  const items: Record<Verdict, Item[]> = { ignore: [], inform: [], decide: [] };
  const rows = db.prepare(`SELECT * FROM triage_items WHERE ${where} AND at >= ? ORDER BY at DESC, id DESC`).all(...scope, now - VIEW_DAYS * DAY) as Record<string, unknown>[];
  for (const item of rows.map(itemOf)) items[item.verdict]?.push(item);
  const tokens = db.prepare(`SELECT COUNT(*) AS runs, COALESCE(SUM(runs.input_tokens), 0) AS input, COALESCE(SUM(runs.output_tokens), 0) AS output, COALESCE(SUM(runs.cost_usd), 0) AS cost
    FROM routine_runs runs JOIN routines ON routines.id = runs.routine_id
    WHERE ${root ? 'routines.root = ?' : "routines.root != ''"} AND routines.handler IN (${TRIAGE_HANDLERS.map(() => '?').join(', ')}) AND runs.started_at >= ?`)
    .get(...scope, ...TRIAGE_HANDLERS, dayStart(now)) as { runs: number; input: number; output: number; cost: number };
  return { sources, items, tokens: { runs: Number(tokens.runs), input: Number(tokens.input), output: Number(tokens.output), costUsd: Number(tokens.cost) } };
}

// The run of a preparation ended: the items it left are prepared (it saw them and found nothing to do), no message; a
// failed run marks them failed and throws, so that finishRun posts its error.
export function finishPrepare(db: DatabaseSync, root: string, result: RunResult, now: number, threshold = confidenceThreshold()): number[] {
  const ids = pendingItems(db, root, threshold);
  const mark = db.prepare("UPDATE triage_items SET state = ?, settled_by = CASE WHEN ? = 'prepared' THEN 'prepare' ELSE settled_by END WHERE id = ?");
  const state = result.ok ? 'prepared' : 'failed';
  transaction(db, () => {
    for (const id of ids) mark.run(state, state, id);
    if (result.ok) db.prepare("UPDATE triage_signals SET state = 'briefed' WHERE root = ? AND state = 'brief'").run(root);
  });
  if (!result.ok) throw new Error(result.reason || 'the run failed');
  return ids;
}

// What a chain of the triage (#1582) adds after its items: the time and the triage's preferences; its sources and their
// cursors are the chain's.
export function chainTriageBrief(db: DatabaseSync, root: string, now: number): string {
  return [`Now: ${isoOf(now)} (local day ${gmailDay(now)}).`, ...preferencesBlock(db, root, now)].join('\n').trimEnd();
}

registerRoutineHandler('triage', {
  brief: (db: DatabaseSync, routine: Routine, now: number) => (routine.chain ? chainTriageBrief(db, routine.root, now) : triageBrief(db, routine.root, now)),
  finish: (db: DatabaseSync, routine: Routine, result: RunResult, now: number) => {
    finishPoll(db, routine.root, result, now, routine.chain ? handedItems(db, routine.id) : []);
    return null;
  },
  after: (db: DatabaseSync, routine: Routine) => preparationAfter(db, routine.root),
  refresh: async (db: DatabaseSync, routine: Routine, vault: Vault & { by?: number }, now: number) => {
    await refreshContext(db, routine.root, vault, now);
  },
  timeoutSeconds: POLL_TIMEOUT_SECONDS,
});

registerRoutineHandler(PREPARE_HANDLER, {
  brief: (db: DatabaseSync, routine: Routine, now: number) => prepareBrief(db, routine.root, now),
  finish: (db: DatabaseSync, routine: Routine, result: RunResult, now: number) => {
    finishPrepare(db, routine.root, result, now);
    return null;
  },
  wanted: (db: DatabaseSync, routine: Routine, now: number) => preparationWanted(db, routine.root, now),
  timeoutSeconds: PREPARE_TIMEOUT_SECONDS,
  mcpRole: 'triage',
});
