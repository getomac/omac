// omac — the GitHub repositories of the guided first start (#2096, docs/COCKPIT.md § Premiers pas): those her account
// reads, the last pushed first, and the clone of those she chose, one after the other, each a project of omac as the
// settings' « Cloner » makes one. The Core clones: her page may reload or go. A clone omac's stop cut is said failed.

import type { DatabaseSync } from 'node:sqlite';
import { db, omac } from '@omac/base/state.ts';
import { firstStartOf, repoEnded, type FirstStart } from './firstStart.ts';

export type GithubRepo = { repo: string; about: string; pushed: number };

// `omac github repos`: owner/name, what it is, its last push, one line each.
export const parseRepos = (out: string): GithubRepo[] => out.split('\n').flatMap((line) => {
  const [repo = '', about = '', pushed = ''] = line.split('\t');
  return repo.includes('/') ? [{ repo, about, pushed: Date.parse(pushed) / 1000 || 0 }] : [];
});

const lastLine = (out: string) => out.split('\n').map((line) => line.trim()).filter(Boolean).pop() ?? '';

export type CloneHands = { db: () => DatabaseSync; clone: (repo: string) => Promise<{ code: number; out: string }> };
const HANDS: CloneHands = { db, clone: (repo) => omac(['dashboard', '--project-clone', repo], { timeout: 900, data: true }) };

let under: Promise<void> | null = null;

async function cloneAll(hands: CloneHands): Promise<void> {
  for (;;) {
    const next = firstStartOf(hands.db())?.repos.find((one) => one.state === 'cloning');
    if (!next) return;
    const { code, out } = await hands.clone(next.repo).catch((error) => ({ code: 1, out: String((error as Error).message) }));
    const said = lastLine(out);
    repoEnded(hands.db(), next.repo, code === 0 && said.startsWith('/') ? { root: said } : { error: said || `exit ${code}` });
  }
}

// The clones asked for, started unless they are under way: the loop takes those added meanwhile.
export function cloneRepos(hands: CloneHands = HANDS): Promise<void> {
  under ??= cloneAll(hands).finally(() => (under = null));
  return under;
}

// Where her repositories stand: with no clone under way in this server, one still marked so was cut by its stop.
export function reposSettled(database: DatabaseSync): FirstStart | null {
  const state = firstStartOf(database);
  if (under || !state) return state;
  for (const one of state.repos) if (one.state === 'cloning') repoEnded(database, one.repo, { error: '' });
  return firstStartOf(database);
}
