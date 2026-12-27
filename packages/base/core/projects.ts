// omac — the projects as the Settings view shows them: the declared ones (folders, with a git repo or not: repo says
// which, #1466), with the settings the Core keeps
// (packages/base/core/projectSettings.ts), then the projects found that none declares (#1527): the folders under
// OMAC_PROJECTS_DIR (~/Projets/<slug>, their repos in dev/<role>), and the git repos under OMAC_DEV_DIR (~/Dev), kept
// during the transition. What only git and
// the repo say of each (its .omac, `git config omac.base`, the base it falls back on, its compose file and dev:<env>
// scripts) comes from `omac dashboard --project-repo`, cached in project_repos and read again for a project only
// when its folder, .omac, package.json or .git/config changed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './db.ts';
import { hasRepo } from './projectFile.ts';
import { declaredProjects, effectiveSettings, type Settings } from './projectSettings.ts';
import { devRepos, resourcesOf, roleOf } from './projectResources.ts';

export const PROJECT_COLUMNS = ['label', 'path', 'file', 'kind', 'dev', 'url', 'docker', 'base', 'base_default',
  'compose', 'envs', 'orchestrator', 'gh_user',
  'repo_dev', 'repo_url', 'repo_docker', 'repo_base', 'claude_dir', 'pr_qa', 'pr_qa_text', 'loop_qa', 'qa_contract', 'start_env', 'start_mode', 'test', 'worktree_setup', 'worker', 'repo', 'resources', 'remote'];

// resources: a declared project's (projectResources.ts, #1467), as JSON, each repo with its remote (#1663); remote: the
// project's own git remote (origin), when it is a repo.
// The view's column of each setting it shows.
const SETTING_COLUMNS: Record<string, string> = {
  dev: 'PROJECT_DEV', url: 'PROJECT_URL_PATH', docker: 'PROJECT_DOCKER', orchestrator: 'PROJECT_ORCHESTRATOR',
  gh_user: 'PROJECT_GH_USER', claude_dir: 'PROJECT_CLAUDE_CONFIG_DIR', pr_qa: 'PROJECT_PR_QA',
  pr_qa_text: 'PROJECT_PR_QA_TEXT', loop_qa: 'PROJECT_QA', qa_contract: 'PROJECT_QA_CONTRACT', start_env: 'PROJECT_START_ENV',
  start_mode: 'PROJECT_START_MODE', test: 'PROJECT_TEST', worktree_setup: 'PROJECT_WORKTREE_SETUP',
  worker: 'PROJECT_WORKER',
};
// `omac dashboard --project-repo`'s columns after the path.
const REPO_COLUMNS = ['repo_dev', 'repo_url', 'repo_docker', 'repo_base', 'base', 'base_default', 'compose', 'envs', 'remote'];

type Row = Record<string, string>;
type Run = (args: string[]) => Promise<{ code: number; out: string }>;

const stampOf = (file: string) => {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return `${stat.mtimeNs}:${stat.size}`;
  } catch {
    return '-';
  }
};

const isDir = (folder: string) => {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
};

const realpath = (folder: string) => {
  try {
    return fs.realpathSync(folder);
  } catch {
    return folder;
  }
};

const meta = (db: DatabaseSync, key: string) =>
  (db.prepare('SELECT value FROM project_meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;

const setMeta = (db: DatabaseSync, key: string, value: string) =>
  db.prepare('INSERT INTO project_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);

const projectStamp = (folder: string) =>
  ['', '.omac', 'package.json', '.git/config'].map((name) => stampOf(path.join(folder, name))).join(' ');

type Dirs = { projects: string; dev: string };

const expandHome = (folder: string) => folder.replace(/^~(?=\/|$)/, os.homedir());

// OMAC_PROJECTS_DIR (~/Projets) and OMAC_DEV_DIR (~/Dev), asked of omac again only when config.sh changed.
async function projectsDirs(db: DatabaseSync, run: Run, home: string): Promise<Dirs> {
  const stamp = stampOf(path.join(home, 'config.sh'));
  const known = meta(db, 'projects_dirs');
  if (known !== undefined && meta(db, 'config') === stamp) return JSON.parse(known) as Dirs;
  const { code, out } = await run(['config', 'list', 'OMAC_PROJECTS_DIR', 'OMAC_DEV_DIR']);
  const values = new Map(code === 0 ? out.split('\n').map((line) => line.split('\t')).map(([key, value]) => [key, (value ?? '').trim()]) : []);
  const dirs = { projects: expandHome(values.get('OMAC_PROJECTS_DIR') || '~/Projets'), dev: expandHome(values.get('OMAC_DEV_DIR') || '~/Dev') };
  if (code === 0) {
    setMeta(db, 'projects_dirs', JSON.stringify(dirs));
    setMeta(db, 'config', stamp);
  }
  return dirs;
}

const childFolders = (dir: string) => {
  try {
    return fs.readdirSync(dir).filter((name) => !name.startsWith('.')).sort((a, b) => a.localeCompare(b))
      .map((name) => path.join(dir, name)).filter(isDir);
  } catch {
    return [];
  }
};

// The git repos right under DIR (a main checkout: .git is a folder), in name order.
function foundRepos(dir: string): string[] {
  return childFolders(dir).filter((folder) => isDir(path.join(folder, '.git')) && hasRepo(folder)).map(realpath);
}

// The projects found: each folder under the projects dir (a git repo there stays a repo project), then the git repos
// under the dev dir; a folder under a projects dir that is the dev dir itself is a project only when it is a repo.
export function foundProjects(dirs: Dirs): string[] {
  const same = realpath(dirs.projects) === realpath(dirs.dev);
  const folders = same ? [] : childFolders(dirs.projects).filter((folder) => !hasRepo(folder)).map(realpath);
  const repos = [...foundRepos(dirs.projects), ...(same ? [] : foundRepos(dirs.dev))];
  return [...new Set([...folders, ...repos])].sort((a, b) => path.basename(a).localeCompare(path.basename(b)) || a.localeCompare(b));
}

// The repos a found project folder has in dev/, as its resources would list them once declared.
const foundResources = (folder: string) =>
  hasRepo(folder) ? '' : JSON.stringify(devRepos(folder).map((ref, i) => ({ id: 0, kind: 'repo', ref, label: '', repo: '', settings: {}, role: roleOf(ref), main: i === 0, missing: false })));

async function repoFacts(db: DatabaseSync, run: Run, paths: string[]): Promise<Map<string, Row>> {
  const cached = new Map((db.prepare('SELECT path, stamp, facts FROM project_repos').all() as { path: string; stamp: string; facts: string }[])
    .map((row) => [row.path, row]));
  const stamps = new Map(paths.map((folder) => [folder, projectStamp(folder)]));
  const stale = paths.filter((folder) => cached.get(folder)?.stamp !== stamps.get(folder));
  const read = new Map<string, Row>();
  if (stale.length) {
    const { code, out } = await run(['dashboard', '--project-repo', ...stale]);
    if (code === 0) {
      for (const line of out.split('\n').filter((text) => text.trim())) {
        const [folder, ...cells] = line.split('\t');
        read.set(folder, Object.fromEntries(REPO_COLUMNS.map((column, i) => [column, cells[i] ?? ''])));
      }
    }
  }
  transaction(db, () => {
    for (const [folder, facts] of read) {
      db.prepare('INSERT OR REPLACE INTO project_repos (path, stamp, facts) VALUES (?, ?, ?)').run(folder, stamps.get(folder) ?? '-', JSON.stringify(facts));
    }
    for (const folder of cached.keys()) if (!stamps.has(folder)) db.prepare('DELETE FROM project_repos WHERE path = ?').run(folder);
  });
  const facts = new Map<string, Row>();
  for (const folder of paths) {
    const known = read.get(folder) ?? (cached.has(folder) ? JSON.parse(cached.get(folder)!.facts) as Row : undefined);
    facts.set(folder, known ?? Object.fromEntries(REPO_COLUMNS.map((column) => [column, ''])));
  }
  return facts;
}

// A preview (`omac serve --dev`) reads a base its branch has not migrated: no resources there yet.
const resourcesJson = (db: DatabaseSync, folder: string) => {
  try {
    return JSON.stringify(resourcesOf(db, folder));
  } catch {
    return '';
  }
};

// The repos a project's resources name (the checkouts in dev/ of a folder found), whose remote its row shows.
export const resourceRepos = (resources: string): string[] => {
  try {
    return (JSON.parse(resources || '[]') as { kind: string; ref: string }[]).filter((one) => one.kind === 'repo').map((one) => one.ref);
  } catch {
    return [];
  }
};

// RESOURCES with each repo's remote, as FACTS read it.
const withRemotes = (resources: string, facts: Map<string, Row>) => {
  if (!resources) return resources;
  try {
    return JSON.stringify((JSON.parse(resources) as Record<string, unknown>[]).map((one) => (one.kind === 'repo' ? { ...one, remote: facts.get(String(one.ref))?.remote ?? '' } : one)));
  } catch {
    return resources;
  }
};

const rowOf = (label: string, folder: string, kind: string, settings: Settings, facts: Map<string, Row>, resources: string): Row => {
  const row: Row = Object.fromEntries(PROJECT_COLUMNS.map((column) => [column, '']));
  Object.assign(row, facts.get(folder), { label, path: folder, file: kind === 'declared' ? label : '', kind });
  for (const [column, key] of Object.entries(SETTING_COLUMNS)) row[column] = settings[key] ?? '';
  row.repo = hasRepo(folder) ? '1' : '';
  row.resources = withRemotes(resources, facts);
  return Object.fromEntries(PROJECT_COLUMNS.map((column) => [column, row[column]]));
};

let inflight: Promise<Row[]> | null = null;

// A field the Projects view proposes from what a project holds (the test command the code brick detects, #1410): its
// value for a row, added after the row's own columns in the order registered.
const PROPOSED: [string, (row: Row) => string][] = [];
export function registerProjectField(name: string, propose: (row: Row) => string) {
  PROPOSED.push([name, propose]);
}

/** The projects: the declared ones in their order, then the folders and repos found (foundProjects). */
export async function projectRows(db: DatabaseSync, run: Run, home: string): Promise<Row[]> {
  while (inflight) await inflight.catch(() => undefined);
  inflight = (async () => {
    const declared = declaredProjects(db).filter((project) => isDir(project.root));
    const roots = new Set(declared.map((project) => project.root));
    const found = foundProjects(await projectsDirs(db, run, home)).filter((folder) => !roots.has(folder));
    const resources = new Map<string, string>([...declared.map((project): [string, string] => [project.root, resourcesJson(db, project.root)]), ...found.map((folder): [string, string] => [folder, foundResources(folder)])]);
    const repos = [...resources.values()].flatMap(resourceRepos).filter((ref) => isDir(ref) && !roots.has(ref) && !found.includes(ref));
    const facts = await repoFacts(db, run, [...new Set([...roots, ...found, ...repos])]);
    return [
      ...declared.map((project) => rowOf(project.label, project.root, 'declared', project.settings, facts, resources.get(project.root)!)),
      ...found.map((folder) => rowOf(path.basename(folder), folder, 'found', {}, facts, resources.get(folder)!)),
    ];
  })().finally(() => {
    inflight = null;
  });
  const rows = await inflight;
  return rows.map((row) => ({ ...row, ...Object.fromEntries(PROPOSED.map(([name, propose]) => [name, propose(row)])) }));
}

/** Whether ROOT is a project: declared, or found under the projects dir the last time they were listed. */
export const knownProject = (db: DatabaseSync, root: string): boolean =>
  db.prepare('SELECT 1 FROM project_settings WHERE root = ? UNION SELECT 1 FROM project_repos WHERE path = ?').get(root, root) !== undefined;

/** KEY as a task of the checkout ROOT reads it, its folder's when ROOT does not set it (effectiveSettings), '' when unset. */
export const projectSetting = (db: DatabaseSync, root: string, key: string): string => effectiveSettings(db, root)[key] ?? '';

/** KEY the project at ROOT declares itself, '' when unset or not declared: what its settings show and change. */
export const declaredSetting = (db: DatabaseSync, root: string, key: string): string =>
  declaredProjects(db).find((project) => project.root === root)?.settings[key] ?? '';

/** The machine the project at ROOT runs its tasks on (PROJECT_WORKER), '' for this one. */
export const projectWorker = (db: DatabaseSync, root: string): string => projectSetting(db, root, 'PROJECT_WORKER');
