// omac — the memory of the Dashboard's proposal cards (#989): "later" hides a card for
// LATER_SECONDS; a refusal holds until the subject changes, which the cockpit sees as another revision on the card.
// The rules that make the cards are in packages/code/web/src/proposals.ts; here only what you decided, in omac.db.

import type { DatabaseSync } from 'node:sqlite';

export const LATER_SECONDS = 30 * 86400;

export type Dismissal = { key: string; kind: 'later' | 'refuse'; revision: string; until: number };

export function dismiss(db: DatabaseSync, key: string, kind: string, revision: string, at: number): Dismissal {
  if (kind !== 'later' && kind !== 'refuse') throw new RangeError('kind: later or refuse');
  const until = kind === 'later' ? at + LATER_SECONDS : 0;
  db.prepare(`INSERT INTO proposal_dismissals (key, kind, revision, until, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET kind = excluded.kind, revision = excluded.revision, until = excluded.until, at = excluded.at`)
    .run(key, kind, revision, until, at);
  return { key, kind, revision, until };
}

// What still holds at NOW; the "later" that ended are forgotten.
export function dismissals(db: DatabaseSync, now: number): Dismissal[] {
  db.prepare(`DELETE FROM proposal_dismissals WHERE kind = 'later' AND until <= ?`).run(now);
  const rows = db.prepare('SELECT key, kind, revision, until FROM proposal_dismissals ORDER BY key').all() as Dismissal[];
  return rows.map(({ key, kind, revision, until }) => ({ key, kind, revision, until }));
}

export function dismissalsStamp(db: DatabaseSync): string {
  const row = db.prepare('SELECT COUNT(*) AS n, MAX(at) AS at FROM proposal_dismissals').get() as { n: number; at: number | null };
  return `${row.n}|${row.at ?? 0}`;
}
