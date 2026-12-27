// omac — what the cockpit may ask of omac: the verbs of `omac dashboard --act
// board` checked against the state, the issues, the Settings view's commands
// and the secret prompt. Nothing here knows git, GitHub or the agents: each
// verb is an omac command and what its arguments must be.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EFFORTS, SETTING_VALUES, settingDefault, settingKinds } from './settings.ts';
import { prim, remotePrim } from './prim.ts';
import { declaredSetting, projectRows, registerProjectField, resourceRepos } from './projects.ts';
import { addResource, removeResource, resourcesOf, Refused as ResourceRefused } from './projectResources.ts';
import { declaredProjects, run as runProjectSettings, writeProjection } from './projectSettings.ts';
import { isSettingJob } from './settingJobs.ts';
import { newActionId } from './timings.ts';
import { WorkspaceRefused } from './workspaces.ts';
import { agencyClients, IGNORED_KEY, NO_OMAP, pickerClients, readOmap, suggestions, type OmapLinks } from './projectSuggestions.ts';
import { Refused, REPO, STATE, TABLES, OMAC, CONFIG, TOKEN_FILE, catalog, db, languages, omac, readText, snapshotOf, KNOWN_DOMAINS, type Row } from './state.ts';

// The board's verbs, each with what its arguments must be (a trailing "?" marks an optional one), and the choices an
// argument kind takes: the catalogue the bricks fill (registerVerbs, #1410); this file only checks a request against it.
const VERBS: Record<string, string[]> = {};
const CHOICES: Record<string, string[]> = {};
// What a verb's values must also be once each one passed (a batch's item, a group's numbers): a Refused when not.
const VERB_CHECKS: ((verb: string, values: string[]) => void)[] = [];
export function registerVerbs(verbs: Record<string, string[]>, choices: Record<string, string[]> = {}, check?: (verb: string, values: string[]) => void) {
  Object.assign(VERBS, verbs);
  Object.assign(CHOICES, choices);
  if (check) VERB_CHECKS.push(check);
}
const KEY = /^[A-Za-z0-9-]{1,12}$/;
const WORD = /^[^\t\n\r]{0,200}$/;

const sorted = (values: Iterable<string>) => [...values].sort();

// What str() makes of a JSON value, as the page's verbs have always read it.
export function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value === true) return 'True';
  if (value === false) return 'False';
  return String(value);
}

export function known(state: Record<string, any>): Record<string, Set<string>> {
  const tasks: Row[] = state.tasks;
  const roots = new Set<string>();
  for (const name of [...TABLES, 'projects']) for (const row of state[name] as Row[]) if (row.root) roots.add(row.root);
  const targets = new Set<string>();
  for (const task of tasks) for (const key of ['agent', 'pane']) if (task[key]) targets.add(task[key]);
  return {
    path: new Set(tasks.map((task) => task.path)),
    worktree: new Set(tasks.filter((task) => task.main !== '1').map((task) => task.path)),
    target: targets,
    root: roots,
    update: new Set(((state.update?.agents as Row[] | undefined) ?? []).filter((agent) => agent.name).map((agent) => agent.name)),
  };
}

export async function boardValue(verb: unknown, args: unknown): Promise<string> {
  const spec = typeof verb === 'string' && Object.hasOwn(VERBS, verb) ? VERBS[verb] : undefined;
  if (!spec) throw new Refused(`unknown action: ${text(verb)}`);
  if (!Array.isArray(args) || args.length > spec.length) throw new Refused(`${verb} takes ${spec.join(' ')}`);
  if (args.length < spec.filter((kind) => !kind.endsWith('?')).length) throw new Refused(`${verb} takes ${spec.join(' ')}`);
  const seen = known(await snapshotOf(KNOWN_DOMAINS));
  const values: string[] = [];
  spec.slice(0, args.length).forEach((rawKind, i) => {
    const kind = rawKind.replace(/\?+$/, '');
    let value = text(args[i]);
    if (Object.hasOwn(seen, kind)) {
      if (!seen[kind].has(value)) throw new Refused(`no such ${kind}: ${value}`);
    } else if (Object.hasOwn(CHOICES, kind)) {
      if (!CHOICES[kind].includes(value)) throw new Refused(`${kind}: one of ${sorted(CHOICES[kind]).join(', ')}`);
    } else if (kind === 'poolid') {
      if (!SETTING_SHAPES.poolid.test(value)) throw new Refused('poolid: the id of an account of the pool');
    } else if (kind === 'number') {
      if (!/^[0-9]+$/.test(value)) throw new Refused(`not a number: ${value}`);
    } else if (kind === 'sha') {
      if (!/^[0-9a-f]{7,40}$/.test(value)) throw new Refused(`sha: a commit's hex sha, not ${value}`);
    } else if (kind === 'epoch') {
      if (!/^[0-9]{1,12}$/.test(value)) throw new Refused(`epoch: seconds since 1970, not ${value}`);
    } else if (kind === 'numbers') {
      if (value !== '-' && !/^[0-9]+( [0-9]+){0,49}$/.test(value)) throw new Refused('numbers: issue numbers separated by spaces');
    } else if (kind === 'after') {
      if (value !== '' && value !== '-' && !/^[0-9]+:[0-9]+( [0-9]+:[0-9]+){0,49}$/.test(value)) throw new Refused('after: pairs N:M separated by spaces, N waiting for M');
    } else if (kind === 'name') {
      if (value !== '-' && !/^[^\t\r\n]{1,40}$/.test(value.trim())) throw new Refused('name: 40 characters at most, on one line');
      value = value.trim() || '-';
    } else if (kind === 'file') {
      if (!/^\/[^\t\n\r]{1,300}$/.test(value) || !path.resolve(value).startsWith(path.join(os.tmpdir(), 'omac-mcp-'))) throw new Refused('file: a body file written by omac mcp');
    } else if (kind === 'prompt') {
      if (!value.trim()) throw new Refused('prompt: empty');
      if (value.length > 20000) throw new Refused('prompt too long');
      value = Buffer.from(value).toString('base64');
    } else if (kind === 'keys') {
      const keys = value.split(/\s+/).filter(Boolean);
      if (!keys.length || !keys.every((key) => KEY.test(key))) throw new Refused('keys: words like enter, esc, up, 1');
    } else if (kind === 'text') {
      if (verb !== 'shell') value = value.replaceAll('\t', '  ');
      if (value.length > 20000) throw new Refused('text too long');
      if (verb === 'shell') {
        if (value.includes('\0')) throw new Refused('text contains a null byte');
        if (!value.trim()) throw new Refused('empty shell command');
        value = Buffer.from(value).toString('base64');
      }
    } else if (!WORD.test(value)) {
      throw new Refused(`${kind}: one line`);
    }
    if (verb === 'loop-start' && kind === 'budget' && value === 'allow') throw new Refused('budget: wait or off for a loop; allow each task explicitly');
    values.push(value);
  });
  for (const check of VERB_CHECKS) check(verb as string, values);
  return [verb as string, ...values].join('\t');
}

// ── Issues ──────────────────────────────────────────────────────────────────

export async function checkedRoot(root: unknown): Promise<string> {
  const value = text(root);
  if (!known(await snapshotOf(KNOWN_DOMAINS)).root.has(value)) throw new Refused(`no such project: ${value}`);
  return value;
}

export function checkedText(value: unknown, limit: number, oneLine = false): string {
  const checked = text(value);
  if (checked.length > limit) throw new Refused('text too long');
  if (oneLine && !WORD.test(checked)) throw new Refused('the title is one line');
  return checked;
}

// What omac and the Supervisor did without you, as `omac journal` lists it.
export async function journal(query: URLSearchParams) {
  const args = ['journal', '--json'];
  for (const name of ['since', 'project', 'source']) {
    const value = query.get(name);
    if (value) args.push(`--${name}`, value);
  }
  const { code, out } = await omac(args, { timeout: 30, data: true });
  try {
    return code === 0 ? { ok: true, rows: JSON.parse(out) } : { ok: false, output: out };
  } catch {
    return { ok: false, output: 'omac journal printed no JSON' };
  }
}

// What the checkout in service shipped, from its history (`omac prim changelog`), a page at a time.
export async function changelog(query: URLSearchParams) {
  const offset = query.get('offset') || '0';
  if (!/^\d+$/.test(offset)) throw new Refused('offset: a number');
  const answer = await prim('changelog', [process.env.OMAC_HOME || REPO, offset, '200'], {}, 30);
  return answer.outcome === 'done' ? { ok: true, ...answer.result } : { ok: false, output: answer.error };
}

// What `omac budget show` says of an issue's start: its estimate, the account's quota and why it would wait.
export async function budget(query: URLSearchParams) {
  const root = await checkedRoot(query.get('root') ?? '');
  const number = query.get('number') ?? '';
  if (!/^[0-9]{1,9}$/.test(number)) throw new Refused('number: an issue number');
  const args = ['budget', 'show', number, '--project', root, '--json', '--preview'];
  for (const name of ['agent', 'mode']) {
    const value = query.get(name) ?? '';
    if (value && !/^[A-Za-z0-9:_-]{1,40}$/.test(value)) throw new Refused(`${name}: a name`);
    if (value) args.push(`--${name}`, value);
  }
  const { code, out } = await omac(args, { timeout: 30, data: true });
  try {
    return code === 0 ? { ok: true, ...JSON.parse(out) } : { ok: false, output: out };
  } catch {
    return { ok: false, output: 'omac budget printed no JSON' };
  }
}

// ── Settings ────────────────────────────────────────────────────────────────
//
// The Settings view: the projects (`omac dashboard --project-*`,
// packages/code/lib/projectconf.sh), config.sh (`omac config`), `omac login`, the agents
// (`omac provider`, `omac modes`, `omac github login`) and `omac doctor`. Each
// verb is the command it runs and what its arguments must be, as for the
// board: a project is one packages/base/core/projects.ts lists, a setting one of SETTINGS,
// every value one line. A .env file's text and agents.env go through stdin,
// never argv; an API key is a secret (POST /api/secret).

// What config.sh's settings the page can change may be (packages/base/core/settings.ts): a set
// of choices, or a kind of value. Unset is always allowed: the default.
const SETTINGS = settingKinds(languages());
const API_KEYS = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'];

// Each verb: the omac command, what its arguments must be (a trailing "?":
// optional), and whether the request's text is its stdin.
const SETTING_VERBS: Record<string, [string[], string[], boolean]> = {
  projects: [['dashboard', '--project-repo'], [], false],
  'project-save': [['dashboard', '--project-save'],
    ['file?', 'label', 'folder', 'dev?', 'url?', 'docker?', 'base?', 'orchestrator?', 'owner?', 'folder?', 'qa?', 'qatext?', 'loopqa?', 'qacontract?', 'startenv?', 'startmode?', 'test?', 'worktreesetup?', 'machine?'], false],
  'project-remove': [['dashboard', '--project-remove'], ['file'], false],
  'project-branches': [['dashboard', '--project-branches'], ['project'], false],
  'project-owners': [['dashboard', '--project-owners'], ['project?'], false],
  'project-repos': [['dashboard', '--project-repos'], ['owner', 'project?'], false],
  'project-clone': [['dashboard', '--project-clone'], ['repo'], false],
  'project-create': [['dashboard', '--project-create'], ['owner', 'reponame', 'visibility'], true],
  'project-repo-add': [['project', 'repo', 'add'], ['project', 'reposource', 'role?'], false],
  'project-repo-create': [['project', 'repo', 'create'], ['project', 'repo', 'role?', 'visibility'], false],
  'project-companion': [['orchestrator', '--fresh'], ['project'], false],
  'project-export': [['dashboard', '--project-export'], ['project'], false],
  'project-import': [['dashboard', '--project-import'], ['project'], true],
  'project-env': [['dashboard', '--project-env'], ['project'], false],
  'project-env-read': [['dashboard', '--project-env-read'], ['project', 'envfile'], false],
  'project-env-write': [['dashboard', '--project-env-write'], ['project', 'envfile', 'new?'], true],
  'project-env-from-example': [['dashboard', '--project-env-from-example'], ['project', 'envfile', 'envfile'], false],
  'project-docs': [['dashboard', '--project-docs'], ['project'], false],
  'project-doc-read': [['dashboard', '--project-doc-read'], ['project', 'docfile'], false],
  'config-set': [['config', 'set'], ['setting', 'value'], false],
  'config-unset': [['config', 'unset'], ['setting'], false],
  'login-on': [['login', 'on'], [], false],
  'login-off': [['login', 'off'], [], false],
  'github-login': [['github', 'login'], [], false],
  'github-login-show': [['github', 'login-show'], [], false],
  'github-login-cancel': [['github', 'login-cancel'], [], false],
  'github-identity': [['github', 'identity'], [], false],
  'github-identity-set': [['github', 'identity-set'], ['gitname', 'gitemail'], false],
  'github-switch': [['github', 'switch'], ['account'], false],
  'agents-env': [['provider', 'env', '--show'], [], false],
  'agents-env-write': [['provider', 'env'], [], true],
  prompts: [['prompts'], [], false],
  'prompt-write': [['prompts', '--write'], ['prompt'], true],
  'prompt-reset': [['prompts', '--reset'], ['prompt'], false],
  'skill-install': [['skill', '--install'], [], false],
  'skill-uninstall': [['skill', '--uninstall'], [], false],
  'pool-connect': [['pool', 'connect'], ['poolagent', 'accountname'], false],
  'pool-reconnect': [['pool', 'reconnect'], ['poolagent', 'folder?'], false],
  'pool-connect-show': [['pool', 'connect-show'], ['poolid'], false],
  'pool-connect-cancel': [['pool', 'connect-cancel'], ['poolid'], false],
  'pool-forget': [['pool', 'forget'], ['folder'], false],
  'pool-share': [['pool', 'share'], [], false],
  'pool-share-preview': [['pool', 'share', '--dry-run'], [], false],
  doctor: [['doctor'], [], false],
  idle: [['running', '--idle', '--tsv'], [], false],
  'idle-free': [['running', '--yes', '--free'], ['worktree'], false],
  'idle-remove': [['running', '--yes', '--remove'], ['worktree'], false],
  'phone-status': [['notify', '--phone-status'], [], false],
  'phone-on': [['notify', '--phone-on'], [], false],
  'phone-off': [['notify', '--phone-off'], [], false],
  'phone-test': [['notify', '--test'], [], false],
  share: [['serve', '--share'], ['device'], false],
  'share-devices': [['serve', '--devices'], [], false],
  'share-revoke': [['serve', '--revoke'], ['device'], false],
  'share-new-token': [['serve', '--new-token'], [], false],
  'supervise-allow': [['supervise', 'allow-like'], ['tool', 'shellcommand'], false],
};
const SETTING_CHOICES: Record<string, string[]> = {
  docker: ['', '0', '1'],
  orchestrator: ['', '0', '1'],
  qa: ['', '1'],
  loopqa: ['', '1'],
  qacontract: ['', '1'],
  startmode: ['', 'code', 'plan', 'plan-code'],
  new: ['', 'new'],
  visibility: ['private', 'public'],
  poolagent: ['claude', 'codex'],
};
const SETTING_SHAPES: Record<string, RegExp> = {
  tool: /^Bash$/,
  shellcommand: /^\S.{0,499}$/,
  owner: /^[A-Za-z0-9-]{1,100}$/,
  account: /^[A-Za-z0-9-]{1,39}$/,
  gitname: /^[^-<>\t\r\n][^<>\t\r\n]{0,99}$/,
  gitemail: /^[^-\s<>@][^\s<>@]{0,99}@[^\s<>@]{1,150}$/,
  accountname: /^[a-z0-9][a-z0-9_-]{0,30}$/,
  poolid: /^[a-z0-9][a-z0-9_-]{0,70}$/,
  repo: /^[A-Za-z0-9-]{1,100}\/[A-Za-z0-9._-]{1,100}$/,
  reponame: /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/,
  reposource: /^(?:[A-Za-z0-9-]{1,100}\/[A-Za-z0-9._-]{1,100}|(?:https:\/\/|ssh:\/\/|git@)[^\s'"`$\\]{1,300})$/,
  role: /^[a-z0-9][a-z0-9._-]{0,60}$/,
  folder: SETTING_VALUES.folder[0],
  time: SETTING_VALUES.time[0],
  device: /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/,
  prompt: /^[a-z0-9-]{1,40}$/,
  qatext: /^[^\t\r\n]{1,1000}$/,
  test: /^[^\t\r\n]{1,1000}$/,
  worktreesetup: /^[^\t\r\n]{1,1000}$/,
  machine: /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/,
  startenv: /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/,
};
const projectsRun = (args: string[]) => omac(args, { timeout: 120, data: true });
const projectsHome = path.dirname(CONFIG);

const tsv = (value: string) => value.split('\n').filter((line) => line.trim()).map((line) => line.split('\t'));

// An address that listens on every interface: 0.0.0.0, ::, 0, ::0, or none.
export function everyAddress(host: string): boolean {
  if (!host) return true;
  return /^(0+(\.0+){0,3}|(0*:)+0*)$/.test(host) || /^0x0+$/i.test(host);
}

const projects = (): Promise<Row[]> => projectRows(db(), projectsRun, projectsHome);

async function settingValue(key: string, value: string): Promise<string> {
  const kind = SETTINGS[key];
  if (Array.isArray(kind)) {
    if (!kind.includes(value) && !(kind === EFFORTS && value === '')) throw new Refused(`${key}: one of ${sorted(kind).join(', ')}`);
    return value;
  }
  const [shape, said] = SETTING_VALUES[kind];
  if (!shape.test(value)) {
    const phrase = (await catalog()).text['settings.refused.' + kind];
    throw new Refused(phrase ? phrase.replaceAll('{key}', key) : `${key}: ${said}`);
  }
  if (key === 'OMAC_SERVE_HOST' && everyAddress(value)) throw new Refused('OMAC_SERVE_HOST: one address, never all of them');
  return value;
}

async function settingArgs(verb: string, args: unknown): Promise<string[]> {
  const entry = Object.hasOwn(SETTING_VERBS, verb) ? SETTING_VERBS[verb] : undefined;
  if (!entry) throw new Refused(`unknown setting action: ${verb}`);
  const [command, spec] = entry;
  if (!Array.isArray(args) || args.length > spec.length) throw new Refused(`${verb} takes ${spec.join(' ')}`);
  if (args.length < spec.filter((kind) => !kind.endsWith('?')).length) throw new Refused(`${verb} takes ${spec.join(' ')}`);
  let listed: Row[] | null = null;
  const values: string[] = [];
  for (const [i, rawKind] of spec.slice(0, args.length).entries()) {
    const optional = rawKind.endsWith('?');
    const kind = rawKind.replace(/\?+$/, '');
    let value = text(args[i]);
    const many = (kind === 'value' && SETTINGS[values[0]] === 'lines') || kind === 'qatext' || kind === 'test' || kind === 'worktreesetup';
    if (!many && !WORD.test(value)) throw new Refused(`${kind}: one line`);
    if (kind === 'project' || kind === 'file') {
      listed ??= await projects();
      const knownValues = new Set(listed.map((project) => (kind === 'project' ? project.path : project.file)).filter(Boolean));
      // A project folder's .env files are its repos' (#1526): each checkout under dev/ is named, the folder holds none.
      if (kind === 'project' && verb.startsWith('project-env')) for (const project of listed) for (const repo of resourceRepos(String(project.resources ?? ''))) knownValues.add(repo);
      if (!(optional && value === '') && !knownValues.has(value)) throw new Refused(`no such ${kind === 'project' ? 'project' : 'declared project'}: ${value}`);
    } else if (Object.hasOwn(SETTING_CHOICES, kind)) {
      if (!SETTING_CHOICES[kind].includes(value)) throw new Refused(`${kind}: one of ${sorted(SETTING_CHOICES[kind]).join(', ')}`);
    } else if (Object.hasOwn(SETTING_SHAPES, kind)) {
      if (!(optional && value === '') && !SETTING_SHAPES[kind].test(value)) throw new Refused(`not a ${kind}: ${value}`);
    } else if (kind === 'setting') {
      if (!Object.hasOwn(SETTINGS, value)) throw new Refused(`not a setting of this page: ${value}`);
    } else if (kind === 'value') {
      value = await settingValue(values[0], value);
    } else if ((kind === 'label' || kind === 'envfile' || kind === 'docfile') && !value.trim()) {
      throw new Refused(`${kind}: empty`);
    }
    values.push(value);
  }
  return [...command, ...values];
}

const field = (row: string[], i: number) => row[i] ?? '';

// What the OMAC and Agents sections show: config.sh's settings the page knows,
// what omac makes of them (`omac prefs`), the agents, the keys kept for them
// and the models Claude may plan and code on (`omac modes models claude`).
async function settingsSnapshot() {
  const keys = Object.keys(SETTINGS).sort();
  const answer = async (args: string[], timeout: number) => (await omac(args, { timeout, data: true })).out;
  const multiline = keys.filter((name) => SETTINGS[name] === 'lines');
  const values = await answer(['config', 'list', ...keys.filter((name) => !multiline.includes(name))], 30);
  const prefs = await answer(['prefs'], 60);
  const agents = await answer(['provider', 'status'], 60);
  const apiKeys = await answer(['provider', 'keys'], 30);
  const modes = await answer(['modes', 'status'], 30);
  const claudeModels = await answer(['modes', 'models', 'claude'], 30);
  const skill = await answer(['skill'], 30);
  const current = Object.fromEntries(tsv(values).map((row) => [row[0], field(row, 1)]));
  for (const key of multiline) current[key] = (await omac(['config', 'get', key], { timeout: 30, data: true })).out;
  const pairs = (rows: string[][]) => Object.fromEntries(rows.map((row) => [row[0], field(row, 1)]));
  return {
    ok: true,
    settings: keys.map((key) => ({
      key,
      value: current[key] ?? '',
      choices: Array.isArray(SETTINGS[key]) ? sorted(SETTINGS[key]) : null,
      kind: Array.isArray(SETTINGS[key]) ? 'choice' : SETTINGS[key],
      default: settingDefault(key),
    })),
    prefs: pairs(tsv(prefs)),
    agents: tsv(agents).map((row) => ({ name: row[0], installed: row[1] === 'yes', state: field(row, 2), hidden: row.length > 3 && row[3] === 'hidden' })),
    keys: Object.fromEntries(tsv(apiKeys).map((row) => [row[0], row.length > 1 && row[1] === 'yes'])),
    modes: pairs(tsv(modes)),
    skill: pairs(tsv(skill)),
    claude_models: claudeModels.split('\n').map((line) => line.trim()).filter(Boolean),
    ...Object.assign({}, ...(await Promise.all(SETTINGS_PARTS.map((part) => part(answer))))),
  };
}

// A verb of the Settings view another brick answers itself (the look, the Claude permissions), and a part of the
// Settings snapshot it adds (the accounts' tokens): what it is asked, with ANSWER the output of an omac command.
type SettingVerb = (verb: string, args: unknown) => unknown;
const SETTING_HANDLERS: Record<string, SettingVerb> = {};
const SETTINGS_PARTS: ((answer: (args: string[], timeout: number) => Promise<string>) => Promise<Record<string, unknown>>)[] = [];
export function registerSettingVerb(verbs: string[], handler: SettingVerb) {
  for (const verb of verbs) SETTING_HANDLERS[verb] = handler;
}
export function registerSettingsPart(part: (answer: (args: string[], timeout: number) => Promise<string>) => Promise<Record<string, unknown>>) {
  SETTINGS_PARTS.push(part);
}

// A resource of a declared project added or removed (projectResources.ts, #1467): args [root, kind, ref, label?, repo?] or
// [root, id]; the projection written again, where the shell reads a project's repos (#1526).
function projectResource(verb: string, args: unknown) {
  const [root, ...rest] = Array.isArray(args) ? args.map(text) : [];
  try {
    if (verb === 'project-resource-add') {
      const [kind, ref, label, repo] = rest;
      const added = addResource(db(), { root, kind, ref, label, repo });
      writeProjection(db(), STATE);
      return { ok: true, ...added };
    }
    removeResource(db(), { root, id: rest[0] });
    writeProjection(db(), STATE);
    return { ok: true };
  } catch (error) {
    return { ok: false, output: error instanceof ResourceRefused ? error.message : `Could not change the resources: ${(error as Error).message}` };
  }
}

// What omac knows to complete a declared project with (projectSuggestions.ts, #1484): OMAP's links read again after a
// minute, the agency's clients after ten (reading the transcripts takes a moment).
let omapRead: [number, OmapLinks] = [0, NO_OMAP];
let clientsRead: [number, string[]] = [0, []];
const omapLinks = () => (Date.now() - omapRead[0] < 60_000 ? omapRead[1] : (omapRead = [Date.now(), readOmap()])[1]);
const clientsKnown = () => (Date.now() - clientsRead[0] < 600_000 ? clientsRead[1] : (clientsRead = [Date.now(), agencyClients(STATE)])[1]);

registerProjectField('suggestions', (row) => {
  if (row.kind !== 'declared') return '';
  try {
    const resources = JSON.parse(row.resources || '[]') as { kind: string; ref: string }[];
    const taken = declaredProjects(db()).map((project) => project.label);
    const found = suggestions({ label: row.label, root: row.path, resources, ignored: declaredSetting(db(), row.path, IGNORED_KEY), taken }, omapLinks(), clientsKnown());
    return found.length ? JSON.stringify(found) : '';
  } catch {
    return '';
  }
});
// The companion's metier (#1468) and its model, the project's own, for the Project tab's Agents.
registerProjectField('bot_metier', (row) => (row.kind === 'declared' ? declaredSetting(db(), row.path, 'PROJECT_BOT_METIER') : ''));
registerProjectField('companion_model', (row) => (row.kind === 'declared' ? declaredSetting(db(), row.path, 'OMAC_ORCHESTRATOR_MODEL') : ''));
// Its workspace as written (#1690): what Settings reads back after writing it, '' for the default one.
registerProjectField('workspace', (row) => (row.kind === 'declared' ? declaredSetting(db(), row.path, 'PROJECT_WORKSPACE') : ''));

// The keys of a project the Settings view writes one at a time (project-setting ROOT KEY VALUE), with what a value must
// be; an empty value unsets the key. The suggestions ignored add up: a value adds its keys to those already there.
const PROJECT_KEYS: Record<string, RegExp> = {
  PROJECT_BOT_METIER: /^[a-z0-9][a-z0-9_-]{0,79}$/,
  OMAC_ORCHESTRATOR_MODEL: /^[A-Za-z0-9._:@[\]-]{1,80}$/,
  [IGNORED_KEY]: /^[a-z]+:[^\s]{1,80}( [a-z]+:[^\s]{1,80}){0,99}$/,
  PROJECT_WORKSPACE: /^[a-z0-9][a-z0-9-]{0,79}$/,
};

function projectKey(args: unknown) {
  const [root, key, value] = Array.isArray(args) ? args.map(text) : [];
  if (!Object.hasOwn(PROJECT_KEYS, key)) return { ok: false, output: `project-setting: one of ${Object.keys(PROJECT_KEYS).join(', ')}` };
  if (value && !PROJECT_KEYS[key].test(value)) return { ok: false, output: `${key}: not a valid value` };
  if (!declaredProjects(db()).some((project) => project.root === root)) return { ok: false, output: `No declared project at ${root || '?'}.` };
  const kept = key === IGNORED_KEY ? declaredSetting(db(), root, key).split(' ').filter(Boolean) : [];
  try {
    runProjectSettings(STATE, 'set', { root, settings: { [key]: value && [...new Set([...kept, ...value.split(' ')])].join(' ') } });
    return { ok: true };
  } catch (error) {
    return { ok: false, output: `Could not write ${key}: ${(error as Error).message}` };
  }
}

// A workspace created or changed (args [JSON {id?, name, color, settings, phone}]) or removed (args [id]), #1679:
// the projection written again, where the shell reads the defaults its projects take.
function workspaceVerb(verb: string, args: unknown) {
  const [first = ''] = Array.isArray(args) ? args.map(text) : [];
  try {
    if (verb === 'workspace-remove') return { ok: true, ...(runProjectSettings(STATE, 'workspace-remove', { id: first }) as object) };
    const input = JSON.parse(first || '{}') as Record<string, unknown>;
    return { ok: true, workspace: runProjectSettings(STATE, 'workspace-save', input) };
  } catch (error) {
    return { ok: false, output: error instanceof WorkspaceRefused ? error.message : `Could not change the workspace: ${(error as Error).message}` };
  }
}

// What the resource pickers offer: OMAP's Asana projects (with their client; Asana itself is searched live,
// project-asana-search, #1915), the agency's clients and those the projects already have.
const projectPickers = () => {
  const chosen = declaredProjects(db()).flatMap((project) => resourcesOf(db(), project.root).filter((one) => one.kind === 'client').map((one) => one.ref));
  return { ok: true, asana: omapLinks().projects, clients: pickerClients(clientsKnown(), chosen) };
};

const settingTimeout = (verb: string) => (verb === 'project-save' || verb === 'project-companion' ? 180 : 600);

// What a Settings job (settingJobs.ts) runs: its omac command, its stdin, its timeout, and the project it is about.
export async function settingCommand(data: Record<string, any>) {
  const verb = data.verb ?? '';
  if (!isSettingJob(verb)) throw new Refused(`not a setting job: ${verb}`);
  const argv = await settingArgs(verb, data.args ?? []);
  const stdin = SETTING_VERBS[verb][2] ? checkedText(data.text, 60000) : undefined;
  const root = ['project-repo-add', 'project-repo-create', 'project-companion'].includes(verb) ? text(data.args[0]) : verb === 'project-save' ? text(data.args[2]) : '';
  return { verb, argv, stdin, timeout: settingTimeout(verb), root, title: checkedText(data.title, 200, true), said: checkedText(data.said, 200, true) };
}

// A verb of the Settings view: what it printed, its .env file as it is on disk,
// the projects as objects, the device that asks (named DEVICE) among the paired.
export async function setting(data: unknown, device: string) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Refused('not an object');
  const request = data as Record<string, any>;
  const verb = request.verb ?? '';
  if (verb === 'settings') return settingsSnapshot();
  if (verb === 'projects') return { ok: true, projects: await projects() };
  if (verb === 'project-resource-add' || verb === 'project-resource-remove') return projectResource(verb, request.args);
  if (verb === 'project-setting') return projectKey(request.args);
  if (verb === 'workspace-save' || verb === 'workspace-remove') return workspaceVerb(verb, request.args);
  if (verb === 'project-pickers') return projectPickers();
  if (typeof verb === 'string' && Object.hasOwn(SETTING_HANDLERS, verb)) return SETTING_HANDLERS[verb](verb, request.args);
  const argv = await settingArgs(verb, request.args ?? []);
  const stdin = SETTING_VERBS[verb][2] ? checkedText(request.text, 60000) : undefined;
  const timeout = isSettingJob(verb) ? settingTimeout(verb) : 180;
  if (verb === 'project-env-read' || verb === 'project-doc-read') {
    const done = await omac(argv, { timeout });
    return done.code === 0 ? { ok: true, text: done.stdout } : { ok: false, output: done.out };
  }
  const { code, out } = await omac(argv, { timeout, stdin });
  if (verb === 'share-new-token' && code === 0) {
    const token = readText(TOKEN_FILE);
    return token === null ? { ok: false, output: `${out}\ncould not read the token` } : { ok: true, output: out, token: token.trim() };
  }
  if (verb === 'share-devices') return { ok: code === 0, output: out, device };
  return { ok: code === 0, output: out };
}

// ── Secrets ─────────────────────────────────────────────────────────────────
//
// The cockpit's secret prompt: a password or a key typed in the browser that
// goes to one omac command and nowhere else. It comes in a POST body (never a
// query string, which the log would show), goes to the command on stdin only
// (never argv, which ps shows, nor the environment), is never logged, kept or
// sent back, and only the verbs below take one:
//   provider-key VAR            omac provider key VAR: an agent's API key or
//                               Claude's subscription token, empty to forget it
//   pool-connect-code ID        omac pool connect-code ID: the code Claude's sign-in of the account ID
//                               (Settings > Agents > Connect an account) waits for
//   pool-token ID               omac pool token-set ID: the setup-token of the pool's Claude account ID that
//                               a task on a worker runs on (#1188), empty to forget it
//   env-set PATH FILE KEY       KEY=value in a .env file of a project or a
//                               worktree (omac report --secret asks for it)
//   apns-key KEYID TEAMID       omac notify --apns-key: the .p8 key the Core sends to the iOS app by (#1830), its
//                               lines flattened by the one-line field
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,100}$/;
const SECRET_MAX = 8000;

async function secretCommand(verb: unknown, args: unknown): Promise<[string[], boolean]> {
  if (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) throw new Refused('args: a list of strings');
  if (verb === 'provider-key') {
    if (args.length !== 1 || !API_KEYS.includes(args[0])) throw new Refused(`provider-key takes one of ${[...API_KEYS].sort().join(', ')}`);
    return [['provider', 'key', args[0]], false];
  }
  if (verb === 'pool-connect-code') {
    if (args.length !== 1 || !SETTING_SHAPES.poolid.test(args[0])) throw new Refused('pool-connect-code takes the id of the sign-in');
    return [['pool', 'connect-code', args[0]], true];
  }
  if (verb === 'pool-token') {
    if (args.length !== 1 || !/^claude(-[A-Za-z0-9_-]+)?$/.test(args[0])) throw new Refused('pool-token takes the id of a Claude account of the pool');
    return [['pool', 'token-set', args[0]], false];
  }
  if (verb === 'apns-key') {
    if (args.length !== 2 || !args.every((arg) => /^[A-Z0-9]{10}$/.test(arg))) throw new Refused('apns-key takes the Key ID and the Team ID, 10 letters or digits each');
    return [['notify', '--apns-key', args[0], args[1]], true];
  }
  if (verb === 'env-set') {
    if (args.length !== 3) throw new Refused('env-set takes path file key');
    const [where, file, key] = args;
    const seen = known(await snapshotOf(KNOWN_DOMAINS));
    const allowed = new Set([...seen.path, ...seen.root, ...(await projects()).map((project) => project.path)]);
    if (!allowed.has(where)) throw new Refused(`no such project or worktree: ${where}`);
    if (!WORD.test(file) || !file) throw new Refused('file: one line');
    if (!ENV_KEY.test(key)) throw new Refused(`not a variable name: ${key}`);
    return [['dashboard', '--project-env-set', where, file, key], true];
  }
  throw new Refused(`unknown secret action: ${text(verb)}`);
}

// A value for a .env file of a task a worker runs (#1804): set there by the order env-set, the value on its stdin only;
// null for any other secret, or a task that runs here.
async function remoteSecret(command: string[], value: string): Promise<{ code: number; out: string } | null> {
  if (command[1] !== '--project-env-set') return null;
  const answer = await remotePrim('env-set', command.slice(2), { OMAC_ACTION_ID: newActionId() }, 120, value + '\n');
  if (!answer) return null;
  return answer.outcome === 'done' ? { code: 0, out: String(answer.result.said ?? '') } : { code: 1, out: answer.error };
}

export async function secret(data: unknown) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Refused('not an object');
  const request = data as Record<string, any>;
  const [command, required] = await secretCommand(request.verb ?? '', request.args ?? []);
  const value = request.secret;
  if (typeof value !== 'string' || value.length > SECRET_MAX || /[\r\n\0]/.test(value)) throw new Refused('the secret: one line');
  if (required && !value) throw new Refused('the secret is empty');
  let { code, out } = (await remoteSecret(command, value)) ?? (await omac(command, { timeout: 120, stdin: value ? value + '\n' : '' }));
  if (value && out.includes(value)) out = out.replaceAll(value, '•••');
  delete request.secret;
  return { ok: code === 0, output: out };
}
