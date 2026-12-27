// omac — the pool of Claude plugins and skills of a machine (#1813): what the reference machine (the Core) holds, read in
// place, and what another machine must do to hold it too, never removing what is already there.
//   manifest  the reference pool: the user-scope plugins and their marketplaces, the skills of its default account and of
//             the shared folder (~/.claude-shared), each a folder, a skill of a git repository (facts given by the bash) or omac's
//   plan      what an account set lacks of a manifest: marketplaces, plugins, repositories, folders, links; what is there
//             and not ours is kept and said
//   status    the plan's outcome once the bash ran it: ok, missing (not tried) or failed with each reason
// The bash runs the plan (packages/workers/lib/pool.sh): claude, gh and git are its own.

import fs from 'node:fs';
import path from 'node:path';
import { runAsCommand } from '@omac/base/main.ts';
import { digest, entries, isShareable, lstat, linkTarget, readJson, realpath } from './claudeShared.ts';

type Json = { [key: string]: unknown };
export type GitSkill = { name: string; root: string; url: string; commit: string };
export type Repo = { name: string; url: string; commit: string; skills: { name: string; sub: string }[] };
export type Folder = { name: string; digest: string; source?: string };
export type Manifest = { plugins: { id: string; marketplace: string }[]; marketplaces: Record<string, string | null>; repos: Repo[]; folders: Folder[]; omac: string[] };
export type ManifestInput = { claudeDir: string; sharedDir: string; omacSkill: string; gitSkills: GitSkill[] };

export type Action =
  | { op: 'repo-clone'; item: string; repo: string; url: string; dir: string }
  | { op: 'repo-pull'; item: string; repo: string; dir: string; commit: string }
  | { op: 'folder-fetch'; item: string; name: string; dir: string }
  | { op: 'marketplace-add'; item: string; account: string; name: string; source: string }
  | { op: 'plugin-install'; item: string; account: string; id: string; needs?: string }
  | { op: 'link'; item: string; path: string; target: string; needs?: string };
export type Kept = { item: string; path: string };
export type Failure = { item: string; reason: string };
export type Plan = { actions: Action[]; kept: Kept[]; failed: Failure[] };
export type RepoFacts = { name: string; present: boolean; url?: string; commit?: string };
export type PlanInput = { manifest: Manifest; accounts: string[]; sharedDir: string; repoRoot: string; folderRoot: string; omacSkill: string; repos: RepoFacts[] };
export type Result = { i: number; ok: boolean; reason?: string };
export type Status = { at: number; state: 'ok' | 'missing' | 'failed'; missing: string[]; failed: Failure[]; kept: Kept[] };

// A git origin as `host/owner/repo`: https, ssh and scp forms of one repository are the same.
export function sameOrigin(url: string): string {
  return url.trim().replace(/\.git$/, '').replace(/\/$/, '').replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/, '').replace(/^[^@/]+@([^:/]+):/, '$1/').toLowerCase();
}

const pluginsOf = (claudeDir: string): string[] => {
  const plugins = (readJson(path.join(claudeDir, 'plugins', 'installed_plugins.json'))?.plugins ?? {}) as Json;
  return Object.keys(plugins).filter((id) => Array.isArray(plugins[id]) && (plugins[id] as Json[]).some((entry) => (entry?.scope ?? 'user') === 'user')).sort();
};

const marketplacesOf = (claudeDir: string): Json => readJson(path.join(claudeDir, 'plugins', 'known_marketplaces.json')) ?? {};

// What `claude plugin marketplace add` takes back: owner/repo for GitHub, the URL of a git or url source; null for a source
// that only exists on the Core (a local folder).
function marketplaceSource(entry: unknown): string | null {
  const source = (entry as Json | undefined)?.source as Json | undefined;
  if (!source) return null;
  if (source.source === 'github' && typeof source.repo === 'string') return source.repo;
  if (typeof source.url === 'string') return source.url;
  return null;
}

// omac's skill: this install's, or another omac checkout's (a link made before a move of OMAC_HOME), never copied.
const isOmacSkill = (real: string, omacReal: string | null) =>
  real === omacReal || (path.basename(real) === 'omac' && path.basename(path.dirname(real)) === 'skills' && fs.existsSync(path.join(real, '..', '..', 'bin', 'omac')));

export function manifestOf(input: ManifestInput): Manifest {
  const plugins = pluginsOf(input.claudeDir).map((id) => ({ id, marketplace: id.slice(id.lastIndexOf('@') + 1) }));
  const known = marketplacesOf(input.claudeDir);
  const marketplaces: Record<string, string | null> = {};
  for (const plugin of plugins) marketplaces[plugin.marketplace] = marketplaceSource(known[plugin.marketplace]);
  const omacReal = realpath(input.omacSkill);
  const repos = new Map<string, Repo>();
  const folders: Folder[] = [];
  const omac: string[] = [];
  const seen = new Set<string>();
  for (const dir of [input.sharedDir, input.claudeDir]) {
    for (const name of entries(path.join(dir, 'skills'))) {
      if (!isShareable('skills', name) || seen.has(name)) continue;
      const item = path.join(dir, 'skills', name);
      const real = realpath(item);
      if (!real || !fs.statSync(real).isDirectory()) continue;
      seen.add(name);
      const git = input.gitSkills.find((skill) => skill.name === name && skill.url);
      if (isOmacSkill(real, omacReal)) omac.push(name);
      else if (git) {
        const repoName = path.basename(git.root);
        const repo = repos.get(repoName) ?? { name: repoName, url: git.url, commit: git.commit, skills: [] };
        repo.skills.push({ name, sub: path.relative(realpath(git.root) ?? git.root, real) });
        repos.set(repoName, repo);
      } else folders.push({ name, digest: digest(real), source: real });
    }
  }
  return { plugins, marketplaces, repos: [...repos.values()].sort((a, b) => a.name.localeCompare(b.name)), folders: folders.sort((a, b) => a.name.localeCompare(b.name)), omac: omac.sort() };
}

export function planAlign(input: PlanInput): Plan {
  const { manifest } = input;
  const actions: Action[] = [];
  const kept: Kept[] = [];
  const failed: Failure[] = [];
  const ready = new Set<string>();

  for (const repo of manifest.repos) {
    const item = `repo ${repo.name}`;
    const dir = path.join(input.repoRoot, repo.name);
    const facts = input.repos.find((known) => known.name === repo.name);
    if (!facts?.present) actions.push({ op: 'repo-clone', item, repo: repo.name, url: repo.url, dir });
    else if (!facts.url || sameOrigin(facts.url) !== sameOrigin(repo.url)) {
      failed.push({ item, reason: `${dir} is a clone of ${facts.url || 'no origin'}, not ${repo.url}` });
      continue;
    } else if (facts.commit !== repo.commit) actions.push({ op: 'repo-pull', item, repo: repo.name, dir, commit: repo.commit });
    ready.add(item);
  }
  for (const folder of manifest.folders) {
    const item = `skill ${folder.name}`;
    const dir = path.join(input.folderRoot, folder.name);
    if (digest(dir) !== folder.digest) actions.push({ op: 'folder-fetch', item, name: folder.name, dir });
  }

  for (const account of input.accounts) {
    const installed = new Set(pluginsOf(account));
    const known = marketplacesOf(account);
    const adding = new Set<string>();
    for (const plugin of manifest.plugins) {
      if (installed.has(plugin.id)) continue;
      const item = `plugin ${plugin.id}`;
      const market = `marketplace ${plugin.marketplace}`;
      let needs: string | undefined;
      if (!(plugin.marketplace in known)) {
        const source = manifest.marketplaces[plugin.marketplace];
        if (!source) {
          failed.push({ item, reason: `the marketplace ${plugin.marketplace} is a local folder of the Core` });
          continue;
        }
        if (!adding.has(plugin.marketplace)) actions.push({ op: 'marketplace-add', item: market, account, name: plugin.marketplace, source });
        adding.add(plugin.marketplace);
        needs = market;
      }
      actions.push({ op: 'plugin-install', item, account, id: plugin.id, ...(needs ? { needs } : {}) });
    }
  }

  // Each skill's link: in the shared folder, then each account linked to it, when the machine shares; else in each account.
  const skills: { name: string; target: string; needs?: string }[] = [
    ...manifest.repos.flatMap((repo) => repo.skills.map((skill) => ({ name: skill.name, target: path.join(input.repoRoot, repo.name, skill.sub), needs: `repo ${repo.name}` }))),
    ...manifest.folders.map((folder) => ({ name: folder.name, target: path.join(input.folderRoot, folder.name), needs: `skill ${folder.name}` })),
    ...manifest.omac.map((name) => ({ name, target: input.omacSkill })),
  ];
  const sharing = lstat(input.sharedDir) !== null;
  const place = (own: string, target: string, item: string, needs?: string) => {
    const stat = lstat(own);
    if (!stat) actions.push({ op: 'link', item, path: own, target, ...(needs ? { needs } : {}) });
    else if (!(stat.isSymbolicLink() && linkTarget(own) === target)) kept.push({ item, path: own });
  };
  for (const skill of skills) {
    const item = `skill ${skill.name}`;
    if (skill.needs?.startsWith('repo ') && !ready.has(skill.needs)) continue;
    const needs = skill.needs;
    if (sharing) {
      const shared = path.join(input.sharedDir, 'skills', skill.name);
      place(shared, skill.target, item, needs);
      for (const account of input.accounts) if (path.resolve(account) !== path.resolve(input.sharedDir)) place(path.join(account, 'skills', skill.name), shared, item, needs);
    } else for (const account of input.accounts) place(path.join(account, 'skills', skill.name), skill.target, item, needs);
  }
  return { actions, kept, failed };
}

// The plan's outcome: an action failed says why; one whose need failed was not tried and is missing.
export function statusOf(plan: Plan, results: Result[], at = Date.now() / 1000): Status {
  const failed: Failure[] = [...plan.failed];
  const missing = new Set<string>();
  const done = new Map(results.map((result) => [result.i, result]));
  plan.actions.forEach((action, i) => {
    const result = done.get(i);
    if (!result) missing.add(action.item);
    else if (!result.ok && result.reason !== 'skipped') failed.push({ item: action.item, reason: result.reason || 'failed' });
    else if (!result.ok) missing.add(action.item);
  });
  const failedItems = new Set(failed.map((failure) => failure.item));
  const unique = (list: Failure[]) => list.filter((failure, i) => list.findIndex((other) => other.item === failure.item && other.reason === failure.reason) === i);
  const missingList = [...missing].filter((item) => !failedItems.has(item)).sort();
  const failures = unique(failed);
  return { at: Math.round(at), state: failures.length ? 'failed' : missingList.length ? 'missing' : 'ok', missing: missingList, failed: failures, kept: plan.kept };
}

if (runAsCommand(import.meta)) {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  let out: unknown;
  if (input.op === 'manifest') out = manifestOf(input);
  else if (input.op === 'plan') out = planAlign(input);
  else out = statusOf(input.plan, input.results ?? []);
  process.stdout.write(`${JSON.stringify(out)}\n`);
}
