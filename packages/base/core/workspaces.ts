// omac — the workspaces (#1679, docs/WORKSPACES.md): a name and a colour slot (the projects' palette), and the defaults its projects take
// for the keys they do not set themselves (their Claude account or pool, GitHub account, machine). A project belongs to the
// workspace its PROJECT_WORKSPACE names; to `work` (« Travail ») when it names none, or one removed since. This file is
// the only writer of the `workspaces` table; projectSettings.ts calls it (its OPs workspace-save, workspace-remove,
// workspaces) and applies the defaults where a task reads its settings (effectiveSettings, the projection).
// A workspace also changes the claude.ai connectors of the metiers for its projects (connectors, #1684): metiers.ts
// applies them between the metier's and the project's own. Workspaces split what the cockpit shows, the accounts, the
// metiers and the quotas, not the files: every agent runs as the same user.

import type { DatabaseSync } from 'node:sqlite';

export const DEFAULT_WORKSPACE = 'work';
export const WORKSPACE_KEY = 'PROJECT_WORKSPACE';
// What a workspace gives its projects: the account they work with and the machine they run on.
export const WORKSPACE_DEFAULT_KEYS = ['PROJECT_CLAUDE_CONFIG_DIR', 'PROJECT_AGENT_POOL', 'PROJECT_GH_USER', 'PROJECT_WORKER'] as const;
const COLOR_SLOTS = 15;

// What a workspace changes of a metier's claude.ai connectors for its projects' agents, by the metier's name (#1684).
export type ConnectorChange = { add: string[]; remove: string[] };
export type WorkspaceConnectors = Record<string, ConnectorChange>;
export type Workspace = { id: string; name: string; color: number; position: number; settings: Record<string, string>; phone: boolean; connectors: WorkspaceConnectors };

export class WorkspaceRefused extends Error {}

type Row = { id: string; name: string; color: number; position: number; settings: string; phone: number; connectors?: string };

const parse = (row: Row): Workspace => ({
  id: row.id, name: row.name, color: row.color, position: row.position, phone: row.phone !== 0,
  settings: JSON.parse(row.settings) as Record<string, string>,
  connectors: readConnectors(row.connectors),
});

const TRAVAIL: Workspace = { id: DEFAULT_WORKSPACE, name: 'Travail', color: 0, position: 0, settings: {}, phone: true, connectors: {} };

// The workspaces in their order; Travail alone on a base not migrated yet (a worktree's preview reads omac.db as it is),
// no connectors changed on one before #1684's column.
export function listWorkspaces(db: DatabaseSync): Workspace[] {
  try {
    return (db.prepare('SELECT * FROM workspaces ORDER BY position, name').all() as Row[]).map(parse);
  } catch (error) {
    if (/no such table/.test((error as Error).message)) return [TRAVAIL];
    throw error;
  }
}

const METIER_NAME = /^[a-z0-9][a-z0-9_-]*$/;
const CONNECTOR = /^\S+$/;
const connectorKey = (name: string) => name.replace(/^claude\.ai /, '').replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase();
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && CONNECTOR.test(one.trim())).map((one) => one.trim()) : []);

// The connectors a workspace changes, as stored; what does not read is no change.
function readConnectors(text: string | undefined): WorkspaceConnectors {
  try {
    const raw = JSON.parse(text || '{}') as Record<string, { add?: unknown; remove?: unknown }>;
    return Object.fromEntries(Object.entries(raw).filter(([name, change]) => METIER_NAME.test(name) && change && typeof change === 'object')
      .map(([name, change]) => [name, { add: strings(change.add), remove: strings(change.remove) }]));
  } catch {
    return {};
  }
}

// The connectors the workspace ID adds to or removes from the metier NAME for its projects' agents (Settings ›
// Workspaces, #1684), a project's own change winning over it: what both lists name is removed, duplicates dropped;
// both empty, the entry goes. Refused: an unknown workspace, a metier name or a connector the registry would not take.
export function setWorkspaceConnectors(db: DatabaseSync, input: { id?: unknown; name?: unknown; add?: unknown; remove?: unknown }): Workspace {
  const id = typeof input.id === 'string' ? input.id : '';
  const current = listWorkspaces(db).find((one) => one.id === id);
  if (!current) throw new WorkspaceRefused(`No workspace ${id}.`);
  const name = typeof input.name === 'string' ? input.name : '';
  if (!METIER_NAME.test(name)) throw new WorkspaceRefused(`Not a metier name: ${name}.`);
  for (const list of [input.add ?? [], input.remove ?? []]) {
    if (!Array.isArray(list) || list.some((one) => typeof one !== 'string' || !CONNECTOR.test(one.trim()))) throw new WorkspaceRefused('A connector is one word.');
  }
  const once = (names: string[]) => names.filter((one, index) => names.findIndex((other) => connectorKey(other) === connectorKey(one)) === index);
  const remove = once(strings(input.remove));
  const removed = new Set(remove.map(connectorKey));
  const add = once(strings(input.add)).filter((one) => !removed.has(connectorKey(one)));
  const connectors = { ...current.connectors };
  if (add.length || remove.length) connectors[name] = { add, remove };
  else delete connectors[name];
  const sorted = Object.fromEntries(Object.entries(connectors).sort(([a], [b]) => a.localeCompare(b)));
  db.prepare('UPDATE workspaces SET connectors = ? WHERE id = ?').run(JSON.stringify(sorted), id);
  return resolveWorkspace(db, id);
}

// The workspace ID names, `work` when ID is empty or names none any more.
export function resolveWorkspace(db: DatabaseSync, id: string | undefined): Workspace {
  const all = listWorkspaces(db);
  return all.find((one) => one.id === id) ?? all.find((one) => one.id === DEFAULT_WORKSPACE) ?? TRAVAIL;
}

// The settings a project takes from its workspace: the workspace's defaults, its own winning key by key. Pure, so that the
// projection, effectiveSettings and the tests share it.
export function withWorkspaceDefaults(own: Record<string, string>, workspace: Pick<Workspace, 'settings'>): Record<string, string> {
  return { ...workspace.settings, ...own };
}

// The defaults of a workspace that a project with SETTINGS does not set itself, what the projection adds to its lines.
export function inheritedDefaults(settings: Record<string, string>, workspace: Pick<Workspace, 'settings'>): Record<string, string> {
  return Object.fromEntries(Object.entries(workspace.settings).filter(([key, value]) => value !== '' && !(key in settings)));
}

const slugOf = (name: string) => name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';

function checkDefaults(settings: unknown): Record<string, string> {
  if (settings === undefined) return {};
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new WorkspaceRefused('The defaults are an object of KEY: value.');
  const checked: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!(WORKSPACE_DEFAULT_KEYS as readonly string[]).includes(key)) throw new WorkspaceRefused(`Not a default of a workspace: ${key} (${WORKSPACE_DEFAULT_KEYS.join(', ')}).`);
    if (typeof value !== 'string' || value.length > 20000) throw new WorkspaceRefused(`${key}: a string.`);
    checked[key] = value;
  }
  return checked;
}

// A workspace created (no id) or changed: its name, colour slot, defaults (an empty value unsets the key) and phone.
export function saveWorkspace(db: DatabaseSync, input: { id?: unknown; name?: unknown; color?: unknown; settings?: unknown; phone?: unknown }): Workspace {
  const id = typeof input.id === 'string' ? input.id : '';
  const current = id ? listWorkspaces(db).find((one) => one.id === id) : undefined;
  if (id && !current) throw new WorkspaceRefused(`No workspace ${id}.`);
  const name = typeof input.name === 'string' ? input.name.trim() : current?.name ?? '';
  if (!name || name.length > 60 || /[\t\n\r]/.test(name)) throw new WorkspaceRefused('A workspace needs a name, on one line, of 60 characters at most.');
  const taken = listWorkspaces(db).find((one) => one.name.toLowerCase() === name.toLowerCase() && one.id !== current?.id);
  if (taken) throw new WorkspaceRefused(`A workspace is already named ${taken.name}.`);
  const color = input.color === undefined ? current?.color ?? listWorkspaces(db).length % COLOR_SLOTS : Number(input.color);
  if (!Number.isInteger(color) || color < 0 || color >= COLOR_SLOTS) throw new WorkspaceRefused(`A colour is a slot from 0 to ${COLOR_SLOTS - 1}.`);
  const settings = { ...(current?.settings ?? {}) };
  for (const [key, value] of Object.entries(checkDefaults(input.settings))) {
    if (value === '') delete settings[key];
    else settings[key] = value;
  }
  const phone = input.phone === undefined ? current?.phone ?? true : input.phone === true || input.phone === 1 || input.phone === '1';
  if (current) {
    db.prepare('UPDATE workspaces SET name = ?, color = ?, settings = ?, phone = ? WHERE id = ?')
      .run(name, color, JSON.stringify(settings), phone ? 1 : 0, current.id);
    return resolveWorkspace(db, current.id);
  }
  const ids = new Set(listWorkspaces(db).map((one) => one.id));
  let fresh = slugOf(name);
  for (let n = 2; ids.has(fresh); n++) fresh = `${slugOf(name)}-${n}`;
  const position = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM workspaces').get() as { next: number }).next;
  db.prepare('INSERT INTO workspaces (id, name, color, position, settings, phone) VALUES (?, ?, ?, ?, ?, ?)')
    .run(fresh, name, color, position, JSON.stringify(settings), phone ? 1 : 0);
  return resolveWorkspace(db, fresh);
}

// A workspace removed: its projects go back to « Travail » (their PROJECT_WORKSPACE names none any more). Travail stays.
export function removeWorkspace(db: DatabaseSync, input: { id?: unknown }) {
  const id = typeof input.id === 'string' ? input.id : '';
  if (id === DEFAULT_WORKSPACE) throw new WorkspaceRefused('The default workspace stays: rename it rather.');
  if (!db.prepare('DELETE FROM workspaces WHERE id = ?').run(id).changes) throw new WorkspaceRefused(`No workspace ${id}.`);
}

// The workspace of each project and of each repo of a project (#1526), by root: what the cockpit filters its views with
// and the shell's `--workspace` reads. A folder that none declares is in `work`.
export function workspaceOfRoots(projects: { root: string; settings: Record<string, string>; repos: string[] }[], known: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  const valid = (id: string | undefined) => (id && known.includes(id) ? id : DEFAULT_WORKSPACE);
  for (const project of projects) {
    const id = valid(project.settings[WORKSPACE_KEY]);
    for (const repo of project.repos) if (!(repo in map)) map[repo] = id;
  }
  for (const project of projects) {
    if (project.settings[WORKSPACE_KEY] || !(project.root in map)) map[project.root] = valid(project.settings[WORKSPACE_KEY]);
  }
  return map;
}
