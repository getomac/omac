// omac — OMAC Core's view of the machine: the TSV tables `omac watch` writes
// (packages/code/lib/state.sh), the language, the devices' tokens and the omac command the
// server runs. Everything else of the server builds on this file.

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './db.ts';
import { memoByStamp } from './memo.ts';
import { projectColors, projectColorsStamp, projectIcons } from './projectColors.ts';
import { projectPins } from './projectPins.ts';
import { projectWorkspaces } from './projectSettings.ts';
import { listWorkspaces } from './workspaces.ts';
import { CANONICAL, cleanRows, isPutDomain, parseTable, revisionOf, tableRows } from './store.ts';
import { writeAtomic } from './writeAtomic.ts';
import { killGroup, runBounded } from './process.ts';

export type Row = Record<string, string>;
export type Answer = { code: number; out: string; stdout?: string; stderr?: string };

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`omac serve: ${name} is not set`);
    process.exit(1);
  }
  return value;
}

process.env.OMAC_ORIGIN = 'cockpit';
export const OMAC = required('OMAC_SERVE_BIN');
export const STATE = required('OMAC_SERVE_STATE');
export const TOKEN_FILE = required('OMAC_SERVE_TOKEN_FILE');
// A worktree's preview (`omac serve --dev`) beside the running server: it shows
// the state, never resumes, stores or syncs anything of its own (#593).
export const PREVIEW = process.env.OMAC_SERVE_DEV === '1';
// What a preview's environment holds for its own server only: an omac command
// launched from it (`omac update`, `omac serve --start`) must start the real
// server in its normal mode (#1364).
export const PREVIEW_ONLY_ENV = ['OMAC_SERVE_DEV', 'OMAC_SERVE_STATE', 'OMAC_SERVE_BIN', 'OMAC_SERVE_PORT_TRIES'];
export function omacEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  if (process.env.OMAC_SERVE_DEV === '1') for (const name of PREVIEW_ONLY_ENV) delete env[name];
  return env;
}
export const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
export const WEB = path.join(REPO, 'packages', 'cockpit', 'serve', 'web');
// OMAC_SERVE_WEB_BUILD: another build, for a test that must not write into the checkout's web/dist.
export const WEB_BUILD = process.env.OMAC_SERVE_WEB_BUILD || path.join(REPO, 'web', 'dist');
export const BOARD_KEYS = path.join(REPO, 'keys', 'board.keys');
export const I18N = path.join(REPO, 'i18n');
export const CONFIG = path.join(process.env.OMAC_HOME || path.dirname(path.dirname(OMAC)), 'config.sh');
export const TABLES = ['tasks', 'backlog', 'reviews', 'queue', 'loop', 'usage-warnings', 'github'];
export const BOOT = randomUUID().replaceAll('-', '').slice(0, 12);
export const BOOTED_AT = Date.now() / 1000;
const DEVICES_FILE = path.join(STATE, 'serve.devices');
const USED_FILE = path.join(STATE, 'serve.used');
const USED_EVERY_SECONDS = 60;

export class Refused extends Error {}
export class Busy extends Error {}

export const statePath = (name: string) => path.join(STATE, name);

let database: DatabaseSync | null = null;
export const db = () => (database ??= openDatabase(statePath('omac.db'), { migrating: !PREVIEW }));
export const now = () => Date.now() / 1000;

// The last MAX_BYTES of FILE at most, read from there: a big log never goes whole into memory. '' when it is not there.
export function readTail(file: string, maxBytes: number): string {
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return '';
  }
  try {
    const length = Math.min(fs.fstatSync(fd).size, maxBytes);
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(fd, buffer, 0, length, fs.fstatSync(fd).size - length);
    return buffer.subarray(0, read).toString('utf-8');
  } finally {
    fs.closeSync(fd);
  }
}

export function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
}

function readJson(file: string): any {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}


export { writeAtomic };

export function sleep(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

export { killGroup };

// What omac printed, its stderr too; only its stdout on success when what it
// prints is data (a number). Seconds, as `timeout`. stdout and stderr apart too,
// for a caller that reads its answer on stdout alone (packages/base/core/prim.ts).
// A timeout stops the whole process group (runBounded, packages/base/core/process.ts).
export async function omac(args: string[], { timeout = 300, stdin, data = false, env, cwd }: { timeout?: number; stdin?: string; data?: boolean; env?: Record<string, string>; cwd?: string } = {}): Promise<Answer> {
  const ended = await runBounded(OMAC, args, { seconds: timeout, stdin, env: omacEnv(env), cwd });
  if (ended.timedOut) return { code: 124, out: 'omac did not answer in time' };
  if (ended.error) return { code: 127, out: `Could not launch omac: ${ended.error}` };
  const { code, stdout, stderr } = ended;
  return data && code === 0 ? { code: 0, out: stdout.trim(), stdout, stderr } : { code, out: (stdout + stderr).trim(), stdout, stderr };
}

// Each AI subscription's limits and tokens, as `omac usage` reads them.
export async function usage(...args: string[]) {
  const { code, out } = await omac(['usage', ...args], { timeout: 90, data: true });
  try {
    return code === 0 ? JSON.parse(out) : { agents: [], collector: false, audit: [], error: out };
  } catch {
    return { agents: [], collector: false, audit: [], error: 'omac usage printed no JSON' };
  }
}

// ── Tables ──────────────────────────────────────────────────────────────────

// A table of the state: a domain of omac.db (packages/base/core/store.ts), else the TSV file the bash writes (projects, github…).
export function readTable(name: string): Row[] {
  if (isPutDomain(name)) return cleanRows(tableRows(db(), name));
  const text = readText(statePath(name + '.tsv'));
  return text === null ? [] : parseTable(text);
}

export function beatAge(): number | null {
  try {
    return Math.max(0, Math.trunc(now() - fs.statSync(statePath('watch.beat')).mtimeMs / 1000));
  } catch {
    return null;
  }
}

export function stampOf(file: string): string {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return `${stat.mtimeNs}:${stat.size}`;
  } catch {
    return '-';
  }
}

// ── The language ────────────────────────────────────────────────────────────

// The language OMAC speaks, as `omac lang` resolves OMAC_LANG, asked again
// when config.sh changed: Settings › General applies without a restart.
const LANG = { stamp: null as string | null, lang: 'en' };
let langInflight: Promise<void> | null = null;

async function refreshLang(stamp: string) {
  const { code, out } = await omac(['lang'], { timeout: 30, data: true });
  LANG.stamp = stamp;
  LANG.lang = code === 0 && /^[a-z]{2}$/.test(out) ? out : 'en';
}

export async function lang(): Promise<string> {
  const stamp = stampOf(CONFIG);
  while (LANG.stamp !== stamp) {
    langInflight ??= refreshLang(stamp).finally(() => {
      langInflight = null;
    });
    await langInflight;
  }
  return LANG.lang;
}

export function languages(): string[] {
  try {
    return fs.readdirSync(I18N).filter((name) => /^[a-z]{2}\.tsv$/.test(name)).map((name) => name.slice(0, -4)).sort();
  } catch {
    return ['en'];
  }
}

// i18n/<lang>.tsv (KEY<TAB>TEXT, \n a new line) over en.tsv, the reference.
const CATALOGS = new Map<string, { stamp: string; text: Record<string, string> }>();

function readCatalog(name: string): Record<string, string> {
  const file = path.join(I18N, name + '.tsv');
  let stamp: string;
  try {
    const stat = fs.statSync(file, { bigint: true });
    stamp = `${stat.mtimeNs}:${stat.size}`;
  } catch {
    return {};
  }
  const cached = CATALOGS.get(name);
  if (cached && cached.stamp === stamp) return cached.text;
  const text: Record<string, string> = {};
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    if (!line || line.startsWith('#') || !line.includes('\t')) continue;
    const at = line.indexOf('\t');
    text[line.slice(0, at)] = line.slice(at + 1).replaceAll('\\n', '\n');
  }
  CATALOGS.set(name, { stamp, text });
  return text;
}

// The words of the catalog last read (the cockpit asks for it at each page), for what must be said without waiting.
let lastText: Record<string, string> | null = null;
export const wordsNow = (): Record<string, string> => lastText ?? readCatalog('en');

export async function catalog(name?: string) {
  name = name || (await lang());
  const text = { ...readCatalog('en') };
  if (name !== 'en') Object.assign(text, readCatalog(name));
  lastText = text;
  return { lang: name, languages: languages(), text };
}

const replyLines = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));

const quickRepliesStamp = () => `${stampOf(statePath('quick-replies'))}|${stampOf(CONFIG)}`;

const quickReplies = memoByStamp(quickRepliesStamp, async (): Promise<string[]> => {
  const file = replyLines(readText(statePath('quick-replies')) ?? '');
  if (file.length) return file.slice(0, 9);
  const { code, out } = await omac(['config', 'get', 'OMAC_QUICK_REPLIES'], { timeout: 30, data: true });
  return code === 0 ? replyLines(out).slice(0, 9) : [];
});

// The user's first name (OMAC_USER_NAME, Settings › General), read again when config.sh changes: the To-do greets by it.
const userNameStamp = () => stampOf(CONFIG);
const userName = memoByStamp(userNameStamp, async (): Promise<string> => {
  const { code, out } = await omac(['config', 'get', 'OMAC_USER_NAME'], { timeout: 30, data: true });
  return code === 0 ? out.trim().slice(0, 60) : '';
});

// ── The snapshot ────────────────────────────────────────────────────────────

// The pieces of the state, each with what tells that it changed and how to
// read it: the snapshot is all of them, an event of the stream only those that
// changed (packages/base/core/bus.ts).
export type Domain = { stamp: () => string | Promise<string>; read: () => unknown };

const fileDomain = (name: string, read: () => unknown): Domain => ({ stamp: () => stampOf(statePath(name)), read });

const look = () => Object.fromEntries((db().prepare('SELECT name, value FROM look ORDER BY name').all() as { name: string; value: string }[]).map((row) => [row.name, row.value]));

// The last QA verdict of each worktree (qa_verdicts, #795): what the QA agent found, its route and, when
// OMAC_QA_DRY_RUN is set, that nothing was acted on. An ignore stores no verdict, only its reason.
const lastQaId = () => String((db().prepare('SELECT MAX(id) AS id FROM qa_verdicts').get() as { id: number | null }).id ?? 0);
const QA_DRY_RUN = { stamp: '', on: false };
async function qaDryRun() {
  const stamp = stampOf(CONFIG);
  if (QA_DRY_RUN.stamp !== stamp) {
    const { code, out } = await omac(['config', 'get', 'OMAC_QA_DRY_RUN'], { timeout: 30, data: true });
    Object.assign(QA_DRY_RUN, { stamp, on: code === 0 && out.trim() !== '' });
  }
  return QA_DRY_RUN.on;
}
async function qaVerdicts() {
  const dryRun = await qaDryRun();
  const rows = db().prepare(`SELECT v.* FROM qa_verdicts v JOIN (SELECT MAX(id) AS id FROM qa_verdicts GROUP BY path) last ON last.id = v.id ORDER BY v.id`)
    .all() as { path: string; root: string; number: number; head: string; verdict: string; route: string; reason: string; ts: number }[];
  return rows.map((row) => {
    let verdict: Record<string, any> = {};
    try {
      verdict = JSON.parse(row.verdict);
    } catch {}
    return {
      path: row.path, root: row.root, number: String(row.number), route: row.route, reason: row.reason, ts: row.ts, commit: row.head,
      verdict: verdict.verdict ?? '', confidence: verdict.confidence ?? '', criteria: verdict.criteria ?? [], proofs: verdict.proofs ?? [],
      question: verdict.question ?? '', summary: verdict.summary ?? '', needs_account: verdict.needs_account ?? [], dry_run: dryRun,
    };
  });
}

// The QA runs going on (qa_pid_file, packages/code/lib/qa.sh): a task whose qa-<slug>.pid names a living process, since its start.
const qaPidOf = (taskPath: string) => statePath(`qa-${taskPath.replace(/[^A-Za-z0-9]/g, '_')}.pid`);
function alive(file: string): boolean {
  const pid = Number((readText(file) ?? '').trim());
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
function qaRunning() {
  const running: { path: string; since: number }[] = [];
  for (const task of readTable('tasks')) {
    const file = qaPidOf(task.path);
    if (!task.path || !alive(file)) continue;
    try {
      running.push({ path: task.path, since: Math.floor(fs.statSync(file).mtimeMs / 1000) });
    } catch {}
  }
  return running;
}
const qaRunningStamp = () => {
  let names: string[] = [];
  try {
    names = fs.readdirSync(STATE).filter((name) => /^qa-.+\.pid$/.test(name));
  } catch {}
  return names.sort().map((name) => `${name}:${stampOf(statePath(name))}:${alive(statePath(name))}`).join('|');
};

// The acceptance contract of each task (#810, qa_contracts): its criteria, its state and the QA's last answer.
const contractsStamp = () => {
  const row = db().prepare('SELECT COUNT(*) AS n, MAX(ts) AS ts, TOTAL(LENGTH(contract) + LENGTH(answer)) AS size FROM qa_contracts').get() as { n: number; ts: number | null; size: number };
  return `${row.n}|${row.ts ?? 0}|${row.size}`;
};
function qaContracts() {
  const rows = db().prepare('SELECT path, state, amends, ts, contract, answer FROM qa_contracts ORDER BY path')
    .all() as { path: string; state: string; amends: number; ts: number; contract: string; answer: string }[];
  const parsed = (text: string, fallback: any) => {
    try {
      return JSON.parse(text);
    } catch {
      return fallback;
    }
  };
  return rows.map((row) => {
    const answer = row.answer ? parsed(row.answer, null) : null;
    return {
      path: row.path, state: row.state, amends: row.amends, ts: row.ts,
      criteria: (parsed(row.contract, []) as any[]).map((one) => ({ id: String(one.id), criterion: String(one.criterion), how: String(one.how), passes: one.passes === true })),
      answer: answer && { outcome: String(answer.outcome ?? ''), summary: String(answer.summary ?? ''), at: Number(answer.at ?? 0),
        wrong: (answer.wrong ?? []).map((one: any) => ({ id: String(one.id), problem: String(one.problem) })), added: (answer.added ?? []).map(String) },
    };
  });
}

const workspacesNow = () => ({ list: listWorkspaces(db()), projects: projectWorkspaces(db()) });

// A CANONICAL table changed when its revision moved (omac.db); the others are files.
const tableDomain = (name: string): Domain => (CANONICAL.includes(name)
  ? { stamp: () => String(revisionOf(db(), name)), read: () => readTable(name) }
  : fileDomain(name + '.tsv', () => readTable(name)));

const colouredProjects = () => [...new Map(readTable('projects').filter((row) => row.project && row.root && row.kind !== 'repo').map((row) => [row.project, { label: row.project, root: row.root }])).values()];
const coloursStamp = () => `${stampOf(statePath('projects.tsv'))}|${projectColorsStamp(db())}`;

export const DOMAINS: Record<string, Domain> = {
  ...Object.fromEntries(TABLES.map((name) => [name, tableDomain(name)])),
  update: fileDomain('update.json', () => readJson(statePath('update.json'))),
  projects: tableDomain('projects'),
  // Each project's colour slot and its icon, given once (packages/base/core/projectColors.ts).
  projectColors: { stamp: coloursStamp, read: () => projectColors(db(), colouredProjects()) },
  projectIcons: { stamp: coloursStamp, read: () => projectIcons(db(), colouredProjects()) },
  // The roots pinned in the rail, per workspace (packages/base/core/projectPins.ts, #1934).
  projectPins: { stamp: () => JSON.stringify(projectPins(db())), read: () => projectPins(db()) },
  // The workspaces and the workspace of each project's root (#1679): what the cockpit filters its views with.
  workspaces: { stamp: () => JSON.stringify(workspacesNow()), read: workspacesNow },
  quickReplies: { stamp: quickRepliesStamp, read: quickReplies },
  lang: { stamp: lang, read: lang },
  userName: { stamp: userNameStamp, read: userName },
  look: { stamp: () => JSON.stringify(look()), read: look },
  qa: { stamp: () => `${lastQaId()}|${stampOf(CONFIG)}`, read: qaVerdicts },
  qaRunning: { stamp: qaRunningStamp, read: qaRunning },
  qaContracts: { stamp: contractsStamp, read: qaContracts },
};

// A domain another brick brings (the inbox, the events, the batches, the proposals put off): registered at its start,
// read and stamped as the core's own.
export function registerDomain(name: string, domain: Domain) {
  DOMAINS[name] = domain;
}

export async function snapshot(): Promise<Record<string, any>> {
  const state: Record<string, any> = {};
  for (const [name, domain] of Object.entries(DOMAINS)) state[name] = await domain.read();
  state.beat = beatAge();
  state.boot = BOOT;
  return state;
}

// The domains NAMES only, for what needs a part of the state (known(), a card's title): reading the whole state to
// check one path is what made an action wait (F33).
export async function snapshotOf(names: string[]): Promise<Record<string, any>> {
  const state: Record<string, any> = {};
  for (const name of names) state[name] = await DOMAINS[name].read();
  return state;
}

// What known() (packages/base/core/actions.ts) reads: the tables with a root, the projects and the agents to update.
export const KNOWN_DOMAINS = [...TABLES, 'projects', 'update'];

// What `omac dashboard --inbox` / `--issues` / `--select CARD` asks of the
// open cockpit (packages/cockpit/lib/dashboard.sh): its stamp, the view and the card.
export function askedView(): { stamp: string | null; view: { view: string; card: string } } {
  const file = statePath('cockpit.view');
  try {
    const stamp = String(fs.statSync(file, { bigint: true }).mtimeNs);
    const [view = '', card = ''] = fs.readFileSync(file, 'utf-8').split('\n');
    return { stamp, view: { view: view.trim(), card: card.trim() } };
  } catch {
    return { stamp: null, view: { view: '', card: '' } };
  }
}

// ── Devices ─────────────────────────────────────────────────────────────────

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// The devices' tokens, hashed, read again when `omac serve --pair`, `--revoke`
// or `--new-token` changed serve.devices: a revoked link stops working at its
// next request, without a restart. Without serve.devices (an omac from before
// devices, as a worktree's preview runs), the token file is the device default.
class Devices {
  private stamp = '';
  private names = new Map<string, string>();
  private workers = new Set<string>();
  private used = new Map<string, number>();

  private reload() {
    const stamp = [DEVICES_FILE, TOKEN_FILE].map((file) => {
      try {
        const stat = fs.statSync(file, { bigint: true });
        return `${stat.ino}:${stat.mtimeNs}:${stat.size}`;
      } catch {
        return '-';
      }
    }).join('|');
    if (stamp === this.stamp) return;
    this.stamp = stamp;
    const names = new Map<string, string>();
    const workers = new Set<string>();
    const text = readText(DEVICES_FILE);
    if (text !== null) {
      for (const line of text.split('\n')) {
        const fields = line.split('\t');
        if (fields.length >= 2 && fields[1]) names.set(fields[1], fields[0]);
        if (fields.length >= 2 && fields[1] && fields[3] === 'worker') workers.add(fields[1]);
      }
    } else if (!fs.existsSync(DEVICES_FILE)) {
      const token = (readText(TOKEN_FILE) ?? '').trim();
      if (token) names.set(sha256(token), 'default');
    }
    this.names = names;
    this.workers = workers;
  }

  // A worker's token (omac worker pair, a fourth column of serve.devices) opens /api/worker/* and nothing else, a device's
  // token everything but /api/worker/* (#1155).
  isWorker(device: string): boolean {
    this.reload();
    return this.workers.has(device);
  }

  // The names of the paired workers (#1846), null without serve.devices: no list to say a worker is gone.
  workerNames(): Set<string> | null {
    this.reload();
    if (!fs.existsSync(DEVICES_FILE)) return null;
    return new Set([...this.workers].map((hash) => this.names.get(hash) ?? '').filter(Boolean));
  }

  // The hash of the device this token is, null for none.
  find(token: string): string | null {
    if (!token) return null;
    const digest = Buffer.from(sha256(token));
    this.reload();
    let found: string | null = null;
    for (const known of this.names.keys()) {
      const candidate = Buffer.from(known);
      if (candidate.length === digest.length && timingSafeEqual(candidate, digest)) found = known;
    }
    if (found) this.noteUse(found);
    return found;
  }

  // Every device paired: its token's hash and its name.
  all(): [string, string][] {
    this.reload();
    return [...this.names];
  }

  name(device: string): string {
    return this.names.get(device) ?? '';
  }

  // serve.used, at most once a minute a device: what `omac serve --devices`
  // gives as its last use. Read first, a dev preview's server writes it too.
  private noteUse(device: string) {
    const at = now();
    if (at - (this.used.get(device) ?? 0) < USED_EVERY_SECONDS) return;
    this.used.set(device, at);
    const used = new Map<string, string>();
    for (const line of (readText(USED_FILE) ?? '').split('\n')) {
      if (!line) continue;
      const tab = line.indexOf('\t');
      used.set(tab < 0 ? line : line.slice(0, tab), tab < 0 ? '' : line.slice(tab + 1));
    }
    const date = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    used.set(device, `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`);
    try {
      const lines = [...used].filter(([known]) => this.names.has(known)).map(([known, when]) => `${known}\t${when}\n`);
      writeAtomic(USED_FILE, lines.join(''), { mode: 0o600 });
    } catch {}
  }
}

export const DEVICES = new Devices();
