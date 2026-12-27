// omac — whether a task's work is merged, as GitHub states it in the prs table (packages/code/core/github.ts writes it;
// #1844: the rule is the Core's, the bash's loop_do_merged asks it here): a PR of the repo itself, not a fork's homonym,
// merged from the task's branch at the task's commit (any commit when either is unknown); without a branch, the task's
// PR by its number.
//
// `node prMerged.ts DATABASE ROOT BRANCH HEAD`: exit 0 merged, 1 not.

import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';

const known = (value: string | undefined) => !!value && value !== '-';

export function prMerged(db: DatabaseSync, root: string, { branch, head, number }: { branch?: string; head?: string; number?: number }): boolean {
  if (known(branch)) {
    const rows = db.prepare("SELECT head FROM prs WHERE root = ? AND branch = ? AND state = 'merged' AND fork = 0").all(root, branch!) as { head: string }[];
    return rows.some((row) => !known(row.head) || !known(head) || row.head === head);
  }
  if (!number) return false;
  return !!db.prepare("SELECT 1 FROM prs WHERE root = ? AND number = ? AND state = 'merged' AND fork = 0").get(root, number);
}

// The same, read from the database file DATABASE; false when it is missing or unreadable.
export function prMergedIn(database: string, root: string, given: { branch?: string; head?: string; number?: number }): boolean {
  if (!database || !fs.existsSync(database)) return false;
  const db = openDatabase(database, { migrating: false });
  try {
    return prMerged(db, root, given);
  } catch {
    return false;
  } finally {
    db.close();
  }
}

if (runAsCommand(import.meta)) {
  const [database = '', root = '', branch = '', head = ''] = process.argv.slice(2);
  process.exitCode = prMergedIn(database, root, { branch, head }) ? 0 : 1;
}
