// omac — the user's home (#1866, docs/ARCHITECTURE.md « L'Accueil »): the first page, about the user's day rather than the
// fleet. The Core decides here, once, the part of the day (dayMode: Bonjour and the day under way before EVENING_HOUR in the
// user's time zone, Bonsoir and tomorrow from then until midnight) and groups what the page shows: the day's mails as the
// triage sorted them (groupMails), the calendar's day (agendaOf) and the Asana tasks by due date (groupAsana: the page draws
// « My tasks » since #2109, this field stays for whoever reads the route). The calendar is read live with the vault's
// credential (sourceCards.ts readDayEvents, GET only), kept CACHE_SECONDS; Asana's tasks are those « My tasks » reads
// (asanaTasks.ts). A service without a credential is `absent`, one that fails says its error and its cause (readCause),
// which the page puts in the user's words.
// What is to handle and the agents at work come from the cockpit's own stores.
//
// Writes nothing.

import type { DatabaseSync } from 'node:sqlite';
import { resourcesOf } from '@omac/base/projectResources.ts';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { CredentialUnavailable, credential, type Vault } from '@omac/conversation/credentials.ts';
import { ASANA_TASKS } from '@omac/conversation/asanaTasks.ts';
import { readDayEvents, type DayEvent, type DueTask } from '@omac/conversation/sourceCards.ts';
import { ConnectorError } from '@omac/conversation/connectorCards.ts';
import { TOLD_AFTER_SECONDS, connectorOf, projectSources, readCause, type ConnectorRow, type ReadCause } from '@omac/conversation/sources.ts';
import { triageView, type Item } from '@omac/conversation/triage.ts';

export const EVENING_HOUR = 17;
export const CACHE_SECONDS = 300;
const ERROR_CACHE_SECONDS = 60;
const MAILS_SHOWN = 20;

export type DayPart = 'morning' | 'evening';
export type DayMode = {
  part: DayPart; timeZone: string; hour: number; minute: number;
  today: string; tomorrow: string; focus: string; weekEnd: string;
  todayStart: number; tomorrowStart: number; dayAfterStart: number;
};

const validZone = (timeZone: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
};

function localParts(at: number, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(at * 1000)).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

// The local day of AT in TIME_ZONE, YYYY-MM-DD.
export const localDay = (at: number, timeZone: string) => localParts(at, timeZone).day;

const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

// The instant DAY begins in TIME_ZONE (its local midnight), by the zone's offset around it (twice, for a change of time).
function dayStart(day: string, timeZone: string): number {
  const midnight = Date.parse(`${day}T00:00:00Z`) / 1000;
  let guess = midnight;
  for (let pass = 0; pass < 2; pass++) {
    const local = localParts(guess, timeZone);
    const shown = Date.parse(`${local.day}T00:00:00Z`) / 1000 + local.hour * 3600 + local.minute * 60 + local.second;
    guess -= shown - midnight;
  }
  return guess;
}

// The part of the day at NOW in TIME_ZONE (the browser's; UTC when it is not a zone) and the days the home looks at.
export function dayMode(now: number, timeZone: string): DayMode {
  const zone = validZone(timeZone);
  const { day: today, hour, minute } = localParts(now, zone);
  const part: DayPart = hour < EVENING_HOUR ? 'morning' : 'evening';
  const tomorrow = shiftDay(today, 1);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return {
    part, timeZone: zone, hour, minute, today, tomorrow, focus: part === 'morning' ? today : tomorrow, weekEnd: shiftDay(today, (7 - weekday) % 7),
    todayStart: dayStart(today, zone), tomorrowStart: dayStart(tomorrow, zone), dayAfterStart: dayStart(shiftDay(today, 2), zone),
  };
}

// ---- Mails

export type MailRow = { id: number; root: string; from: string; subject: string; summary: string; at: number; verdict: Item['verdict']; link: string };
export type Mails = { toHandle: MailRow[]; info: MailRow[]; ignored: number; total: number };

// A sender as the home shows it: its display name, else its address before @.
export function senderName(from: string): string {
  const named = from.match(/^\s*"?([^"<]*?)"?\s*<[^>]*>\s*$/);
  if (named?.[1]) return named[1].trim();
  const address = (from.match(/<([^>]*)>/)?.[1] ?? from).trim();
  return address.split('@')[0];
}

const mailRow = (item: Item): MailRow => ({ id: item.id, root: item.root, from: senderName(item.lastFrom), subject: item.subject, summary: item.summary, at: item.at, verdict: item.verdict, link: item.link });

// The day's mails (received since local midnight, evening included) by the triage's verdict, the latest first.
export function groupMails(items: Item[], mode: DayMode): Mails {
  const today = items.filter((item) => item.source === 'gmail' && item.at >= mode.todayStart).sort((a, b) => b.at - a.at);
  const of = (verdict: Item['verdict']) => today.filter((item) => item.verdict === verdict);
  return { toHandle: of('decide').map(mailRow), info: of('inform').slice(0, MAILS_SHOWN).map(mailRow), ignored: of('ignore').length, total: today.length };
}

// ---- Agenda

export type AgendaEvent = DayEvent & { project: string; past: boolean; lane: 0 | 1 };
export type Agenda = { day: string; events: AgendaEvent[]; next: AgendaEvent | null; tonight: AgendaEvent[]; tomorrow: { first: AgendaEvent | null; count: number } | null; remaining: number; total: number };
export type ProjectNames = { label: string; names: string[] };

// The project whose label or client a text names (the longest name first), '' for none.
export function projectMatcher(projects: ProjectNames[]): (text: string) => string {
  const names = projects.flatMap((project) => project.names.filter((name) => name.trim().length >= 3).map((name) => ({ label: project.label, name: name.trim().toLowerCase() })))
    .sort((a, b) => b.name.length - a.name.length);
  return (text) => names.find((one) => text.toLowerCase().includes(one.name))?.label ?? '';
}

const eventDay = (event: DayEvent, mode: DayMode) => (event.allDay ? event.day : localDay(event.start, mode.timeZone));

// The day the home looks at (today in the morning, tomorrow in the evening), what is past and the next one; in the morning
// tomorrow in one line, in the evening what is left tonight first.
export function agendaOf(events: DayEvent[], mode: DayMode, now: number, projectOf: (text: string) => string): Agenda {
  const shaped = (list: DayEvent[]) => {
    let firstLaneUntil = -Infinity;
    return list.map((event): AgendaEvent => {
      const lane: 0 | 1 = !event.allDay && event.start < firstLaneUntil ? 1 : 0;
      if (!event.allDay && lane === 0) firstLaneUntil = event.end;
      return { ...event, project: projectOf(event.title), past: !event.allDay && event.end <= now, lane };
    });
  };
  const on = (day: string) => shaped(events.filter((event) => eventDay(event, mode) === day).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start));
  const today = on(mode.today);
  const tomorrow = on(mode.tomorrow);
  const timed = (list: AgendaEvent[]) => list.filter((event) => !event.allDay);
  if (mode.part === 'morning') {
    const left = timed(today).filter((event) => event.end > now);
    return { day: mode.today, events: today, next: left[0] ?? null, tonight: [], tomorrow: { first: timed(tomorrow)[0] ?? tomorrow[0] ?? null, count: tomorrow.length }, remaining: left.length, total: timed(today).length };
  }
  return { day: mode.tomorrow, events: tomorrow, next: timed(tomorrow)[0] ?? null, tonight: timed(today).filter((event) => event.end > now), tomorrow: null, remaining: timed(tomorrow).length, total: timed(tomorrow).length };
}

// ---- Asana

export type AsanaGroupKey = 'today' | 'week' | 'late' | 'tomorrow';
export type AsanaProject = { gid: string; name: string; tile: string; tasks: DueTask[] };
export type AsanaGroup = { key: AsanaGroupKey; count: number; projects: AsanaProject[] };

// The tasks by due date: today, the rest of the week and late in the morning; tomorrow, still today and late in the
// evening. In a group, the tasks by due date then name, under their Asana project (its omac tile when one project names it).
export function groupAsana(tasks: DueTask[], mode: DayMode, tileOf: (gid: string) => string): AsanaGroup[] {
  const keys: [AsanaGroupKey, (due: string) => boolean][] = mode.part === 'morning'
    ? [['today', (due) => due === mode.today], ['week', (due) => due > mode.today && due <= mode.weekEnd], ['late', (due) => due < mode.today]]
    : [['tomorrow', (due) => due === mode.tomorrow], ['today', (due) => due === mode.today], ['late', (due) => due < mode.today]];
  const sorted = [...tasks].sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
  return keys.map(([key, keep]) => {
    const projects = new Map<string, AsanaProject>();
    const kept = sorted.filter((task) => keep(task.due));
    for (const task of kept) {
      const gid = task.project?.gid ?? '';
      if (!projects.has(gid)) projects.set(gid, { gid, name: task.project?.name ?? '', tile: gid ? tileOf(gid) : '', tasks: [] });
      projects.get(gid)!.tasks.push(task);
    }
    return { key, count: kept.length, projects: [...projects.values()] };
  });
}

// ---- The view

export type Live<T> = ({ state: 'ok' } & T) | { state: 'absent' } | { state: 'error'; error: string; cause: ReadCause };
export type HomeView = {
  // unread: Claude reads the mails (#2130) and could not: what is shown is not the day's.
  mode: DayMode; mails: Mails & { unread?: { error: string; cause: ReadCause } };
  // readAt: read through Claude's connector (#2130), as its last read left it; else read live.
  agenda: Live<Agenda & { readAt?: number }>;
  asana: Live<{ groups: AsanaGroup[]; late: number; today: number; week: number; tomorrow: number }>;
};

const cache = new Map<string, { until: number; value: Promise<unknown> }>();

function cached<T>(key: string, now: number, read: () => Promise<T>): Promise<T> {
  const kept = cache.get(key);
  if (kept && kept.until > now) return kept.value as Promise<T>;
  const value = read();
  cache.set(key, { until: now + CACHE_SECONDS, value });
  value.catch(() => cache.set(key, { until: now + ERROR_CACHE_SECONDS, value }));
  return value;
}

// The project whose sources read CARD names whose credential the home takes, else the common one ('').
const rootReading = (db: DatabaseSync, cards: string[]) => projectSources(db).find((project) => project.sources.some((source) => cards.includes(source.name)))?.root ?? '';
const calendarsOf = (db: DatabaseSync, root: string) => projectSources(db).find((project) => project.root === root)?.sources.find((source) => source.name === 'calendar')?.calendars ?? [];

// Why what Claude's connector gave is not to be shown as the day's: an access gone, or a silence that lasts; null while it is.
export function behind({ cause, error, readAt }: Pick<ConnectorRow, 'cause' | 'error' | 'readAt'>, now: number): { error: string; cause: ReadCause } | null {
  return cause && (cause === 'claude_refused' || now - (readAt ?? 0) >= TOLD_AFTER_SECONDS) ? { error, cause } : null;
}

// The days shown, as Claude's connector last gave them (#2130); null when it never did.
export function keptEvents(connector: Pick<ConnectorRow, 'cause' | 'error' | 'readAt' | 'events'>, mode: DayMode, now: number): DayEvent[] | null {
  if (connector.cause && behind(connector, now)) throw new ConnectorError(connector.cause, connector.error);
  return connector.readAt === null ? null : connector.events.filter((event) => event.allDay || (event.end > mode.todayStart && event.start < mode.dayAfterStart));
}

export async function live<T>(read: () => Promise<T>): Promise<Live<T>> {
  try {
    return { state: 'ok', ...(await read()) };
  } catch (error) {
    if (error instanceof CredentialUnavailable) return { state: 'absent' };
    return { state: 'error', error: error instanceof Error ? error.message : String(error), cause: readCause(error) };
  }
}

export async function homeView(vault: Vault & { fetcher?: typeof fetch }, now: number, timeZone: string): Promise<HomeView> {
  const { db } = vault;
  const fetcher = vault.fetcher ?? fetch;
  const mode = dayMode(now, timeZone);
  const projects = declaredProjects(db).map((project) => ({ project, resources: resourcesOf(db, project.root) }));
  const projectOf = projectMatcher(projects.map(({ project, resources }) => ({ label: project.label, names: [project.label, ...resources.filter((one) => one.kind === 'client').flatMap((one) => [one.ref, one.label])] })));
  const tiles = new Map(projects.flatMap(({ project, resources }) => resources.filter((one) => one.kind === 'asana').map((one) => [one.ref, project.label] as const)));
  const googleRoot = rootReading(db, ['calendar', 'gmail']);
  const until = mode.weekEnd > mode.tomorrow ? mode.weekEnd : mode.tomorrow;
  const [agenda, asana] = await Promise.all([
    live(async () => {
      const connector = connectorOf(db, googleRoot, 'calendar');
      const kept = connector && keptEvents(connector, mode, now);
      if (kept) return { ...agendaOf(kept, mode, now, projectOf), readAt: connector.readAt! };
      const events = await cached(`calendar:${googleRoot}:${mode.todayStart}`, now, async () =>
        readDayEvents(await credential(googleRoot, 'google', vault), mode.todayStart, mode.dayAfterStart, calendarsOf(db, googleRoot), fetcher));
      return agendaOf(events, mode, now, projectOf);
    }),
    ASANA_TASKS.read(vault, now).then((read): HomeView['asana'] => {
      if (read.state !== 'ok') return read.state === 'absent' ? { state: 'absent' } : { state: 'error', error: read.error, cause: read.cause ?? 'unreachable' };
      const tasks = read.tasks.filter((task) => !task.done && task.due && task.due <= until);
      const groups = groupAsana(tasks, mode, (gid) => tiles.get(gid) ?? '');
      const count = (key: AsanaGroupKey) => groups.find((group) => group.key === key)?.count ?? 0;
      return { state: 'ok', groups, late: count('late'), today: count('today'), week: count('week'), tomorrow: count('tomorrow') };
    }),
  ]);
  const gmail = connectorOf(db, googleRoot, 'gmail');
  const unread = gmail && behind(gmail, now);
  return { mode, mails: { ...groupMails(Object.values(triageView(db, '', now).items).flat(), mode), ...(unread ? { unread } : {}) }, agenda, asana };
}
