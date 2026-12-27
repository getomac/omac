// omac — what the scheduler's workers read (#1034): a fingerprint of their input, made of file stamps and the revisions
// of the domains of omac.db (no process started), and how old their last pass may get while that fingerprint holds. A worker whose fingerprint is
// the one of its last good pass, and that pass is younger than its max age, is not run (packages/base/core/scheduler.ts).

import fs from 'node:fs';
import path from 'node:path';
import { OMAC, STATE, db, readText } from './state.ts';
import { tableText } from './store.ts';

const OMAC_HOME = process.env.OMAC_HOME || path.dirname(path.dirname(OMAC));

export const stamp = (file: string): string => {
  try {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return '-';
  }
};

const names = (folder: string): string[] => {
  try {
    return fs.readdirSync(folder).sort();
  } catch {
    return [];
  }
};

// A folder's files and their stamps: one agent's status, question or hook file changing shows.
export const folderStamp = (folder: string): string => names(folder).map((name) => `${name}=${stamp(path.join(folder, name))}`).join(',');

const stateStamps = (files: string[]) => files.map((file) => stamp(path.join(STATE, file))).join(',');

// The revisions of DOMAINS in omac.db (state_puts): one moves with every change of its rows.
const revisions = (domains: string[]): string => {
  const rev = new Map((db().prepare(`SELECT domain, rev FROM state_puts WHERE domain IN (${domains.map(() => '?').join(',')})`).all(...domains) as { domain: string; rev: number }[])
    .map((row) => [row.domain, row.rev]));
  return domains.map((domain) => `${domain}=${rev.get(domain) ?? 0}`).join(',');
};

const rows = (domain: string): string[][] => tableText(db(), domain).split('\n').slice(1).filter(Boolean).map((line) => line.split('\t'));

// The git folder of a checkout: `.git` is a folder in a main checkout, a `gitdir:` file in a worktree.
const gitDir = (checkout: string): string | null => {
  const dot = path.join(checkout, '.git');
  try {
    if (fs.statSync(dot).isDirectory()) return dot;
    const text = fs.readFileSync(dot, 'utf-8').trim();
    return text.startsWith('gitdir:') ? path.resolve(checkout, text.slice('gitdir:'.length).trim()) : null;
  } catch {
    return null;
  }
};

const checkoutStamps = (): string =>
  rows('tasks')
    .map((row) => row[3])
    .filter(Boolean)
    .map((checkout) => {
      const git = gitDir(checkout);
      return git ? `${checkout}=${stamp(path.join(git, 'HEAD'))}:${stamp(path.join(git, 'index'))}` : `${checkout}=-`;
    })
    .join(',');

// The folder a worktree shares with its main checkout (its refs): `commondir` in a worktree's git folder, the folder itself in a main checkout.
const commonDir = (git: string): string => {
  const pointer = readText(path.join(git, 'commondir'));
  return pointer ? path.resolve(git, pointer.trim()) : git;
};

// A ref's stamp: its loose file, else packed-refs (where git packs the refs it no longer writes alone).
const refStamp = (common: string, ref: string): string => {
  const loose = stamp(path.join(common, ref));
  return loose !== '-' ? loose : `packed=${stamp(path.join(common, 'packed-refs'))}`;
};

// The branch of each task, here and on GitHub, as stamps: a commit moves `local` (refs/heads/BRANCH), a push or
// a fetch `remote` (refs/remotes/origin/BRANCH), neither of which the checkout's HEAD or index says.
export const branchRefStamps = (tasks: string[][] = rows('tasks')): { local: string; remote: string } => {
  const local: string[] = [];
  const remote: string[] = [];
  for (const row of tasks) {
    const [checkout, branch] = [row[3], row[4]];
    if (!checkout || !branch || branch === '-') continue;
    const git = gitDir(checkout);
    if (!git) continue;
    const common = commonDir(git);
    local.push(`${checkout}=${refStamp(common, `refs/heads/${branch}`)}`);
    remote.push(`${checkout}=${refStamp(common, `refs/remotes/origin/${branch}`)}`);
  }
  return { local: local.join(','), remote: remote.join(',') };
};

const projectFiles = (): string => folderStamp(path.join(OMAC_HOME, 'projects'));

const snapshot = (): string[][] => (readText(path.join(STATE, 'agents.snapshot')) ?? '').split('\n').filter(Boolean).map((line) => line.split('\t'));

// An agent is read often while one works, or is judged from its screen alone (not Claude):
// its status is then not said by any file. Nothing recorded yet counts as busy.
export const AGENTS_BUSY = (): boolean => {
  const lines = snapshot();
  if (!lines.length) return !fs.existsSync(path.join(STATE, 'agents.snapshot'));
  return lines.some(([status, , , agent]) => status === 'working' || agent !== 'claude');
};

// A loop row that is neither done nor waiting on you: its steps wait on delays (settle, stall) that no file marks.
const loopActive = (): boolean => rows('loop').some((row) => row[4] !== 'done' && row[4] !== 'needs');

export const ageWhile = (busy: () => boolean, busyAge: number, idleAge: number) => () => (busy() ? busyAge : idleAge);

export const INPUTS = {
  agents: () => folderStamp(path.join(STATE, 'agents')),
  observe: () =>
    [
      folderStamp(path.join(STATE, 'agents')),
      stateStamps(['agents.snapshot', 'github.synced', 'project-env', 'start-mode', 'free-title', 'start-at', 'project-account', 'admins.tsv', 'listeners.tsv']),
      revisions(['agent-since', 'agent-seen', 'loop', 'parked', 'asleep', 'stack-held', 'agent-starting', 'queue', 'backlog', 'remote-tasks', 'batches']),
      projectFiles(),
      folderStamp(path.join(STATE, 'proof')),
      checkoutStamps(),
      Object.values(branchRefStamps()).join('|'),
    ].join('|'),
  loop: () => [stateStamps(['github.tsv', 'github.synced', 'usage-warnings.tsv']), revisions(['loop', 'tasks'])].join('|'),
  loopActive,
};
