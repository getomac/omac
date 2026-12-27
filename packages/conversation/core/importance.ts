// omac — how much what waits on the user matters (#1506): an importance, 0 (noise) to 3 (critical), and a deadline. An
// agent gives them with propose or inbox_post; the cockpit ranks by them (packages/cockpit/web/src/rank.ts), and a proposal
// reaches the phone only when important or due within a day (disturb.ts).

export type Importance = 0 | 1 | 2 | 3;

export class BadImportance extends Error {}

export function importanceOf(value: unknown): Importance | null {
  if (value === undefined || value === null || value === '') return null;
  const level = Number(value);
  if (!Number.isInteger(level) || level < 0 || level > 3) throw new BadImportance(`importance: 0 (noise) to 3 (critical), not ${String(value)}`);
  return level as Importance;
}

// An ISO date or date-time, in epoch seconds; a date alone is due at the end of that day, local time.
export function dueAtOf(due: unknown): number | null {
  if (due === undefined || due === null || String(due).trim() === '') return null;
  const text = String(due).trim();
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T23:59:59`).getTime() : Date.parse(text);
  if (Number.isNaN(ms)) throw new BadImportance(`due: an ISO date (2026-12-01) or date-time, not ${text}`);
  return ms / 1000;
}

// Whether one reaches the phone is the rule of what disturbs the user (packages/base/core/disturb.ts).
export { worthPushing } from '@omac/base/disturb.ts';
