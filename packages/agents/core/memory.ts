// omac — the auto memory of a project's Claude agents on this server (packages/agents/lib/memory.sh, #1129) given to a task of a worker and
// kept up to date from it (#1191, docs/WORKERS.md § 3.5, § 5). The Core alone writes it for a worker: the worker gets the
// project's memory here at each Start (POST /api/worker/memory) into a folder of the task, a cache, and reports each file its
// agent writes or removes there as the fact `file`. The Core applies it as memory_merge would: nothing overwritten that the
// task did not have, a different version kept under a second name and listed in MEMORY.md, the index's lines only added.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { folderWritten } from '@omac/base/folderGit.ts';
import { isProjectFolder } from '@omac/base/projectFile.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export const MEMORY_FILE_MAX = 150_000;
const MEMORY_TOTAL_MAX = 4_000_000;
const INDEX = 'MEMORY.md';

// The memory folder of the project at ROOT under the state dir DIR, as project_memory_dir names it: a project folder's
// memory/ (#1524), else a folder of the state named after its path.
export function projectMemoryDir(dir: string, root: string): string {
  let real = root;
  try {
    real = fs.realpathSync(root);
  } catch {}
  if (isProjectFolder(real)) return path.join(real, 'memory');
  return path.join(dir, 'memory', real.replace(/[^A-Za-z0-9]/g, '-'));
}

// The memory folder of the project of the task TASK (`root#number`, a lease's key): its checkout's project (#1522).
export const taskMemoryDir = (db: DatabaseSync, dir: string, task: string): string =>
  projectMemoryDir(dir, projectOf(db, task.slice(0, task.lastIndexOf('#'))));

// A file name a worker may give: relative, of plain segments, inside the memory folder.
export function memoryName(name: unknown): string | null {
  if (typeof name !== 'string' || name.length > 400) return null;
  const parts = name.split('/');
  if (parts.length > 4 || parts.some((part) => !/^[A-Za-z0-9._-]{1,200}$/.test(part) || part === '.' || part === '..')) return null;
  return name;
}

export const sha256 = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');

// The files of the memory folder FOLDER, each {name, base64}, names sorted: the ones too large, or past the total, left out.
export function memoryFiles(folder: string): { name: string; base64: string }[] {
  const files: { name: string; base64: string }[] = [];
  let total = 0;
  const walk = (rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(folder, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (!memoryName(name)) continue;
      if (entry.isDirectory()) walk(name);
      else if (entry.isFile()) {
        const data = fs.readFileSync(path.join(folder, name));
        if (data.length > MEMORY_FILE_MAX || total + data.length > MEMORY_TOTAL_MAX) continue;
        total += data.length;
        files.push({ name, base64: data.toString('base64') });
      }
    }
  };
  walk('');
  return files;
}

const readOr = (file: string): Buffer | null => {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
};


// The name the worker's version of NAME keeps beside this server's different one, as memory_copy_name gives it: x.from-<worker>.md.
export function memoryCopyName(name: string, worker: string): string {
  const cut = name.lastIndexOf('/');
  const dir = cut >= 0 ? name.slice(0, cut + 1) : '';
  const base = name.slice(cut + 1);
  const dot = base.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, ''];
  return `${dir}${stem}.from-${worker.replace(/[^A-Za-z0-9_-]/g, '-')}${ext}`;
}

function indexAdd(folder: string, lines: string[]) {
  const file = path.join(folder, INDEX);
  const known = new Set((readOr(file)?.toString('utf-8') ?? '').split('\n'));
  const added = lines.filter((line, at) => line.trim() && !known.has(line) && lines.indexOf(line) === at);
  if (!added.length) return;
  const before = readOr(file)?.toString('utf-8') ?? '';
  writeAtomic(file, Buffer.from(`${before}${before && !before.endsWith('\n') ? '\n' : ''}${added.join('\n')}\n`, 'utf-8'), { mode: 0o600, mkdir: true });
}

export type MemoryFact = { name: string; data: Buffer | null };
export type MemoryApplied = 'written' | 'same' | 'copy' | 'removed' | 'kept' | 'indexed';

// The fact `file` of WORKER's task applied to the memory folder FOLDER. BASE is the version (sha256) of NAME the task had
// last, as it reported it: this server's file is replaced or removed only while it is that version, else the worker's is
// kept beside it under a second name and listed in MEMORY.md (memory_merge); a file removed on the worker that changed here
// stays. MEMORY.md is never replaced: its lines missing here are added.
export function applyMemoryFact(folder: string, worker: string, fact: MemoryFact, base: string | null): MemoryApplied {
  const applied = applyFact(folder, worker, fact, base);
  if (applied !== 'same' && applied !== 'kept' && path.basename(folder) === 'memory') {
    void folderWritten(path.dirname(folder), `Memory of ${worker}: ${fact.name}`, ['memory']);
  }
  return applied;
}

function applyFact(folder: string, worker: string, fact: MemoryFact, base: string | null): MemoryApplied {
  const file = path.join(folder, fact.name);
  const here = readOr(file);
  if (fact.name === INDEX) {
    if (!fact.data) return 'kept';
    indexAdd(folder, fact.data.toString('utf-8').split('\n'));
    return 'indexed';
  }
  if (!fact.data) {
    if (!here || base === null || sha256(here) !== base) return 'kept';
    fs.rmSync(file, { force: true });
    return 'removed';
  }
  if (here && here.equals(fact.data)) return 'same';
  if (!here || (base !== null && sha256(here) === base)) {
    writeAtomic(file, fact.data, { mode: 0o600, mkdir: true });
    return 'written';
  }
  const copy = memoryCopyName(fact.name, worker);
  if (!readOr(path.join(folder, copy))?.equals(fact.data)) writeAtomic(path.join(folder, copy), fact.data, { mode: 0o600, mkdir: true });
  indexAdd(folder, [`- [${fact.name}, other version](${copy}) — same name as ${fact.name} on ${worker}: two versions kept, to reconcile`]);
  return 'copy';
}
