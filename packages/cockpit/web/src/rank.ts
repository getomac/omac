// omac — the order of what waits on the user (#1506, docs/TRIAGE.md): by importance and urgency, not by date. The score
// is computed here because it depends on the hour (a deadline that comes near rises); importance and due come from the
// agent that proposed or wrote. Equal scores: the nearest deadline, then the oldest.

export type Waiting = { importance: number; dueAt: number | null; createdAt: number; affinity?: number };

const HOUR = 3600;
const DAY = 24 * HOUR;

export function urgency(dueAt: number | null, now: number): number {
  if (dueAt === null) return 0;
  const left = dueAt - now;
  if (left <= 0) return 12;
  if (left <= 4 * HOUR) return 10;
  if (left <= DAY) return 8;
  if (left <= 3 * DAY) return 4;
  if (left <= 7 * DAY) return 2;
  return 0;
}

export function rankScore(item: Waiting, now: number): number {
  const waitedDays = Math.max(0, (now - item.createdAt) / DAY);
  const affinity = Math.max(-3, Math.min(3, item.affinity ?? 0));
  return item.importance * 10 + urgency(item.dueAt, now) + Math.min(5, Math.floor(waitedDays)) + affinity;
}

export function ranked<T extends Waiting>(items: T[], now: number): T[] {
  return [...items].sort((a, b) => rankScore(b, now) - rankScore(a, now) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.createdAt - b.createdAt);
}

// ranked for things of another shape: weigh gives each its importance, deadline and creation.
export function rankedBy<T>(items: T[], weigh: (item: T) => Waiting, now: number): T[] {
  return ranked(items.map((item) => ({ ...weigh(item), item })), now).map(({ item }) => item);
}
