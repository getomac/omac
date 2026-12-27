// omac — the projects' settings (#1380): a declared project is a label, the real path of its main checkout and its
// settings, {PROJECT_X or OMAC_X: value}, in omac.db (project_settings). This file is their only writer: the shell
// calls it as `node packages/base/core/projectSettings.ts STATE_DIR OP < JSON` (packages/code/lib/project.sh project_settings_call), and after
// each write the table is projected to STATE_DIR/project-settings.tsv, the file the shell reads (project_declared,
// project_setting): one `root<TAB>label` line per project, then one `root<TAB>label<TAB>KEY<TAB>value` per setting,
// in the projects' order, the value's backslashes, tabs, newlines and returns escaped (\\ \t \n \r).
//
// OPs: save {old, label, root, settings} (the Settings view: a new project when old is empty, an empty label the folder's
// name for one declared; an empty value unsets
// its key, the keys it does not name stay), set {label | root, settings, only?} (a project's keys, declared first when
// root is not yet; only: the keys it keeps, the others unset), remove {label}, import {projects: [{label, root,
// settings}]} (a label or a root already there is skipped: it can run again), export {root} (the project's config as a
// file to give a colleague, #1388), import-config {root, config} (such a file applied to the project at root, declared
// first when it is not yet), project (the projection written again), workspaces (the workspaces and the workspace of each
// project's root), workspace-save {id?, name, color, settings, phone}, workspace-remove {id} (workspaces.ts, #1679).
// A project declared with a git repo at its root gets that repo as its resource repo (projectResources.ts, #1467).
// In a project folder without a repo at its root, project.yml is the source of the settings (projectFile.ts, #1523): a
// write rereads it first and writes it again with the change; its label too, as its name: (#1547).

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from './db.ts';
import { runAsCommand } from './main.ts';
import { loadProjectFile, syncProjectFile, writeProjectFile } from './projectFile.ts';
import { addMainRepo, projectRepos, repoIdSuffix } from './projectResources.ts';
import { useFolderCommits } from './folderGit.ts';
import { inheritedDefaults, listWorkspaces, removeWorkspace, resolveWorkspace, saveWorkspace, workspaceOfRoots, WORKSPACE_KEY, WorkspaceRefused } from './workspaces.ts';
import { writeAtomic } from './writeAtomic.ts';

export const PROJECTION = 'project-settings.tsv';
export type Settings = Record<string, string>;
export type Declared = { label: string; root: string; settings: Settings };

const KEY = /^(PROJECT|OMAC)_[A-Z0-9_]+$/;
const NOT_SETTINGS = new Set(['PROJECT_PATH', 'PROJECT_LABEL', 'PROJECT_ROOT', 'PROJECT_AUTOPILOT']);
const MAX_VALUE = 20000;

export class Refused extends Error {}

export const isSettingKey = (key: string) => KEY.test(key) && !NOT_SETTINGS.has(key);

export function checkLabel(label: unknown): string {
  if (typeof label !== 'string' || !label || label.startsWith('.') || /[/\t\n\r]/.test(label) || label.length > 200) {
    throw new Refused('A name cannot be empty, start with a dot or hold a / or a line break.');
  }
  return label;
}

function checkRoot(root: unknown): string {
  if (typeof root !== 'string' || !path.isAbsolute(root) || /[\t\n\r]/.test(root)) throw new Refused(`Not a folder: ${String(root)}.`);
  return root.length > 1 ? root.replace(/\/+$/, '') : root;
}

export function checkSettings(settings: unknown): Settings {
  if (settings === undefined) return {};
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Refused('The settings are an object of KEY: value.');
  const checked: Settings = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!isSettingKey(key)) throw new Refused(`Not a project setting: ${key}.`);
    if (typeof value !== 'string' || value.length > MAX_VALUE) throw new Refused(`${key}: a string.`);
    checked[key] = value;
  }
  return checked;
}

const merged = (current: Settings, changes: Settings): Settings => {
  const next = { ...current };
  for (const [key, value] of Object.entries(changes)) {
    if (value === '') delete next[key];
    else next[key] = value;
  }
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
};

type Row = { label: string; root: string; position: number; settings: string };

export function declaredProjects(db: DatabaseSync): Declared[] {
  return (db.prepare('SELECT label, root, settings FROM project_settings ORDER BY position, label').all() as Row[])
    .map((row) => ({ label: row.label, root: row.root, settings: JSON.parse(row.settings) as Settings }));
}

export type Layered = { own: Settings; folder: Settings };

// The settings of the checkout ROOT in two layers (#1544): its own (those of its resource `repo` in a project, then those
// it declares as a project of its own, which win), and those of its folder, the first declared project other than itself
// that has it as a repo (a repo in dev/ of ~/Projets/<slug>), {} when it is in none.
export function layeredSettings(db: DatabaseSync, root: string): Layered {
  const rows = db.prepare(`SELECT s.root, s.settings, r.settings AS repo FROM project_resources r JOIN project_settings s ON s.root = r.root
    WHERE r.kind = 'repo' AND r.ref = ? AND r.root <> r.ref ORDER BY s.position, s.label`).all(root) as { root: string; settings: string; repo: string }[];
  const declared = byRoot(db, root);
  const parse = (text: string | undefined): Settings => (text ? JSON.parse(text) as Settings : {});
  return { own: { ...parse(rows[0]?.repo), ...parse(declared?.settings) }, folder: parse(rows[0]?.settings) };
}

// What a task of the checkout ROOT reads (#1544): its workspace's defaults (#1679), then its folder's settings, its own
// winning key by key.
export function effectiveSettings(db: DatabaseSync, root: string): Settings {
  const { own, folder } = layeredSettings(db, root);
  const workspace = resolveWorkspace(db, own[WORKSPACE_KEY] || folder[WORKSPACE_KEY]);
  return { ...workspace.settings, ...folder, ...own };
}

// The workspace of the checkout ROOT (its own PROJECT_WORKSPACE, else its folder's, else Travail).
export const workspaceOf = (db: DatabaseSync, root: string) => resolveWorkspace(db, effectiveSettings(db, root)[WORKSPACE_KEY]);

// What a notification about ROOT says first (#1679): its workspace's name when there are several, '' with one.
export const workspaceNote = (db: DatabaseSync, root: string) => (listWorkspaces(db).length > 1 ? workspaceOf(db, root).name : '');

// The workspace of each declared project and of each of its repos, by root (workspaces.ts workspaceOfRoots).
export function projectWorkspaces(db: DatabaseSync): Record<string, string> {
  return workspaceOfRoots(declaredProjects(db).map((project) => ({ ...project, repos: projectRepos(db, project.root).map((repo) => repo.checkout) })),
    listWorkspaces(db).map((one) => one.id));
}

const byLabel = (db: DatabaseSync, label: string) =>
  db.prepare('SELECT label, root, position, settings FROM project_settings WHERE lower(label) = lower(?)').get(label) as Row | undefined;
const byRoot = (db: DatabaseSync, root: string) =>
  db.prepare('SELECT label, root, position, settings FROM project_settings WHERE root = ?').get(root) as Row | undefined;
const nextPosition = (db: DatabaseSync) =>
  (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM project_settings').get() as { next: number }).next;

function write(db: DatabaseSync, label: string, root: string, position: number, settings: Settings) {
  db.prepare('INSERT INTO project_settings (label, root, position, settings) VALUES (?, ?, ?, ?)').run(label, root, position, JSON.stringify(settings));
}

// A project's label is the name the cockpit shows (#1517): changed from its page, trimmed, its folder's when left empty;
// the folder stays the key of its tasks, resources and settings.
export function saveProject(db: DatabaseSync, input: { old?: unknown; label: unknown; root: unknown; settings?: unknown }) {
  const root = checkRoot(input.root);
  const old = typeof input.old === 'string' && input.old ? input.old : '';
  const asked = typeof input.label === 'string' ? input.label.trim() : input.label;
  const label = checkLabel(old && asked === '' ? path.basename(root) : asked);
  const changes = checkSettings(input.settings);
  syncProjectFile(db, root);
  transaction(db, () => {
    const current = old ? byLabel(db, old) : undefined;
    if (old && !current) throw new Refused(`No project ${old} any more.`);
    const named = byLabel(db, label);
    if (named && named.label !== current?.label) throw new Refused(`A project is already named ${named.label}: pick another name.`);
    const there = byRoot(db, root);
    if (there && there.label !== current?.label) throw new Refused(`${there.label} already declares ${root}.`);
    if (current) {
      db.prepare('UPDATE project_settings SET label = ?, root = ?, settings = ? WHERE label = ?')
        .run(label, root, JSON.stringify(merged(JSON.parse(current.settings), changes)), current.label);
    } else {
      write(db, label, root, nextPosition(db), {});
      loadProjectFile(db, root);
      addMainRepo(db, root);
      db.prepare('UPDATE project_settings SET settings = ? WHERE root = ?').run(JSON.stringify(merged(JSON.parse(byRoot(db, root)!.settings), changes)), root);
    }
    const message = !current ? `Declare the project ${label}` : current.label !== label ? `Rename ${current.label} to ${label}` : `Save the settings of ${label}`;
    writeProjectFile(db, root, message);
  });
}

export function setProject(db: DatabaseSync, input: { label?: unknown; root?: unknown; settings?: unknown; only?: unknown }) {
  const changes = checkSettings(input.settings);
  const only = Array.isArray(input.only) ? new Set(input.only.filter((key): key is string => typeof key === 'string')) : null;
  const known = typeof input.label === 'string' && input.label ? byLabel(db, input.label) : undefined;
  if (known) syncProjectFile(db, known.root);
  else if (typeof input.root === 'string') syncProjectFile(db, checkRoot(input.root));
  transaction(db, () => {
    let current = typeof input.label === 'string' && input.label ? byLabel(db, input.label) : undefined;
    if (!current && input.root !== undefined) {
      const root = checkRoot(input.root);
      current = byRoot(db, root);
      if (!current) {
        const label = checkLabel(typeof input.label === 'string' && input.label ? input.label : path.basename(root));
        if (byLabel(db, label)) throw new Refused(`A project is already named ${label} for another folder than ${root}.`);
        write(db, label, root, nextPosition(db), {});
        loadProjectFile(db, root);
        addMainRepo(db, root);
        current = byRoot(db, root);
      }
    }
    if (!current) throw new Refused(`No project ${String(input.label ?? input.root)}.`);
    let settings: Settings = JSON.parse(current.settings);
    if (only) settings = Object.fromEntries(Object.entries(settings).filter(([key]) => only.has(key)));
    db.prepare('UPDATE project_settings SET settings = ? WHERE label = ?').run(JSON.stringify(merged(settings, changes)), current.label);
    writeProjectFile(db, current.root, `Set ${Object.keys(changes).sort().join(', ') || 'the settings'}`);
  });
}

export function removeProject(db: DatabaseSync, input: { label?: unknown }) {
  const label = typeof input.label === 'string' ? input.label : '';
  const done = db.prepare('DELETE FROM project_settings WHERE label = ?').run(label);
  if (!done.changes) throw new Refused(`No project ${label}.`);
}

export function importProjects(db: DatabaseSync, input: { projects?: unknown }) {
  const items = Array.isArray(input.projects) ? input.projects : [];
  const imported: string[] = [];
  const skipped: string[] = [];
  transaction(db, () => {
    for (const item of items as { label?: unknown; root?: unknown; settings?: unknown }[]) {
      const label = checkLabel(item.label);
      const root = checkRoot(item.root);
      const settings = Object.fromEntries(Object.entries(item.settings && typeof item.settings === 'object' ? item.settings : {})
        .filter(([key, value]) => isSettingKey(key) && typeof value === 'string' && value !== ''));
      if (byLabel(db, label) || byRoot(db, root)) {
        skipped.push(label);
        continue;
      }
      write(db, label, root, nextPosition(db), {});
      loadProjectFile(db, root);
      addMainRepo(db, root);
      db.prepare('UPDATE project_settings SET settings = ? WHERE root = ?').run(JSON.stringify(merged(JSON.parse(byRoot(db, root)!.settings), checkSettings(settings))), root);
      writeProjectFile(db, root, `Import the project ${label}`);
      imported.push(label);
    }
  });
  return { imported, skipped };
}

// A project's config as a file (#1388): its settings, to give a colleague who imports them on another installation. What
// names this machine (its Claude folder, its paired worker) stays here; the base branch, kept by git, is added by the shell.
export const CONFIG_FORMAT = 'omac-project-config';
const MACHINE_KEYS = new Set(['PROJECT_CLAUDE_CONFIG_DIR', 'PROJECT_WORKER', WORKSPACE_KEY]);
export type ProjectConfig = { format: typeof CONFIG_FORMAT; version: 1; label: string; settings: Settings };

const shared = (settings: Settings): Settings => Object.fromEntries(Object.entries(settings).filter(([key]) => !MACHINE_KEYS.has(key)));

export function exportConfig(db: DatabaseSync, input: { root?: unknown }): ProjectConfig {
  const root = checkRoot(input.root);
  syncProjectFile(db, root);
  const row = byRoot(db, root);
  return { format: CONFIG_FORMAT, version: 1, label: row?.label ?? path.basename(root), settings: shared(row ? JSON.parse(row.settings) as Settings : {}) };
}

// A config file applied to the project at ROOT: each of its settings set, the project's others kept, this machine's own
// never taken from the file.
export function importConfig(db: DatabaseSync, input: { root?: unknown; config?: unknown }): { label: string; settings: string[] } {
  const root = checkRoot(input.root);
  const config = input.config as Partial<ProjectConfig> | undefined;
  if (!config || typeof config !== 'object' || config.format !== CONFIG_FORMAT) throw new Refused(`Not a project config of omac (format ${CONFIG_FORMAT}).`);
  if (config.version !== 1) throw new Refused(`A project config of version ${String(config.version)}: this omac reads version 1.`);
  const settings = shared(checkSettings(config.settings));
  setProject(db, { root, settings });
  return { label: byRoot(db, root)!.label, settings: Object.keys(settings).sort() };
}

export const escapeValue = (value: string) =>
  value.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r');

// Each declared project: `root<TAB>label`, then `root<TAB>label<TAB>KEY<TAB>value` per setting; then each of its repos
// (#1526) `@repo<TAB>root<TAB>checkout<TAB>role<TAB>id suffix` (project_repos), and the settings of a repo not at its root as
// `checkout<TAB>label<TAB>KEY<TAB>value`, which project_load applies after the project's. A project's lines end with the
// defaults of its workspace it does not set itself (#1679); a project that is a repo of another takes them from that one.
export function projectionText(db: DatabaseSync): string {
  const lines: string[] = [];
  const declared = declaredProjects(db);
  const repoOfOther = new Set(declared.flatMap((project) => projectRepos(db, project.root).map((repo) => repo.checkout).filter((ref) => ref !== project.root)));
  for (const { label, root, settings } of declared) {
    lines.push(`${root}\t${label}`);
    const inherited = repoOfOther.has(root) && !settings[WORKSPACE_KEY] ? {} : inheritedDefaults(settings, resolveWorkspace(db, settings[WORKSPACE_KEY]));
    for (const [key, value] of Object.entries({ ...settings, ...inherited })) lines.push(`${root}\t${label}\t${key}\t${escapeValue(value)}`);
    for (const repo of projectRepos(db, root)) {
      lines.push(`@repo\t${root}\t${repo.checkout}\t${repo.role}\t${repoIdSuffix(repo)}`);
      if (repo.checkout === root) continue;
      for (const [key, value] of Object.entries(repo.settings)) lines.push(`${repo.checkout}\t${label}\t${key}\t${escapeValue(value)}`);
    }
  }
  return lines.map((line) => line + '\n').join('');
}

// The workspaces as the shell reads them (#1679, phone_workspace): `id<TAB>name<TAB>phone (1|0)` per workspace.
export const WORKSPACES_PROJECTION = 'workspaces.tsv';
export const workspacesText = (db: DatabaseSync) =>
  listWorkspaces(db).map((one) => `${one.id}\t${one.name}\t${one.phone ? 1 : 0}\n`).join('');


export function writeProjection(db: DatabaseSync, dir: string) {
  writeAtomic(path.join(dir, PROJECTION), projectionText(db), { mode: 0o600 });
  writeAtomic(path.join(dir, WORKSPACES_PROJECTION), workspacesText(db), { mode: 0o600 });
}

const OPS: Record<string, (db: DatabaseSync, input: Record<string, unknown>) => unknown> = {
  save: (db, input) => saveProject(db, input as Parameters<typeof saveProject>[1]),
  set: setProject,
  remove: removeProject,
  import: importProjects,
  export: exportConfig,
  'import-config': importConfig,
  project: () => undefined,
  workspaces: (db) => ({ workspaces: listWorkspaces(db), projects: projectWorkspaces(db) }),
  'workspace-save': (db, input) => saveWorkspace(db, input),
  'workspace-remove': (db, input) => removeWorkspace(db, input),
};

export function run(dir: string, op: string, input: Record<string, unknown>): unknown {
  const db = openDatabase(path.join(dir, 'omac.db'));
  try {
    const result = OPS[op](db, input);
    writeProjection(db, dir);
    return result;
  } finally {
    db.close();
  }
}

if (runAsCommand(import.meta)) {
  const [dir, op] = process.argv.slice(2);
  useFolderCommits();
  if (!dir || !op || !(op in OPS)) {
    console.error(`usage: projectSettings.ts STATE_DIR ${Object.keys(OPS).join('|')} < JSON`);
    process.exitCode = 2;
  } else {
    try {
      const text = op === 'project' || op === 'workspaces' ? '' : fs.readFileSync(0, 'utf8');
      const result = run(dir, op, text.trim() ? JSON.parse(text) : {});
      if (result !== undefined) console.log(JSON.stringify(result));
    } catch (error) {
      console.log(error instanceof Refused || error instanceof WorkspaceRefused ? error.message : `Could not write the project's settings: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  }
}
