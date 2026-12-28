// omac — the registry of metiers (docs/FREE-SESSION.md, « Les métiers »): a specialist agent described by one Markdown
// file, a YAML header then its prompt, as Claude Code's agents are. The metiers are common to every project (#1517):
// omac's own are in metiers/<name>.md, the defaults, in English, and metiers/<lang>/<name>.md in another language, read
// when omac speaks it (#2120: same name, same header but its texts; without one, English); one the user changes or creates is written to the state folder,
// STATE/metiers/<name>.md, outside omac's checkout, and wins over omac's for every project. A repo's
// .omami/metiers/<name>.md is still read for a metier of its own (a name no common metier has); one named as a common
// metier is not any more: migrateProjectMetiers moved its connectors to the project. A workspace keeps metiers of its own
// in STATE/metiers/<workspace>/ (#1684), read for its projects alone, and changes the connectors of every metier for them
// (workspaces.connectors), between the metier's and the project's: projectScope gives both. The only reader of these files, and
// their only writer (writeMetier from the New agent screen and + Metier, saveMetier and revertMetier from Settings ›
// Metiers).
// A metier decides the claude.ai connectors of its agents (#1490): a task's agent gets those of the metier code, a
// free session or a bot those of its own; a project adds or removes some of them for its agents alone
// (PROJECT_METIER_CONNECTORS, {metier: {add, remove}}, set from its page: a connector is often a client's).
// The commands read the state folder from OMAC_SERVE_STATE (metiers_node, packages/code/lib/metier.sh): without it, omac's
// metiers alone and no project's connectors.
// `node packages/code/core/metiers.ts list [ROOT]` prints the metiers as JSON (without their prompt) and the files it
// refused; `node packages/code/core/metiers.ts draft ROOT IDEA_JSON ACCOUNT_JSON SKILLS < ANSWER` prints the draft an
// agent answered (#1491) as the editor opens it; `node packages/code/core/metiers.ts show ROOT NAME` prints one with its prompt (and clients, the project's clients as its block tells them, #1896), or fails saying why;
// `node packages/code/core/metiers.ts connectors ROOT NAME` prints its connectors for the project on one line, apart by spaces;
// `node packages/code/core/metiers.ts seed STATE_DIR ROOT NAME` gives the project's bot (its companion with this metier,
// #1468) the metier's routines it lacks, `seed-triage STATE_DIR ROOT NAME` those of its triage block (#1503),
// `seed-preferences STATE_DIR ROOT NAME LAST` proposes its triage preferences as lessons when they changed since LAST (#1508);
// `node packages/code/core/metiers.ts triage-agent ROOT NAME HANDLER [chain]` prints what a routine of a metier with a triage
// block gets (tools, model, brief) as JSON; `node packages/code/core/metiers.ts migrate STATE_DIR` moves the projects'
// copies of a common metier and the former per-project setting into the projects' connectors, once;
// `node packages/code/core/metiers.ts keep STATE_DIR < ACCOUNTS` keeps, once, the tools omac's metiers named before #2126
// that this installation has (keptTools; ACCOUNTS: a JSON {known, skills} per Claude account).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { languages, spokenLang, wordsIn } from '@omac/base/catalog.ts';
import { openDatabase } from '@omac/base/db.ts';
import { declaredProjects, layeredSettings, setProject, workspaceOf, writeProjection, type Settings } from '@omac/base/projectSettings.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { listRoutines, nextAt, saveRoutine, type ChainSource } from '@omac/conversation/routines.ts';
import { hasRepo } from '@omac/base/projectFile.ts';
import { listItems, type Item as TriageItem } from '@omac/conversation/triage.ts';
import { clientsBlock, usageBlock } from './firstStart.ts';
import { lessonKnown, proposeLesson, Refused as LessonRefused } from '@omac/conversation/lessons.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export const OMAC_METIERS = path.resolve(import.meta.dirname, '../../../metiers');
export const PROJECT_METIERS = path.join('.omami', 'metiers');
export const COMMON_METIERS = 'metiers';
export const METIER_CONNECTORS_KEY = 'PROJECT_METIER_CONNECTORS';

// Where the metiers are read: omac's folder, then the common one (STATE/metiers, '' for none), then the workspace's
// (STATE/metiers/<workspace>/, #1684) when one is given: the metiers a workspace keeps to itself. lang: the language of
// omac's own, the one omac speaks without it.
export type Folders = { omac: string; common: string; workspace?: string; lang?: string };
export const workspaceFolder = (folders: Folders, id = folders.workspace ?? '') => (folders.common && id ? path.join(folders.common, id) : '');
export const defaultFolders = (): Folders => {
  const state = process.env.OMAC_SERVE_STATE ?? '';
  return { omac: OMAC_METIERS, common: state ? path.join(state, COMMON_METIERS) : '' };
};

const NAME = /^[a-z0-9][a-z0-9_-]*$/;
const unique = (names: string[]) => [...new Set(names.map((one) => one.trim()).filter(Boolean))];
const word = z.string().trim().min(1).regex(/^\S+$/, 'one word, no space');

const RoutineEntry = z.object({
  name: z.string().trim().min(1),
  cron: z.string().trim().min(1),
  prompt: z.string().trim().min(1),
}).strict();

const cadence = z.string().trim().min(1).refine((cron) => nextAt(cron, 0) !== null, 'not a cron cadence');
const modelName = z.string().regex(/^[A-Za-z0-9._:@-]+$/, 'a model name or alias');

// A source the bot's triage polls (#1503, docs/TRIAGE.md): its name in the envelope, the claude.ai connector it reads, the
// query the poll starts from, and the only tools the poll and the preparation may call on it, by their full name. The
// source cards that read without a model (#1581, sources.ts) take the query too, and the Slack channels (ids, read on top of
// the direct messages), the Asana projects (gids, else the tasks assigned to me) and the calendars (ids, else primary).
const TriageSourceEntry = z.object({
  name: word,
  connector: word,
  query: z.string().trim().min(1).optional(),
  channels: z.array(word).min(1).optional(),
  projects: z.array(word).min(1).optional(),
  calendars: z.array(z.string().trim().min(1)).min(1).optional(),
  tools: z.array(word).min(1),
}).strict();

const TriageBlock = z.object({
  cron: cadence,
  cron_quiet: cadence.optional(),
  model: modelName.optional(),
  prepare_model: modelName.optional(),
  prepare_cron: cadence.optional(),
  sources: z.array(TriageSourceEntry).min(1),
  preferences: z.array(z.string().trim().min(1)).default([]),
}).strict().refine((block) => new Set(block.sources.map((source) => source.name)).size === block.sources.length, { message: 'two sources share a name', path: ['sources'] });

const Header = z.object({
  name: z.string().regex(NAME, 'lowercase letters, digits, - or _'),
  description: z.string().trim().min(1),
  connectors: z.array(word).default([]),
  skills: z.array(word).default([]),
  model: modelName.optional(),
  recipe: z.string().trim().min(1).optional(),
  routines: z.array(RoutineEntry).default([]),
  triage: TriageBlock.optional(),
});

export type Source = 'omac' | 'common' | 'workspace' | 'project';
// workspace: the workspace a metier of source workspace belongs to.
export type Metier = z.infer<typeof Header> & { prompt: string; source: Source; file: string; workspace?: string };
export type Routine = z.infer<typeof RoutineEntry>;
export type Triage = z.infer<typeof TriageBlock>;
// What a draft adds to a metier written from the cockpit, beyond its name, description and prompt.
export type MetierExtra = { connectors?: string[]; skills?: string[]; model?: string; routines?: Routine[] };
export type Parsed = { ok: true; metier: Metier } | { ok: false; error: string };
// What a project changes of a metier's connectors for its agents, by the metier's name.
export type ConnectorChange = { add: string[]; remove: string[] };
export type ProjectConnectors = Record<string, ConnectorChange>;

export function parseMetier(text: string, file: string, source: Source = 'omac'): Parsed {
  const fail = (error: string): Parsed => ({ ok: false, error: `${file}: ${error}` });
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text.replace(/^﻿/, ''));
  if (!match) return fail('no YAML header: the file starts with a line ---, its header, then another ---');
  let raw: unknown;
  try {
    raw = parse(match[1]);
  } catch (error) {
    return fail(`invalid YAML header: ${(error as Error).message.split('\n')[0]}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('invalid header: not a list of fields');
  const header = Header.safeParse(raw);
  if (!header.success) {
    return fail(`invalid header: ${header.error.issues.map((issue) => `${issue.path.join('.') || 'header'}: ${issue.message}`).join('; ')}`);
  }
  const expected = path.basename(file, '.md');
  if (header.data.name !== expected) return fail(`invalid header: name ${header.data.name} is not the file's (${expected})`);
  const prompt = match[2].trim();
  if (!prompt) return fail('no prompt after the header');
  return { ok: true, metier: { ...header.data, prompt, source, file } };
}

function readMetier(file: string, source: Source): Parsed {
  try {
    return parseMetier(fs.readFileSync(file, 'utf8'), file, source);
  } catch (error) {
    return { ok: false, error: `${file}: ${(error as Error).message}` };
  }
}

function readFolder(folder: string, source: Source): [string, Parsed][] {
  let names: string[];
  try {
    names = fs.readdirSync(folder).filter((name) => name.endsWith('.md')).sort();
  } catch {
    return [];
  }
  return names.map((name) => [path.basename(name, '.md'), readMetier(path.join(folder, name), source)]);
}

// A connector's key, as claude_connector_settings (packages/agents/lib/accounts.sh) compares them: its name with _ for
// what is not a letter, a digit, - or _, in lowercase.
export const connectorKey = (name: string) => name.replace(/^claude\.ai /, '').replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase();

// The connectors of a metier for a project: the metier's, less those the project removes, then those it adds.
// Applied once per layer (the workspace's, then the project's, #1684): the last one has the last word.
export function withChange(connectors: string[], change: ConnectorChange | undefined): string[] {
  if (!change) return connectors;
  const removed = new Set(change.remove.map(connectorKey));
  const kept = connectors.filter((one) => !removed.has(connectorKey(one)));
  const have = new Set(kept.map(connectorKey));
  for (const one of change.add) {
    if (have.has(connectorKey(one)) || removed.has(connectorKey(one))) continue;
    kept.push(one);
    have.add(connectorKey(one));
  }
  return kept;
}

// omac's own metiers in its language, by their file's name: the English ones, each replaced by its translation when it has one.
function shipped(folders: Folders): Map<string, Parsed> {
  const lang = folders.lang ?? spokenLang();
  const byName = new Map(readFolder(folders.omac, 'omac'));
  if (lang !== 'en') for (const [name, parsed] of readFolder(path.join(folders.omac, lang), 'omac')) byName.set(name, parsed);
  return byName;
}

// omac's metier NAME in every language, to know a text of it whatever the language it was kept in.
const everyLanguage = (name: string, folders: Folders): Metier[] => languages().flatMap((lang) => {
  const parsed = readMetier(path.join(folders.omac, lang === 'en' ? '' : lang, `${name}.md`), 'omac');
  return parsed.ok ? [parsed.metier] : [];
});
// TEXT and its translations: the texts at its place in the lists of the same metier in each language.
function translationsOf(text: string, lists: string[][]): string[] {
  const at = lists.flatMap((list) => list.flatMap((one, index) => (one === text ? [index] : [])))[0];
  return at === undefined ? [text] : unique([text, ...lists.flatMap((list) => list[at] ?? [])]);
}

// The connectors and skills three of omac's metiers named before #2126, tools of the one agency omac came from, as
// fingerprints (toolPrint): this code is public, and an installation that has them is known by its own accounts' names.
export type Tools = { connectors: string[]; skills: string[] };
const FORMER_TOOLS: Record<string, Tools> = {
  growth: { connectors: ['75cbe40810ad3908'], skills: [] },
  seo: { connectors: ['238b9a6cd9eaf47b'], skills: [] },
  tracking: { connectors: ['9e00521370f53fe0', '238b9a6cd9eaf47b', '75cbe40810ad3908'], skills: ['ff3bb251bd2c7a4c'] },
};
export const toolPrint = (name: string) => createHash('sha256').update(connectorKey(name)).digest('hex').slice(0, 16);

// What this installation keeps of them, by metier: those one of its Claude accounts has. Nothing for a fresh installation
// (no project). null, not known yet: it has projects, but no account says any connector.
export type Kept = Record<string, Tools>;
export function keptTools(accounts: { known?: string[]; skills?: string[] }[], projects: number, former: Record<string, Tools> = FORMER_TOOLS): Kept | null {
  if (!projects) return {};
  const printed = (names: string[]) => new Map(names.map((name) => [toolPrint(name), name]));
  const known = printed(accounts.flatMap((one) => one.known ?? []));
  const skills = printed(accounts.flatMap((one) => one.skills ?? []));
  if (!known.size) return null;
  const had = (prints: string[], names: Map<string, string>) => prints.flatMap((print) => names.get(print) ?? []);
  return Object.fromEntries(Object.entries(former)
    .map(([name, tools]) => [name, { connectors: had(tools.connectors, known), skills: had(tools.skills, skills) }] as const)
    .filter(([, tools]) => tools.connectors.length || tools.skills.length));
}

// STATE/metiers-kept.json, beside the common metiers' folder: its presence says the search was made, {} that nothing was found.
const KEPT_FILE = 'metiers-kept.json';
const KeptEntries = z.record(z.string().regex(NAME), z.object({ connectors: z.array(word).default([]), skills: z.array(word).default([]) }));
function readKept(folders: Folders): Kept | null {
  if (!folders.common) return null;
  try {
    const read = KeptEntries.safeParse(JSON.parse(fs.readFileSync(path.join(path.dirname(folders.common), KEPT_FILE), 'utf8')));
    return read.success ? read.data : null;
  } catch {
    return null;
  }
}

// Kept once: an installation that has its file keeps it as it is, whatever its accounts have since. Whether it was written.
export function keepTools(db: DatabaseSync, stateDir: string, accounts: { known?: string[]; skills?: string[] }[], former: Record<string, Tools> = FORMER_TOOLS): boolean {
  if (readKept({ omac: '', common: path.join(stateDir, COMMON_METIERS) })) return false;
  const kept = keptTools(accounts, declaredProjects(db).length, former);
  if (kept) writeAtomic(path.join(stateDir, KEPT_FILE), `${JSON.stringify(kept)}\n`);
  return kept !== null;
}

// The common metiers by their file's name: omac's, with the tools this installation keeps for them, then the common
// folder's, which wins even when it is invalid (its error is said, omac's is not taken in its place).
function shared(folders: Folders): Map<string, Parsed> {
  const byName = shipped(folders);
  for (const [name, tools] of Object.entries(readKept(folders) ?? {})) {
    const parsed = byName.get(name);
    if (!parsed?.ok) continue;
    const { metier } = parsed;
    byName.set(name, { ok: true, metier: { ...metier, connectors: withChange(metier.connectors, { add: tools.connectors, remove: [] }), skills: unique([...metier.skills, ...tools.skills]) } });
  }
  if (folders.common) for (const [name, parsed] of readFolder(folders.common, 'common')) byName.set(name, parsed);
  return byName;
}

// The changes of connectors as a registry applies them: one layer, or several in order (a workspace's, then a project's).
export type ConnectorLayers = ProjectConnectors | ProjectConnectors[];
const layersOf = (changes: ConnectorLayers) => (Array.isArray(changes) ? changes : [changes]);

// The metiers for the project whose checkout is ROOT (none: the common ones alone): the common ones, its workspace's
// (folders.workspace, a name no common metier has, #1684), the project's own (.omami/metiers/, a name none of those
// has), each with the connectors its workspace then the project give its agents (CHANGES, in that order).
function registry(root: string, folders: Folders, changes: ConnectorLayers): Map<string, Parsed> {
  const byName = shared(folders);
  const workspace = workspaceFolder(folders);
  if (workspace) {
    for (const [name, parsed] of readFolder(workspace, 'workspace')) {
      if (!byName.has(name)) byName.set(name, parsed.ok ? { ok: true, metier: { ...parsed.metier, workspace: folders.workspace } } : parsed);
    }
  }
  if (root) for (const [name, parsed] of readFolder(path.join(root, PROJECT_METIERS), 'project')) if (!byName.has(name)) byName.set(name, parsed);
  for (const layer of layersOf(changes)) {
    for (const [name, parsed] of byName) {
      if (parsed.ok && layer[name]) byName.set(name, { ok: true, metier: { ...parsed.metier, connectors: withChange(parsed.metier.connectors, layer[name]) } });
    }
  }
  return new Map([...byName].sort(([a], [b]) => a.localeCompare(b)));
}

export function listMetiers(root = '', folders: Folders = defaultFolders(), changes: ConnectorLayers = {}): { metiers: Metier[]; errors: string[] } {
  const parsed = [...registry(root, folders, changes).values()];
  return {
    metiers: parsed.flatMap((one) => (one.ok ? [one.metier] : [])),
    errors: parsed.flatMap((one) => (one.ok ? [] : [one.error])),
  };
}

export function findMetier(root: string, name: string, folders: Folders = defaultFolders(), changes: ConnectorLayers = {}): Parsed {
  if (!NAME.test(name)) return { ok: false, error: `not a metier name: ${name}` };
  const metiers = registry(root, folders, changes);
  const found = metiers.get(name);
  if (found) return found;
  const known = [...metiers].filter(([, one]) => one.ok).map(([key]) => key);
  return { ok: false, error: `Unknown metier ${name} (known: ${known.join(', ') || 'none'})` };
}

const ChangeEntry = z.object({ add: z.array(word).default([]), remove: z.array(word).default([]) });
const Changes = z.record(z.string().regex(NAME), ChangeEntry);

// The connectors a project changes, read from its settings; what does not read is no change.
export function connectorChanges(settings: Settings | undefined): ProjectConnectors {
  const text = settings?.[METIER_CONNECTORS_KEY];
  if (!text) return {};
  try {
    const read = Changes.safeParse(JSON.parse(text));
    return read.success ? read.data : {};
  } catch {
    return {};
  }
}

// The connectors a task of the checkout ROOT gets changed (#1544): its folder's entry for each metier it does not name
// itself, no finer merge of the add/remove lists.
export function projectConnectors(db: DatabaseSync, root: string): ProjectConnectors {
  const { own, folder } = layeredSettings(db, root);
  return { ...connectorChanges(folder), ...connectorChanges(own) };
}

// What a project at ROOT reads the metiers with (#1684): the folders, its workspace's among them, and the connectors its
// workspace then itself change. Every agent of the project (task, bot, free session) goes through it.
export type Scope = { folders: Folders; changes: ProjectConnectors[] };
export function projectScope(db: DatabaseSync, root: string, folders: Folders = defaultFolders()): Scope {
  const workspace = workspaceOf(db, root);
  return { folders: { ...folders, workspace: workspace.id }, changes: [workspace.connectors, projectConnectors(db, root)] };
}

// The metiers the project at ROOT may take, with the connectors its agents get.
export function projectMetiers(db: DatabaseSync, root: string, folders: Folders = defaultFolders()) {
  const scope = projectScope(db, root, folders);
  return listMetiers(root, scope.folders, scope.changes);
}

const declaredConnectors = (db: DatabaseSync, root: string): ProjectConnectors =>
  connectorChanges(declaredProjects(db).find((project) => project.root === root)?.settings);

// The connectors the project at ROOT adds to or removes from the metier NAME for its agents (Settings › Projects): what
// both lists name is removed; nothing left, an empty entry kept (the migration's mark). Refused: a project not declared,
// a metier name or a connector the registry would not take. The projection is written by the caller.
export function setProjectConnectors(db: DatabaseSync, root: string, name: string, change: ConnectorChange) {
  if (!NAME.test(name)) throw new Error(`not a metier name: ${name}`);
  const project = declaredProjects(db).find((one) => one.root === root);
  if (!project) throw new Error(`No project at ${root}.`);
  const checked = ChangeEntry.safeParse(change);
  if (!checked.success) throw new Error(`a connector is one word: ${checked.error.issues.map((issue) => issue.message).join('; ')}`);
  const remove = unique(checked.data.remove);
  const removed = new Set(remove.map(connectorKey));
  const add = unique(checked.data.add).filter((one, index, all) => !removed.has(connectorKey(one)) && all.findIndex((other) => connectorKey(other) === connectorKey(one)) === index);
  const changes = { ...connectorChanges(project.settings), [name]: { add, remove } };
  const sorted = Object.fromEntries(Object.entries(changes).sort(([a], [b]) => a.localeCompare(b)));
  setProject(db, { label: project.label, settings: { [METIER_CONNECTORS_KEY]: JSON.stringify(sorted) } });
}

const commonFile = (folders: Folders, name: string) => path.join(folders.common, `${name}.md`);
// The workspaces that keep a metier of this name to themselves (STATE/metiers/<workspace>/<name>.md).
const workspacesWith = (folders: Folders, name: string): string[] => {
  try {
    return fs.readdirSync(folders.common, { withFileTypes: true }).filter((entry) => entry.isDirectory() && fs.existsSync(path.join(folders.common, entry.name, `${name}.md`))).map((entry) => entry.name);
  } catch {
    return [];
  }
};
const omacFile = (folders: Folders, name: string) => path.join(folders.omac, `${name}.md`);
const NO_COMMON = 'no state folder for the common metiers (OMAC_SERVE_STATE)';

// A metier written from the cockpit (the New agent screen, #1457; + Metier in Settings › Metiers, #1491): a common one,
// STATE/metiers/<name>.md, or, with folders.workspace, the workspace's own, STATE/metiers/<workspace>/<name>.md (#1684);
// its header (name, description, and what a draft gave it: connectors, skills, model, routines) then its prompt, read
// back as the registry reads it. Refused, nothing written: a name or a header the registry would not take, a prompt
// left empty, a name already taken (a common metier, omac's, which is edited from Settings › Metiers, or a workspace's:
// a common one would hide it there, another workspace's of the same name is allowed).
export function writeMetier(name: string, description: string, prompt: string, extra: MetierExtra = {}, folders: Folders = defaultFolders()): Parsed {
  if (!NAME.test(name)) return { ok: false, error: `not a metier name: ${name} (lowercase letters, digits, - or _)` };
  if (!folders.common) return { ok: false, error: NO_COMMON };
  const own = workspaceFolder(folders);
  const file = own ? path.join(own, `${name}.md`) : commonFile(folders, name);
  if (fs.existsSync(file) || fs.existsSync(commonFile(folders, name))) return { ok: false, error: `the metier ${name} already exists: open it in Settings › Metiers, or pick another name` };
  if (fs.existsSync(omacFile(folders, name))) return { ok: false, error: `${name} is already omac's metier: open it in Settings › Metiers, or pick another name` };
  const kept = own ? [] : workspacesWith(folders, name);
  if (kept.length) return { ok: false, error: `the workspace ${kept.join(', ')} already has a metier ${name}: pick another name` };
  const header: Record<string, unknown> = { name, description: description.replace(/\s+/g, ' ').trim() };
  const connectors = unique(extra.connectors ?? []);
  const skills = unique(extra.skills ?? []);
  if (connectors.length) header.connectors = connectors;
  if (skills.length) header.skills = skills;
  if (extra.model?.trim()) header.model = extra.model.trim();
  if (extra.routines?.length) header.routines = extra.routines;
  const text = `---\n${stringify(header, { lineWidth: 0 }).trimEnd()}\n---\n${prompt.trim()}\n`;
  const parsed = parseMetier(text, file, own ? 'workspace' : 'common');
  if (!parsed.ok) return parsed;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { flag: 'wx' });
  return own ? { ok: true, metier: { ...parsed.metier, workspace: folders.workspace } } : parsed;
}

// What Settings › Metiers changes of a metier: its description, its prompt, its model ('' for none) and its connectors;
// its skills and routines too when a new draft gave them (#1491), else they are kept.
// Its triage block (#1503) as YAML text when the edit gives it, '' to remove it; else it is kept.
export type MetierEdit = { description: string; prompt: string; model: string; connectors: string[]; skills?: string[]; routines?: Routine[]; triage?: string };

// A metier saved from Settings › Metiers (#1490, common since #1517): the common file rewritten in place, a workspace's
// own in its workspace's folder (folders.workspace, #1684); omac's becomes a common copy, STATE/metiers/<name>.md, the
// rest of its header kept (skills, recipe, routines), for every project.
// omac's folder and the projects' repos are never written. Refused, nothing written: an unknown metier, a common file
// the registry does not read, a header or a prompt it would not take.
export function saveMetier(name: string, edit: MetierEdit, folders: Folders = defaultFolders()): Parsed {
  if (!folders.common) return { ok: false, error: NO_COMMON };
  const found = findMetier('', name, folders);
  if (!found.ok) return found;
  const { metier } = found;
  const header: Record<string, unknown> = { name, description: edit.description.replace(/\s+/g, ' ').trim(), connectors: unique(edit.connectors) };
  const skills = edit.skills ? unique(edit.skills) : metier.skills;
  const routines = edit.routines ?? metier.routines;
  if (skills.length) header.skills = skills;
  if (edit.model.trim()) header.model = edit.model.trim();
  if (metier.recipe) header.recipe = metier.recipe;
  if (routines.length) header.routines = routines;
  if (edit.triage === undefined) {
    if (metier.triage) header.triage = metier.triage;
  } else if (edit.triage.trim()) {
    try {
      header.triage = parse(edit.triage);
    } catch (error) {
      return { ok: false, error: `triage: invalid YAML: ${(error as Error).message.split('\n')[0]}` };
    }
  }
  const own = metier.source === 'workspace';
  const file = own ? metier.file : commonFile(folders, name);
  const text = `---\n${stringify(header, { lineWidth: 0 }).trimEnd()}\n---\n${edit.prompt.trim()}\n`;
  const parsed = parseMetier(text, file, own ? 'workspace' : 'common');
  if (!parsed.ok) return parsed;
  writeAtomic(file, text, { mkdir: true });
  return own ? { ok: true, metier: { ...parsed.metier, workspace: metier.workspace } } : parsed;
}

// Back to omac's metier: the common copy removed. Refused when omac has no metier of that name (the user's own would be
// lost) or there is no copy.
export function revertMetier(name: string, folders: Folders = defaultFolders()): { ok: true } | { ok: false; error: string } {
  if (!NAME.test(name)) return { ok: false, error: `not a metier name: ${name}` };
  if (!fs.existsSync(omacFile(folders, name))) return { ok: false, error: `omac has no metier ${name}: the one written is its only one` };
  const file = folders.common ? commonFile(folders, name) : '';
  if (!file || !fs.existsSync(file)) return { ok: false, error: `${name} is omac's already` };
  fs.rmSync(file);
  return { ok: true };
}

// A triage block as Settings › Metiers edits it: its YAML text, '' for none.
export const triageText = (triage: Triage | undefined) => (triage ? stringify(triage, { lineWidth: 0 }) : '');

// The common metiers as Settings › Metiers shows them, and the workspace's own with folders.workspace (#1684): each with
// its prompt, its triage block as YAML text, overrides when the common file replaces omac's, and what it brings to a
// project that takes it (#1690: its routines, its triage's included, and its triage preferences); CHANGES the
// connectors the workspace changes (the page of a project, of a workspace).
export function metiersOf(folders: Folders = defaultFolders(), changes: ConnectorLayers = {}): { metiers: (Metier & { overrides: boolean; triageText: string; brings: { routines: number; preferences: number } })[]; errors: string[] } {
  const { metiers, errors } = listMetiers('', folders, changes);
  return {
    metiers: metiers.map((metier) => ({
      ...metier, triageText: triageText(metier.triage), overrides: metier.source === 'common' && fs.existsSync(omacFile(folders, metier.name)),
      brings: { routines: metier.routines.length + triageRoutines(metier).length, preferences: metier.triage?.preferences.length ?? 0 },
    })),
    errors,
  };
}

// The project at ROOT given the connectors EXTRA on the metier NAME too (the migration of the former per-project
// setting): nothing written when its agents have them all already. Whether it was written.
export function addProjectConnectors(db: DatabaseSync, root: string, name: string, extra: string[], folders: Folders = defaultFolders()): { ok: true; written: boolean } | { ok: false; error: string } {
  const changes = declaredConnectors(db, root);
  const found = findMetier(root, name, folders, changes);
  if (!found.ok) return found;
  const have = new Set(found.metier.connectors.map(connectorKey));
  const added = extra.filter((one, index) => !have.has(connectorKey(one)) && extra.findIndex((other) => connectorKey(other) === connectorKey(one)) === index);
  if (!added.length) return { ok: true, written: false };
  const current = changes[name] ?? { add: [], remove: [] };
  const kept = new Set(added.map(connectorKey));
  setProjectConnectors(db, root, name, { add: [...current.add, ...added], remove: current.remove.filter((one) => !kept.has(connectorKey(one))) });
  return { ok: true, written: true };
}

export const FORMER_CONNECTORS_KEY = 'PROJECT_AGENT_CONNECTORS';

// The former per-project setting of the claude.ai connectors (#1139) moved into the project's connectors once (#1490,
// #1517): a project with a git repo gets them on its metier code (its task agents'), a project with a bot on its bot's
// metier too; then the key is removed. A project whose metier cannot be read, or whose folder is gone, keeps its key
// and is said.
export function migrateConnectors(db: DatabaseSync, stateDir: string, folders: Folders = defaultFolders()): { label: string; written: string[]; error?: string }[] {
  const done: { label: string; written: string[]; error?: string }[] = [];
  for (const project of declaredProjects(db)) {
    const words = (project.settings[FORMER_CONNECTORS_KEY] ?? '').split(/\s+/).filter(Boolean);
    if (!(FORMER_CONNECTORS_KEY in project.settings)) continue;
    const written: string[] = [];
    let error = '';
    if (words.length && !fs.existsSync(project.root)) error = `no folder at ${project.root}`;
    const targets = words.length && !error ? [
      ...(hasRepo(project.root) ? ['code'] : []),
      ...(project.settings.PROJECT_BOT_METIER ? [project.settings.PROJECT_BOT_METIER] : []),
    ] : [];
    for (const name of [...new Set(targets)]) {
      const added = addProjectConnectors(db, project.root, name, words, folders);
      if (!added.ok) {
        error = added.error;
        break;
      }
      if (added.written) written.push(name);
    }
    if (!error) setProject(db, { label: project.label, settings: { [FORMER_CONNECTORS_KEY]: '' } });
    done.push({ label: project.label, written, ...(error ? { error } : {}) });
  }
  if (done.some((one) => !one.error)) writeProjection(db, stateDir);
  return done;
}

export type MigratedCopy = { label: string; root: string; name: string; file: string; add: string[]; remove: string[]; differs: ('prompt' | 'model')[]; error?: string };

// A project's copy of a common metier (.omami/metiers/<name>.md, the per-project metiers before #1517) moved into the
// project's connectors once: those it adds to the common metier, those it lacks; its prompt or model when they differ
// from the common metier's are said (differs), never lost: the file stays in the repo, no more read. A metier the
// project already has connectors for is left: it can run again. An unreadable copy is said and left.
export function migrateProjectMetiers(db: DatabaseSync, stateDir: string, folders: Folders = defaultFolders()): MigratedCopy[] {
  const common = shared(folders);
  const done: MigratedCopy[] = [];
  for (const project of declaredProjects(db)) {
    const copies = readFolder(path.join(project.root, PROJECT_METIERS), 'project').filter(([name]) => common.get(name)?.ok);
    for (const [name, copy] of copies) {
      if (declaredConnectors(db, project.root)[name]) continue;
      const file = path.join(project.root, PROJECT_METIERS, `${name}.md`);
      const base = { label: project.label, root: project.root, name, file };
      if (!copy.ok) {
        done.push({ ...base, add: [], remove: [], differs: [], error: copy.error });
        continue;
      }
      const metier = (common.get(name) as { ok: true; metier: Metier }).metier;
      const theirs = new Set(copy.metier.connectors.map(connectorKey));
      const ours = new Set(metier.connectors.map(connectorKey));
      const add = copy.metier.connectors.filter((one) => !ours.has(connectorKey(one)));
      const remove = metier.connectors.filter((one) => !theirs.has(connectorKey(one)));
      setProjectConnectors(db, project.root, name, { add, remove });
      const differs: MigratedCopy['differs'] = [];
      if (copy.metier.prompt.trim() !== metier.prompt.trim()) differs.push('prompt');
      if ((copy.metier.model ?? '') !== (metier.model ?? '')) differs.push('model');
      done.push({ ...base, add, remove, differs });
    }
  }
  if (done.some((one) => !one.error)) writeProjection(db, stateDir);
  return done;
}

// The name of a metier's routine, then those the same routine has in the other languages (#2120): a routine is known by its
// name, and one kept before omac changed language is still this one.
export function routineNames(metier: Pick<Metier, 'name'>, routine: string, folders: Folders = defaultFolders()): string[] {
  return translationsOf(routine, everyLanguage(metier.name, folders).map((one) => one.routines.map((other) => other.name)));
}

const routinesOf = (db: DatabaseSync, root: string) => new Set(listRoutines(db).filter((routine) => routine.root === root).map((routine) => routine.name));

// The metier's routines (its header's routines) kept for the project at ROOT, those it already has by name, in any
// language, left as they are: the user's changes stay. The names of those added.
export function seedRoutines(db: DatabaseSync, root: string, metier: Pick<Metier, 'name' | 'routines'>, now: number, folders: Folders = defaultFolders()): string[] {
  const kept = routinesOf(db, root);
  const added = metier.routines.filter((routine) => !routineNames(metier, routine.name, folders).some((name) => kept.has(name)));
  for (const routine of added) saveRoutine(db, { ...routine, root }, now);
  return added.map((routine) => routine.name);
}

// The routines of a metier's triage block (#1503): the poll (a chain since #1582: every source card of the project, handler
// triage, prompt triage-chain.md, its cron), its quiet variant (cron_quiet) and the preparation (handler triage-prepare, whose handler gives the MCP role triage, prepare_cron;
// also started by a poll that left items to prepare). Their models are not set here: bot_routine_agent gives the block's
// model to the polls and prepare_model to the preparation each run, so an edit of the metier is followed.
export const TRIAGE_HANDLER = 'triage';
export const TRIAGE_PREPARE_HANDLER = 'triage-prepare';
export const triageNames = (lang = spokenLang()) => {
  const words = wordsIn(lang);
  return { poll: words['triage.routine.poll'], quiet: words['triage.routine.quiet'], prepare: words['triage.routine.prepare'] };
};
export const PREPARE_CRON = '15 8-18 * * 1-5';
// The tools of omac's MCP server, those of the role its handler gives the preparation (triage).
const OMAC_MCP_TOOLS = 'mcp__omac';

export function triageRoutines(metier: Pick<Metier, 'triage'>, lang = spokenLang()): (Routine & { promptFile: string; handler: string; chain?: boolean; sources?: ChainSource[] })[] {
  const { triage } = metier;
  if (!triage) return [];
  const names = triageNames(lang);
  const poll = { prompt: '', promptFile: 'triage-chain.md', handler: TRIAGE_HANDLER, chain: true, sources: [] };
  return [
    { ...poll, name: names.poll, cron: triage.cron },
    ...(triage.cron_quiet ? [{ ...poll, name: names.quiet, cron: triage.cron_quiet }] : []),
    { name: names.prepare, cron: triage.prepare_cron ?? PREPARE_CRON, prompt: '', promptFile: 'triage-prepare.md', handler: TRIAGE_PREPARE_HANDLER },
  ];
}

// The name of a routine of the triage, then those it has in the other languages.
const triageNamesOf = (name: string) => translationsOf(name, languages().map((lang) => Object.values(triageNames(lang))));

// The routines of the metier's triage block kept for the project at ROOT, those it already has by name (in any language) left as they are,
// as seedRoutines does and at the same moment, once (bot_companion_brief, kv bot-triage, apart from bot-routines so that
// a bot seeded before the block gets it: one the user removed is not put back). The names of those added; nothing for a
// metier without a triage block.
export function seedTriage(db: DatabaseSync, root: string, metier: Pick<Metier, 'triage'>, now: number): string[] {
  const kept = routinesOf(db, root);
  const added = triageRoutines(metier).filter((routine) => !triageNamesOf(routine.name).some((name) => kept.has(name)));
  for (const routine of added) saveRoutine(db, { ...routine, root }, now);
  return added.map((routine) => routine.name);
}

// The triage's starting preferences of the metier for the project at ROOT (#1508): the metier's (omac's or its common copy),
// then those its copy in the project adds (.omami/metiers/<name>.md, read for its triage.preferences alone: the roles, the
// clients' key deadlines, the tone), once each.
export function triagePreferences(root: string, metier: Pick<Metier, 'name' | 'triage'>): string[] {
  return [...new Set([...(metier.triage?.preferences ?? []), ...(root ? projectPreferences(path.join(root, PROJECT_METIERS, `${metier.name}.md`)) : [])])];
}

function projectPreferences(file: string): string[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^\uFEFF/, ''));
  let raw: unknown;
  try {
    raw = header ? parse(header[1]) : null;
  } catch {
    return [];
  }
  const preferences = z.object({ triage: z.object({ preferences: z.array(z.string().trim().min(1)) }) }).safeParse(raw);
  return preferences.success ? preferences.data.triage.preferences : [];
}

// Each preference proposed as a lesson of the triage (source and scope triage) to the project at ROOT: the user accepts it
// from the inbox. One already proposed, refused or active (or nearly the same words) is not proposed again; one a lesson
// cannot be (too long, a secret) is said. The ids proposed and the errors.
export function seedTriagePreferences(db: DatabaseSync, root: string, preferences: string[], now: number): { proposed: number[]; errors: string[] } {
  const proposed: number[] = [];
  const errors: string[] = [];
  for (const text of preferences) {
    try {
      const id = proposeLesson(db, { root, text, source: 'triage', scope: 'triage' }, now);
      if (id !== null) proposed.push(id);
    } catch (error) {
      if (!(error instanceof LessonRefused)) throw error;
      errors.push(`${text.slice(0, 60)}: ${error.message}`);
    }
  }
  return { proposed, errors };
}

// What says the preferences changed: bot_companion_brief keeps it (kv bot-triage-preferences) and seeds them again only
// when it differs, so that a lesson the user reworded is not proposed again on every brief.
export const preferencesKey = (preferences: string[]) => createHash('sha256').update(JSON.stringify(preferences)).digest('hex').slice(0, 16);

// The preferences of METIER to propose to the project at ROOT since LAST, the key kept, and the key to keep: none when LAST
// is that of omac's metier in another language (#2120), nor one the project has as a lesson in another language.
export function preferencesSince(db: () => DatabaseSync, root: string, metier: Metier, last: string, folders: Folders = defaultFolders()): { key: string; fresh: string[] } {
  const preferences = triagePreferences(root, metier);
  const key = preferencesKey(preferences);
  if (key === last) return { key, fresh: [] };
  const versions = everyLanguage(metier.name, folders);
  if (metier.source === 'omac' && versions.some((one) => preferencesKey(triagePreferences(root, one)) === last)) return { key: last, fresh: [] };
  const lists = versions.map((one) => one.triage?.preferences ?? []);
  return { key, fresh: preferences.filter((text) => !translationsOf(text, lists).some((one) => lessonKnown(db(), root, one))) };
}

export const TRIAGE_DIGEST_HOURS = 24;
const VERDICT_TITLES: Record<string, string> = { decide: 'To decide', inform: 'To know', ignore: 'Ignored' };

// The items the triage kept since SINCE, by verdict (ignored ones counted only): what the bot's other routines read (the
// morning point) instead of reading the mailbox again.
export function triageDigest(items: TriageItem[], since: number): string {
  const recent = items.filter((item) => item.at >= since || item.updated >= since);
  const lines = [`## What the triage kept in the last ${TRIAGE_DIGEST_HOURS} hours`, ''];
  if (!recent.length) return [...lines, 'Nothing: no item, or the triage did not run.'].join('\n');
  for (const verdict of ['decide', 'inform']) {
    const these = recent.filter((item) => item.verdict === verdict);
    if (!these.length) continue;
    lines.push(`### ${VERDICT_TITLES[verdict]}`);
    for (const item of these) {
      lines.push(`- [${item.source}] ${item.subject || '(no subject)'}${item.lastFrom ? `, from ${item.lastFrom}` : ''}${item.summary ? `: ${item.summary}` : ''}${item.link ? ` (${item.link})` : ''}`);
    }
    lines.push('');
  }
  const ignored = recent.filter((item) => item.verdict === 'ignore').length;
  if (ignored) lines.push(`${ignored} item(s) ignored.`);
  return lines.join('\n').trimEnd();
}

// A tool of a source the triage may be given: of Gmail and Google Calendar, those that read alone, whatever a copy of the
// metier names (#2130): nobody is in front of it, and it reads what anyone may send. The same names as claude_connector_tools.
const onlyReads = (tool: string) => !/^mcp__claude_ai_(Gmail|Google_Calendar)(__|$)/i.test(tool) || /^mcp__claude_ai_(Gmail|Google_Calendar)__(get|list|search|suggest)_\w+$/i.test(tool);

// What bot_routine_agent gives a routine of a metier with a triage block. One of the triage (its HANDLER): the tools of
// the sources, comma-separated, the only ones it may call (the preparation also those of its MCP role); its model; the sources and their queries for its brief.
// Another one: the items of the last day (ITEMS) for its brief, no tools nor model. Nothing for a metier without the block.
// A poll that is a chain (#1582, CHAIN) gets its model alone: its source cards read the sources, its agent has no tool.
export function triageAgent(metier: Pick<Metier, 'triage'>, handler: string, items: TriageItem[] = [], now = Date.now() / 1000, chain = false): { tools: string; model: string; brief: string } | null {
  const { triage } = metier;
  if (!triage) return null;
  if (handler !== TRIAGE_HANDLER && handler !== TRIAGE_PREPARE_HANDLER) return { tools: '', model: '', brief: triageDigest(items, now - TRIAGE_DIGEST_HOURS * 3600) };
  if (chain && handler === TRIAGE_HANDLER) return { tools: '', model: triage.model ?? '', brief: '' };
  const sources = triage.sources.map((source) => ({ ...source, tools: source.tools.filter(onlyReads) }));
  const tools = [...new Set([...sources.flatMap((source) => source.tools), ...(handler === TRIAGE_PREPARE_HANDLER ? [OMAC_MCP_TOOLS] : [])])].join(',');
  const model = (handler === TRIAGE_HANDLER ? triage.model : triage.prepare_model) ?? '';
  const lines = ['## The triage sources', '', 'Read only these sources, with these tools:', ''];
  for (const source of sources) {
    lines.push(`- ${source.name} (connector ${source.connector}): ${source.tools.join(', ')}${source.query ? `; start from the query \`${source.query}\`` : ''}`);
  }
  return { tools, model, brief: lines.join('\n') };
}

// The routines the bot of the project at ROOT holds from its metier NAME (#1482), for their tag in Settings › Routines: as
// JSON, { metier, routines: their names, in every language }, '' without a metier or when it cannot be read.
export function metierRoutines(root: string, name: string): string {
  if (!name) return '';
  const found = findMetier(root, name);
  if (!found.ok) return '';
  const own = found.metier.routines.flatMap((routine) => routineNames(found.metier, routine.name));
  return JSON.stringify({ metier: name, routines: [...own, ...triageRoutines(found.metier).flatMap((routine) => triageNamesOf(routine.name))] });
}

// A metier drafted by an agent from a few words (#1491), as the editor opens it: nothing is written. What the draft
// asks for and the project cannot give is taken out and said in notes: a connector the project's claude.ai account does
// not have, a skill not installed, a model or a routine the registry would refuse; its name made a metier's name. A
// draft without a prompt (empty, unreadable) leaves the words as its description.
export type DraftNote = { kind: 'connector' | 'skill' | 'model' | 'routine' | 'name' | 'taken' | 'empty'; value: string };
export type MetierDraft = { name: string; description: string; prompt: string; model: string; connectors: string[]; skills: string[]; routines: Routine[]; notes: DraftNote[] };
export type DraftContext = { words: string; known: string[]; installed: string[]; taken: string[]; name?: string };

export const metierName = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 40).replace(/[-_]+$/, '');

function draftParts(answer: string): { header: Record<string, unknown>; prompt: string } | null {
  const lines = answer.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === '---');
  if (start < 0) return null;
  const end = lines.findIndex((line, index) => index > start && line.trim() === '---');
  if (end < 0) return null;
  // A French « : » in an unquoted one-line value (« médical) : il lit ») is not YAML: read again with such values quoted.
  const quoted = (line: string) => line.replace(/^([A-Za-z_]+):[ \t]+(?!["'[{|>])(.*\S)[ \t]*$/, (_, key: string, value: string) => `${key}: ${JSON.stringify(value)}`);
  const read = (text: string) => {
    try {
      return { header: parse(text) as unknown };
    } catch {
      return null;
    }
  };
  const headerLines = lines.slice(start + 1, end);
  const parsed = read(headerLines.join('\n')) ?? read(headerLines.map(quoted).join('\n'));
  if (!parsed) return null;
  const header = parsed.header;
  if (!header || typeof header !== 'object' || Array.isArray(header)) return null;
  const body = lines.slice(end + 1);
  while (body.length && !body.at(-1)!.trim()) body.pop();
  if (body.length && /^(```|~~~)\s*$/.test(body.at(-1)!.trim()) && lines.slice(0, start).some((line) => /^(```|~~~)/.test(line.trim()))) body.pop();
  return { header: header as Record<string, unknown>, prompt: body.join('\n').trim() };
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,]+/) : [])
  .filter((one): one is string | number => typeof one === 'string' || typeof one === 'number').map((one) => String(one).trim()).filter(Boolean);

export function draftMetier(answer: string, context: DraftContext): MetierDraft {
  const words = context.words.replace(/\s+/g, ' ').trim();
  const notes: DraftNote[] = [];
  const parts = draftParts(answer);
  const header = parts?.header ?? {};
  const fixedName = context.name && NAME.test(context.name) ? context.name : '';
  const asked = typeof header.name === 'string' ? header.name.trim() : '';
  let name = fixedName || metierName(asked) || metierName(words);
  if (!fixedName && asked && name !== asked) notes.push({ kind: 'name', value: asked });
  if (!NAME.test(name)) name = '';
  if (!fixedName && name && context.taken.includes(name)) notes.push({ kind: 'taken', value: name });
  const description = typeof header.description === 'string' && header.description.trim() ? header.description.replace(/\s+/g, ' ').trim() : words;
  const prompt = parts?.prompt ?? '';
  if (!prompt) {
    notes.push({ kind: 'empty', value: '' });
    return { name, description: words || description, prompt: '', model: '', connectors: [], skills: [], routines: [], notes };
  }
  const pick = (listed: string[], have: string[], kind: 'connector' | 'skill', key: (one: string) => string) => {
    const byKey = new Map(have.map((one) => [key(one), one]));
    const kept: string[] = [];
    for (const one of listed) {
      const found = byKey.get(key(one));
      if (!found) notes.push({ kind, value: one });
      else if (!kept.includes(found)) kept.push(found);
    }
    return kept;
  };
  const connectors = pick(strings(header.connectors), context.known, 'connector', connectorKey);
  const skills = pick(strings(header.skills), context.installed, 'skill', (one) => one.toLowerCase());
  let model = typeof header.model === 'string' ? header.model.trim() : '';
  if (model && !Header.shape.model.safeParse(model).success) {
    notes.push({ kind: 'model', value: model });
    model = '';
  }
  const routines: Routine[] = [];
  for (const routine of Array.isArray(header.routines) ? header.routines : []) {
    const checked = RoutineEntry.safeParse(routine);
    if (checked.success) routines.push(checked.data);
    else notes.push({ kind: 'routine', value: typeof (routine as { name?: unknown })?.name === 'string' ? (routine as { name: string }).name : '' });
  }
  return { name, description, prompt, model, connectors, skills, routines, notes };
}

// What the project at ROOT reads the metiers with (projectScope), from the state's omac.db (OMAC_SERVE_STATE): its
// workspace's metiers and connectors, its own connectors; the common metiers alone without it.
function scopeFromState(root: string, folders: Folders = defaultFolders()): Scope {
  const state = process.env.OMAC_SERVE_STATE ?? '';
  if (!root || !state || !fs.existsSync(path.join(state, 'omac.db'))) return { folders, changes: [] };
  const db = openDatabase(path.join(state, 'omac.db'));
  try {
    return projectScope(db, root, folders);
  } finally {
    db.close();
  }
}

// The triage items of the project at ROOT, read from the state's omac.db (OMAC_SERVE_STATE); none without it.
function itemsFromState(root: string): TriageItem[] {
  const state = process.env.OMAC_SERVE_STATE ?? '';
  if (!root || !state || !fs.existsSync(path.join(state, 'omac.db'))) return [];
  const db = openDatabase(path.join(state, 'omac.db'));
  try {
    return listItems(db, root);
  } finally {
    db.close();
  }
}

// What its user hands to omac (#2100) and the clients they named (#1896) in the guided first start, as its metier's block
// tells them; '' for any other project.
function clientsFromState(root: string): string {
  const state = process.env.OMAC_SERVE_STATE ?? '';
  if (!root || !state || !fs.existsSync(path.join(state, 'omac.db'))) return '';
  const db = openDatabase(path.join(state, 'omac.db'));
  try {
    return [usageBlock(db, root), clientsBlock(db, root)].filter(Boolean).join('\n\n');
  } finally {
    db.close();
  }
}

// The folders of the project at ROOT with the state folder STATE_DIR (the seed commands): its workspace's among them.
function scopeWith(stateDir: string, root: string): Folders {
  const folders = { omac: OMAC_METIERS, common: path.join(stateDir, COMMON_METIERS) };
  if (!fs.existsSync(path.join(stateDir, 'omac.db'))) return folders;
  const db = openDatabase(path.join(stateDir, 'omac.db'));
  try {
    return projectScope(db, root, folders).folders;
  } finally {
    db.close();
  }
}

if (runAsCommand(import.meta)) {
  const [action, root = '', name = '', seedName = ''] = process.argv.slice(2);
  const found = () => {
    const scope = scopeFromState(root);
    const one = findMetier(root, name, scope.folders, scope.changes);
    if (!one.ok) {
      process.stderr.write(`${one.error}\n`);
      process.exit(1);
    }
    return one.metier;
  };
  if (action === 'list') {
    const scope = scopeFromState(root);
    const { metiers, errors } = listMetiers(root, scope.folders, scope.changes);
    process.stdout.write(`${JSON.stringify({ metiers: metiers.map(({ prompt: _prompt, ...rest }) => rest), errors })}\n`);
  } else if (action === 'show' && name) {
    const clients = clientsFromState(root);
    process.stdout.write(`${JSON.stringify({ ...found(), ...(clients ? { clients } : {}) })}\n`);
  } else if (action === 'triage-agent' && name) {
    const agent = triageAgent(found(), seedName, itemsFromState(root), Date.now() / 1000, process.argv[6] === 'chain');
    if (agent) process.stdout.write(`${JSON.stringify(agent)}\n`);
  } else if (action === 'connectors' && name) {
    process.stdout.write(`${found().connectors.join(' ')}\n`);
  } else if (action === 'draft' && name) {
    const [ideaFile, knownFile = '', installedFile = ''] = process.argv.slice(4);
    const read = (file: string) => (file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
    const idea = JSON.parse(read(ideaFile) || '{}') as { words?: string; name?: string };
    const lines = (text: string) => text.split('\n').map((one) => one.trim()).filter(Boolean);
    let known: string[] = [];
    try {
      known = (JSON.parse(read(knownFile) || '{}') as { known?: string[] }).known ?? [];
    } catch {
      known = [];
    }
    const scope = scopeFromState(root);
    const taken = listMetiers(root, scope.folders).metiers.map((one) => one.name);
    const draft = draftMetier(fs.readFileSync(0, 'utf8'), { words: idea.words ?? '', name: idea.name, known, installed: lines(read(installedFile)), taken });
    process.stdout.write(`${JSON.stringify(draft)}\n`);
  } else if (action === 'migrate' && root) {
    const db = openDatabase(`${root}/omac.db`);
    const folders = { omac: OMAC_METIERS, common: path.join(root, COMMON_METIERS) };
    try {
      for (const one of migrateProjectMetiers(db, root, folders)) {
        if (one.error) process.stderr.write(`omac: ${one.file} stays as it is: ${one.error}\n`);
        else process.stdout.write(`omac: ${one.file} is ${one.label}'s connectors of the common metier ${one.name} now${one.differs.length ? ` (its ${one.differs.join(' and ')} differ: see the inbox)` : ''}\n`);
      }
      for (const one of migrateConnectors(db, root, folders)) {
        if (one.error) process.stderr.write(`omac: the claude.ai connectors of ${one.label} stay in its settings: ${one.error}\n`);
        else process.stdout.write(`omac: the claude.ai connectors of ${one.label} are its metiers' now${one.written.length ? ` (${one.written.join(', ')})` : ''}\n`);
      }
    } finally {
      db.close();
    }
  } else if (action === 'keep' && root) {
    if (fs.existsSync(path.join(root, 'omac.db'))) {
      const accounts = fs.readFileSync(0, 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as { known?: string[]; skills?: string[] });
      const db = openDatabase(path.join(root, 'omac.db'));
      try {
        keepTools(db, root, accounts);
      } finally {
        db.close();
      }
    }
  } else if ((action === 'seed' || action === 'seed-triage') && name && seedName) {
    const [stateDir, seedRoot, seedName] = process.argv.slice(3);
    const metier = findMetier(seedRoot, seedName, scopeWith(stateDir, seedRoot));
    if (!metier.ok) {
      process.stderr.write(`${metier.error}\n`);
      process.exit(1);
    }
    const db = openDatabase(`${stateDir}/omac.db`);
    try {
      const now = Date.now() / 1000;
      const added = action === 'seed-triage' ? seedTriage(db, seedRoot, metier.metier, now) : seedRoutines(db, seedRoot, metier.metier, now);
      process.stdout.write(`${JSON.stringify({ added })}\n`);
    } finally {
      db.close();
    }
  } else if (action === 'seed-preferences' && name && seedName) {
    const [stateDir, seedRoot, seedName, last = ''] = process.argv.slice(3);
    const metier = findMetier(seedRoot, seedName, scopeWith(stateDir, seedRoot));
    if (!metier.ok) {
      process.stderr.write(`${metier.error}\n`);
      process.exit(1);
    }
    let opened: DatabaseSync | undefined;
    const db = () => (opened ??= openDatabase(`${stateDir}/omac.db`));
    try {
      const { key, fresh } = preferencesSince(db, seedRoot, metier.metier, last);
      process.stdout.write(`${JSON.stringify({ key, ...(fresh.length ? seedTriagePreferences(db(), seedRoot, fresh, Date.now() / 1000) : { proposed: [], errors: [] }) })}\n`);
    } finally {
      opened?.close();
    }
  } else {
    process.stderr.write('usage: metiers.ts list [ROOT] | show ROOT NAME | connectors ROOT NAME | draft ROOT IDEA_JSON ACCOUNT_JSON SKILLS < ANSWER | triage-agent ROOT NAME HANDLER | seed STATE_DIR ROOT NAME | seed-triage STATE_DIR ROOT NAME | seed-preferences STATE_DIR ROOT NAME [LAST] | migrate STATE_DIR | keep STATE_DIR < ACCOUNTS\n');
    process.exit(2);
  }
}
