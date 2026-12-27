// omac — To read (#1560, the Inbox before it, #1088) without React: its rows, what the search and « Unread » keep of
// them, and a row's time.
import { createStore } from './store.ts';

export type MailItem = { key: string; source: string; from: string; title: string; excerpt: string; at: number; unread: boolean };

// To read's search and « Unread »; its folder and the row open are in the address (route.ts).
export const mailbox = createStore({ query: '', unread: false });

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// A line of plain text from a Markdown body, short enough for a row.
export function excerptOf(text: string, length = 160): string {
  const plain = text.replace(/```[\s\S]*?```/g, ' ').replace(/[`*_>#~[\]]|\(http[^)]*\)/g, '').replace(/^\s*[-+]\s+/gm, '').replace(/\s+/g, ' ').trim();
  return plain.length > length ? `${plain.slice(0, length - 1).trimEnd()}…` : plain;
}

// What « Unread » and every word of the search keep, the latest first.
export function shownMail<T extends MailItem>(items: T[], { query, unread }: { query: string; unread: boolean }): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return items
    .filter((item) => !unread || item.unread)
    .filter((item) => {
      const text = fold(`${item.from} ${item.title} ${item.excerpt}`);
      return words.every((word) => text.includes(word));
    })
    .sort((left, right) => right.at - left.at || left.key.localeCompare(right.key));
}

export const unreadOf = (items: MailItem[]) => items.filter((item) => item.unread).length;

// A row's time: the hour today, the day before.
export function mailWhen(at: number, lang: string, now = Date.now()): string {
  if (!at) return '';
  const date = new Date(at * 1000);
  const today = new Date(now).toDateString() === date.toDateString();
  return today ? date.toLocaleTimeString(lang || [], { hour: '2-digit', minute: '2-digit' }) : date.toLocaleDateString(lang || [], { day: 'numeric', month: 'short' });
}

// A row of the journal (#1760): the sends of one title on one day, its latest on top, the earlier ones under it.
export type JournalRow<T extends MailItem> = { latest: T; earlier: T[]; unread: boolean };
// A day of the journal: today, yesterday, else the start of that day (seconds), and its rows the latest first.
export type JournalDay<T extends MailItem> = { when: 'today' | 'yesterday' | number; rows: JournalRow<T>[] };

const dayStart = (ms: number) => {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

// The journal's days as the mockup groups them: by local day, then one row per title of that day.
export function journalDays<T extends MailItem>(items: T[], now = Date.now()): JournalDay<T>[] {
  const today = dayStart(now);
  const yesterday = dayStart(today - 1);
  const days = new Map<number, Map<string, T[]>>();
  for (const item of [...items].sort((left, right) => right.at - left.at || left.key.localeCompare(right.key))) {
    const day = dayStart(item.at * 1000);
    const titles = days.get(day) ?? days.set(day, new Map()).get(day)!;
    const title = item.title.trim();
    titles.set(title, [...(titles.get(title) ?? []), item]);
  }
  return [...days].map(([day, titles]) => ({
    when: day === today ? 'today' : day === yesterday ? 'yesterday' : day / 1000,
    rows: [...titles.values()].map(([latest, ...earlier]) => ({ latest, earlier, unread: [latest, ...earlier].some((one) => one.unread) })),
  }));
}

export const unreadRows = (days: JournalDay<MailItem>[]) => days.reduce((sum, day) => sum + day.rows.filter((row) => row.unread).length, 0);

// The row holding a send, by its key (the address keeps the send open, a new one may have come on top since).
export const rowOf = <T extends MailItem>(days: JournalDay<T>[], key: string) =>
  days.flatMap((day) => day.rows).find((row) => row.latest.key === key || row.earlier.some((one) => one.key === key));
