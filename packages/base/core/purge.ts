// omac — the purges of what grows without end in omac's state (#1846): each rule belongs to the module that writes what it
// removes (a table, a folder) and is registered here; omac serve runs them all once a day, right after the day's copy of
// omac.db (startDailyBackups), so a purge always follows a copy. A rule that fails is said and stops no other.

import type { DatabaseSync } from 'node:sqlite';

export type PurgeRule = (db: DatabaseSync, at: number) => number | Promise<number>;

const RULES = new Map<string, PurgeRule>();

export function registerPurge(name: string, rule: PurgeRule) {
  RULES.set(name, rule);
}

export async function runPurges(db: DatabaseSync, at: number, rules: Map<string, PurgeRule> = RULES) {
  const results: { name: string; removed: number; error?: string }[] = [];
  for (const [name, rule] of rules) {
    try {
      results.push({ name, removed: await rule(db, at) });
    } catch (error) {
      results.push({ name, removed: 0, error: (error as Error).message });
    }
  }
  return results;
}
