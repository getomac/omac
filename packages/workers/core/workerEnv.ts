// omac — the .env files of a task's project sent to the worker that runs it (#1208, docs/WORKERS.md § 5, H15). A worktree here
// gets its project's untracked .env files from the main checkout (project_copy_env); a worker's clone has only the tracked
// examples, so its stack misses its passwords. At each task-start the worker asks for them (POST /api/worker/env, by the
// lease at its epoch, like the setup-token and the memory): the VPS lists them (omac worker env-files ROOT, git's side), the
// Core reads them from its checkout and answers with their content, which the worker lays in the worktree. They never go
// through an order's arguments, a process's command line or omac.db. Production files (.env.production*, .env.prod*) stay here.

import fs from 'node:fs';
import path from 'node:path';

export type EnvFile = { name: string; base64: string };

export const ENV_FILE_MAX = 64 * 1024;
export const ENV_FILES_MAX = 50;

// NAME (as `./x/.env.local` or `x/.env.local`) when it is one to send: relative, inside its folder, a `.env…` file out of
// node_modules and not a production one; null otherwise.
export function envName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const clean = name.replace(/^\.\//, '');
  if (!clean || clean.length > 300 || clean.includes('\0') || clean.includes('\\') || path.posix.isAbsolute(clean)) return null;
  const parts = clean.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part === 'node_modules')) return null;
  const base = parts.at(-1)!;
  if (!/^\.env([._-][A-Za-z0-9._-]*)?$/.test(base)) return null;
  if (/^\.env[._-]prod(uction)?([._-]|$)/i.test(base)) return null;
  return clean;
}

// The files NAMES of the checkout ROOT, read here, each {name, base64}: a name refused by envName, a link, one larger than
// ENV_FILE_MAX or past ENV_FILES_MAX left out.
export function envFiles(root: string, names: string[]): EnvFile[] {
  const files: EnvFile[] = [];
  const real = fs.realpathSync(root);
  for (const given of [...new Set(names.map(envName).filter((name): name is string => !!name))].sort()) {
    if (files.length >= ENV_FILES_MAX) break;
    const file = path.join(real, given);
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > ENV_FILE_MAX || !fs.realpathSync(file).startsWith(`${real}/`)) continue;
      files.push({ name: given, base64: fs.readFileSync(file).toString('base64') });
    } catch {}
  }
  return files;
}

// The files the VPS gave laid in the worktree DIR, as project_copy_env lays a local one's: never over a file it has, written
// readable by its owner only. The names laid.
export function layEnv(dir: string, files: { name?: unknown; base64?: unknown }[]): string[] {
  const laid: string[] = [];
  const real = fs.realpathSync(dir);
  for (const file of files) {
    const name = envName(file.name);
    if (!name || typeof file.base64 !== 'string') continue;
    const target = path.join(real, name);
    const parts = name.split('/');
    if (parts.some((_, at) => isLink(path.join(real, ...parts.slice(0, at + 1)))) || fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(file.base64, 'base64'), { mode: 0o600, flag: 'wx' });
    laid.push(name);
  }
  return laid;
}

function isLink(file: string): boolean {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}
