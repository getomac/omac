// omac — Gmail and Google Calendar read through the claude.ai connectors of the project's Claude account (#2130), when omac's
// own Google application is not there: the source cards' other way to read (sourceCards.ts, sources.ts), to the same items.
// `omac routine read` starts a short agent that may call three reading tools (TOOLS) and is stopped before it answers: omac
// takes the tools' own answers from its stream, so that no model reads a mail here, and « nothing new » is only ever an
// empty answer of Google's. A tool not called, called otherwise, refused, or whose answer does not read, is a failure with
// its cause. A page more is one run more; the fields asked for are those the cards' normalizations take.

import { isDeepStrictEqual } from 'node:util';
import { normalizeCalendar, normalizeDayEvents, normalizeGmail, type CalendarEvent, type DayEvent, type GmailMessage, type SourceItem, type SourceSpec } from './sourceCards.ts';

export const CONNECTORS = { gmail: 'Gmail', calendar: 'Google Calendar' } as const;
export type ConnectorCard = keyof typeof CONNECTORS;
export const isConnectorCard = (name: string): name is ConnectorCard => name in CONNECTORS;
export const TOOLS = {
  threads: 'mcp__claude_ai_Gmail__search_threads',
  labels: 'mcp__claude_ai_Gmail__list_labels',
  events: 'mcp__claude_ai_Google_Calendar__list_events',
} as const;

// claude_refused: Claude has no access to the service any more; claude_limit: the account's usage limit; claude_silent:
// Claude, or the service behind it, did not answer.
export type ClaudeCause = 'claude_refused' | 'claude_limit' | 'claude_silent';
export class ConnectorError extends Error {
  cause: ClaudeCause;
  constructor(cause: ClaudeCause, message: string) {
    super(message);
    this.cause = cause;
  }
}

export type Call = { tool: string; input: Record<string, unknown> };
type Body = Record<string, unknown>;
export type Reply = Body | ConnectorError;
// Runs the calls for ROOT: what the agent streamed, and `omac routine read`'s exit code (HELD when the budget holds it).
export type ClaudeRun = (root: string, calls: Call[]) => Promise<{ code: number; out: string }>;
const HELD = 75;

const DAY = 86_400;
// Under what Claude Code writes to a file rather than in its stream (50 000 characters of an answer).
const THREADS_PAGE = 25;
const EVENTS_PAGE = 100;
const PAGES_MAX = 8;
export const EVENTS_AHEAD_DAYS = 30;

type Block = { type?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; is_error?: boolean; content?: unknown };
type Line = { type?: string; subtype?: string; tools?: string[]; mcp_servers?: { name?: string; status?: string }[]; message?: { content?: Block[] | string }; tool_use_result?: unknown; is_error?: boolean; result?: unknown; usage?: Record<string, unknown> };

const REFUSED = /\b(re)?auth\b|unauth|authenticat|authoriz|forbidden|permission|credential|not connected|reconnect|\b40[13]\b/i;
const LIMIT = /usage limit|limit reached|hit your .*limit|rate.?limit|quota|\b429\b/i;
const causeOf = (said: string): ClaudeCause => (LIMIT.test(said) ? 'claude_limit' : REFUSED.test(said) ? 'claude_refused' : 'claude_silent');
const short = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 200);

function linesOf(stream: string): Line[] {
  return stream.split('\n').flatMap((line) => {
    if (!line.startsWith('{')) return [];
    try {
      return [JSON.parse(line) as Line];
    } catch {
      return [];
    }
  });
}

// A tool's answer as Claude Code gives it: its text, the texts of its blocks, or an object holding either.
function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((block) => (typeof (block as Block)?.type === 'string' ? String((block as { text?: unknown }).text ?? '') : '')).join('');
  if (value && typeof value === 'object') {
    const { structuredContent, content } = value as { structuredContent?: unknown; content?: unknown };
    return structuredContent && typeof structuredContent === 'object' ? JSON.stringify(structuredContent) : textOf(content);
  }
  return '';
}

function bodyOf(line: Line, block: Block): Body | null {
  for (const text of [textOf(line.tool_use_result), textOf(block.content)]) {
    try {
      const body = JSON.parse(text) as unknown;
      if (body && typeof body === 'object' && !Array.isArray(body)) return body as Body;
    } catch {}
  }
  return null;
}

const serverOf = (tool: string) => tool.replace(/^mcp__/, '').replace(/__[^_].*$/, '');
const wordsOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_');

// Why TOOL was not called, from what the session had of its connector.
function missing(lines: Line[], tool: string): ConnectorError {
  const start = lines.find((line) => line.type === 'system' && line.subtype === 'init');
  const end = lines.find((line) => line.type === 'result');
  const service = serverOf(tool).replace(/^claude_ai_/, '').replaceAll('_', ' ');
  if (!start) return new ConnectorError('claude_silent', `${service}: Claude did not start`);
  const answered = lines.some((line) => line.type === 'assistant');
  if (end?.is_error && end.subtype !== 'error_max_turns' && typeof end.result === 'string' && end.result) {
    return new ConnectorError(LIMIT.test(end.result) ? 'claude_limit' : 'claude_silent', `${service}: Claude did not answer (${short(end.result)})`);
  }
  if (start.tools?.includes(tool) || !answered) return new ConnectorError('claude_silent', `${service}: Claude did not ask for it`);
  const server = start.mcp_servers?.find((one) => wordsOf(one.name ?? '') === wordsOf(serverOf(tool)));
  if (!server) return new ConnectorError('claude_refused', `${service}: the connector is not on the Claude account any more`);
  if (/auth/i.test(server.status ?? '')) return new ConnectorError('claude_refused', `${service}: the connector waits for a new sign-in on claude.ai`);
  return new ConnectorError('claude_silent', `${service}: the connector did not answer (${server.status || 'no status'})`);
}

// Google's answer to each call, in their order, taken from the agent's STREAM: only of a call made with those very arguments.
export function repliesOf(stream: string, calls: Call[]): Reply[] {
  const lines = linesOf(stream);
  const blocks = (type: string) => lines.filter((line) => line.type === type).flatMap((line) => (Array.isArray(line.message?.content) ? line.message.content : []).map((block) => ({ line, block })));
  const asked = blocks('assistant').filter(({ block }) => block.type === 'tool_use');
  const answers = blocks('user').filter(({ block }) => block.type === 'tool_result');
  return calls.map((call) => {
    const made = asked.find(({ block }) => block.name === call.tool && isDeepStrictEqual(block.input ?? {}, call.input));
    if (!made) return missing(lines, call.tool);
    const answer = answers.find(({ block }) => block.tool_use_id === made.block.id);
    const service = serverOf(call.tool).replace(/^claude_ai_/, '').replaceAll('_', ' ');
    if (!answer) return new ConnectorError('claude_silent', `${service}: no answer`);
    if (answer.block.is_error) {
      const said = textOf(answer.block.content);
      return new ConnectorError(causeOf(said), `${service}: ${short(said) || 'refused'}`);
    }
    return bodyOf(answer.line, answer.block) ?? new ConnectorError('claude_silent', `${service}: an answer omac cannot read (${short(textOf(answer.block.content))})`);
  });
}

// What a run cost: its tokens in, from the cache or not, and out.
export function tokensOf(stream: string): number {
  const usage = linesOf(stream).find((line) => line.type === 'result')?.usage ?? {};
  return ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'].reduce((sum, key) => sum + (Number(usage[key]) || 0), 0);
}

// The list KEY of an answer: absent from an empty answer, or one of Google's own fields alone, it is empty; anything else is
// not the answer omac knows, never « nothing ».
const BESIDE = ['nextPageToken', 'resultCountEstimate', 'omittedContent', 'accessRole', 'defaultReminders', 'description', 'summary', 'timeZone', 'updated'];
function listOf<T>(body: Body, key: string, reads: (one: T) => boolean): T[] {
  const list = body[key];
  if (list === undefined && Object.keys(body).every((name) => BESIDE.includes(name))) return [];
  if (!Array.isArray(list) || !list.every((one) => one && typeof one === 'object' && reads(one as T))) throw new ConnectorError('claude_silent', `an answer omac cannot read: no ${key} it knows (${Object.keys(body).slice(0, 5).join(', ')})`);
  return list as T[];
}

type ThreadMessage = {
  id: string; subject?: string; snippet?: string; sender?: string; toRecipients?: string[]; ccRecipients?: string[]; date?: string; labelIds?: string[];
  addressDisplayNames?: { emailAddress?: string; displayName?: string }[];
};
type Thread = { id: string; viewUrl?: string; messages?: ThreadMessage[] };

const threadsOf = (body: Body) => listOf<Thread>(body, 'threads', (thread) => typeof thread.id === 'string' && (thread.messages ?? []).every((message) => typeof message?.id === 'string' && Number.isFinite(Date.parse(message.date ?? ''))));

const addressOf = (sender = '') => (/<([^>]+)>/.exec(sender)?.[1] ?? sender).trim();
// The account Google opens a thread with (its link's authuser), the user's own address; '' for a link that names none (its
// place, « u/0 »). Never taken from a message: a thread's latest may be anyone's.
function openedAs(link = ''): string {
  const given = /[?&]authuser=([^&#]+)/.exec(link)?.[1] ?? '';
  try {
    const address = decodeURIComponent(given);
    return address.includes('@') ? address : '';
  } catch {
    return '';
  }
}
// A thread's messages as the Gmail API gives them, for normalizeGmail; those ME sent marked so.
const messagesOf = (thread: Thread, me = ''): GmailMessage[] => (thread.messages ?? []).map((message) => {
  const name = message.addressDisplayNames?.find((one) => one.emailAddress && one.emailAddress === message.sender)?.displayName;
  return {
    id: message.id, threadId: thread.id, labelIds: [...(message.labelIds ?? []), ...(me && addressOf(message.sender).toLowerCase() === me.toLowerCase() ? ['SENT'] : [])], snippet: message.snippet ?? '', internalDate: String(Date.parse(message.date ?? '')),
    payload: { headers: [
      { name: 'From', value: name ? `${name} <${message.sender}>` : message.sender ?? '' }, { name: 'To', value: (message.toRecipients ?? []).join(', ') },
      { name: 'Cc', value: (message.ccRecipients ?? []).join(', ') }, { name: 'Subject', value: message.subject ?? '' },
    ] },
  };
});

// The user's own labels, id to name: a system label (INBOX, CATEGORY_SOCIAL…) has its name for id, in capitals.
type Label = { labelId: string; name?: string };
const labelsOf = (body: Body) => new Map(listOf<Label>(body, 'labels', (label) => typeof label.labelId === 'string')
  .filter((label) => label.name && !/^[A-Z]+(_[A-Z]+)*$/.test(label.labelId)).map((label) => [label.labelId, String(label.name)]));

type ConnectorEvent = Omit<CalendarEvent, 'conferenceData'> & { conferenceUrl?: string; conferenceData?: { videoEntryPoint?: { uri?: string } } };
const eventsOf = (body: Body) => listOf<ConnectorEvent>(body, 'events', (event) => typeof event.id === 'string').map(({ conferenceData, conferenceUrl, ...event }): CalendarEvent => {
  const uri = conferenceData?.videoEntryPoint?.uri || conferenceUrl;
  return uri ? { ...event, conferenceData: { entryPoints: [{ entryPointType: 'video', uri }] } } : event;
});

const pad = (value: number) => String(value).padStart(2, '0');
const dayOf = (at: number, mark: string) => {
  const date = new Date(at * 1000);
  return [date.getUTCFullYear(), pad(date.getUTCMonth() + 1), pad(date.getUTCDate())].join(mark);
};

// labels: null when they could not be read, the mails were all the same.
// SINCE: a mail or a change of an event before it is left out. ACCOUNT: the user's address as the last read gave it.
export type ConnectorAsk = { spec: SourceSpec & { name: ConnectorCard }; since: number; account?: string };
export type ConnectorRead = { items: SourceItem[]; account: string; labels: string[] | null; events: DayEvent[]; warning: string };

const threadsCall = (query: string, pageToken = ''): Call => ({ tool: TOOLS.threads, input: { query, pageSize: THREADS_PAGE, view: 'THREAD_VIEW_SUMMARY', ...(pageToken ? { pageToken } : {}) } });
const LABELS: Call = { tool: TOOLS.labels, input: {} };
// The tool's search takes a day: half a day before, whatever the mailbox's time zone.
export const mailQuery = (spec: SourceSpec, since: number) => `(${spec.query || 'in:inbox'}) after:${dayOf(since - DAY / 2, '/')}`;

// The days read, from the day before (the user's time zone is not known here) to EVENTS_AHEAD_DAYS.
const eventsCall = (calendar: string, now: number, pageToken = ''): Call => ({
  tool: TOOLS.events,
  input: { ...(calendar ? { calendarId: calendar } : {}), startTime: `${dayOf(now - DAY, '-')}T00:00:00`, endTime: `${dayOf(now + EVENTS_AHEAD_DAYS * DAY, '-')}T00:00:00`, pageSize: EVENTS_PAGE, ...(pageToken ? { pageToken } : {}) },
});

const good = (reply: Reply | undefined): Body => {
  if (reply instanceof ConnectorError) throw reply;
  if (!reply) throw new ConnectorError('claude_silent', 'no answer');
  return reply;
};

async function ask(run: ClaudeRun, root: string, calls: Call[]): Promise<Reply[]> {
  const { code, out } = await run(root, calls);
  if (code === HELD) return calls.map(() => new ConnectorError('claude_limit', `held by the budget: ${short(out)}`));
  return repliesOf(out, calls);
}

// The connectors still on their way when the session began: asked once more, for these alone.
async function askTwice(run: ClaudeRun, root: string, calls: Call[]): Promise<Reply[]> {
  const first = await ask(run, root, calls);
  const again = calls.filter((_, at) => first[at] instanceof ConnectorError && (first[at] as ConnectorError).cause === 'claude_silent');
  if (!again.length) return first;
  const second = await ask(run, root, again);
  return first.map((reply, at) => (again.includes(calls[at]) ? second[again.indexOf(calls[at])] : reply));
}

// The pages after the first of a list, while MORE wants one: each a run of its own. Whether some were left unread.
async function further(run: ClaudeRun, root: string, first: Body, next: (token: string) => Call, more: (page: Body) => boolean): Promise<{ pages: Body[]; left: boolean }> {
  const pages = [first];
  for (let page = first; page.nextPageToken && more(page);) {
    if (pages.length >= PAGES_MAX) return { pages, left: true };
    [page] = (await askTwice(run, root, [next(String(page.nextPageToken))])).map(good);
    pages.push(page);
  }
  return { pages, left: false };
}

// One read of ASKS for ROOT, all of their first pages in one run: each source's items, or why it could not be read; and what
// it cost in tokens.
export async function readConnectors(root: string, asks: ConnectorAsk[], now: number, claude: ClaudeRun): Promise<{ read: Map<ConnectorCard, ConnectorRead | ConnectorError>; tokens: number }> {
  let tokens = 0;
  const run: ClaudeRun = async (...given) => {
    const ended = await claude(...given);
    tokens += tokensOf(ended.out);
    return ended;
  };
  const mail = asks.find((one) => one.spec.name === 'gmail');
  const agenda = asks.find((one) => one.spec.name === 'calendar');
  const query = mail ? mailQuery(mail.spec, mail.since) : '';
  const calendars = agenda ? (agenda.spec.calendars?.length ? agenda.spec.calendars.map((one) => (one === 'primary' ? '' : one)) : ['']) : [];
  const calls = [...(mail ? [threadsCall(query), LABELS] : []), ...calendars.map((calendar) => eventsCall(calendar, now))];
  const replies = calls.length ? await askTwice(run, root, calls) : [];
  const replyTo = (call: Call) => replies[calls.findIndex((one) => isDeepStrictEqual(one, call))];
  const read = new Map<ConnectorCard, ConnectorRead | ConnectorError>();
  const keep = async (name: ConnectorCard, reading: () => Promise<ConnectorRead>) => {
    try {
      read.set(name, await reading());
    } catch (error) {
      read.set(name, error instanceof ConnectorError ? error : new ConnectorError('claude_silent', error instanceof Error ? error.message : String(error)));
    }
  };
  if (mail) {
    await keep('gmail', async () => {
      const latest = (page: Body) => threadsOf(page).flatMap((thread) => messagesOf(thread)).map((message) => Number(message.internalDate) / 1000);
      const { pages, left } = await further(run, root, good(replyTo(threadsCall(query))), (token) => threadsCall(query, token), (page) => latest(page).every((at) => at >= mail.since));
      let names: Map<string, string> | null = null;
      try {
        names = labelsOf(good(replyTo(LABELS)));
      } catch {}
      const threads = pages.flatMap(threadsOf);
      const account = threads.map((thread) => openedAs(thread.viewUrl)).find(Boolean) || mail.account || '';
      const links = new Map(threads.map((thread) => [thread.id, thread.viewUrl ?? '']));
      const items = normalizeGmail(threads.flatMap((thread) => messagesOf(thread, account)), account, names ?? new Map()).filter((item) => item.at >= mail.since)
        .map((item) => (account ? item : { ...item, addressed: item.lastFrom === 'me' ? 'none' : '', link: links.get(item.externalId) || item.link }));
      return { items, account, labels: names && [...new Set(names.values())].sort((a, b) => a.localeCompare(b)), events: [], warning: left ? `Gmail: more than ${PAGES_MAX * THREADS_PAGE} threads, the oldest were not read` : '' };
    });
  }
  if (agenda) {
    await keep('calendar', async () => {
      const events: CalendarEvent[] = [];
      let left = false;
      for (const calendar of calendars) {
        const all = await further(run, root, good(replyTo(eventsCall(calendar, now))), (token) => eventsCall(calendar, now, token), () => true);
        events.push(...all.pages.flatMap(eventsOf));
        left ||= all.left;
      }
      const once = [...new Map(events.map((event) => [event.id, event])).values()];
      return {
        items: normalizeCalendar(once).filter((item) => item.at >= agenda.since), account: '', labels: [], events: normalizeDayEvents(once).sort((a, b) => a.start - b.start),
        warning: left ? `Google Calendar: more than ${PAGES_MAX * EVENTS_PAGE} events, the last ones were not read` : '',
      };
    });
  }
  return { read, tokens };
}
