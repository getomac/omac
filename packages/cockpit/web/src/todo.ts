// omac — the To-do feed (#1540) without React: which cards are in the feed at an hour, in the order of what waits on the
// user (rank.ts, #1506), those put off, those done today still shown struck through, how many wait (the only badge),
// and the hours Later offers.
import { rankedBy } from './rank.ts';

export type FeedSource = 'gmail' | 'asana' | 'slack' | 'calendar' | 'omac';
// The app a card's row shows (#1758): a mail, a Slack message, an Asana change, an event, a PR to merge, a task to start,
// something to do by hand, an agent waiting.
export type TodoApp = 'gmail' | 'slack' | 'asana' | 'calendar' | 'merge' | 'task' | 'manual' | 'agent';
export type TodoFilter = 'all' | 'agents' | 'proposals' | 'calendar' | 'routines';
export const TODO_FILTERS: TodoFilter[] = ['all', 'agents', 'proposals', 'calendar', 'routines'];

// A card's marks, kept by the server (packages/conversation/core/feed.ts).
export type FeedMark = { key: string; title: string; source: string; snoozedUntil: number | null; wokenAt: number | null; dismissedAt: number | null; vote: '' | 'up' | 'down'; votedAt: number | null };

// A card of the feed: its key (proposal:ID, point:ID, a product's), its filter and app, its title and where it comes from,
// how much it matters and its deadline (rank.ts), when it began to wait (0: not known), and when it was settled (done, refused) if it was.
// Its row (#1758) says its app, its project, its kind (« message Slack ») and a detail (a channel, #12).
export type TodoItem = {
  key: string; filter: Exclude<TodoFilter, 'all'>; source: FeedSource; title: string; from: string; importance: number; dueAt: number | null; createdAt: number; settledAt?: number | null;
  app?: TodoApp; project?: string; kind?: string; detail?: string;
};

// The greeting: Hello before 6 pm, Good evening after, by the first name the user set (OMAC_USER_NAME), '' for none.
export function greetingOf(hour: number, name: string): { part: 'day' | 'evening'; name: string } {
  return { part: hour < 18 ? 'day' : 'evening', name: name.trim() };
}

const dayOf = (seconds: number) => new Date(seconds * 1000).toDateString();

// A settled card goes under « Done today » the day it was settled; then to the History (#1560).
export const settledToday = (settledAt: number, now: number) => dayOf(settledAt) === dayOf(now);
const shownSettled = (item: TodoItem, now: number) => item.settledAt != null && settledToday(item.settledAt, now);

export type TodoFeed<T extends TodoItem> = { feed: T[]; done: T[]; later: (T & { until: number })[]; pending: number };

// The card to open once KEY is decided: the next one still waiting in the order the list had (BEFORE), else the first
// waiting now; '' when nothing waits.
export function nextWaiting(before: string[], key: string, waiting: string[]): string {
  const still = new Set(waiting);
  return before.slice(before.indexOf(key) + 1).find((one) => still.has(one)) ?? waiting[0] ?? '';
}

// The keys out of the feed at NOW: a card put off until later, or set aside; another view of the same cards (a project's
// home page) leaves them out too.
export function offFeed(marks: FeedMark[], now: number): Set<string> {
  return new Set(marks.filter((mark) => mark.dismissedAt || (mark.snoozedUntil != null && mark.snoozedUntil > now)).map((mark) => mark.key));
}

// The feed at NOW: what waits, first by importance and urgency; DONE, the cards settled today, the last settled first;
// the cards put off, the nearest first; a card set aside nowhere. pending counts what waits on a gesture, whatever the
// filter. PROJECT keeps one project's cards ('' all of them, #2010).
export function todoFeed<T extends TodoItem>(items: T[], marks: FeedMark[], now: number, filter: TodoFilter = 'all', project = ''): TodoFeed<T> {
  const byKey = new Map(marks.map((mark) => [mark.key, mark]));
  const kept = items.filter((item) => !byKey.get(item.key)?.dismissedAt);
  const waiting = kept.filter((item) => item.settledAt == null);
  const later = waiting.flatMap((item) => {
    const until = byKey.get(item.key)?.snoozedUntil;
    return until != null && until > now ? [{ ...item, until }] : [];
  }).sort((a, b) => a.until - b.until);
  const off = new Set(later.map((item) => item.key));
  const inFeed = waiting.filter((item) => !off.has(item.key));
  const settled = kept.filter((item) => shownSettled(item, now)).sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0));
  const matches = (item: TodoItem) => (filter === 'all' || item.filter === filter) && (!project || item.project === project);
  const ranked = rankedBy(inFeed, (item) => ({ importance: item.importance, dueAt: item.dueAt, createdAt: item.createdAt }), now);
  return { feed: ranked.filter(matches), done: settled.filter(matches), later: later.filter(matches), pending: inFeed.length };
}

// The projects of the cards that wait, each with how many, the one with the most first (the panel's « By project »).
export function todoProjects(feed: TodoItem[]): { project: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const { project } of feed) if (project) counts.set(project, (counts.get(project) ?? 0) + 1);
  return [...counts].map(([project, count]) => ({ project, count })).sort((a, b) => b.count - a.count || a.project.localeCompare(b.project));
}

const dayAt = (now: number, days: number, hour: number) => {
  const date = new Date(now * 1000);
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date.getTime() / 1000;
};
export const tomorrowMorning = (now: number) => dayAt(now, 1, 9);

export type LaterKey = 'hour' | 'tonight' | 'tomorrow' | 'monday' | 'week';
// The hours Later offers from NOW (local time), in their order: in an hour, tonight 6 pm while it is to come, tomorrow 9 am,
// next Monday 9 am unless that is tomorrow, in a week at 9 am unless that is that Monday.
export function laterChoices(now: number): { key: LaterKey; at: number }[] {
  const tomorrow = tomorrowMorning(now);
  const monday = dayAt(now, ((8 - new Date(now * 1000).getDay()) % 7) || 7, 9);
  const week = dayAt(now, 7, 9);
  const choices: { key: LaterKey; at: number }[] = [{ key: 'hour', at: now + 3600 }];
  if (dayAt(now, 0, 18) > now) choices.push({ key: 'tonight', at: dayAt(now, 0, 18) });
  choices.push({ key: 'tomorrow', at: tomorrow });
  if (monday !== tomorrow) choices.push({ key: 'monday', at: monday });
  if (week !== monday) choices.push({ key: 'week', at: week });
  return choices;
}

// A date picked (a datetime-local's value), null while it is empty or past.
export function laterAt(now: number, picked: string): number | null {
  const at = new Date(picked).getTime() / 1000;
  return at > now ? at : null;
}

// Where Enter has its own action: a field, a button, a link, a fold.
const OWN_ENTER = 'input, textarea, select, [contenteditable="true"], button, a[href], summary, [role="button"]';

/** Whether Enter pressed on TARGET accepts the card on top: from the page itself, a row of the list or anywhere in that card, except where Enter has its own action. */
export function enterAccepts(target: Element): boolean {
  const own = target.closest(OWN_ENTER);
  if (own) return own.matches('.ld-row');
  return target.matches('body') || target.closest('.deck-slot[data-depth="0"]') !== null;
}
