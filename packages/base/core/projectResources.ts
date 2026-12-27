// omac — a project's resources (#1467): what its agents work on beside its folder, in omac.db (project_resources,
// packages/base/migrations/078.sql), listed in Settings › Projects and told in the agents' brief (project_resources_block,
// prompts project-resources). This file is their only writer; the shell calls it as
// `node packages/base/core/projectResources.ts STATE_DIR OP [ROOT] < JSON`.
//
// A resource: its kind (KINDS), its reference (a checkout's path, an Asana project's gid, a client's name, a folder,
// an address) and a label. Every repo of a project runs (#1526): the code brick syncs its issues and PRs, starts its
// worktrees and loops on it, and the project's board gathers them. Its main repo is the one at the project's root, else
// its first (position 0): the one a start without a repo goes to, and the only one named after the project alone in
// omac's folders (project_id); another is named by its role (repoIdSuffix), its folder's name (dev/<role> in a project
// folder), and may carry settings of its own (settings: PROJECT_DEV, PROJECT_TEST…, applied after the project's by
// project_load, never on the repo at the root, whose settings are the project's). A client's connectors are the MCP servers
// google_<client>_read and hubspot_<client>_read, <client> its name in lower case with _ for what is not a letter or a
// digit. A Gmail label (Clients/Acme) and a Slack channel id say whose a triaged message is (#1885, triage.ts
// itemProjects): the incoming triage hands it to that project's companion.
//
// A resource may belong to one repo of the project rather than to the whole of it (repo: that repo's path, #1523): an
// Asana project of site-web, another of safe-gate. In a project folder without a repo at its root, project.yml is the
// source of the resources (projectFile.ts): each write rereads it first and writes it again.
//
// OPs: add {root, kind, ref, label?, repo?} (prints {id}), remove {root, id}, settings {root, id, settings} (a repo's
// settings, a key set to '' removed), list {root} (prints the resources), checkout {root, repo?} (the checkout a start
// without an issue goes to, repoCheckout), brief ROOT (the lines of the brief, nothing when the project has no resource
// but its main repo). A write projects the settings again (project-settings.tsv), where the shell reads the repos.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from './db.ts';
import { runAsCommand } from './main.ts';
import { hasRepo, syncProjectFile, writeProjectFile } from './projectFile.ts';
import { useFolderCommits } from './folderGit.ts';
import { checkSettings, writeProjection, type Settings } from './projectSettings.ts';

export const KINDS = ['repo', 'asana', 'client', 'files', 'url', 'gmail', 'slack'] as const;
export type Kind = (typeof KINDS)[number];
export type Resource = { id: number; kind: Kind; ref: string; label: string; repo: string; settings: Settings; role: string; main: boolean; missing: boolean };
export type Repo = { checkout: string; role: string; main: boolean; missing: boolean; settings: Settings };

export class Refused extends Error {}

const ONE_LINE = /^[^\t\r\n]*$/;
const REFS: Record<Kind, [RegExp, string]> = {
  repo: [/^\/[^\t\r\n]{0,999}$/, 'the absolute path of a git checkout'],
  asana: [/^[0-9]{1,30}$/, 'the gid of an Asana project (its digits)'],
  client: [/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/, "the client's name (letters, digits, spaces, . _ -)"],
  files: [/^\/[^\t\r\n]{0,999}$/, 'the absolute path of a folder'],
  url: [/^https?:\/\/[^\s]{1,1990}$/, 'an http(s) address'],
  gmail: [/^[^\s\u0000-\u001f](?:[^\u0000-\u001f]{0,223}[^\s\u0000-\u001f])?$/, 'the name of a Gmail label of the client (Clients/Acme)'],
  slack: [/^[CG][A-Z0-9]{6,20}$/, "the id of a Slack channel of the client's (C0123ABCD)"],
};

const isGitCheckout = (folder: string) => hasRepo(folder);
const trimmed = (folder: string) => (folder.length > 1 ? folder.replace(/\/+$/, '') : folder);

export const clientSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
export const clientConnectors = (name: string) => [`google_${clientSlug(name)}_read`, `hubspot_${clientSlug(name)}_read`];

type Row = { id: number; kind: Kind; ref: string; label: string; repo: string; settings: string };

// A repo's role: its folder's name as a slug (dev/framework → framework), what names it on the board's cards, in a tool's
// repo parameter and in its project_id.
export const roleOf = (ref: string) =>
  path.basename(ref).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'repo';

// What a repo's project_id adds to its project's: nothing for its main repo, -<role> for another (wp-motor-landing).
export const repoIdSuffix = (repo: { role: string; main: boolean }) => (repo.main ? '' : `-${repo.role}`);

const parsedSettings = (text: string): Settings => {
  try {
    const value = JSON.parse(text || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};

export function resourcesOf(db: DatabaseSync, root: string): Resource[] {
  const rows = db.prepare('SELECT id, kind, ref, label, repo, settings FROM project_resources WHERE root = ? ORDER BY position, id').all(root) as Row[];
  const repos = rows.filter((row) => row.kind === 'repo');
  const main = repos.find((row) => row.ref === root) ?? repos[0];
  const taken = new Map<string, number>();
  return rows.map((row) => {
    let role = '';
    if (row.kind === 'repo') {
      const base = roleOf(row.ref);
      const seen = (taken.get(base) ?? 0) + 1;
      taken.set(base, seen);
      role = seen > 1 ? `${base}-${seen}` : base;
    }
    return {
      ...row,
      settings: parsedSettings(row.settings),
      role,
      main: row === main,
      missing: (row.kind === 'repo' && !isGitCheckout(row.ref)) || (row.kind === 'files' && !fs.existsSync(row.ref)),
    };
  });
}

// The repos of the project at ROOT, its main one flagged, in their order.
export function projectRepos(db: DatabaseSync, root: string): Repo[] {
  return resourcesOf(db, trimmed(root)).filter((resource) => resource.kind === 'repo')
    .map(({ ref, role, main, missing, settings }) => ({ checkout: ref, role, main, missing, settings }));
}

// Where a start without an issue goes (a free session, an issue created): the repo of ROLE in the
// project of PROJECT; without a role, PROJECT itself when it is a checkout of a project, else the project's main repo,
// else PROJECT (a folder without a repo).
export function repoCheckout(db: DatabaseSync, project: string, role = ''): string {
  const given = trimmed(project);
  const owner = projectOf(db, given);
  const repos = projectRepos(db, owner);
  if (role) {
    const found = repos.find((repo) => repo.role === role);
    if (!found) throw new Refused(`No repo ${role} in the project: ${repos.length ? repos.map((repo) => repo.role).join(', ') : 'it has none'}.`);
    return found.checkout;
  }
  if (given !== owner) return given;
  if (repos.some((repo) => repo.checkout === given)) return given;
  return repos.find((repo) => repo.main && !repo.missing)?.checkout ?? given;
}

// The project a checkout belongs to (#1522): the one that has it as a resource `repo`, itself first when it is a project
// of its own; else the path itself, so a project that is its own checkout stays its own project. What a task writes to a
// generic table (inbox, artifacts, proposals, lessons, memory) goes under it; the code brick keeps the path.
export function projectOf(db: DatabaseSync, checkout: string): string {
  const ref = trimmed(checkout);
  if (!ref) return ref;
  const row = db.prepare("SELECT root FROM project_resources WHERE kind = 'repo' AND ref = ? ORDER BY root = ref DESC, position, id LIMIT 1")
    .get(ref) as { root: string } | undefined;
  return row?.root ?? ref;
}

// A state row (a task, a loop's row) is a project's when its project name, its checkout or that checkout's project is the
// filter: a task of a project's other repo has that repo as root.
export const inProject = (db: DatabaseSync, row: { project?: unknown; root?: unknown }, filter: string) =>
  row.project === filter || row.root === filter || projectOf(db, String(row.root ?? '')) === filter;

const declared = (db: DatabaseSync, root: string) => Boolean(db.prepare('SELECT 1 FROM project_settings WHERE root = ?').get(root));
const nextPosition = (db: DatabaseSync, root: string) =>
  (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM project_resources WHERE root = ?').get(root) as { next: number }).next;

// The git checkouts in ROOT/dev (#1527: a project folder ~/Projets/<slug> keeps its repos in dev/<role>), real paths in
// name order.
export function devRepos(root: string): string[] {
  const dev = path.join(root, 'dev');
  let names: string[] = [];
  try {
    names = fs.readdirSync(dev).filter((name) => !name.startsWith('.')).sort((a, b) => a.localeCompare(b));
  } catch {}
  return names.map((name) => path.join(dev, name)).filter((folder) => isGitCheckout(folder)).map((folder) => {
    try {
      return fs.realpathSync(folder);
    } catch {
      return folder;
    }
  });
}

// The repos of a project just declared at ROOT: ROOT itself when it is a git checkout (its main repo), else the
// checkouts of its dev/ folder, each named by its role (dev/<role>).
export function addMainRepo(db: DatabaseSync, root: string) {
  const repos = isGitCheckout(root) ? [root] : devRepos(root);
  for (const ref of repos) {
    db.prepare('INSERT OR IGNORE INTO project_resources (root, kind, ref, label, position) VALUES (?, ?, ?, ?, ?)')
      .run(root, 'repo', ref, '', nextPosition(db, root));
  }
}

// A resource's kind, reference, label and repo checked as one written by hand would be: its shape, nothing on disk.
export function checkResource(input: { kind?: unknown; ref?: unknown; label?: unknown; repo?: unknown; settings?: unknown }) {
  const kind = input.kind as Kind;
  if (!KINDS.includes(kind)) throw new Refused(`A resource is one of ${KINDS.join(', ')}.`);
  let ref = typeof input.ref === 'string' ? input.ref.trim() : '';
  const [shape, said] = REFS[kind];
  if (!shape.test(ref)) throw new Refused(`${kind}: ${said}.`);
  if (kind === 'repo' || kind === 'files') ref = trimmed(ref);
  const label = typeof input.label === 'string' ? input.label.trim() : input.label === undefined || input.label === null ? '' : String(input.label);
  if (!ONE_LINE.test(label) || label.length > 200) throw new Refused('A label is one line of 200 characters at most.');
  const repo = typeof input.repo === 'string' ? trimmed(input.repo.trim()) : '';
  if (input.repo !== undefined && input.repo !== null && typeof input.repo !== 'string') throw new Refused('repo: the path of a repo of the project.');
  if (repo && (kind === 'repo' || !REFS.repo[0].test(repo))) throw new Refused(kind === 'repo' ? 'A repo belongs to the project, not to a repo.' : 'repo: the path of a repo of the project.');
  const settings = input.settings === undefined || input.settings === null ? {} : checkSettings(input.settings);
  if (Object.keys(settings).length && kind !== 'repo') throw new Refused('Only a repo has settings of its own.');
  return { kind, ref, label, repo, settings };
}

export function addResource(db: DatabaseSync, input: { root?: unknown; kind?: unknown; ref?: unknown; label?: unknown; repo?: unknown }): { id: number } {
  const root = typeof input.root === 'string' ? trimmed(input.root) : '';
  if (!root || !declared(db, root)) throw new Refused(`No declared project at ${root || '?'}: declare it first.`);
  const { kind, ref, label, repo } = checkResource(input);
  if (kind === 'repo' && !isGitCheckout(ref)) throw new Refused(`${ref} is not a git checkout.`);
  if (kind === 'files' && !fs.existsSync(ref)) throw new Refused(`No folder at ${ref}.`);
  syncProjectFile(db, root);
  return transaction(db, () => {
    if (db.prepare('SELECT 1 FROM project_resources WHERE root = ? AND kind = ? AND ref = ?').get(root, kind, ref)) {
      throw new Refused(`The project already has the ${kind} ${ref}.`);
    }
    if (repo && !db.prepare("SELECT 1 FROM project_resources WHERE root = ? AND kind = 'repo' AND ref = ?").get(root, repo)) {
      throw new Refused(`${repo} is not a repo of the project: add it first.`);
    }
    const done = db.prepare('INSERT INTO project_resources (root, kind, ref, label, repo, position) VALUES (?, ?, ?, ?, ?, ?)')
      .run(root, kind, ref, label, repo, nextPosition(db, root));
    writeProjectFile(db, root, `Add the ${kind} ${ref}`);
    return { id: Number(done.lastInsertRowid) };
  });
}

export function removeResource(db: DatabaseSync, input: { root?: unknown; id?: unknown }) {
  const root = typeof input.root === 'string' ? trimmed(input.root) : '';
  const id = Number(input.id);
  transaction(db, () => {
    const gone = db.prepare('SELECT kind, ref FROM project_resources WHERE root = ? AND id = ?').get(root, Number.isInteger(id) ? id : -1) as { kind: string; ref: string } | undefined;
    if (!gone) throw new Refused(`No resource ${String(input.id)} in ${root || '?'}.`);
    db.prepare('DELETE FROM project_resources WHERE root = ? AND id = ?').run(root, id);
    if (gone.kind === 'repo') db.prepare('UPDATE project_resources SET repo = ? WHERE root = ? AND repo = ?').run('', root, gone.ref);
    writeProjectFile(db, root, `Remove the ${gone.kind} ${gone.ref}`);
  });
}

const named = (resource: Resource) => resource.label || path.basename(resource.ref) || resource.ref;
const ofRepo = (resource: Resource) => (resource.repo ? `, for the repo \`${path.basename(resource.repo)}\` only` : '');

function briefLine(resource: Resource): string {
  switch (resource.kind) {
    case 'repo':
      return resource.main
        ? `- repo \`${named(resource)}\`: \`${resource.ref}\`, the project's main git checkout (role \`${resource.role}\`); omac runs its issues, PRs and worktrees, and starts there when no repo is named`
        : `- repo \`${named(resource)}\`: \`${resource.ref}\`, another git checkout of the project (role \`${resource.role}\`); omac runs its issues, PRs and worktrees too: a change to it is a task of its own, and a tool that takes repo starts there with repo=\`${resource.role}\``;
    case 'asana':
      return `- asana \`${resource.label || resource.ref}\`: the Asana project gid \`${resource.ref}\`${ofRepo(resource)}; read it with the Asana MCP tools`;
    case 'client': {
      const [google, hubspot] = clientConnectors(resource.ref);
      return `- client \`${resource.ref}\`${resource.label ? ` (${resource.label})` : ''}${ofRepo(resource)}: its connectors are the MCP servers \`${google}\` (Google Analytics 4, Search Console, Ads) and \`${hubspot}\` (HubSpot)`;
    }
    case 'files':
      return `- files \`${named(resource)}\`: the folder \`${resource.ref}\`${ofRepo(resource)}`;
    case 'url':
      return `- url \`${resource.label || resource.ref}\`: ${resource.ref}${ofRepo(resource)}`;
    case 'gmail':
      return `- gmail label \`${resource.ref}\`: the incoming triage hands you the mails filed under it`;
    case 'slack':
      return `- slack \`${resource.label || resource.ref}\`: the channel ${resource.ref}, whose messages the incoming triage hands you`;
  }
}

// The brief's lines of the project at ROOT: its resources but a missing one, nothing when its main repo is all it has.
export function briefLines(db: DatabaseSync, root: string): string {
  const told = resourcesOf(db, trimmed(root)).filter((resource) => !resource.missing);
  if (told.every((resource) => resource.main && resource.ref === trimmed(root))) return '';
  return told.map(briefLine).join('\n');
}

// The settings of one repo of the project (PROJECT_DEV, PROJECT_TEST…), merged into its own: a key set to '' removed.
export function setRepoSettings(db: DatabaseSync, input: { root?: unknown; id?: unknown; settings?: unknown }) {
  const root = typeof input.root === 'string' ? trimmed(input.root) : '';
  const id = Number(input.id);
  const changes = checkSettings(input.settings);
  syncProjectFile(db, root);
  transaction(db, () => {
    const row = db.prepare('SELECT kind, ref, settings FROM project_resources WHERE root = ? AND id = ?').get(root, Number.isInteger(id) ? id : -1) as { kind: string; ref: string; settings: string } | undefined;
    if (!row) throw new Refused(`No resource ${String(input.id)} in ${root || '?'}.`);
    if (row.kind !== 'repo') throw new Refused('Only a repo has settings of its own.');
    if (row.ref === root) throw new Refused("The repo at the project's root takes the project's settings: set them on the project.");
    const next: Settings = { ...parsedSettings(row.settings) };
    for (const [key, value] of Object.entries(changes)) {
      if (value === '') delete next[key];
      else next[key] = value;
    }
    const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    db.prepare('UPDATE project_resources SET settings = ? WHERE root = ? AND id = ?').run(JSON.stringify(sorted), root, id);
    writeProjectFile(db, root, `Set the settings of the repo ${row.ref}`);
  });
}

const OPS: Record<string, (db: DatabaseSync, input: Record<string, unknown>) => unknown> = {
  add: addResource,
  remove: removeResource,
  settings: setRepoSettings,
  checkout: (db, input) => repoCheckout(db, typeof input.root === 'string' ? input.root : '', typeof input.repo === 'string' ? input.repo.trim() : ''),
  list: (db, input) => resourcesOf(db, typeof input.root === 'string' ? trimmed(input.root) : ''),
};

if (runAsCommand(import.meta)) {
  const [dir, op, root] = process.argv.slice(2);
  useFolderCommits();
  if (!dir || !op || !(op in OPS || (op === 'brief' && root))) {
    console.error(`usage: projectResources.ts STATE_DIR ${Object.keys(OPS).join('|')} < JSON | brief ROOT`);
    process.exitCode = 2;
  } else {
    const db = openDatabase(path.join(dir, 'omac.db'));
    try {
      if (op === 'brief') {
        const lines = briefLines(db, root);
        if (lines) console.log(lines);
      } else {
        const text = fs.readFileSync(0, 'utf8');
        const result = OPS[op](db, text.trim() ? JSON.parse(text) : {});
        if (op === 'add' || op === 'remove' || op === 'settings') writeProjection(db, dir);
        if (typeof result === 'string') console.log(result);
        else if (result !== undefined) console.log(JSON.stringify(result));
      }
    } catch (error) {
      console.log(error instanceof Refused ? error.message : `Could not write the project's resources: ${(error as Error).message}`);
      process.exitCode = 1;
    } finally {
      db.close();
    }
  }
}
