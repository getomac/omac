// omac — a project's project.yml (#1523): in a project folder that has no git repo at its root (~/Projets/<slug>), the
// file is the source of the project's settings (PROJECT_* / OMAC_*, its connectors per metier and its bot's metier among
// them), of its resources and of its name (name:, #1547, the label the cockpit shows, its folder staying a slug);
// omac.db is their index and keeps a name to one project. A project whose root is a repo keeps everything in omac.db,
// no file written in its repo.
//
// The writers (projectSettings.ts, projectResources.ts) stay the only ones: they reread the file first (an edit by hand
// is never lost), change omac.db in a transaction, then write the file from it before the commit, atomically (a
// temporary file renamed), through the yaml library's Document so that the user's comments stay. The passes reread the
// file on its fingerprint (project_files.sha, migration 083): changed, its values replace the project's in omac.db; an
// invalid file keeps the last valid values and says why once (syncProjectFiles returns it, the inbox tells it). A file
// missing in a project folder is written from omac.db: the project's folder becomes its source.
//
// The file:
//   name: La Boutique Éphémère                        # the project's name; a name another project has makes it invalid
//   settings:
//     PROJECT_TEST: npm test
//     PROJECT_METIER_CONNECTORS: {seo: {add: [...]}}    # a JSON value is written as YAML, read back as JSON
//   resources:
//     - {kind: repo, ref: /home/me/Dev/site-web}
//     - {kind: asana, ref: "1203", label: Site, repo: /home/me/Dev/site-web}   # repo: the checkout it belongs to
//     - kind: repo                                      # another repo of the project, with settings of its own (#1526)
//       ref: /home/me/Projets/shop/dev/landing
//       settings: {PROJECT_DEV: npm run dev}

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Document, isMap, isSeq, parseDocument, type YAMLMap, type YAMLSeq } from 'yaml';
import { transaction } from './db.ts';
import { folderWritten } from './folderGit.ts';
import { checkResource, type Kind } from './projectResources.ts';
import { checkLabel, isSettingKey, type Settings } from './projectSettings.ts';
import { writeAtomic } from './writeAtomic.ts';

export const PROJECT_FILE = 'project.yml';
export const INVALID_COPY = 'project.yml.invalid';

const HEADER = [
  ' The name, settings and resources of this project, read by omac (project.yml, #1523): edit them here or in the cockpit.',
  ' name: the name the cockpit shows; settings: PROJECT_* and OMAC_* keys; resources: kind (repo, asana, client,',
  ' files, url, gmail, slack), ref, label, repo (the checkout a resource belongs to, the whole project without it). An invalid file',
  ' keeps the last valid values.',
].join('\n');

export type FileResource = { kind: Kind; ref: string; label: string; repo: string; settings: Settings };
export type ProjectContent = { name?: string; settings: Settings; resources: FileResource[] };
export type Invalid = { root: string; label: string; path: string; error: string };

export class InvalidFile extends Error {}

export const projectFilePath = (root: string) => path.join(root, PROJECT_FILE);

// Whether FOLDER has a git repo of its own at its root: the git omac keeps in a project folder (#1525, its .git holds the
// mark omac-folder, packages/base/lib/projectgit.sh) is not one.
export const hasRepo = (folder: string) =>
  fs.existsSync(path.join(folder, '.git')) && !fs.existsSync(path.join(folder, '.git', 'omac-folder'));

export function isProjectFolder(root: string): boolean {
  try {
    return fs.statSync(root).isDirectory() && !hasRepo(root);
  } catch {
    return false;
  }
}

const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex');

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function writeAtomically(file: string, text: string) {
  let mode = 0o600;
  try {
    mode = fs.statSync(file).mode & 0o777;
  } catch {}
  writeAtomic(file, text, { mode });
}

function remember(db: DatabaseSync, root: string, sha: string, error: string) {
  db.prepare(`INSERT INTO project_files (root, path, sha, error) VALUES (?, ?, ?, ?)
    ON CONFLICT (root) DO UPDATE SET path = excluded.path, sha = excluded.sha, error = excluded.error`)
    .run(root, projectFilePath(root), sha, error);
}

const asJson = (value: string): unknown => {
  if (!/^\s*[[{]/.test(value)) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

const settingText = (key: string, value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') return JSON.stringify(value);
  throw new InvalidFile(`settings.${key}: a text, a number or a structure.`);
};

// The name, settings and resources a project.yml says, checked as the cockpit's would be; refused with InvalidFile.
export function parseProjectFile(text: string): ProjectContent {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new InvalidFile(doc.errors[0].message.split('\n')[0]);
  const content = doc.toJS() as unknown;
  if (content === null || content === undefined) return { settings: {}, resources: [] };
  if (typeof content !== 'object' || Array.isArray(content)) throw new InvalidFile('The file is a map with name, settings and resources.');
  const { name: rawName, settings: rawSettings, resources: rawResources, ...others } = content as Record<string, unknown>;
  const unknownKey = Object.keys(others)[0];
  if (unknownKey) throw new InvalidFile(`Unknown key ${unknownKey}: name, settings and resources only.`);
  let name: string | undefined;
  if (rawName !== null && rawName !== undefined) {
    try {
      name = checkLabel(typeof rawName === 'number' ? String(rawName) : typeof rawName === 'string' ? rawName.trim() : rawName);
    } catch (error) {
      throw new InvalidFile(`name: ${(error as Error).message}`);
    }
  }
  const settings: Settings = {};
  if (rawSettings !== null && rawSettings !== undefined) {
    if (typeof rawSettings !== 'object' || Array.isArray(rawSettings)) throw new InvalidFile('settings: a map of KEY: value.');
    for (const [key, value] of Object.entries(rawSettings)) {
      if (!isSettingKey(key)) throw new InvalidFile(`Not a project setting: ${key}.`);
      const said = settingText(key, value);
      if (said !== null && said !== '') settings[key] = said;
    }
  }
  const resources: FileResource[] = [];
  if (rawResources !== null && rawResources !== undefined) {
    if (!Array.isArray(rawResources)) throw new InvalidFile('resources: a list.');
    rawResources.forEach((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new InvalidFile(`resources[${index}]: a map with kind and ref.`);
      const { kind, ref, label, repo, settings: rawRepoSettings } = item as Record<string, unknown>;
      try {
        let repoSettings: Settings | undefined;
        if (rawRepoSettings !== null && rawRepoSettings !== undefined) {
          if (typeof rawRepoSettings !== 'object' || Array.isArray(rawRepoSettings)) throw new Error('settings: a map of KEY: value.');
          repoSettings = {};
          for (const [key, value] of Object.entries(rawRepoSettings)) {
            const said = settingText(key, value);
            if (said !== null && said !== '') repoSettings[key] = said;
          }
        }
        resources.push(checkResource({ kind, ref: typeof ref === 'number' ? String(ref) : ref, label, repo, settings: repoSettings }));
      } catch (error) {
        throw new InvalidFile(`resources[${index}]: ${(error as Error).message}`);
      }
    });
    const repos = new Set(resources.filter((resource) => resource.kind === 'repo').map((resource) => resource.ref));
    const stray = resources.find((resource) => resource.repo && !repos.has(resource.repo));
    if (stray) throw new InvalidFile(`${stray.kind} ${stray.ref}: its repo ${stray.repo} is not a repo of the project.`);
    const seen = new Set<string>();
    for (const resource of resources) {
      const key = `${resource.kind}\t${resource.ref}`;
      if (seen.has(key)) throw new InvalidFile(`The ${resource.kind} ${resource.ref} is there twice.`);
      seen.add(key);
    }
  }
  return { ...(name === undefined ? {} : { name }), settings, resources };
}

export function projectContent(db: DatabaseSync, root: string): ProjectContent {
  const row = db.prepare('SELECT label, settings FROM project_settings WHERE root = ?').get(root) as { label: string; settings: string } | undefined;
  const resources = db.prepare('SELECT kind, ref, label, repo, settings FROM project_resources WHERE root = ? ORDER BY position, id').all(root) as (Omit<FileResource, 'settings'> & { settings: string })[];
  return { ...(row ? { name: row.label } : {}), settings: row ? JSON.parse(row.settings) : {}, resources: resources.map((resource) => ({ ...resource, settings: JSON.parse(resource.settings || '{}') })) };
}

const resourceValue = (resource: FileResource) => ({
  kind: resource.kind,
  ref: resource.ref,
  ...(resource.label ? { label: resource.label } : {}),
  ...(resource.repo ? { repo: resource.repo } : {}),
  ...(Object.keys(resource.settings ?? {}).length ? { settings: Object.fromEntries(Object.entries(resource.settings).map(([key, value]) => [key, asJson(value) ?? value])) } : {}),
});

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// The file's text for CONTENT, on the user's document when it parses: a key or a resource that did not change keeps its
// node, and with it its comments.
export function renderProjectFile(content: ProjectContent, current: string | null): string {
  const parsed = current === null ? null : parseDocument(current);
  let doc: Document;
  if (parsed && !parsed.errors.length && (isMap(parsed.contents) || parsed.contents === null)) {
    doc = parsed as unknown as Document;
  } else {
    doc = new Document({});
    doc.commentBefore = HEADER;
  }
  if (doc.contents === null) doc.contents = doc.createNode({});
  if (content.name !== undefined && doc.get('name') !== content.name) {
    if (doc.has('name')) doc.set('name', content.name);
    else (doc.contents as YAMLMap).items.unshift(doc.createPair('name', content.name));
  }
  if (!isMap(doc.get('settings'))) doc.set('settings', doc.createNode({}));
  const settings = doc.get('settings') as YAMLMap;
  if (!settings.items.length) settings.flow = false;
  for (const pair of [...settings.items]) {
    const key = String((pair.key as { value?: unknown })?.value ?? pair.key);
    if (!(key in content.settings)) settings.delete(pair.key);
  }
  for (const [key, value] of Object.entries(content.settings)) {
    const wanted = asJson(value) ?? value;
    const there = settings.get(key, true);
    const was = there && typeof (there as { toJSON?: () => unknown }).toJSON === 'function' ? (there as { toJSON: () => unknown }).toJSON() : there;
    if (there === undefined || !same(was, wanted)) settings.set(key, doc.createNode(wanted));
  }
  const old = doc.get('resources');
  const oldItems = isSeq(old) ? (old as YAMLSeq).items : [];
  const items = content.resources.map((resource) => {
    const value = resourceValue(resource);
    const kept = oldItems.find((node) => {
      const js = (node as { toJSON?: () => unknown })?.toJSON?.() as Record<string, unknown> | undefined;
      return js && same(js, value);
    });
    return kept ?? doc.createNode(value, { flow: false });
  });
  if (isSeq(old)) {
    if (!old.items.length) old.flow = !items.length;
    (old as YAMLSeq).items = items;
  } else {
    const seq = doc.createNode([]) as YAMLSeq;
    seq.flow = !items.length;
    seq.items = items;
    doc.set('resources', seq);
  }
  return doc.toString({ lineWidth: 0 });
}

// Writes the project.yml of ROOT from omac.db, when ROOT is a project folder; an invalid file the user left is kept
// beside it (project.yml.invalid) before it is replaced. A file that changed is committed in the folder's git with MESSAGE.
export function writeProjectFile(db: DatabaseSync, root: string, message = 'Update project.yml') {
  if (!isProjectFolder(root)) return;
  const file = projectFilePath(root);
  const current = readText(file);
  let invalid = false;
  if (current !== null) {
    try {
      checkName(db, root, parseProjectFile(current).name);
    } catch (error) {
      if (!(error instanceof InvalidFile)) throw error;
      invalid = true;
    }
  }
  if (invalid) writeAtomically(path.join(root, INVALID_COPY), current as string);
  const text = renderProjectFile(projectContent(db, root), invalid ? null : current);
  if (text !== current) {
    writeAtomically(file, text);
    void folderWritten(root, message, [PROJECT_FILE]);
  }
  remember(db, root, fingerprint(text), '');
}

// The name a project.yml gives ROOT, refused when another project has it (a project's name is unique in omac.db).
function checkName(db: DatabaseSync, root: string, name: string | undefined) {
  if (name === undefined) return;
  const other = db.prepare('SELECT label FROM project_settings WHERE lower(label) = lower(?) AND root <> ?').get(name, root) as { label: string } | undefined;
  if (other) throw new InvalidFile(`name: a project is already named ${other.label}.`);
}

function applyContent(db: DatabaseSync, root: string, content: ProjectContent) {
  if (content.name !== undefined) db.prepare('UPDATE project_settings SET label = ? WHERE root = ?').run(content.name, root);
  db.prepare('UPDATE project_settings SET settings = ? WHERE root = ?').run(
    JSON.stringify(Object.fromEntries(Object.entries(content.settings).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))), root);
  const keep = new Set(content.resources.map((resource) => `${resource.kind}\t${resource.ref}`));
  const rows = db.prepare('SELECT id, kind, ref FROM project_resources WHERE root = ?').all(root) as { id: number; kind: string; ref: string }[];
  const drop = db.prepare('DELETE FROM project_resources WHERE id = ?');
  for (const row of rows) if (!keep.has(`${row.kind}\t${row.ref}`)) drop.run(row.id);
  const upsert = db.prepare(`INSERT INTO project_resources (root, kind, ref, label, repo, settings, position) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (root, kind, ref) DO UPDATE SET label = excluded.label, repo = excluded.repo, settings = excluded.settings, position = excluded.position`);
  content.resources.forEach((resource, position) => upsert.run(root, resource.kind, resource.ref, resource.label, resource.repo,
    JSON.stringify(resource.ref === root ? {} : Object.fromEntries(Object.entries(resource.settings ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))), position));
}

// Reads the project.yml of ROOT into omac.db when it changed since it was last read or written, in the caller's
// transaction (a project just declared in a folder that has one takes its values): read, when omac.db took its values;
// error, why an invalid file was refused, said once.
export type Loaded = { read: boolean; error: string };

export function loadProjectFile(db: DatabaseSync, root: string): Loaded {
  const nothing = { read: false, error: '' };
  if (!isProjectFolder(root)) return nothing;
  if (!db.prepare('SELECT 1 FROM project_settings WHERE root = ?').get(root)) return nothing;
  const text = readText(projectFilePath(root));
  if (text === null) {
    writeProjectFile(db, root, 'Write project.yml from omac.db');
    return nothing;
  }
  const sha = fingerprint(text);
  const known = db.prepare('SELECT sha, error FROM project_files WHERE root = ?').get(root) as { sha: string; error: string } | undefined;
  if (known?.sha === sha) {
    if (!known.error && !parseDocument(text).has('name')) writeProjectFile(db, root, 'Name the project in project.yml');
    return nothing;
  }
  let content: ProjectContent;
  try {
    content = parseProjectFile(text);
    checkName(db, root, content.name);
  } catch (error) {
    if (!(error instanceof InvalidFile)) throw error;
    remember(db, root, sha, error.message);
    return { read: false, error: error.message };
  }
  applyContent(db, root, content);
  remember(db, root, sha, '');
  if (content.name === undefined) writeProjectFile(db, root, 'Name the project in project.yml');
  return { read: true, error: '' };
}

export const syncProjectFile = (db: DatabaseSync, root: string) => transaction(db, () => loadProjectFile(db, root));

// Every declared project's file read again (at the server's start and on each pass of the scheduler): whether omac.db
// took a file's values (the projection is then written again), and the files found invalid, each once.
export function syncProjectFiles(db: DatabaseSync): { read: boolean; invalid: Invalid[] } {
  const invalid: Invalid[] = [];
  let read = false;
  const projects = db.prepare('SELECT label, root FROM project_settings ORDER BY position, label').all() as { label: string; root: string }[];
  for (const { label, root } of projects) {
    try {
      const loaded = syncProjectFile(db, root);
      read ||= loaded.read;
      if (loaded.error) invalid.push({ root, label, path: projectFilePath(root), error: loaded.error });
    } catch (error) {
      console.error(`omac: ${projectFilePath(root)} not read: ${(error as Error).message}`);
    }
  }
  return { read, invalid };
}
