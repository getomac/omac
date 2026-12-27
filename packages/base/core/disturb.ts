// omac — the one rule of what disturbs the user (#1900): whether a notification may ring (the phone's ntfy, webhook, Web
// Push and APNs, the OS's notification of a background event, a watch's Slack message). By default
// (OMAC_NOTIFY_CARDS_ONLY=1) only a card of To do does: a task's point that arrives (plan, question, permission, report),
// a proposal that arrives, a card put off that comes back. Everything else stays silent, read in the inbox or the thread.
// OMAC_NOTIFY_CARDS_ONLY=0 is the former way: every event, OMAC_NOTIFY_HUMAN keeping to what needs the user and
// OMAC_NOTIFY_EVENTS to the events chosen. packages/base/lib/phone.sh and core.sh ask it (`disturb.ts EVENT`).

import fs from 'node:fs';

// The cards of To do: a task's point, a proposal, a card put off that comes back.
export const CARD_EVENTS = ['point', 'proposal', 'later'] as const;
// The former events, as OMAC_NOTIFY_EVENTS names them; a card's event is read as its former one there.
export const EVENTS = ['done', 'blocked', 'job-done', 'job-failed', 'ci', 'ready', 'inbox', 'later'] as const;
const FORMER: Record<string, string> = { point: 'blocked', proposal: 'inbox' };
const HUMAN = new Set(['blocked', 'ready', 'job-failed', 'inbox', 'later']);
const DAY = 24 * 3600;

export type NotifySettings = { cardsOnly: boolean; events: string[]; human: boolean };
// EVENT, and for a proposal how much it matters (#1506): an importance (0 to 3) and a deadline in epoch seconds. On the
// OS (os), the former way told every event: OMAC_NOTIFY_EVENTS and OMAC_NOTIFY_HUMAN were the phone's.
export type Note = { event: string; importance?: number | null; dueAt?: number | null; os?: boolean };

// A proposal reaches the phone when it is important or due within a day.
export const worthPushing = (importance: number, dueAt: number | null, now: number): boolean => importance >= 2 || (dueAt !== null && dueAt - now < DAY);

export function disturbs(note: Note, settings: NotifySettings, now: number): boolean {
  const { event } = note;
  if (event === 'proposal' && note.importance !== undefined && note.importance !== null && !worthPushing(note.importance, note.dueAt ?? null, now)) return false;
  if (settings.cardsOnly) return (CARD_EVENTS as readonly string[]).includes(event);
  if (note.os) return true;
  const former = FORMER[event] ?? event;
  if (settings.human) return HUMAN.has(former);
  return !settings.events.length || settings.events.includes(former);
}

const settingsFrom = (read: (key: string) => string | undefined): NotifySettings => ({
  cardsOnly: (read('OMAC_NOTIFY_CARDS_ONLY') ?? '1') !== '0',
  events: (read('OMAC_NOTIFY_EVENTS') ?? '').split(/\s+/).filter(Boolean),
  human: read('OMAC_NOTIFY_HUMAN') === '1',
});

// The settings as an environment has them (bash sourced config.sh).
export const notifySettingsOfEnv = (env: NodeJS.ProcessEnv): NotifySettings => settingsFrom((key) => env[key]);

// The settings as config.sh's TEXT sets them last (a comment is not a setting).
export function notifySettingsOf(text: string): NotifySettings {
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^\s*(?:export\s+)?(OMAC_NOTIFY_[A-Z_]+)=(?:"([^"]*)"|'([^']*)'|([^\s#]*))/.exec(line);
    if (match) values.set(match[1], match[2] ?? match[3] ?? match[4] ?? '');
  }
  return settingsFrom((key) => values.get(key));
}

// The settings of the config.sh at FILE, read each time so that Settings apply at once; the defaults without one.
export function notifySettingsAt(file: string): NotifySettings {
  try {
    return notifySettingsOf(fs.readFileSync(file, 'utf8'));
  } catch {
    return notifySettingsOf('');
  }
}

// `disturb.ts EVENT [os]`: 0 when EVENT disturbs the user under the environment's settings (on the OS with os), 1 when it
// stays silent.
if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  const [event = '', channel = ''] = process.argv.slice(2);
  process.exitCode = event && disturbs({ event, os: channel === 'os' }, notifySettingsOfEnv(process.env), Date.now() / 1000) ? 0 : 1;
}
