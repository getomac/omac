// omac — artifacts (#1335): a document, a page, a table or an image the project's companion (path '') or the agent of
// a task (path: its worktree) shows beside its chat, or a live demo it shows in the chat itself (kind demo, demo.ts). Writing a name again adds a version and keeps the previous ones.
// Kept in omac.db (artifacts, artifact_versions), written here only: the MCP tool `artifact` and `omac report --view`
// (packages/code/lib/proof.sh) go through this file. The bytes are copied to STATE_DIR/artifacts/ID/vN-FILE.
//
//   node packages/conversation/core/artifacts.ts STATE_DIR put JSON_FILE   writes the version described by the file and prints
//     `ID VERSION`; exit 1 with the reason on stderr when it is refused (no name, no content)
//   node packages/conversation/core/artifacts.ts STATE_DIR purge-captures DAYS   removes the captures of finished tasks
//     unchanged for more than DAYS days (purgeableCaptures) and prints `COUNT BYTES`

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { tableRows } from '@omac/base/store.ts';
import { DemoRefused, parseDemo } from './demo.ts';

export const ARTIFACT_KINDS = ['html', 'markdown', 'image', 'csv', 'file', 'demo'] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export type NewArtifact = { root: string; path?: string; name: string; kind?: string; content?: string; file?: string };
export type ArtifactVersion = { version: number; kind: ArtifactKind; file: string; size: number; at: number };
export type Artifact = { id: number; root: string; path: string; name: string; kind: ArtifactKind; created: number; updated: number; versions: ArtifactVersion[] };

const LIMIT = 200;
const KIND_OF_EXTENSION: Record<string, ArtifactKind> = {
  '.html': 'html', '.htm': 'html', '.md': 'markdown', '.markdown': 'markdown', '.csv': 'csv',
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.gif': 'image', '.webp': 'image', '.svg': 'image',
};
const EXTENSION_OF_KIND: Record<ArtifactKind, string> = { html: '.html', markdown: '.md', image: '.png', csv: '.csv', file: '.txt', demo: '.json' };

export class Refused extends Error {}

export function kindOf(given: string | undefined, file: string): ArtifactKind {
  if (given && (ARTIFACT_KINDS as readonly string[]).includes(given)) return given as ArtifactKind;
  return KIND_OF_EXTENSION[path.extname(file).toLowerCase()] ?? 'file';
}

const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '').slice(0, 80) || 'artifact';

function storedName(name: string, kind: ArtifactKind, file: string | undefined): string {
  const fromFile = file ? safeName(path.basename(file)) : '';
  if (fromFile && path.extname(fromFile)) return fromFile;
  const base = safeName(name);
  return path.extname(base) && kindOf(undefined, base) === kind ? base : `${base}${EXTENSION_OF_KIND[kind]}`;
}

function checkDemo(json: string) {
  try {
    parseDemo(json);
  } catch (error) {
    if (error instanceof DemoRefused) throw new Refused(error.message);
    throw error;
  }
}

// Writes one version of the artifact `name` of (root, path): the first creates it, the next ones keep the previous.
export function putArtifact(db: DatabaseSync, stateDir: string, artifact: NewArtifact, at: number): { id: number; version: number } {
  const name = String(artifact.name ?? '').trim();
  if (name === '') throw new Refused('an artifact needs a name');
  if (artifact.content === undefined && !artifact.file) throw new Refused('an artifact needs a content or a file');
  if (artifact.file && !fs.statSync(artifact.file, { throwIfNoEntry: false })?.isFile()) throw new Refused(`no such file: ${artifact.file}`);
  const kind = kindOf(artifact.kind, artifact.file ?? name);
  if (kind === 'demo') checkDemo(artifact.content ?? fs.readFileSync(artifact.file!, 'utf8'));
  const root = artifact.root ?? '';
  const where = artifact.path ?? '';
  const written = transaction(db, () => {
    const existing = db.prepare('SELECT id FROM artifacts WHERE root = ? AND path = ? AND name = ?').get(root, where, name) as { id: number } | undefined;
    const id = existing ? existing.id : Number(db.prepare('INSERT INTO artifacts (root, path, name, kind, created, updated) VALUES (?, ?, ?, ?, ?, ?)').run(root, where, name, kind, at, at).lastInsertRowid);
    const last = db.prepare('SELECT MAX(version) AS version FROM artifact_versions WHERE artifact = ?').get(id) as { version: number | null };
    const version = (last.version ?? 0) + 1;
    const file = `v${version}-${storedName(name, kind, artifact.file)}`;
    const folder = path.join(stateDir, 'artifacts', String(id));
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, file);
    if (artifact.file) fs.copyFileSync(artifact.file, target);
    else fs.writeFileSync(target, artifact.content ?? '');
    db.prepare('INSERT INTO artifact_versions (artifact, version, kind, file, size, at) VALUES (?, ?, ?, ?, ?, ?)').run(id, version, kind, file, fs.statSync(target).size, at);
    db.prepare('UPDATE artifacts SET kind = ?, updated = ? WHERE id = ?').run(kind, at, id);
    return { id, version };
  });
  return written;
}

type ArtifactRow = { id: number; root: string; path: string; name: string; kind: string; created: number; updated: number };
type VersionRow = { artifact: number; version: number; kind: string; file: string; size: number; at: number };

// The artifacts, the latest changed first, each with its versions (oldest first). Without a root: all of them. ROOTS
// gathers several (a project's folder and its repos, #1728), each once; LIMIT caps the list (LIMIT by default).
export function listArtifacts(db: DatabaseSync, { root, roots, path: where, limit = LIMIT }: { root?: string; roots?: string[]; path?: string; limit?: number } = {}): Artifact[] {
  const clauses: string[] = [];
  const values: string[] = [];
  if (root !== undefined) { clauses.push('root = ?'); values.push(root); }
  if (roots !== undefined) {
    const distinct = [...new Set(roots)];
    if (distinct.length === 0) return [];
    clauses.push(`root IN (${distinct.map(() => '?').join(',')})`);
    values.push(...distinct);
  }
  if (where !== undefined) { clauses.push('path = ?'); values.push(where); }
  const cap = Number.isInteger(limit) && limit > 0 ? limit : LIMIT;
  const rows = db.prepare(`SELECT * FROM artifacts ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY updated DESC, id DESC LIMIT ${cap}`).all(...values) as ArtifactRow[];
  if (rows.length === 0) return [];
  const versions = db.prepare(`SELECT * FROM artifact_versions WHERE artifact IN (${rows.map(() => '?').join(',')}) ORDER BY version`).all(...rows.map((row) => row.id)) as VersionRow[];
  return rows.map((row) => ({
    ...row,
    kind: row.kind as ArtifactKind,
    versions: versions.filter((version) => version.artifact === row.id).map(({ version, kind, file, size, at }) => ({ version, kind: kind as ArtifactKind, file, size, at })),
  }));
}

export function artifactsStamp(db: DatabaseSync): string {
  const row = db.prepare('SELECT COUNT(*) AS n, MAX(updated) AS at FROM artifacts').get() as { n: number; at: number | null };
  return `${row.n}|${row.at ?? 0}`;
}

// The file of one version (the latest without one), for the cockpit to show or download.
export function artifactFile(db: DatabaseSync, stateDir: string, id: number, version?: number): { file: string; name: string; kind: ArtifactKind } | null {
  const row = (version
    ? db.prepare('SELECT v.*, a.name FROM artifact_versions v JOIN artifacts a ON a.id = v.artifact WHERE v.artifact = ? AND v.version = ?').get(id, version)
    : db.prepare('SELECT v.*, a.name FROM artifact_versions v JOIN artifacts a ON a.id = v.artifact WHERE v.artifact = ? ORDER BY v.version DESC LIMIT 1').get(id)) as (VersionRow & { name: string }) | undefined;
  if (!row) return null;
  const file = path.join(stateDir, 'artifacts', String(id), row.file);
  if (!fs.existsSync(file)) return null;
  return { file, name: row.file.replace(/^v[0-9]+-/, ''), kind: row.kind as ArtifactKind };
}

// Removes the artifact, all its versions and their files. False when there is no such artifact.
export function deleteArtifact(db: DatabaseSync, stateDir: string, id: number): boolean {
  if (!Number.isInteger(id) || id <= 0) return false;
  const removed = transaction(db, () => {
    db.prepare('DELETE FROM artifact_versions WHERE artifact = ?').run(id);
    return Number(db.prepare('DELETE FROM artifacts WHERE id = ?').run(id).changes) > 0;
  });
  fs.rmSync(path.join(stateDir, 'artifacts', String(id)), { recursive: true, force: true });
  return removed;
}

export type CaptureCandidate = { id: number; path: string; kind: string; updated: number };

// The artifacts the daily purge removes (#1735): images a task published (path: its worktree, never the companion's,
// path ''), unchanged for more than DAYS days, whose task is finished (taskAlive false). Pages, documents, tables and
// demos always stay. DAYS 0 (or less) turns it off.
export function purgeableCaptures(artifacts: CaptureCandidate[], days: number, now: number, taskAlive: (where: string) => boolean): number[] {
  if (!(days > 0)) return [];
  const before = now - days * 86400;
  return artifacts
    .filter((artifact) => artifact.kind === 'image' && artifact.path !== '' && artifact.updated < before && !taskAlive(artifact.path))
    .map((artifact) => artifact.id);
}

// A task is alive while omac's state knows it (the tasks it rebuilt, those a worker runs, those set aside: a worker's
// worktree is not on this machine) or its worktree is still here.
export function taskAliveIn(db: DatabaseSync): (where: string) => boolean {
  const known = new Set(['tasks', 'remote-tasks', 'parked'].flatMap((domain) => tableRows(db, domain).map((row) => row.path)).filter(Boolean));
  return (where) => known.has(where) || fs.existsSync(where);
}

// Removes the captures purgeableCaptures picks, base and files; returns how many and the bytes their versions held.
export function purgeCaptures(db: DatabaseSync, stateDir: string, days: number, now: number, taskAlive: (where: string) => boolean = taskAliveIn(db)): { count: number; bytes: number } {
  const candidates = db.prepare("SELECT id, path, kind, updated FROM artifacts WHERE kind = 'image' AND path != ''").all() as CaptureCandidate[];
  const size = db.prepare('SELECT COALESCE(SUM(size), 0) AS bytes FROM artifact_versions WHERE artifact = ?');
  let count = 0;
  let bytes = 0;
  for (const id of purgeableCaptures(candidates, days, now, taskAlive)) {
    const held = (size.get(id) as { bytes: number }).bytes;
    if (deleteArtifact(db, stateDir, id)) { count += 1; bytes += held; }
  }
  return { count, bytes };
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, argument] = process.argv.slice(2);
  if (!stateDir || !argument || (action !== 'put' && action !== 'purge-captures')) {
    process.stderr.write('usage: node packages/conversation/core/artifacts.ts STATE_DIR put JSON_FILE | purge-captures DAYS\n');
    process.exit(2);
  }
  const db = openDatabase(`${stateDir}/omac.db`);
  if (action === 'purge-captures') {
    try {
      const { count, bytes } = purgeCaptures(db, stateDir, Number(argument), Date.now() / 1000);
      process.stdout.write(`${count} ${bytes}\n`);
    } finally {
      db.close();
    }
    process.exit(0);
  }
  const jsonFile = argument;
  try {
    const { id, version } = putArtifact(db, stateDir, JSON.parse(fs.readFileSync(jsonFile, 'utf8')), Date.now() / 1000);
    process.stdout.write(`${id} ${version}\n`);
  } catch (error) {
    process.stderr.write(`omac artifact: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  } finally {
    db.close();
  }
}
