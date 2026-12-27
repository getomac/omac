// omac — the colour of each project: a slot of the cockpit's palette (--project-0 … --project-14), given once and kept
// in project_colors (sole writer), under the project's root: its label is only shown, renamed without losing its colour
// (#1521). A row still under a label from before is moved to its root the first time it is read. A new project takes a slot no current project holds, the lowest first; once all are
// taken, the least held, from 0 again. A project coloured before this table keeps the slot its name hashed to, when
// still free, so the colours already seen move as little as possible. Its icon (#2011, projectIcons.ts) is kept in the same
// row: given at the first read, one no other project has while there are some, then only changed by the user.

import type { DatabaseSync } from 'node:sqlite';
import { assignIcons, isProjectIcon, type ProjectIconName } from './projectIcons.ts';

export const PROJECT_SLOTS = 15;

// The slot packages/cockpit/web/src/model.ts hashed a name to before the colours were given: the same djb2.
export function hashedSlot(name: string): number {
  let hash = 5381;
  for (const ch of name) hash = (Math.imul(hash, 33) + ch.codePointAt(0)!) >>> 0;
  return hash % PROJECT_SLOTS;
}

// The slots of PROJECTS, in their order: KNOWN keeps its own; each other one, the hashed slot when FIRST_TIME and no
// current project holds it, else the least held, the lowest first.
export function assignSlots(projects: string[], known: Record<string, number>, firstTime: boolean): Record<string, number> {
  const slots: Record<string, number> = {};
  const held = Array(PROJECT_SLOTS).fill(0);
  for (const project of projects) {
    if (known[project] === undefined) continue;
    slots[project] = known[project];
    held[known[project]] += 1;
  }
  for (const project of projects) {
    if (slots[project] !== undefined) continue;
    const hashed = hashedSlot(project);
    const slot = firstTime && held[hashed] === 0 ? hashed : held.indexOf(Math.min(...held));
    slots[project] = slot;
    held[slot] += 1;
  }
  return slots;
}

const hasTable = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_colors'").get();
const hasIcons = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM pragma_table_info('project_colors') WHERE name = 'icon'").get();

export function projectColorsStamp(db: DatabaseSync): string {
  if (!hasTable(db)) return '';
  const row = db.prepare('SELECT COUNT(*) AS n, TOTAL(slot) AS total FROM project_colors').get() as { n: number; total: number };
  const icons = hasIcons(db) ? db.prepare('SELECT project, icon FROM project_colors ORDER BY project').all() : [];
  return `${row.n}|${row.total}|${JSON.stringify(icons)}`;
}

export type ColoredProject = { label: string; root: string };

// The slot of each of PROJECTS, by label, giving one to those without and keeping it under their root.
// A preview reads a base it does not migrate: without the table, no slot, and the cockpit hashes the names.
export function projectColors(db: DatabaseSync, projects: ColoredProject[]): Record<string, number> {
  if (!hasTable(db)) return {};
  const rows = db.prepare('SELECT project, slot FROM project_colors').all() as { project: string; slot: number }[];
  const held = Object.fromEntries(rows.map((row) => [row.project, row.slot]));
  const known: Record<string, number> = {};
  for (const { label, root } of projects) {
    const slot = held[root] ?? held[label];
    if (slot !== undefined) known[label] = slot;
  }
  const slots = assignSlots(projects.map((project) => project.label), known, rows.length === 0);
  const insert = db.prepare('INSERT INTO project_colors (project, slot) VALUES (?, ?) ON CONFLICT (project) DO NOTHING');
  const moveToRoot = db.prepare('UPDATE project_colors SET project = ? WHERE project = ?');
  for (const { label, root } of projects) {
    if (held[root] !== undefined) continue;
    if (held[label] !== undefined) moveToRoot.run(root, label);
    else insert.run(root, slots[label]);
  }
  return slots;
}

// The icon of each of PROJECTS, by label, giving one to those without. A base not migrated yet (a preview) has none, and
// the cockpit takes one from the name.
export function projectIcons(db: DatabaseSync, projects: ColoredProject[]): Record<string, ProjectIconName> {
  if (!hasTable(db) || !hasIcons(db)) return {};
  projectColors(db, projects);
  const held = new Map((db.prepare('SELECT project, icon FROM project_colors').all() as { project: string; icon: string }[]).map((row) => [row.project, row.icon]));
  const icons = assignIcons(projects.map((project) => project.root), Object.fromEntries(held));
  const keep = db.prepare('UPDATE project_colors SET icon = ? WHERE project = ?');
  for (const { root } of projects) if (held.get(root) !== icons[root]) keep.run(icons[root], root);
  return Object.fromEntries(projects.map(({ label, root }) => [label, icons[root]]));
}

// The icon the user picked for the project at ROOT, coloured already (its icon is shown to be changed); false when ICON is
// not one of the set or the project has no colour yet.
export function setProjectIcon(db: DatabaseSync, root: string, icon: string): boolean {
  if (!isProjectIcon(icon)) return false;
  return db.prepare('UPDATE project_colors SET icon = ? WHERE project = ?').run(icon, root).changes > 0;
}
