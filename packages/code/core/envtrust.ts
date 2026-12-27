// omac — which environment of a project omac runs (docs/ENVIRONMENTS.md § 8.3, § 9.1). The .omac.yml comes from the
// repository, and a branch or a pull can change its commands; omac runs them only while the file is the one the user
// validated in the Projects view (env_validations, #1221). An environment omac keeps itself (env_kept, #1809) has the same
// schema, no file in the repository, and wins over it. Both written here only, and projected for the bash: env-validated.tsv
// (root, sha, source: omac or repo) and, for a kept one, env-kept/SHA.yml.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { parseEnvironment, type Environment } from './environment.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export class Refused extends Error {}

export type Validation = { sha: string; content: string; at: number };
export type Trust = 'none' | 'unvalidated' | 'validated' | 'changed';
export type Source = 'omac' | 'repo' | 'settings';

export const fingerprint = (content: string) => createHash('sha256').update(content).digest('hex');

export function validation(db: DatabaseSync, root: string): Validation | null {
  const row = db.prepare('SELECT sha, content, at FROM env_validations WHERE root = ?').get(root) as Validation | undefined;
  return row ? { sha: row.sha, content: row.content, at: row.at } : null;
}

export function kept(db: DatabaseSync, root: string): Validation | null {
  const row = db.prepare('SELECT sha, content, at FROM env_kept WHERE root = ?').get(root) as Validation | undefined;
  return row ? { sha: row.sha, content: row.content, at: row.at } : null;
}

// Where a project's environment comes from: the one omac keeps, else its repository's .omac.yml when it is the one validated,
// else its settings (PROJECT_DEV…, read as before).
export function effectiveSource(keptOne: Validation | null, repoFile: string | null, validated: Validation | null): Source {
  if (keptOne) return 'omac';
  if (repoFile !== null && validated && fingerprint(repoFile) === validated.sha) return 'repo';
  return 'settings';
}

// For the bash, per root, the fingerprint it may run and where it comes from: the kept environment over the validated file.
export function projectValidations(db: DatabaseSync, stateDir: string) {
  const lines = new Map<string, string>();
  for (const row of db.prepare('SELECT root, sha FROM env_validations ORDER BY root').all() as { root: string; sha: string }[]) {
    lines.set(row.root, `${row.root}\t${row.sha}\trepo\n`);
  }
  const keptRows = db.prepare('SELECT root, sha, content FROM env_kept ORDER BY root').all() as { root: string; sha: string; content: string }[];
  const keptDir = path.join(stateDir, 'env-kept');
  fs.mkdirSync(keptDir, { recursive: true, mode: 0o700 });
  for (const row of keptRows) {
    lines.set(row.root, `${row.root}\t${row.sha}\tomac\n`);
    const file = path.join(keptDir, `${row.sha}.yml`);
    writeAtomic(file, row.content, { mode: 0o600 });
  }
  const wanted = new Set(keptRows.map((row) => `${row.sha}.yml`));
  for (const name of fs.readdirSync(keptDir)) if (!wanted.has(name)) fs.rmSync(path.join(keptDir, name), { force: true });
  const file = path.join(stateDir, 'env-validated.tsv');
  writeAtomic(file, [...lines.keys()].sort().map((root) => lines.get(root)).join(''), { mode: 0o600 });
}

// The user keeps an environment in omac (the Projects view, or a companion's card they accepted): it must pass the schema.
export function keep(db: DatabaseSync, stateDir: string, root: string, content: string, at: number): Validation {
  const result = parseEnvironment(content);
  if (!result.ok) throw new Refused(`the environment is invalid: ${result.errors.join('; ')}`);
  const sha = fingerprint(content);
  db.prepare('INSERT INTO env_kept (root, sha, content, at) VALUES (?, ?, ?, ?) ON CONFLICT (root) DO UPDATE SET sha = excluded.sha, content = excluded.content, at = excluded.at')
    .run(root, sha, content, at);
  projectValidations(db, stateDir);
  return { sha, content, at };
}

// The user validates the file as it is now: its fingerprint must be the one they saw, and it must pass the schema.
export function validate(db: DatabaseSync, stateDir: string, root: string, content: string, sha: string, at: number): Validation {
  if (fingerprint(content) !== sha) throw new Refused('the .omac.yml changed since you read it: read it again');
  const result = parseEnvironment(content);
  if (!result.ok) throw new Refused(`the .omac.yml is invalid: ${result.errors.join('; ')}`);
  db.prepare('INSERT INTO env_validations (root, sha, content, at) VALUES (?, ?, ?, ?) ON CONFLICT (root) DO UPDATE SET sha = excluded.sha, content = excluded.content, at = excluded.at')
    .run(root, sha, content, at);
  projectValidations(db, stateDir);
  return { sha, content, at };
}

// Whether ROOT has a .omac.yml omac leaves out until the user validates it as it is now: a plain file, as env_repo_file reads it.
export function repoFileIgnored(db: DatabaseSync, root: string): boolean {
  if (kept(db, root)) return false;
  const file = path.join(root, '.omac.yml');
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  return trust(fs.readFileSync(file, 'utf-8'), validation(db, root)).state !== 'validated';
}

// What runs commands of the project: every command of a description, by where it is.
export function commandsOf(environment: Environment): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, spec] of Object.entries(environment.processes ?? {})) {
    out[`processes.${name}.command`] = spec.command;
    if (spec.port?.arg) out[`processes.${name}.port.arg`] = spec.port.arg;
  }
  for (const key of ['setup', 'seed', 'test', 'precheck'] as const) if (environment[key]) out[key] = environment[key];
  return out;
}

// The state of a project's .omac.yml against the one validated, and which commands differ from it.
export function trust(current: string | null, validated: Validation | null): { state: Trust; commands: string[] } {
  if (current === null) return { state: 'none', commands: [] };
  if (!validated) return { state: 'unvalidated', commands: [] };
  if (fingerprint(current) === validated.sha) return { state: 'validated', commands: [] };
  const now = parseEnvironment(current);
  const before = parseEnvironment(validated.content);
  const a = now.ok ? commandsOf(now.environment) : {};
  const b = before.ok ? commandsOf(before.environment) : {};
  const commands = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => a[key] !== b[key]).sort();
  return { state: 'changed', commands };
}
