// omac — the source cards (#1581, docs/ARCHITECTURE.md « Les sources »): each reads one service's API with a credential of
// the vault (credentials.ts), without any model, from its own cursor, and gives normalized items in the triage's shape (an
// Item of triage.ts without its verdict, plus an excerpt of the text). A card is a pure normalization (the API's answer →
// items) and a read that makes the calls. Its cursor is the service's own:
//   gmail     users.history.list from a historyId (taken from the profile before listing, so nothing slips between); the
//             first read, or a historyId Google no longer keeps (404), lists the messages of the metier's query since a day;
//   calendar  events.list from each calendar's nextSyncToken (a JSON map); the first read, or a token gone (410), lists them
//             all for a fresh token and keeps those updated since a day;
//   asana     the tasks modified since the cursor (the project's, else assigned to me in each workspace);
//   slack     conversations.history of the direct messages and of the chosen channels, from a ts; the messages of other
//             conversations that mention me (search.messages), and the new replies of the threads where I was mentioned
//             or wrote in the last week (conversations.replies). Without search:read, the conversations and a warning; a
//             chosen channel Slack will not show is left out and named in the warning.
// Asana's and Slack's cursor is the instant the read began less a minute: what a service writes during a read is read
// again, and the buffer's key (sources.ts) keeps it once.

import { slackThreadOf } from './agentProposals.ts';
import type { Item } from './triage.ts';

// LABELS: the names of a mail's user labels (Gmail, #1885), what tells a client's project; none for the other sources.
export type SourceItem = Pick<Item, 'source' | 'externalId' | 'lastId' | 'link' | 'subject' | 'lastFrom' | 'addressed' | 'at'> & { text: string; labels?: string[] };

export type SourceSpec = { name: string; query?: string; channels?: string[]; projects?: string[]; calendars?: string[] };

export type ReadInput = { token: string; spec: SourceSpec; cursor: string; since: number; now: number; fetcher: typeof fetch };
// WARNING: what a read that went through could not read, as the user can act on it (a scope to add).
export type ReadResult = { items: SourceItem[]; cursor: string; warning?: string };

export const CARDS = ['gmail', 'calendar', 'asana', 'slack'] as const;
export type Card = (typeof CARDS)[number];
export const CARD_CREDENTIAL: Record<Card, 'google' | 'slack' | 'asana'> = { gmail: 'google', calendar: 'google', asana: 'asana', slack: 'slack' };
export const isCard = (name: string): name is Card => (CARDS as readonly string[]).includes(name);

const DAY = 86_400;
export const CURSOR_MARGIN_SECONDS = 60;
const TEXT_MAX = 2000;
const SUBJECT_MAX = 200;
const MESSAGES_MAX = 100;
const PAGES_MAX = 10;
const SERVICE: Record<Card, string> = { gmail: 'Gmail', calendar: 'Google Calendar', asana: 'Asana', slack: 'Slack' };

export class SourceError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

const clip = (text: unknown, max: number) => {
  const value = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};
const iso = (at: number) => new Date(Math.floor(at) * 1000).toISOString().replace(/\.000Z$/, 'Z');
const seconds = (value: unknown) => {
  const at = typeof value === 'string' ? Date.parse(value) / 1000 : NaN;
  return Number.isFinite(at) ? at : null;
};

// The reason a service refused, as the user can act on it: the credential (401, 403), the quota (429), else its message.
export function failure(service: string, status: number, message: string): SourceError {
  if (status === 401 || status === 403) return new SourceError(`${service}: the credential was refused (${message}): test or reconnect it in Settings › Credentials`, status);
  if (status === 429) return new SourceError(`${service}: quota reached (${message}): the next read tries again`, status);
  return new SourceError(`${service}: ${message}`, status);
}

type Caller = Pick<ReadInput, 'token' | 'fetcher'>;

async function getJson(input: Caller, service: string, url: string): Promise<Record<string, any>> {
  const response = await input.fetcher(url, { headers: { Authorization: `Bearer ${input.token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  const body = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok) throw failure(service, response.status, String(body.error?.message ?? body.errors?.[0]?.message ?? body.error ?? `HTTP ${response.status}`));
  return body;
}

// ── Gmail ───────────────────────────────────────────────────────────────────

export type GmailMessage = { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: { headers?: { name: string; value: string }[] } };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
const decodeEntities = (text: string) => text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITIES[name]);
const header = (message: GmailMessage, name: string) => message.payload?.headers?.find((one) => one.name.toLowerCase() === name.toLowerCase())?.value ?? '';
const mentions = (list: string, address: string) => !!address && list.toLowerCase().includes(address.toLowerCase());

// The threads of these messages, each on its latest message: from it, who sent it ('me' when the user did), whether the
// user is in its To or Cc; and the names of the user labels its messages carry (LABELS: a user label's id to its name;
// a system label, INBOX or UNREAD, is not one of them), since the user's own reply may not carry the client's.
export function normalizeGmail(messages: GmailMessage[], me: string, labels: Map<string, string> = new Map()): SourceItem[] {
  const latest = new Map<string, GmailMessage>();
  const named = new Map<string, Set<string>>();
  for (const message of messages) {
    const kept = latest.get(message.threadId);
    if (!kept || Number(message.internalDate ?? 0) >= Number(kept.internalDate ?? 0)) latest.set(message.threadId, message);
    const names = named.get(message.threadId) ?? new Set<string>();
    for (const id of message.labelIds ?? []) if (labels.has(id)) names.add(labels.get(id)!);
    named.set(message.threadId, names);
  }
  return [...latest.values()].map((message) => ({
    source: 'gmail',
    externalId: message.threadId,
    lastId: message.id,
    link: `https://mail.google.com/mail/?authuser=${encodeURIComponent(me)}#all/${message.threadId}`,
    subject: clip(header(message, 'Subject'), SUBJECT_MAX),
    lastFrom: message.labelIds?.includes('SENT') ? 'me' : clip(header(message, 'From'), 300),
    addressed: mentions(header(message, 'To'), me) ? 'to' : mentions(header(message, 'Cc'), me) ? 'cc' : 'none',
    at: Number(message.internalDate ?? 0) / 1000,
    text: clip(decodeEntities(message.snippet ?? ''), TEXT_MAX),
    labels: [...named.get(message.threadId)!],
  }));
}

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';

// The account's user labels, id to name (users/me/labels, GET only, the read's own access); a failure throws.
async function userLabels(input: Caller): Promise<Map<string, string>> {
  const body = await getJson(input, 'Gmail', `${GMAIL}/labels`);
  return new Map(((body.labels ?? []) as { id?: string; name?: string; type?: string }[])
    .filter((label) => label.type === 'user' && label.id && label.name).map((label) => [String(label.id), clip(label.name, 225)]));
}

// For a read, a failure gives none: the items go on without their labels, the triage's agent deciding their project.
const gmailLabels = (input: ReadInput) => userLabels(input).catch(() => new Map<string, string>());

// The names of the account's user labels, sorted (#1915, the label a project's mails are filed under, picked in
// Settings › Projects); a refused or failed read throws its SourceError, said under the picker.
export async function gmailLabelNames(token: string, fetcher: typeof fetch): Promise<string[]> {
  return [...new Set((await userLabels({ token, fetcher })).values())].sort((a, b) => a.localeCompare(b));
}

// How many messages each label of NAMES got since FROM (#1896: said under the label proposed for a client), one page read:
// more when it holds others. A label the account has not is left out.
export type LabelCount = { count: number; more: boolean };
const LABEL_COUNT_PAGE = 500;
export async function gmailLabelCounts(token: string, names: string[], from: number, fetcher: typeof fetch): Promise<Record<string, LabelCount>> {
  const caller = { token, fetcher };
  const known = [...(await userLabels(caller))].filter(([, name]) => names.includes(name));
  return Object.fromEntries(await Promise.all(known.map(async ([id, name]) => {
    const params = new URLSearchParams({ labelIds: id, q: `after:${Math.floor(from)}`, maxResults: String(LABEL_COUNT_PAGE) });
    const body = await getJson(caller, 'Gmail', `${GMAIL}/messages?${params}`);
    return [name, { count: ((body.messages ?? []) as unknown[]).length, more: !!body.nextPageToken }] as const;
  })));
}

async function gmailList(input: ReadInput, query: string): Promise<string[]> {
  const ids: string[] = [];
  let page = '';
  for (let index = 0; index < PAGES_MAX && ids.length < MESSAGES_MAX; index++) {
    const params = new URLSearchParams({ q: query, maxResults: String(MESSAGES_MAX) });
    if (page) params.set('pageToken', page);
    const body = await getJson(input, 'Gmail', `${GMAIL}/messages?${params}`);
    ids.push(...((body.messages ?? []) as { id: string }[]).map((message) => message.id));
    page = body.nextPageToken ?? '';
    if (!page) break;
  }
  return ids.slice(0, MESSAGES_MAX);
}

// The ids of the messages added since HISTORY_ID; null when Google no longer keeps that history (404).
async function gmailHistory(input: ReadInput, historyId: string): Promise<string[] | null> {
  const ids = new Set<string>();
  let page = '';
  for (let index = 0; index < PAGES_MAX; index++) {
    const params = new URLSearchParams({ startHistoryId: historyId, historyTypes: 'messageAdded', maxResults: '500' });
    if (page) params.set('pageToken', page);
    let body: Record<string, any>;
    try {
      body = await getJson(input, 'Gmail', `${GMAIL}/history?${params}`);
    } catch (error) {
      if (error instanceof SourceError && error.status === 404) return null;
      throw error;
    }
    for (const entry of body.history ?? []) for (const added of entry.messagesAdded ?? []) if (!added.message?.labelIds?.includes('DRAFT')) ids.add(added.message.id);
    page = body.nextPageToken ?? '';
    if (!page) break;
  }
  return [...ids];
}

export async function readGmail(input: ReadInput): Promise<ReadResult> {
  const profile = await getJson(input, 'Gmail', `${GMAIL}/profile`);
  const me = String(profile.emailAddress ?? '');
  const query = `(${input.spec.query || 'in:inbox'}) after:${Math.floor(input.since)}`;
  const added = input.cursor ? await gmailHistory(input, input.cursor) : null;
  let ids: string[];
  if (added === null) ids = await gmailList(input, query);
  else if (!added.length) ids = [];
  else {
    const matching = new Set(await gmailList(input, query));
    ids = added.filter((id) => matching.has(id));
  }
  const messages: GmailMessage[] = [];
  for (const id of ids.slice(0, MESSAGES_MAX)) {
    const params = new URLSearchParams({ format: 'metadata' });
    for (const name of ['From', 'To', 'Cc', 'Subject']) params.append('metadataHeaders', name);
    messages.push((await getJson(input, 'Gmail', `${GMAIL}/messages/${encodeURIComponent(id)}?${params}`)) as GmailMessage);
  }
  const labels = messages.some((message) => message.labelIds?.length) ? await gmailLabels(input) : new Map<string, string>();
  return { items: normalizeGmail(messages, me, labels), cursor: String(profile.historyId ?? input.cursor) };
}

// ── Google Calendar ─────────────────────────────────────────────────────────

export type CalendarEvent = {
  id: string; status?: string; summary?: string; description?: string; location?: string; htmlLink?: string; updated?: string; hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  organizer?: { email?: string; displayName?: string; self?: boolean }; attendees?: { email?: string; displayName?: string; self?: boolean; responseStatus?: string }[];
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
};

const when = (moment: CalendarEvent['start']) => moment?.dateTime ?? moment?.date ?? '';

// The events, each on its last change; a cancelled event Google gives without its title (an incremental sync) is left out.
export function normalizeCalendar(events: CalendarEvent[]): SourceItem[] {
  return events.flatMap((event) => {
    const at = seconds(event.updated);
    if (at === null || (event.status === 'cancelled' && !event.summary)) return [];
    const cancelled = event.status === 'cancelled' ? 'cancelled · ' : '';
    const invited = event.attendees?.some((attendee) => attendee.self) && !event.organizer?.self;
    return [{
      source: 'calendar',
      externalId: event.id,
      lastId: String(event.updated),
      link: event.htmlLink ?? '',
      subject: clip(`${cancelled}${event.summary ?? '(no title)'}`, SUBJECT_MAX),
      lastFrom: event.organizer?.self ? 'me' : clip(event.organizer?.email ?? event.organizer?.displayName ?? '', 300),
      addressed: invited ? 'to' : 'none',
      at,
      text: clip([[when(event.start), when(event.end)].filter(Boolean).join(' → '), event.location, event.description].filter(Boolean).join(' · '), TEXT_MAX),
    }];
  });
}

const CALENDAR = 'https://www.googleapis.com/calendar/v3/calendars';

function syncTokens(cursor: string): Record<string, string> {
  try {
    const value = JSON.parse(cursor) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

// One calendar's events from its sync token (null: from the start); null when the token is gone (410).
async function calendarEvents(input: ReadInput, calendar: string, token: string | null): Promise<{ events: CalendarEvent[]; next: string } | null> {
  const events: CalendarEvent[] = [];
  let page = '';
  for (let index = 0; index < PAGES_MAX * 4; index++) {
    const params = new URLSearchParams({ maxResults: '2500' });
    if (token) params.set('syncToken', token);
    else params.set('showDeleted', 'false');
    if (page) params.set('pageToken', page);
    let body: Record<string, any>;
    try {
      body = await getJson(input, 'Google Calendar', `${CALENDAR}/${encodeURIComponent(calendar)}/events?${params}`);
    } catch (error) {
      if (token && error instanceof SourceError && error.status === 410) return null;
      throw error;
    }
    events.push(...((body.items ?? []) as CalendarEvent[]));
    page = body.nextPageToken ?? '';
    if (!page) return { events, next: String(body.nextSyncToken ?? '') };
  }
  throw new SourceError('Google Calendar: too many events to read in one pass');
}

export async function readCalendar(input: ReadInput): Promise<ReadResult> {
  const tokens = syncTokens(input.cursor);
  const next: Record<string, string> = {};
  const items: SourceItem[] = [];
  for (const calendar of input.spec.calendars?.length ? input.spec.calendars : ['primary']) {
    let read = tokens[calendar] ? await calendarEvents(input, calendar, tokens[calendar]) : null;
    const full = read === null;
    if (full) read = await calendarEvents(input, calendar, null);
    const found = normalizeCalendar(read!.events);
    items.push(...(full ? found.filter((item) => item.at >= input.since) : found));
    next[calendar] = read!.next || tokens[calendar] || '';
  }
  return { items, cursor: JSON.stringify(next) };
}

// The day's events (#1866, the home's agenda): one window of the calendars, recurring events expanded, read whole each time
// with GET only (no cursor, nothing kept). A cancelled event or one the user declined is left out.
export type DayEvent = { id: string; title: string; start: number; end: number; allDay: boolean; day: string; link: string; visio: string; who: string };

const VISIO = /^https:\/\/[^\s]*(meet\.google|zoom\.us|teams\.microsoft|teams\.live|whereby|webex)/i;
const personOf = (person: { email?: string; displayName?: string }) => clip(person.displayName || (person.email ?? '').split('@')[0], 80);

export function normalizeDayEvents(events: CalendarEvent[]): DayEvent[] {
  return events.flatMap((event) => {
    if (event.status === 'cancelled' || event.attendees?.some((attendee) => attendee.self && attendee.responseStatus === 'declined')) return [];
    const allDay = !event.start?.dateTime && !!event.start?.date;
    const start = allDay ? Date.parse(`${event.start!.date}T00:00:00Z`) / 1000 : seconds(event.start?.dateTime);
    const end = allDay ? Date.parse(`${event.end?.date ?? event.start!.date}T00:00:00Z`) / 1000 : seconds(event.end?.dateTime);
    if (start === null || end === null || !Number.isFinite(start)) return [];
    const video = event.conferenceData?.entryPoints?.find((point) => point.entryPointType === 'video')?.uri;
    const others = event.organizer && !event.organizer.self ? [event.organizer] : (event.attendees ?? []).filter((attendee) => !attendee.self);
    return [{
      id: event.id,
      title: clip(event.summary ?? '(no title)', SUBJECT_MAX),
      start,
      end,
      allDay,
      day: allDay ? String(event.start!.date) : '',
      link: event.htmlLink ?? '',
      visio: event.hangoutLink ?? video ?? (VISIO.test(event.location ?? '') ? String(event.location) : ''),
      who: others.slice(0, 2).map(personOf).filter(Boolean).join(', '),
    }];
  });
}

export async function readDayEvents(token: string, from: number, to: number, calendars: string[], fetcher: typeof fetch): Promise<DayEvent[]> {
  const events: CalendarEvent[] = [];
  for (const calendar of calendars.length ? calendars : ['primary']) {
    let page = '';
    for (let index = 0; index < PAGES_MAX; index++) {
      const params = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', timeMin: new Date(from * 1000).toISOString(), timeMax: new Date(to * 1000).toISOString(), maxResults: '250' });
      if (page) params.set('pageToken', page);
      const body = await getJson({ token, fetcher }, 'Google Calendar', `${CALENDAR}/${encodeURIComponent(calendar)}/events?${params}`);
      events.push(...((body.items ?? []) as CalendarEvent[]));
      page = body.nextPageToken ?? '';
      if (!page) break;
    }
  }
  return normalizeDayEvents([...new Map(events.map((event) => [event.id, event])).values()]).sort((a, b) => a.start - b.start);
}

// ── Asana ───────────────────────────────────────────────────────────────────

type AsanaTask = { gid: string; name?: string; notes?: string; modified_at?: string; permalink_url?: string; due_on?: string | null; due_at?: string | null; completed?: boolean; assignee?: { gid?: string; name?: string } | null };

export function normalizeAsana(tasks: AsanaTask[], me: string): SourceItem[] {
  return tasks.flatMap((task) => {
    const at = seconds(task.modified_at);
    if (at === null) return [];
    const due = task.due_at ?? task.due_on;
    return [{
      source: 'asana',
      externalId: task.gid,
      lastId: String(task.modified_at),
      link: task.permalink_url ?? `https://app.asana.com/0/0/${task.gid}`,
      subject: clip(`${task.completed ? 'done · ' : ''}${task.name ?? ''}`, SUBJECT_MAX),
      lastFrom: task.assignee?.gid && task.assignee.gid === me ? 'me' : clip(task.assignee?.name ?? '', 300),
      addressed: task.assignee?.gid && task.assignee.gid === me ? 'to' : 'none',
      at,
      text: clip([due ? `due ${due}` : '', task.notes].filter(Boolean).join(' · '), TEXT_MAX),
    }];
  });
}

const ASANA = 'https://app.asana.com/api/1.0';
const ASANA_FIELDS = 'name,notes,modified_at,permalink_url,due_on,due_at,completed,assignee.name,assignee.gid';

async function asanaTasks(input: Caller, first: string): Promise<AsanaTask[]> {
  const tasks: AsanaTask[] = [];
  let url = first;
  for (let index = 0; index < PAGES_MAX && url; index++) {
    const body = await getJson(input, 'Asana', url);
    tasks.push(...((body.data ?? []) as AsanaTask[]));
    const offset = body.next_page?.offset;
    url = offset ? `${first}&offset=${encodeURIComponent(offset)}` : '';
  }
  return tasks;
}

export async function readAsana(input: ReadInput): Promise<ReadResult> {
  const begun = input.now;
  const since = input.cursor || iso(input.since);
  const me = (await getJson(input, 'Asana', `${ASANA}/users/me?opt_fields=gid,workspaces.gid`)).data ?? {};
  const common = `modified_since=${encodeURIComponent(since)}&opt_fields=${ASANA_FIELDS}&limit=100`;
  const tasks: AsanaTask[] = [];
  if (input.spec.projects?.length) {
    for (const project of input.spec.projects) tasks.push(...(await asanaTasks(input, `${ASANA}/projects/${encodeURIComponent(project)}/tasks?${common}`)));
  } else {
    for (const workspace of (me.workspaces ?? []) as { gid: string }[]) tasks.push(...(await asanaTasks(input, `${ASANA}/tasks?assignee=me&workspace=${encodeURIComponent(workspace.gid)}&${common}`)));
  }
  const unique = [...new Map(tasks.map((task) => [task.gid, task])).values()];
  return { items: normalizeAsana(unique, String(me.gid ?? '')), cursor: iso(begun - CURSOR_MARGIN_SECONDS) };
}

// The Asana projects whose name matches QUERY in each workspace of the account (#1915, Settings › Projects without
// OMAP): the typeahead search, GET only, at most 20 per workspace.
export type AsanaFound = { gid: string; name: string; client: string };

export async function searchAsanaProjects(token: string, query: string, fetcher: typeof fetch): Promise<AsanaFound[]> {
  const caller = { token, fetcher };
  const me = (await getJson(caller, 'Asana', `${ASANA}/users/me?opt_fields=workspaces.gid`)).data ?? {};
  const found = new Map<string, AsanaFound>();
  for (const workspace of (me.workspaces ?? []) as { gid: string }[]) {
    const params = new URLSearchParams({ resource_type: 'project', query, count: '20', opt_fields: 'name' });
    const body = await getJson(caller, 'Asana', `${ASANA}/workspaces/${encodeURIComponent(workspace.gid)}/typeahead?${params}`);
    for (const project of (body.data ?? []) as { gid?: string; name?: string }[]) {
      if (project.gid && !found.has(String(project.gid))) found.set(String(project.gid), { gid: String(project.gid), name: clip(project.name ?? '', 200), client: '' });
    }
  }
  return [...found.values()];
}

// The tasks assigned to the user in every workspace of the account (#2109, « My tasks »), dated or not: the open ones, and
// those done since DONESINCE (an ISO instant, 'now' for none); each with its first Asana project, a subtask with its parent's.
// Read whole each time. MORE: a workspace has more of them than the pages read.
export type DueTask = { gid: string; name: string; due: string; link: string; project: { gid: string; name: string } | null };
export type MyTask = DueTask & { note: string; done: boolean; doneAt: number | null };
type InProjects = { projects?: { gid: string; name?: string }[] };

const NOTE_MAX = 10_000;
export async function readMyTasks(token: string, doneSince: string, fetcher: typeof fetch): Promise<{ tasks: MyTask[]; more: boolean }> {
  const caller = { token, fetcher };
  const me = (await getJson(caller, 'Asana', `${ASANA}/users/me?opt_fields=gid,workspaces.gid`)).data ?? {};
  const tasks: (AsanaTask & InProjects & { completed_at?: string | null; parent?: InProjects | null })[] = [];
  let more = false;
  for (const workspace of (me.workspaces ?? []) as { gid: string }[]) {
    const read = await asanaTasks(caller, `${ASANA}/tasks?assignee=me&workspace=${encodeURIComponent(workspace.gid)}&completed_since=${encodeURIComponent(doneSince)}&opt_fields=name,notes,due_on,due_at,permalink_url,completed,completed_at,projects.name,parent.projects.name&limit=100`);
    more ||= read.length >= PAGES_MAX * 100;
    tasks.push(...read);
  }
  return { more, tasks: tasks.map((task) => {
    const project = task.projects?.[0] ?? task.parent?.projects?.[0];
    return {
      gid: task.gid, name: clip(task.name ?? '', SUBJECT_MAX), due: task.due_on ?? (task.due_at ? task.due_at.slice(0, 10) : ''), link: task.permalink_url ?? `https://app.asana.com/0/0/${task.gid}`,
      project: project ? { gid: project.gid, name: clip(project.name ?? '', 200) } : null,
      note: (task.notes ?? '').trim().slice(0, NOTE_MAX), done: !!task.completed, doneAt: task.completed ? seconds(task.completed_at) : null,
    };
  }) };
}

// The open ones due on or before UNTIL (the triage's deadlines).
export async function readDueTasks(token: string, until: string, fetcher: typeof fetch): Promise<DueTask[]> {
  const { tasks } = await readMyTasks(token, 'now', fetcher);
  return tasks.flatMap(({ gid, name, due, link, project, done }) => (done || !due || due > until ? [] : [{ gid, name, due, link, project }]));
}

// The task a link of Asana leads to, or a gid alone; '' for another address.
export const asanaTaskOf = (link = ''): string => /\/task\/(\d+)/.exec(link)?.[1] ?? /asana\.com\/0\/\d+\/(\d+)/.exec(link)?.[1] ?? /^\s*(\d+)\s*$/.exec(link)?.[1] ?? '';

// The one write omac makes to Asana itself: the task closed, or open again. Done only once Asana says the task is so.
export async function setAsanaDone(token: string, gid: string, done: boolean, fetcher: typeof fetch): Promise<void> {
  const response = await fetcher(`${ASANA}/tasks/${encodeURIComponent(gid)}?opt_fields=completed`, {
    method: 'PUT', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: { completed: done } }), signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok) throw failure('Asana', response.status, String(body.errors?.[0]?.message ?? `HTTP ${response.status}`));
  if (body.data?.completed !== done) throw new SourceError(`Asana: the task is still ${done ? 'open' : 'closed'}`);
}

// ── Slack ───────────────────────────────────────────────────────────────────

type SlackMessage = { ts: string; thread_ts?: string; latest_reply?: string; user?: string; bot_id?: string; username?: string; subtype?: string; text?: string };
type SlackMatch = SlackMessage & { channel?: { id?: string; is_im?: boolean }; permalink?: string };

const SLACK_NOISE = new Set(['channel_join', 'channel_leave', 'channel_topic', 'channel_purpose', 'channel_name', 'pinned_item', 'message_deleted']);

// The messages of CHANNEL, one item per thread (its channel and thread_ts, or the message alone), on its latest message;
// addressed to the user in a direct message or when it mentions them.
export function normalizeSlack(channel: string, messages: SlackMessage[], me: string, direct: boolean): SourceItem[] {
  const latest = new Map<string, SlackMessage>();
  for (const message of messages) {
    if (message.subtype && SLACK_NOISE.has(message.subtype)) continue;
    const key = `${channel}:${message.thread_ts ?? message.ts}`;
    const kept = latest.get(key);
    if (!kept || Number(message.ts) >= Number(kept.ts)) latest.set(key, message);
  }
  return [...latest.entries()].map(([key, message]) => {
    const text = message.text ?? '';
    return {
      source: 'slack',
      externalId: key,
      lastId: message.ts,
      link: `https://slack.com/archives/${channel}/p${message.ts.replace('.', '')}`,
      subject: clip(text.split('\n')[0], 120),
      lastFrom: message.user && message.user === me ? 'me' : message.user ?? message.username ?? message.bot_id ?? '',
      addressed: direct || (!!me && text.includes(`<@${me}>`)) ? 'to' : 'none',
      at: Number(message.ts),
      text: clip(text, TEXT_MAX),
    };
  });
}

const SLACK = 'https://slack.com/api';
const SLACK_UNSEEN = ['channel_not_found', 'not_in_channel'];
const SLACK_REFUSED = new Set(['invalid_auth', 'not_authed', 'token_revoked', 'token_expired', 'account_inactive', 'missing_scope', 'no_permission']);

async function slackCall(input: ReadInput, method: string, params: URLSearchParams): Promise<Record<string, any>> {
  const body = await getJson(input, 'Slack', `${SLACK}/${method}?${params}`);
  if (body.ok === true) return body;
  const error = String(body.error ?? 'no answer');
  throw failure('Slack', error === 'ratelimited' ? 429 : SLACK_REFUSED.has(error) ? 401 : 0, `${method}: ${error}`);
}

// The pages of a conversation's messages (conversations.history, or conversations.replies of a thread) from OLDEST; none
// when Slack will not show the conversation (the one with Slackbot, a closed one, a channel left) and UNSEEN is set.
async function slackMessages(input: ReadInput, method: string, params: Record<string, string>, unseen = true): Promise<SlackMessage[]> {
  const messages: SlackMessage[] = [];
  let page = '';
  for (let index = 0; index < PAGES_MAX; index++) {
    const query = new URLSearchParams({ ...params, limit: '200' });
    if (page) query.set('cursor', page);
    let body: Record<string, any>;
    try {
      body = await slackCall(input, method, query);
    } catch (error) {
      if (unseen && error instanceof SourceError && SLACK_UNSEEN.some((code) => error.message.endsWith(`: ${code}`))) break;
      throw error;
    }
    messages.push(...((body.messages ?? []) as SlackMessage[]));
    page = body.response_metadata?.next_cursor ?? '';
    if (!page) break;
  }
  return messages;
}

const SLACK_THREAD_DAYS = 7;
const SLACK_THREADS_MAX = 20;
const SLACK_NO_SEARCH = ['missing_scope', 'not_allowed_token_type'];
const SLACK_TOKEN_DEAD = new Set(['invalid_auth', 'not_authed', 'token_revoked', 'token_expired', 'account_inactive', 'ratelimited']);
const slackChannelsUnread = (unread: string[]) => `Slack: chosen channels not read: ${unread.join(', ')}: invite the user of the token to the channel, or check its id and the token's scopes`;
export const SLACK_SEARCH_MISSING = 'Slack: mentions in channels are not read: add the search:read scope to the Slack token, then reconnect it in Settings › Credentials';

// The latest messages of the search QUERY on or after the day of AFTER (Slack's search counts in days); null when the
// token may not search.
async function slackSearch(input: ReadInput, query: string, after: number): Promise<SlackMatch[] | null> {
  const day = new Date((after - DAY) * 1000).toISOString().slice(0, 10);
  const params = new URLSearchParams({ query: `${query} after:${day}`, sort: 'timestamp', sort_dir: 'desc', count: String(MESSAGES_MAX) });
  try {
    return ((await slackCall(input, 'search.messages', params)).messages?.matches ?? []) as SlackMatch[];
  } catch (error) {
    if (error instanceof SourceError && SLACK_NO_SEARCH.some((code) => error.message.includes(`(search.messages: ${code})`))) return null;
    throw error;
  }
}

export async function readSlack(input: ReadInput): Promise<ReadResult> {
  const begun = input.now;
  const oldest = input.cursor || (input.since).toFixed(6);
  const me = String((await slackCall(input, 'auth.test', new URLSearchParams())).user_id ?? '');
  const direct = ((await slackCall(input, 'conversations.list', new URLSearchParams({ types: 'im', limit: '200', exclude_archived: 'true' }))).channels ?? []).map((one: { id: string }) => one.id) as string[];
  const chosen = (input.spec.channels ?? []).filter((channel) => !direct.includes(channel));
  const byChannel = new Map<string, SlackMessage[]>();
  const keep = (channel: string, messages: SlackMessage[]) => byChannel.set(channel, [...(byChannel.get(channel) ?? []), ...messages]);
  // A search counts in days and a thread's replies always start with its parent: only what is newer than the cursor.
  const keepNew = (channel: string, messages: SlackMessage[]) => keep(channel, messages.filter((message) => Number(message.ts) > Number(oldest)));
  for (const channel of direct) keep(channel, await slackMessages(input, 'conversations.history', { channel, oldest }));
  const unread: string[] = [];
  for (const channel of chosen) {
    try {
      keep(channel, await slackMessages(input, 'conversations.history', { channel, oldest }, false));
    } catch (error) {
      const code = error instanceof SourceError ? /conversations\.history: ([a-z_]+)/.exec(error.message)?.[1] : undefined;
      if (!code || SLACK_TOKEN_DEAD.has(code)) throw error;
      unread.push(`${channel} (${code})`);
    }
  }
  const warnings = unread.length ? [slackChannelsUnread(unread)] : [];
  if (me) {
    const window = Math.min(Number(oldest), begun - SLACK_THREAD_DAYS * DAY);
    const mentions = await slackSearch(input, `<@${me}>`, window);
    const mine = mentions && (await slackSearch(input, `from:<@${me}>`, window));
    if (!mentions || !mine) warnings.unshift(SLACK_SEARCH_MISSING);
    const threads = new Map<string, { channel: string; ts: string; at: number }>();
    for (const match of [...(mentions ?? []), ...(mine ?? [])]) {
      const channel = match.channel?.id ?? '';
      if (!channel || match.channel?.is_im || channel.startsWith('D')) continue;
      const ts = match.thread_ts ?? slackThreadOf(match.permalink)?.ts ?? match.ts;
      const key = `${channel}:${ts}`;
      if (Number(match.ts) > Number(threads.get(key)?.at ?? 0)) threads.set(key, { channel, ts, at: Number(match.ts) });
      if (mentions?.includes(match)) keepNew(channel, [{ ...match, thread_ts: ts === match.ts ? match.thread_ts : ts }]);
    }
    const latest = [...threads.values()].sort((a, b) => b.at - a.at).slice(0, SLACK_THREADS_MAX);
    for (const thread of latest) keepNew(thread.channel, await slackMessages(input, 'conversations.replies', { channel: thread.channel, ts: thread.ts, oldest }));
  }
  const items: SourceItem[] = [];
  for (const [channel, messages] of byChannel) {
    const unique = [...new Map(messages.map((message) => [message.ts, message])).values()];
    items.push(...normalizeSlack(channel, unique, me, channel.startsWith('D')));
  }
  return { items, cursor: (begun - CURSOR_MARGIN_SECONDS).toFixed(6), ...(warnings.length ? { warning: warnings.join('; ') } : {}) };
}

export const READERS: Record<Card, (input: ReadInput) => Promise<ReadResult>> = { gmail: readGmail, calendar: readCalendar, asana: readAsana, slack: readSlack };
export const serviceOf = (card: Card) => SERVICE[card];
export const FIRST_READ_SECONDS = DAY;
