// omac — the To-do feed's marks (#1540): what the user did to a card besides its ready action, by the card's key.
// Later puts it off to an hour (it leaves the feed and comes back then, the scheduler's `feed` pass telling the user);
// Dismiss sets it aside; thumbs up or down are kept for the triage's learning (#1507–#1509). The cards themselves come
// from their sources (the agents' proposals, the points that wait on the user, a product's cards): here only the marks.
// The only writer of feed_marks.

import type { DatabaseSync } from 'node:sqlite';

export type Vote = '' | 'up' | 'down';
export type FeedMark = { key: string; title: string; source: string; snoozedUntil: number | null; wokenAt: number | null; dismissedAt: number | null; vote: Vote; votedAt: number | null };
export type MarkChange = { later?: number | null; dismiss?: boolean; vote?: Vote; title?: string; source?: string };

export class Refused extends Error {}

const KEY = /^[a-z]+:[^\n]{1,300}$/;
const COLUMNS = 'key, title, source, snoozed_until AS snoozedUntil, woken_at AS wokenAt, dismissed_at AS dismissedAt, vote, voted_at AS votedAt';

export function getMark(db: DatabaseSync, key: string): FeedMark | null {
  return (db.prepare(`SELECT ${COLUMNS} FROM feed_marks WHERE key = ?`).get(key) as FeedMark | undefined) ?? null;
}

// One change to a card: put off to LATER (a time to come; null brings it back now), set aside, or a vote ('' takes it back).
export function markCard(db: DatabaseSync, key: string, change: MarkChange, at: number): FeedMark {
  if (!KEY.test(key)) throw new Refused('key: KIND:ID');
  if (change.later != null && change.later <= at) throw new Refused('later: a time to come');
  if (change.vote !== undefined && !['', 'up', 'down'].includes(change.vote)) throw new Refused('vote: up, down or empty');
  db.prepare('INSERT INTO feed_marks (key, at) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').run(key, at);
  if (change.title !== undefined) db.prepare('UPDATE feed_marks SET title = ? WHERE key = ?').run(change.title.slice(0, 300), key);
  if (change.source !== undefined) db.prepare('UPDATE feed_marks SET source = ? WHERE key = ?').run(change.source.slice(0, 40), key);
  if (change.later !== undefined) db.prepare('UPDATE feed_marks SET snoozed_until = ?, snoozed_at = ?, woken_at = NULL WHERE key = ?').run(change.later, change.later === null ? null : at, key);
  if (change.dismiss !== undefined) db.prepare('UPDATE feed_marks SET dismissed_at = ? WHERE key = ?').run(change.dismiss ? at : null, key);
  if (change.vote !== undefined) db.prepare('UPDATE feed_marks SET vote = ?, voted_at = ? WHERE key = ?').run(change.vote, change.vote ? at : null, key);
  db.prepare('UPDATE feed_marks SET at = ? WHERE key = ?').run(at, key);
  return getMark(db, key)!;
}

// A preview reads a base it does not migrate: without the table yet, no mark.
const hasTable = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'feed_marks'").get();

export function feedMarks(db: DatabaseSync): FeedMark[] {
  if (!hasTable(db)) return [];
  return db.prepare(`SELECT ${COLUMNS} FROM feed_marks ORDER BY key`).all() as FeedMark[];
}

export function feedMarksStamp(db: DatabaseSync): string {
  if (!hasTable(db)) return '';
  const row = db.prepare('SELECT COUNT(*) AS n, MAX(at) AS at FROM feed_marks').get() as { n: number; at: number | null };
  return `${row.n}|${row.at ?? 0}`;
}

// Whether a card is out of the feed at NOW: set aside, or put off to a time still to come.
export const outOfFeed = (mark: Pick<FeedMark, 'snoozedUntil' | 'dismissedAt'> | null | undefined, now: number): boolean =>
  !!mark && (mark.dismissedAt != null || (mark.snoozedUntil != null && mark.snoozedUntil > now));

// The scheduler's `feed` pass: the cards whose hour came, back in the feed (snoozed_until cleared), each once, for the
// notification that tells the user.
export function wakeDue(db: DatabaseSync, now: number): FeedMark[] {
  if (!hasTable(db)) return [];
  const due = db.prepare(`SELECT ${COLUMNS} FROM feed_marks WHERE snoozed_until IS NOT NULL AND snoozed_until <= ? AND dismissed_at IS NULL ORDER BY snoozed_until`).all(now) as FeedMark[];
  const woke = db.prepare('UPDATE feed_marks SET snoozed_until = NULL, woken_at = ?, at = ? WHERE key = ?');
  for (const mark of due) woke.run(now, now, mark.key);
  return due.map((mark) => ({ ...mark, snoozedUntil: null, wokenAt: now }));
}

// How the woken cards are told (#1900): `omac notify --phone later`, as every notification, so that the one rule of what
// disturbs the user (packages/base/core/disturb.ts) decides; its tap opens the card in the feed.
export const wokenNotices = (marks: FeedMark[], body: string): string[][] =>
  marks.map((mark) => ['notify', '--phone', 'later', mark.title || 'omac', body, `todo|${mark.key}`]);
