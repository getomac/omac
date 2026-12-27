// omac — the tasks set aside (#911): park keeps a worktree, its branch and its PR as they are, out of the
// flow until unpark (packages/code/core/flows.ts): no Needs you, no loop step, no automatic fix, no slot of OMAC_MAX_AGENTS.
// One row per task in omac.db (state_rows, domain parked: its root, branch, the PR open when it was set aside,
// drafted 1 when park turned that PR into a draft, since when), written here only; the state file `parked` is
// its projection, which the bash reads (state_tasks gives such a task held=parked and the stage parked).
// A removed worktree forgets its row (project_worktree_drop): `node packages/code/core/parked.ts STATE_DIR forget PATH`.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { applyRows, tableRows, type Row } from '@omac/base/store.ts';

export type Parking = { db: DatabaseSync; dir: string; action?: string | null };

export const parkedRows = (db: DatabaseSync): Row[] => tableRows(db, 'parked');

export const parkedOf = (db: DatabaseSync, worktree: string): Row | undefined => parkedRows(db).find((row) => row.path === worktree);

function keep({ db, dir, action = null }: Parking, rows: Row[]) {
  applyRows(db, 'parked', rows, Date.now() / 1000, 'cockpit', action);
}

// The task set aside, or its row brought up to date: what park knew already (drafted, since) is kept.
export function parkTask(parking: Parking, row: { path: string; root: string; branch: string; pr: string }) {
  const rows = parkedRows(parking.db);
  const was = rows.find((one) => one.path === row.path);
  const kept: Row = { ...row, drafted: was?.drafted === '1' ? '1' : '0', since: was?.since ?? String(Math.trunc(Date.now() / 1000)) };
  keep(parking, [...rows.filter((one) => one.path !== row.path), kept]);
}

// Park turned the task's PR into a draft: unpark makes it ready for review again.
export function parkedDrafted(parking: Parking, worktree: string) {
  keep(parking, parkedRows(parking.db).map((one) => (one.path === worktree ? { ...one, drafted: '1' } : one)));
}

export function unparkTask(parking: Parking, worktree: string) {
  const rows = parkedRows(parking.db);
  if (rows.some((one) => one.path === worktree)) keep(parking, rows.filter((one) => one.path !== worktree));
}

if (runAsCommand(import.meta)) {
  const [dir, command, worktree] = process.argv.slice(2);
  if (command !== 'forget' || !dir || !worktree) {
    console.error('usage: parked.ts STATE_DIR forget PATH');
    process.exitCode = 2;
  } else {
    const db = openDatabase(path.join(dir, 'omac.db'));
    try {
      unparkTask({ db, dir }, worktree);
    } finally {
      db.close();
    }
  }
}
