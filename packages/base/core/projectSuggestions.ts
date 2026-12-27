// omac — what omac knows to complete a declared project with (#1484, the migration of #1471): its Asana project, its
// client and a readable name, proposed in Settings › Projects, each added by the user (projectResources.ts writes the
// resources, projectSettings.ts the name). Nothing moves on disk: the folder, omac.db and the repo's settings stay.
//
// What it reads, never writes:
// - OMAP's base in service (~/.local/state/omap/omap.db), only when it is there: `projects` (an Asana project's gid
//   and name), `project_clients` (an Asana project → its client) and `omac_projects` (an Asana project → an omac root);
// - the agency's clients: the <client> of the connectors' tools mcp__…__google_<client>_read and
//   mcp__…__hubspot_<client>_read that the Claude sessions' transcripts list (~/.claude*/projects), kept in
//   STATE/agency-clients.txt so a client stays known once its sessions are gone.
//
// Without OMAP (#1915), the Asana project picked by the user (its name kept as the resource's label) names the client:
// an agency client its name says, else its name's start before a dash (« Acme – Site » → acme). The client pickers list
// the agency's clients and those other projects already have (pickerClients); one can always be typed.
//
// suggestions() is pure: a project, OMAP's links and the agency's clients give its suggestions; one the user ignored
// (PROJECT_SUGGESTIONS_IGNORED, their keys separated by spaces) is not given again.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { clientSlug } from './projectResources.ts';

export const IGNORED_KEY = 'PROJECT_SUGGESTIONS_IGNORED';
export const OMAP_DB = path.join(os.homedir(), '.local', 'state', 'omap', 'omap.db');

export type AsanaProject = { gid: string; name: string; client: string };
export type OmapLinks = { projects: AsanaProject[]; roots: Record<string, string> };
export const NO_OMAP: OmapLinks = { projects: [], roots: {} };

export type Suggestion =
  | { key: string; kind: 'asana'; ref: string; label: string; why: 'omap-root' | 'omap-client' | 'name' }
  | { key: string; kind: 'client'; ref: string; label: string; why: 'omap' | 'connectors' | 'asana' }
  | { key: string; kind: 'label'; ref: string; label: string; why: 'client' };

export type ProjectFacts = { label: string; root: string; resources: { kind: string; ref: string; label?: string }[]; ignored: string; taken: string[] };

export const squash = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
const words = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter((word) => word.length >= 3);

// Whether NAME (a project's label or folder) names the client SLUG: the same letters, one of its words, or one starts the
// other on four letters at least (mobile-v2 → mobile, vandelay-platform → vandelay).
export function resembles(name: string, slug: string): boolean {
  const whole = squash(name);
  const client = squash(slug);
  if (!whole || !client) return false;
  if (whole === client || words(name).includes(client)) return true;
  return (client.length >= 4 && whole.startsWith(client)) || (whole.length >= 4 && client.startsWith(whole));
}

// The clients the agency has connectors for, from the tool names of a transcript's text.
export function clientsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/mcp__[A-Za-z0-9_-]+?__(?:google|hubspot)_([a-z0-9]+(?:_[a-z0-9]+)*?)_read\b/g)) found.add(match[1]);
  return [...found].sort();
}

// OMAP's Asana projects with their client, and the omac roots it links them to; NO_OMAP when its base is not there or
// cannot be read.
export function readOmap(file = OMAP_DB): OmapLinks {
  if (!fs.existsSync(file)) return NO_OMAP;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name));
    if (!tables.has('projects')) return NO_OMAP;
    const clients = tables.has('project_clients') ? 'LEFT JOIN project_clients c ON c.project_gid = p.gid' : '';
    const projects = (db.prepare(`SELECT p.gid AS gid, p.name AS name, ${clients ? 'COALESCE(c.client, \'\')' : "''"} AS client FROM projects p ${clients} ORDER BY p.name`).all() as AsanaProject[])
      .map((row) => ({ gid: String(row.gid), name: String(row.name), client: String(row.client) }));
    const roots = tables.has('omac_projects')
      ? Object.fromEntries((db.prepare('SELECT asana_project, root FROM omac_projects').all() as { asana_project: string; root: string }[]).map((row) => [String(row.asana_project), String(row.root)]))
      : {};
    return { projects, roots };
  } catch {
    return NO_OMAP;
  } finally {
    db?.close();
  }
}

// The agency's clients: those kept in STATE_DIR, with those the latest transcripts of each Claude folder name (HOMES:
// the folders holding a projects/ of transcripts), the list kept again when it grew.
export function agencyClients(stateDir: string, homes = claudeHomes(), latest = 40): string[] {
  const file = path.join(stateDir, 'agency-clients.txt');
  let kept: string[] = [];
  try {
    kept = fs.readFileSync(file, 'utf8').split('\n').filter((line) => /^[a-z0-9_]+$/.test(line));
  } catch {}
  const found = new Set(kept);
  for (const home of homes) {
    for (const transcript of latestTranscripts(path.join(home, 'projects'), latest)) {
      for (const client of clientsFromText(headOf(transcript))) found.add(client);
    }
  }
  const all = [...found].sort();
  if (all.length !== kept.length) {
    try {
      fs.writeFileSync(file, all.map((client) => `${client}\n`).join(''));
    } catch {}
  }
  return all;
}

function claudeHomes(): string[] {
  const home = os.homedir();
  let names: string[] = [];
  try {
    names = fs.readdirSync(home).filter((name) => name === '.claude' || name.startsWith('.claude-'));
  } catch {}
  const homes = names.map((name) => path.join(home, name));
  if (process.env.CLAUDE_CONFIG_DIR) homes.push(process.env.CLAUDE_CONFIG_DIR);
  return [...new Set(homes)];
}

function latestTranscripts(dir: string, latest: number): string[] {
  const files: [string, number][] = [];
  let folders: string[] = [];
  try {
    folders = fs.readdirSync(dir);
  } catch {
    return [];
  }
  for (const folder of folders) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(path.join(dir, folder)).filter((name) => name.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        const file = path.join(dir, folder, name);
        files.push([file, fs.statSync(file).mtimeMs]);
      } catch {}
    }
  }
  return files.sort((a, b) => b[1] - a[1]).slice(0, latest).map(([file]) => file);
}

// A session lists its tools at its start: its first megabyte is enough.
function headOf(file: string, bytes = 1 << 20): string {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(bytes);
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, bytes, 0)).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

// The client an Asana project's NAME says: an agency client of CLIENTS it names, else its start before a dash or a colon
// (« Acme – Site » → acme); '' when it has neither.
export function clientOfAsana(name: string, clients: string[]): string {
  const known = clients.find((client) => resembles(name, client));
  if (known) return known;
  const parts = name.replace(/^[\s\p{P}]+/u, '').split(/\s+[–—:|-]\s+|\s*:\s+/);
  return parts.length > 1 && parts[0].trim() ? clientSlug(parts[0].trim()) : '';
}

// The clients the pickers offer: the agency's, and those the declared projects already have (CHOSEN: their refs).
export const pickerClients = (agency: string[], chosen: string[]) => [...new Set([...agency, ...chosen.map(clientSlug).filter(Boolean)])].sort();

// The name a client is shown by: the start of its Asana project's name when it says the client (« Acme Mobile – Site »
// → Acme Mobile), else the client with a capital.
function displayName(client: string, asana?: AsanaProject): string {
  const start = asana?.name.replace(/^[\s\p{P}]+/u, '').split(/\s+[–—:|-]\s+/)[0]?.trim() ?? '';
  if (start && squash(start) === squash(client)) return start;
  const spaced = client.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** The suggestions of PROJECT, from OMAP's links and the agency's clients (none known: OMAP's clients are taken). */
export function suggestions(project: ProjectFacts, omap: OmapLinks, clients: string[]): Suggestion[] {
  const names = [project.label, path.basename(project.root)].filter(Boolean);
  const named = (slug: string) => names.some((name) => resembles(name, slug));
  const agency = new Set(clients);
  const connected = (client: string) => agency.size === 0 || agency.has(clientSlug(client));
  const hasAsana = project.resources.some((resource) => resource.kind === 'asana');
  const ownClient = project.resources.find((resource) => resource.kind === 'client')?.ref ?? '';

  const linked = omap.projects.filter((asana) => omap.roots[asana.gid] === project.root);
  let client = ownClient;
  let clientWhy: 'omap' | 'connectors' | 'asana' = 'omap';
  if (!client) {
    const fromOmap = [...linked, ...omap.projects.filter((asana) => asana.client && named(asana.client))].find((asana) => asana.client && connected(asana.client));
    if (fromOmap) client = clientSlug(fromOmap.client);
    else if ((client = clients.find(named) ?? '')) clientWhy = 'connectors';
    else {
      const asanaNames = project.resources.filter((resource) => resource.kind === 'asana').map((resource) => resource.label || omap.projects.find((asana) => asana.gid === resource.ref)?.name || '');
      client = asanaNames.map((name) => clientOfAsana(name, clients)).find(Boolean) ?? '';
      clientWhy = 'asana';
    }
  }

  const found: Suggestion[] = [];
  let asanaShown: AsanaProject | undefined;
  if (!hasAsana) {
    const ofClient = client ? omap.projects.filter((asana) => asana.client && clientSlug(asana.client) === clientSlug(client)) : [];
    const byName = omap.projects.find((asana) => names.some((name) => words(name).some((word) => word.length >= 4 && squash(asana.name).includes(word))));
    const picked: [AsanaProject, 'omap-root' | 'omap-client' | 'name'][] = linked.length
      ? linked.map((asana) => [asana, 'omap-root'])
      : ofClient.length ? ofClient.map((asana) => [asana, 'omap-client']) : byName ? [[byName, 'name']] : [];
    for (const [asana, why] of picked) found.push({ key: `asana:${asana.gid}`, kind: 'asana', ref: asana.gid, label: asana.name, why });
    asanaShown = picked[0]?.[0];
  } else {
    const own = project.resources.find((resource) => resource.kind === 'asana');
    asanaShown = omap.projects.find((asana) => asana.gid === own?.ref) ?? (own?.label ? { gid: own.ref, name: own.label, client: '' } : undefined);
  }
  if (client && !ownClient) found.push({ key: `client:${clientSlug(client)}`, kind: 'client', ref: clientSlug(client), label: clientSlug(client), why: clientWhy });
  if (client) {
    const shown = displayName(clientSlug(client), asanaShown ?? omap.projects.find((asana) => asana.client && clientSlug(asana.client) === clientSlug(client)));
    if (squash(shown) !== squash(project.label) && !project.taken.includes(shown)) found.push({ key: `label:${squash(shown)}`, kind: 'label', ref: shown, label: shown, why: 'client' });
  }
  const ignored = new Set(project.ignored.split(/\s+/).filter(Boolean));
  return found.filter((suggestion) => !ignored.has(suggestion.key));
}
