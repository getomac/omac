// omac — the files of a task's project folder given to the worker that runs it, one at a time and on demand (#1529,
// docs/WORKERS.md § 5). A worker knows only the task's GitHub repo: the project folder (~/Projets/<slug>, its files/) stays
// on the VPS and is never copied whole. The agent there asks `omac files list` or `omac files get NAME`; the worker asks the
// Core (POST /api/worker/files, by the lease at its epoch, like the memory and the .env files), which reads the file from the
// files/ folder of the project of the lease's checkout and answers with its content. A name that leaves files/ (`..`, an
// absolute path, a link out of it) is refused; a dot file is never listed nor given.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isProjectFolder } from '@omac/base/projectFile.ts';
import { projectOf } from '@omac/base/projectResources.ts';

export const FILES_FOLDER = 'files';
export const PROJECT_FILE_MAX = 20 * 1024 * 1024;
export const PROJECT_FILES_LISTED = 500;

export class FileRefused extends Error {}

export type ListedFile = { name: string; size: number };

// NAME when it is a file name a worker may ask for: relative, of plain segments (no `.`, `..`, empty or dot segment), no
// backslash nor NUL; null otherwise.
export function projectFileName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  if (!name || name.length > 400 || name.includes('\0') || name.includes('\\') || name.startsWith('/')) return null;
  const parts = name.split('/');
  if (parts.length > 8 || parts.some((part) => !part || part.startsWith('.') || /[\r\n\t]/.test(part))) return null;
  return name;
}

// The files/ folder of the project of the task TASK (`root#number`, a lease's key): its checkout's project when that is a
// project folder (#1524), else null: a project that is a repo has its files in git, which the worker already has.
export function taskFilesDir(db: DatabaseSync, task: string): string | null {
  const project = projectOf(db, task.slice(0, task.lastIndexOf('#')));
  if (!project || !isProjectFolder(project)) return null;
  return path.join(project, FILES_FOLDER);
}

// The files of FOLDER, each {name, size}, names sorted: dot files, links and what lies past PROJECT_FILES_LISTED left out.
export function listProjectFiles(folder: string): ListedFile[] {
  const files: ListedFile[] = [];
  const walk = (rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(folder, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (files.length >= PROJECT_FILES_LISTED) return;
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (!projectFileName(name)) continue;
      if (entry.isDirectory()) walk(name);
      else if (entry.isFile()) files.push({ name, size: fs.statSync(path.join(folder, name)).size });
    }
  };
  walk('');
  return files;
}

// The content of the file NAME of FOLDER, refused when NAME is not a plain relative name, is missing, is no file, lies out
// of FOLDER once its links are followed, or is larger than PROJECT_FILE_MAX.
export function readProjectFile(folder: string, name: unknown): Buffer {
  const clean = projectFileName(name);
  if (!clean) throw new FileRefused(`not a file name of ${FILES_FOLDER}/: ${String(name)}`);
  let real: string;
  let file: string;
  try {
    real = fs.realpathSync(folder);
    file = fs.realpathSync(path.join(folder, clean));
  } catch {
    throw new FileRefused(`no file ${clean} in the project's ${FILES_FOLDER}/`);
  }
  if (!file.startsWith(`${real}${path.sep}`)) throw new FileRefused(`${clean} is not in the project's ${FILES_FOLDER}/`);
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new FileRefused(`${clean} is not a file`);
  if (stat.size > PROJECT_FILE_MAX) throw new FileRefused(`${clean} is larger than ${PROJECT_FILE_MAX / 1024 / 1024} MB`);
  return fs.readFileSync(file);
}

// The chat's uploads (STATE/uploads, POST /api/upload) a worker asks for when a message to its task names one (#1664,
// docs/WORKERS.md § 5): by its name alone, one plain file of that folder, never a path out of it.
export const UPLOADS_FOLDER = 'uploads';

export function uploadFileName(name: unknown): string | null {
  if (typeof name !== 'string' || !name || name.length > 300 || name.startsWith('.') || /[/\\\0\r\n\t]/.test(name)) return null;
  return name;
}

export function readUpload(folder: string, name: unknown): Buffer {
  const clean = uploadFileName(name);
  if (!clean) throw new FileRefused(`not a file name of ${UPLOADS_FOLDER}/: ${String(name)}`);
  let real: string;
  let file: string;
  try {
    real = fs.realpathSync(folder);
    file = fs.realpathSync(path.join(folder, clean));
  } catch {
    throw new FileRefused(`no file ${clean} in the server's ${UPLOADS_FOLDER}/ (an upload is kept a week)`);
  }
  if (path.dirname(file) !== real) throw new FileRefused(`${clean} is not in the server's ${UPLOADS_FOLDER}/`);
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new FileRefused(`${clean} is not a file`);
  if (stat.size > PROJECT_FILE_MAX) throw new FileRefused(`${clean} is larger than ${PROJECT_FILE_MAX / 1024 / 1024} MB`);
  return fs.readFileSync(file);
}

// A folder skill of the Core's pool (#1813, packages/agents/core/claudePool.ts), sent whole to a worker that lacks it: each
// file by its path in the skill, its content and whether it runs. A link is followed only inside the skill; the whole is
// refused past PROJECT_FILE_MAX.
export type PoolFile = { path: string; base64: string; mode: number };

export function readPoolSkill(folder: string): PoolFile[] {
  let real: string;
  try {
    real = fs.realpathSync(folder);
  } catch {
    throw new FileRefused(`no skill folder ${folder}`);
  }
  const files: PoolFile[] = [];
  let total = 0;
  const walk = (rel: string) => {
    for (const name of fs.readdirSync(path.join(real, rel)).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      let file: string;
      try {
        file = fs.realpathSync(path.join(real, child));
      } catch {
        continue;
      }
      if (!file.startsWith(`${real}${path.sep}`)) continue;
      const stat = fs.statSync(file);
      if (stat.isDirectory()) walk(child);
      else if (stat.isFile()) {
        total += stat.size;
        if (total > PROJECT_FILE_MAX) throw new FileRefused(`the skill ${path.basename(folder)} is larger than ${PROJECT_FILE_MAX / 1024 / 1024} MB`);
        files.push({ path: child, base64: fs.readFileSync(file).toString('base64'), mode: stat.mode & 0o111 ? 0o755 : 0o644 });
      }
    }
  };
  walk('');
  return files;
}

// A path inside a skill: relative, of segments that are not empty, `.` or `..` (a dot file is one), no backslash nor NUL.
const poolFilePath = (name: string) => !!name && name.length <= 400 && !/[\\\0]/.test(name) && !name.startsWith('/') && name.split('/').every((part) => part && part !== '.' && part !== '..');

// The files of a folder skill laid in DIR: written in DIR.new, which then takes DIR's place, so that a skill is never half
// there. A path that leaves DIR is left out.
export function layPoolSkill(dir: string, files: { path?: unknown; base64?: unknown; mode?: unknown }[]) {
  const fresh = `${dir}.new`;
  fs.rmSync(fresh, { recursive: true, force: true });
  fs.mkdirSync(fresh, { recursive: true });
  for (const file of files) {
    if (typeof file.path !== 'string' || typeof file.base64 !== 'string' || !poolFilePath(file.path)) continue;
    const at = path.join(fresh, file.path);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, Buffer.from(file.base64, 'base64'), { mode: file.mode === 0o755 ? 0o755 : 0o644 });
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(fresh, dir);
}
