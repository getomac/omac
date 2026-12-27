// omac — the files of a project's folder as the cockpit's explorer shows and edits them (#1691, the project's home page):
// its tree, a file read, written, uploaded, renamed or moved, deleted, a folder made. The folder is the project's root
// (~/Projets/<slug>): dot files (.git, .omac, .env…) are neither listed nor given, its repos under dev/ are read only (a
// write there would dirty the checkout the tasks use), and nothing is ever read or written out of it: a name is a plain
// relative path, and its links are followed before the check, so a link that leaves the folder is refused. Only a project
// folder (#1523) is written: a project that is a repo keeps its files in git. The caller commits each write in the
// folder's git (folderWritten, packages/base/core/folderGit.ts).

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isProjectFolder } from '@omac/base/projectFile.ts';
import { FileRefused } from '@omac/workers/workerFiles.ts';

export { FileRefused };

export const REPOS_FOLDER = 'dev';
export const TREE_MAX = 3000;
export const TEXT_MAX = 1_000_000;
// The heavy folders a build or a package manager fills, never listed (#1696).
const SKIPPED = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', '__pycache__', 'coverage', 'venv']);

export type Entry = { path: string; kind: 'file' | 'folder'; size: number; at: number; readOnly: boolean };
export type Written = { path: string; size: number; sha: string };

const fingerprint = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const inRepos = (name: string) => name === REPOS_FOLDER || name.startsWith(`${REPOS_FOLDER}/`);

// NAME when it is a path of the folder the explorer may name: relative, of plain segments (no empty, `.`, `..` or dot
// segment), no backslash, NUL nor line break; null otherwise.
export function explorerName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.replace(/\/+$/, '');
  if (!trimmed || trimmed.length > 1000 || /[\0\\\r\n\t]/.test(trimmed) || trimmed.startsWith('/')) return null;
  const parts = trimmed.split('/');
  if (parts.length > 24 || parts.some((part) => !part || part.startsWith('.') || part.length > 255)) return null;
  return trimmed;
}

// Whether ROOT's files may be written from the cockpit: a project folder, not a repo.
export const writableProject = (root: string) => isProjectFolder(root);

function realRoot(root: string): string {
  try {
    return fs.realpathSync(root);
  } catch {
    throw new FileRefused(`no project folder ${root}`);
  }
}

const within = (real: string, file: string) => file === real || file.startsWith(`${real}${path.sep}`);

// The absolute path of NAME in ROOT once checked: a plain name, in the folder once its links are followed (the file's own
// when it exists, else its nearest existing parent's), and for a WRITE neither under dev/ nor a link itself nor in a
// project that is a repo.
export function placeOf(root: string, name: unknown, write = false): string {
  const clean = explorerName(name);
  if (!clean) throw new FileRefused(`not a name of the project's folder: ${String(name)}`);
  if (write && !writableProject(root)) throw new FileRefused('this project is a repo: its files are edited in git');
  if (write && inRepos(clean)) throw new FileRefused(`${REPOS_FOLDER}/ holds the project's repos: read only here`);
  const real = realRoot(root);
  const file = path.join(real, clean);
  let existing = file;
  while (!fs.existsSync(existing) && existing !== real) existing = path.dirname(existing);
  let resolved: string;
  try {
    if (write && existing === file && fs.lstatSync(file).isSymbolicLink()) throw new FileRefused(`${clean} is a link: not written from here`);
    resolved = fs.realpathSync(existing);
  } catch (error) {
    if (error instanceof FileRefused) throw error;
    throw new FileRefused(`no ${clean} in the project's folder`);
  }
  if (!within(real, resolved) || (existing === file && resolved === real)) throw new FileRefused(`${clean} is not in the project's folder`);
  return file;
}

// One entry of the folder REAL named NAME, null when it is hidden, skipped, leaves the folder or cannot be read.
function entryOf(real: string, name: string, dirent: fs.Dirent): (Entry & { link: boolean }) | null {
  if (dirent.name.startsWith('.') || SKIPPED.has(dirent.name) || !explorerName(name)) return null;
  let stat: fs.Stats;
  try {
    const target = fs.realpathSync(path.join(real, name));
    if (!within(real, target)) return null;
    stat = fs.statSync(target);
  } catch {
    return null;
  }
  const kind = stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : null;
  if (!kind) return null;
  return { path: name, kind, size: kind === 'file' ? stat.size : 0, at: Math.floor(stat.mtimeMs / 1000), readOnly: inRepos(name), link: dirent.isSymbolicLink() };
}

const readdir = (folder: string) => {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch {
    return [];
  }
};

// The tree of ROOT, folders and files sorted by path, dot entries, the heavy folders (SKIPPED) and what lies past TREE_MAX
// left out; a link is listed only when it stays in the folder.
export function listTree(root: string): { entries: Entry[]; writable: boolean; truncated: boolean } {
  const real = realRoot(root);
  const entries: Entry[] = [];
  let truncated = false;
  const walk = (rel: string) => {
    for (const dirent of readdir(path.join(real, rel))) {
      if (entries.length >= TREE_MAX) {
        truncated = true;
        return;
      }
      const found = entryOf(real, rel ? `${rel}/${dirent.name}` : dirent.name, dirent);
      if (!found) continue;
      const { link, ...entry } = found;
      entries.push(entry);
      if (entry.kind === 'folder' && !link) walk(entry.path);
    }
  };
  walk('');
  return { entries, writable: writableProject(root), truncated };
}

// The folder DIR of ROOT one level at a time (#1696): its direct entries, folders first then files, each by name; the
// first TREE_MAX of them, `total` saying how many it holds. The explorer reads a folder when it is opened, so a big repo
// under dev/ never hides the rest of the tree. DIR '' is the root.
export function listFolder(root: string, dir: unknown): { folder: string; entries: Entry[]; writable: boolean; truncated: boolean; total: number } {
  const real = realRoot(root);
  const folder = dir === '' || dir === undefined || dir === null ? '' : explorerName(dir);
  if (folder === null) throw new FileRefused(`not a folder of the project: ${String(dir)}`);
  const place = folder ? placeOf(root, folder) : real;
  if (!fs.existsSync(place) || !fs.statSync(place).isDirectory()) throw new FileRefused(`no folder ${folder} in the project's folder`);
  const found: Entry[] = [];
  for (const dirent of readdir(place)) {
    const one = entryOf(real, folder ? `${folder}/${dirent.name}` : dirent.name, dirent);
    if (!one) continue;
    const { link: _link, ...entry } = one;
    found.push(entry);
  }
  const sorted = found.sort((a, b) => (a.kind === b.kind ? a.path.toLowerCase().localeCompare(b.path.toLowerCase()) : a.kind === 'folder' ? -1 : 1));
  return { folder, entries: sorted.slice(0, TREE_MAX), writable: writableProject(root), truncated: sorted.length > TREE_MAX, total: sorted.length };
}

// The content of the file NAME of ROOT, refused when it is no file or is larger than MAX.
export function readFile(root: string, name: unknown, max = 50 * 1024 * 1024): Buffer {
  const file = placeOf(root, name);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new FileRefused(`no ${String(name)} in the project's folder`);
  }
  if (!stat.isFile()) throw new FileRefused(`${String(name)} is not a file`);
  if (stat.size > max) throw new FileRefused(`${String(name)} is larger than ${Math.round(max / 1024 / 1024)} MB`);
  return fs.readFileSync(file);
}

// DATA written to the file NAME of ROOT (its folders made), then read again: what is on the disk, never what was meant
// to be (#1690); refused when the read differs.
export function writeFile(root: string, name: unknown, data: Buffer | string): Written {
  const file = placeOf(root, name, true);
  if (fs.existsSync(file) && !fs.statSync(file).isFile()) throw new FileRefused(`${String(name)} is a folder`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const bytes = typeof data === 'string' ? Buffer.from(data) : data;
  fs.writeFileSync(file, bytes);
  const read = fs.readFileSync(file);
  if (!read.equals(bytes)) throw new FileRefused(`${String(name)} did not read back as written`);
  return { path: explorerName(name)!, size: read.length, sha: fingerprint(read) };
}

// The text written as the file NAME, refused past TEXT_MAX.
export function writeText(root: string, name: unknown, text: string): Written {
  if (Buffer.byteLength(text) > TEXT_MAX) throw new FileRefused(`a text of ${TEXT_MAX / 1_000_000} MB at most`);
  return writeFile(root, name, text);
}

// An uploaded file NAME added to ROOT, never over a file already there: the next free "name (2).ext" instead.
export function addUpload(root: string, name: unknown, data: Buffer): Written {
  const clean = explorerName(name);
  if (!clean) throw new FileRefused(`not a name of the project's folder: ${String(name)}`);
  if (!data.length) throw new FileRefused('an empty file');
  const extension = path.extname(clean);
  const stem = clean.slice(0, clean.length - extension.length);
  let free = clean;
  for (let count = 2; fs.existsSync(placeOf(root, free)); count++) free = `${stem} (${count})${extension}`;
  return writeFile(root, free, data);
}

// Where a copy of an artifact goes in the project's folder (#1728): the artifact stays in omac.db, this is a copy wanted.
export const ARTIFACTS_FOLDER = 'artefacts';

// The file SOURCE (a version of an artifact) copied as artefacts/NAME of ROOT. NAME is one plain name: no folder, no dot
// file. A file already there is left as it is unless REPLACE: { exists } then, for the cockpit to ask first.
export function copyIntoProject(root: string, source: string, name: string, replace: boolean): Written | { exists: string } {
  if (!explorerName(name) || name.includes('/')) throw new FileRefused(`not a name of a file: ${name}`);
  const target = `${ARTIFACTS_FOLDER}/${name}`;
  const file = placeOf(root, target, true);
  if (!replace && fs.existsSync(file)) return { exists: target };
  return writeFile(root, target, fs.readFileSync(source));
}

export function makeFolder(root: string, name: unknown): string {
  const folder = placeOf(root, name, true);
  if (fs.existsSync(folder)) throw new FileRefused(`${String(name)} already exists`);
  fs.mkdirSync(folder, { recursive: true });
  return explorerName(name)!;
}

// FROM renamed or moved to TO in ROOT, never over what is already at TO.
export function moveEntry(root: string, from: unknown, to: unknown): { from: string; to: string } {
  const source = placeOf(root, from, true);
  const target = placeOf(root, to, true);
  if (!fs.existsSync(source)) throw new FileRefused(`no ${String(from)} in the project's folder`);
  if (fs.existsSync(target)) throw new FileRefused(`${String(to)} already exists`);
  if (target.startsWith(`${source}${path.sep}`)) throw new FileRefused('a folder cannot move into itself');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.renameSync(source, target);
  return { from: explorerName(from)!, to: explorerName(to)! };
}

// The file or folder NAME of ROOT deleted (a folder with what it holds); the folder's git keeps it.
export function removeEntry(root: string, name: unknown): string {
  const file = placeOf(root, name, true);
  if (!fs.existsSync(file)) throw new FileRefused(`no ${String(name)} in the project's folder`);
  fs.rmSync(file, { recursive: true });
  return explorerName(name)!;
}
