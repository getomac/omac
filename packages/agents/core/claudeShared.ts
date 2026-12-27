// omac — ~/.claude-shared (#994): what belongs to the user (settings.json, CLAUDE.md, skills, agents, commands, output styles)
// lives in one folder and each Claude account folder of the pool links to it.
//   plan / apply   merge the accounts' own copies into the shared folder, back each one up, replace it with a link
//   link           the links of one account (a new one), when the shared folder exists
//   check          what, in an account, is not a link to the shared folder
//   permissions    the allow / deny rules of the shared settings.json, added and removed from the cockpit
// Never touched: .credentials.json, .claude.json (read for the report), projects/, the processes' state, plugins/.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runAsCommand } from '@omac/base/main.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

const FILES = ['settings.json', 'CLAUDE.md'];
const FOLDERS = ['skills', 'agents', 'commands', 'output-styles'];
const PERMISSION_LISTS = ['allow', 'deny'];

export type Action = { op: 'create-shared' | 'write-settings' | 'copy' | 'link'; path: string; detail: string; source?: string; target?: string; backup?: string };
export type Plan = { shared: string; actions: Action[]; conflicts: string[]; notes: string[]; lines: string[] };
type Planned = Plan & { settings: Json };
type Json = { [key: string]: unknown };
type Input = { shared: string; defaultDir?: string; accounts: string[]; date?: string };

export const lstat = (target: string) => {
  try {
    return fs.lstatSync(target);
  } catch {
    return null;
  }
};

export const realpath = (target: string): string | null => {
  try {
    return fs.realpathSync(target);
  } catch {
    return null;
  }
};

export const linkTarget = (link: string): string | null => {
  try {
    return path.resolve(path.dirname(link), fs.readlinkSync(link));
  } catch {
    return null;
  }
};

const isLinkTo = (link: string, target: string) => lstat(link)?.isSymbolicLink() === true && linkTarget(link) === target;

export const isShareable = (folder: string, name: string) => !name.startsWith('.') && !name.includes('.bak-') && !(folder === 'skills' && name === 'synced');

export const entries = (dir: string) => {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
};

// A link back to a folder being read (a plugin cache on a Mac) counts as that link, not as the folder again.
export const digest = (target: string, open: ReadonlySet<string> = new Set()): string => {
  const real = realpath(target);
  const stat = real ? fs.statSync(real) : null;
  if (!real || !stat) return 'missing';
  if (!stat.isDirectory()) return crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex');
  if (open.has(real)) return `loop:${real}`;
  const inside = new Set(open).add(real);
  const hash = crypto.createHash('sha256');
  for (const name of fs.readdirSync(real).sort()) hash.update(`${name}\0${digest(path.join(real, name), inside)}\0`);
  return hash.digest('hex');
};

const sameEntry = (a: string, b: string) => {
  const ra = realpath(a);
  return ra !== null && (ra === realpath(b) || digest(a) === digest(b));
};

export const readJson = (file: string): Json | null => {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// `into` wins: arrays are united without duplicates, objects merged key by key, a leaf in conflict keeps its value and is reported.
export function mergeSettings(into: Json, from: Json, where: string, conflicts: string[], label: string): Json {
  const out: Json = { ...into };
  for (const [key, value] of Object.entries(from)) {
    const here = `${where}${key}`;
    if (!(key in out)) out[key] = value;
    else if (Array.isArray(out[key]) && Array.isArray(value)) {
      const list = [...(out[key] as unknown[])];
      for (const item of value) if (!list.some((known) => same(known, item))) list.push(item);
      out[key] = list;
    } else if (isObject(out[key]) && isObject(value)) out[key] = mergeSettings(out[key] as Json, value, `${here}.`, conflicts, label);
    else if (!same(out[key], value)) conflicts.push(`settings.json ${here}: kept ${JSON.stringify(out[key])}, ${label} has ${JSON.stringify(value)}`);
  }
  return out;
}

const stamp = (date?: string) => date ?? new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

function accountNotes(accounts: string[]): string[] {
  const notes: string[] = [];
  const mcp = accounts.map((dir) => [dir, Object.keys((readJson(path.join(dir, '.claude.json'))?.mcpServers as Json | undefined) ?? {})] as const).filter(([, names]) => names.length);
  for (const [dir, names] of mcp) notes.push(`MCP servers declared in ${dir}/.claude.json (not shared, not moved): ${names.join(', ')}`);
  const plugins = accounts.map((dir) => [dir, Object.keys((readJson(path.join(dir, 'plugins', 'installed_plugins.json'))?.plugins as Json | undefined) ?? {})] as const);
  const everywhere = new Set(plugins.flatMap(([, names]) => names));
  for (const name of [...everywhere].sort()) {
    const missing = plugins.filter(([, names]) => !names.includes(name)).map(([dir]) => dir);
    if (missing.length) notes.push(`plugin ${name} is installed in some accounts but not in ${missing.join(', ')}: plugins/ stays per account, enabledPlugins is shared`);
  }
  return notes;
}

function plan(input: Input): Planned {
  const shared = input.shared;
  const date = stamp(input.date);
  const accounts = [...new Set([...(input.defaultDir ? [input.defaultDir] : []), ...input.accounts])].filter((dir) => path.resolve(dir) !== path.resolve(shared));
  const actions: Action[] = [];
  const conflicts: string[] = [];
  const claimed = new Map<string, string>();
  if (!lstat(shared)) actions.push({ op: 'create-shared', path: shared, detail: 'create the shared folder' });

  const sharedSettings = path.join(shared, 'settings.json');
  let merged: Json = readJson(sharedSettings) ?? {};
  let settingsWanted = lstat(sharedSettings) !== null;
  for (const dir of accounts) {
    const own = path.join(dir, 'settings.json');
    if (isLinkTo(own, sharedSettings) || !lstat(own)) continue;
    const parsed = readJson(own);
    if (!parsed) {
      conflicts.push(`${own}: not a JSON object or a broken link, left alone`);
      continue;
    }
    merged = mergeSettings(merged, parsed, '', conflicts, dir);
    settingsWanted = true;
  }
  if (settingsWanted && !same(merged, readJson(sharedSettings))) actions.push({ op: 'write-settings', path: sharedSettings, detail: 'merge the accounts\' settings.json (permissions united without duplicates)' });

  for (const dir of accounts) {
    for (const file of FILES) {
      const own = path.join(dir, file);
      const target = path.join(shared, file);
      if (file === 'settings.json' ? !settingsWanted : false) continue;
      if (isLinkTo(own, target)) continue;
      const exists = lstat(own) !== null;
      const known = lstat(target) ? target : claimed.get(file);
      if (exists && realpath(own) === null) {
        conflicts.push(`${own}: broken link, left alone`);
        continue;
      }
      if (exists && file !== 'settings.json' && known && !sameEntry(own, known)) {
        conflicts.push(`${file} of ${dir} differs from the shared one: left in place`);
        continue;
      }
      if (exists && file !== 'settings.json' && !known) {
        claimed.set(file, own);
        actions.push({ op: 'copy', path: target, source: own, detail: `copy ${own}` });
      }
      if (!exists && !known && file !== 'settings.json') continue;
      const backup = `${own}.bak-${date}`;
      actions.push({ op: 'link', path: own, target, backup: exists ? backup : undefined, detail: `${exists ? `back up as ${backup}, then ` : ''}link to ${target}` });
    }
    for (const folder of FOLDERS) {
      const own = path.join(dir, folder);
      const sharedFolder = path.join(shared, folder);
      if (lstat(own) && realpath(own) !== null && realpath(own) === realpath(sharedFolder)) {
        conflicts.push(`${own} is itself a link to the shared folder: left alone (its synced skills are shared too)`);
        continue;
      }
      for (const name of entries(own)) {
        if (!isShareable(folder, name)) continue;
        const item = path.join(own, name);
        const target = path.join(sharedFolder, name);
        if (isLinkTo(item, target)) continue;
        if (realpath(item) === null) {
          conflicts.push(`${item}: broken link, left alone`);
          continue;
        }
        const key = `${folder}/${name}`;
        const known = lstat(target) ? target : claimed.get(key);
        if (known && !sameEntry(item, known)) {
          conflicts.push(`${key} of ${dir} differs from the shared one: left in place`);
          continue;
        }
        if (!known) {
          claimed.set(key, item);
          actions.push({ op: 'copy', path: target, source: item, detail: `copy ${item}` });
        }
        const backup = path.join(`${own}.bak-${date}`, name);
        actions.push({ op: 'link', path: item, target, backup, detail: `back up as ${backup}, then link to ${target}` });
      }
    }
  }
  for (const folder of FOLDERS) {
    const names = new Set([...entries(path.join(shared, folder)), ...[...claimed.keys()].filter((key) => key.startsWith(`${folder}/`)).map((key) => key.slice(folder.length + 1))]);
    for (const name of [...names].filter((candidate) => isShareable(folder, candidate)).sort()) {
      for (const dir of accounts) {
        const own = path.join(dir, folder, name);
        if (lstat(own)) continue;
        const target = path.join(shared, folder, name);
        actions.push({ op: 'link', path: own, target, detail: `link to ${target}` });
      }
    }
  }
  const notes = accountNotes(accounts);
  const lines = [
    ...actions.map((action) => `${action.op} ${action.path}: ${action.detail}`),
    ...conflicts.map((line) => `conflict ${line}`),
    ...notes.map((line) => `note ${line}`),
  ];
  return { shared, actions, conflicts, notes, lines, settings: merged };
}

export function planShare(input: Input): Plan {
  const { settings: _settings, ...rest } = plan(input);
  return rest;
}

export function applyShare(input: Input): Plan {
  const { settings, ...result } = plan(input);
  for (const action of result.actions) {
    if (action.op === 'create-shared') fs.mkdirSync(action.path, { recursive: true });
    else if (action.op === 'write-settings') writeFileAtomic(action.path, `${JSON.stringify(settings, null, 2)}\n`);
    else if (action.op === 'copy' && action.source) {
      fs.mkdirSync(path.dirname(action.path), { recursive: true });
      const real = realpath(action.source);
      if (lstat(action.source)?.isSymbolicLink() && real) fs.symlinkSync(real, action.path);
      else fs.cpSync(action.source, action.path, { recursive: true, verbatimSymlinks: true });
    } else if (action.op === 'link' && action.target) {
      if (action.backup) {
        fs.mkdirSync(path.dirname(action.backup), { recursive: true });
        fs.renameSync(action.path, action.backup);
      }
      fs.mkdirSync(path.dirname(action.path), { recursive: true });
      fs.symlinkSync(action.target, action.path);
    }
  }
  return result;
}

function writeFileAtomic(file: string, text: string) {
  const real = realpath(file) ?? file;
  writeAtomic(real, text);
}

// The links a new account needs; nothing when the shared folder does not exist. What is already there is left alone.
export function linkAccount(shared: string, dir: string): string[] {
  const done: string[] = [];
  if (!lstat(shared) || path.resolve(dir) === path.resolve(shared)) return done;
  const put = (own: string, target: string) => {
    if (lstat(own) || !fs.existsSync(target)) return;
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.symlinkSync(target, own);
    done.push(own);
  };
  for (const file of FILES) put(path.join(dir, file), path.join(shared, file));
  for (const folder of FOLDERS) for (const name of entries(path.join(shared, folder))) if (isShareable(folder, name)) put(path.join(dir, folder, name), path.join(shared, folder, name));
  return done;
}

export type Finding = { account: string; item: string; reason: 'missing' | 'own file' | 'broken link' | 'link elsewhere' };

export function checkAccounts(shared: string, accounts: string[]): Finding[] {
  const found: Finding[] = [];
  if (!lstat(shared)) return found;
  const expected = [
    ...FILES.filter((file) => lstat(path.join(shared, file))).map((file) => file),
    ...FOLDERS.flatMap((folder) => entries(path.join(shared, folder)).filter((name) => isShareable(folder, name)).map((name) => `${folder}/${name}`)),
  ];
  for (const account of accounts) {
    for (const item of expected) {
      const own = path.join(account, item);
      const stat = lstat(own);
      if (!stat) found.push({ account, item, reason: 'missing' });
      else if (!stat.isSymbolicLink()) found.push({ account, item, reason: 'own file' });
      else if (linkTarget(own) === path.join(shared, item)) continue;
      else found.push({ account, item, reason: realpath(own) === null ? 'broken link' : 'link elsewhere' });
    }
  }
  return found;
}

export class Refused extends Error {}

export function validateRule(rule: string): string {
  const text = rule.trim();
  if (!text) throw new Refused('the rule is empty');
  if (/[\r\n]/.test(text)) throw new Refused('a rule is one line');
  if (/^mcp__/.test(text)) {
    if (!/^mcp__[A-Za-z0-9_-]+?(__[A-Za-z0-9_*-]+)?$/.test(text)) throw new Refused('an MCP rule is mcp__server or mcp__server__tool');
    return text;
  }
  if (!/^[A-Z][A-Za-z0-9]*(\(.+\))?$/.test(text)) throw new Refused('a rule is Tool or Tool(pattern), or mcp__server__tool');
  return text;
}

export type Permissions = { exists: boolean; allow: string[]; deny: string[] };

export function readPermissions(shared: string): Permissions {
  const settings = readJson(path.join(shared, 'settings.json'));
  const permissions = isObject(settings?.permissions) ? (settings.permissions as Json) : {};
  const list = (name: string) => (Array.isArray(permissions[name]) ? (permissions[name] as unknown[]).filter((item): item is string => typeof item === 'string') : []);
  return { exists: settings !== null, allow: list('allow'), deny: list('deny') };
}

export function changePermission(shared: string, op: 'add' | 'remove', list: string, rule: string): Permissions {
  if (!PERMISSION_LISTS.includes(list)) throw new Refused('list: allow or deny');
  const file = path.join(shared, 'settings.json');
  const settings = readJson(file);
  if (!settings) throw new Refused('~/.claude-shared/settings.json does not exist: share the accounts\' settings first');
  const clean = op === 'add' ? validateRule(rule) : rule.trim();
  const permissions = isObject(settings.permissions) ? { ...(settings.permissions as Json) } : {};
  const current = Array.isArray(permissions[list]) ? (permissions[list] as unknown[]) : [];
  permissions[list] = op === 'add' ? (current.includes(clean) ? current : [...current, clean]) : current.filter((item) => item !== clean);
  writeFileAtomic(file, `${JSON.stringify({ ...settings, permissions }, null, 2)}\n`);
  return readPermissions(shared);
}

if (runAsCommand(import.meta)) {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  let out: unknown;
  try {
    if (input.op === 'plan') out = planShare(input);
    else if (input.op === 'share') out = applyShare(input);
    else if (input.op === 'link') out = { linked: linkAccount(input.shared, input.dir) };
    else if (input.op === 'check') out = { findings: checkAccounts(input.shared, input.accounts) };
    else if (input.op === 'permissions') out = readPermissions(input.shared);
    else out = changePermission(input.shared, input.op === 'permission-add' ? 'add' : 'remove', input.list, input.rule ?? '');
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    process.stdout.write(`${JSON.stringify({ refused: error.message })}\n`);
    process.exit(0);
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
}
