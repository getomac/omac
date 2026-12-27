// omac — the projects pinned in the cockpit's rail (#1934), per workspace, in the order they were pinned: one list in the
// Core, so that the Mac, the phone and the app show the same pins. Kept under each project's root; this file is the only
// writer of project_pins. A pin follows `omac project move` (projectMove.ts) and goes with its project (124.sql's trigger).

import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './db.ts';

const hasTable = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_pins'").get();

// The roots pinned in each workspace, in their order; none on a base not migrated yet (a worktree's preview).
export function projectPins(db: DatabaseSync): Record<string, string[]> {
  if (!hasTable(db)) return {};
  const pins: Record<string, string[]> = {};
  for (const row of db.prepare('SELECT workspace, root FROM project_pins ORDER BY workspace, position').all() as { workspace: string; root: string }[]) {
    (pins[row.workspace] ??= []).push(row.root);
  }
  return pins;
}

// The workspace's pins become ROOTS, in that order, each once; the roots KNOWN does not take are left out (a pin of a
// project gone since). Returns the list kept.
export function setProjectPins(db: DatabaseSync, workspace: string, roots: string[], known: (root: string) => boolean): string[] {
  const kept = [...new Set(roots)].filter(known);
  transaction(db, () => {
    db.prepare('DELETE FROM project_pins WHERE workspace = ?').run(workspace);
    const insert = db.prepare('INSERT INTO project_pins (workspace, root, position) VALUES (?, ?, ?)');
    kept.forEach((root, position) => insert.run(workspace, root, position));
  });
  return kept;
}
