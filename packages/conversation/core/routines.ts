// omac — the routines (#1086): an agent launched on a cron cadence, without issue or PR, whose result lands in the inbox
// (core/inbox.ts, author = the routine). Kept in omac.db (routines, routine_runs), written here only. The decisions are
// pure functions of the rows and of a clock given as a parameter: which routines are due (never one that is paused or
// still running), the next due time, the message left at the end of a run, an error included. core/routineRunner.ts
// runs them on a beat; `omac routine run` (packages/conversation/lib/routine.sh) is the agent itself.
//
// In a project folder that has no repo at its root (#1524), each routine of the project is a file, routines/<name>.md, its
// source: its header says cron, agent, model, active (and prompt_file), its body the prompt; the file's name is the
// routine's. The beat rereads a file that changed (syncRoutineFiles), a routine whose file is gone is paused, never deleted
// (its runs stay); every write here writes the file too. A project whose root is a repo keeps its routines in omac.db alone.
//
// A routine may name a script (#1721), set by the user alone (the cockpit, its file's `script:`; the MCP tool keeps it): one
// command line `omac routine run` runs before its agent, the agent given its output only; a chain has none.
// Its script may be given secrets of the vault (#1878), each as an environment variable: set by setRoutineSecrets alone (the
// cockpit's /api/routines/secrets), never by saveRoutine nor a routine's file, and kept with the script they were given to:
// a script changed since gets none (`secrets` refuses) until the user gives them again.
//
// A routine may name a handler (#1501), registered by the product with registerRoutineHandler: its brief is added to the
// routine's prompt, its finish takes the run's result instead of the inbox, its after names the routines run next, its
// timeoutSeconds bounds the run. The commands below import the conversation's own handlers (rhythm.ts, #1541; triage.ts, #1502) and the
// modules of OMAC_ROUTINE_HANDLERS (apart by spaces) first.
//
//   node packages/conversation/core/routines.ts STATE_DIR get ID                  the routine as JSON, its handler's timeoutSeconds and mcpRole included
//   node packages/conversation/core/routines.ts STATE_DIR brief ID                what its handler adds to its prompt (nothing without one)
//   node packages/conversation/core/routines.ts STATE_DIR hold RUN_ID REASON      the budget holds the run: it is retried on the next beat
//   node packages/conversation/core/routines.ts STATE_DIR finish RUN_ID JSON_FILE the run ended: {ok, text, reason, durationMs, inputTokens, outputTokens, costUsd}
//   node packages/conversation/core/routines.ts STATE_DIR secrets ID SCRIPT      the secrets of its script, ENV=value each ended by NUL, then
//                                                                                 an empty item; refuses when SCRIPT is not the one they were given to

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { Cron } from 'croner';
import { parse, stringify } from 'yaml';
import { openDatabase } from '@omac/base/db.ts';
import { folderWritten, useFolderCommits } from '@omac/base/folderGit.ts';
import { isProjectFolder } from '@omac/base/projectFile.ts';
import { linkProposals } from './agentProposals.ts';
import { getCredential, secretValues, type Vault } from './credentials.ts';
import { postMessage } from './inbox.ts';
import { itemsBrief, itemsById, takeItems, type BufferedItem } from './sources.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export class Invalid extends Error {}

const PROMPT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const PROMPTS_DIR = fileURLToPath(new URL('../prompts/routines/', import.meta.url));

// The prompt files a routine may take (packages/conversation/prompts/routines/), by name.
export function routinePromptFiles(): string[] {
  try {
    return fs.readdirSync(PROMPTS_DIR).filter((name) => name.endsWith('.md')).sort();
  } catch {
    return [];
  }
}

// The text of each prompt file of FILES as a run reads it (routine_task, packages/conversation/lib/routine.sh): the
// user's own in prompts.local/routines first, an empty one passed over.
export function routinePromptTexts(files: string[], home = process.env.OMAC_HOME || path.resolve(PROMPTS_DIR, '../../../..')): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const file of new Set(files.filter((name) => PROMPT_FILE.test(name)))) {
    const text = readOr(path.join(home, 'prompts.local', 'routines', file)) || readOr(path.join(PROMPTS_DIR, file));
    if (text) texts[file] = text;
  }
  return texts;
}

// A chain's source (#1582): a source card or a webhook of its project by name (gmail, calendar, asana, slack, webhook:NAME),
// with the filters it declares for a project whose product names none (the product's own win).
export type ChainSource = { name: string; query?: string; channels?: string[]; projects?: string[]; calendars?: string[] };

// The state of each card of a chain on a pass (#1582): its sources (what each read, its error), its agent (the items it
// received, what it answered and cost), its output (what it did with the answer). A pass without new items stops at the sources.
export type CardState = { ok: boolean; error: string };
export type ChainPass = {
  at: number;
  runId: number | null;
  sources: (CardState & { name: string; count: number; waiting: number })[];
  agent: (CardState & { items: { id: number; source: string; subject: string; from: string }[]; ran: boolean; model: string; answer: string; inputTokens: number | null; outputTokens: number | null; costUsd: number | null });
  output: (CardState & { handler: string; ran: boolean; count: number; messageId: number | null });
};

export type RoutineInput = { id?: number; name?: string; root?: string; promptFile?: string; prompt?: string; agent?: string; model?: string; cron?: string; active?: boolean; handler?: string; chain?: boolean; sources?: ChainSource[]; tools?: boolean; script?: string };

export type Routine = {
  id: number;
  name: string;
  root: string;
  promptFile: string;
  prompt: string;
  agent: string;
  model: string;
  cron: string;
  active: boolean;
  nextAt: number | null;
  createdAt: number;
  file: string;
  handler: string;
  chain: boolean;
  sources: ChainSource[];
  tools: boolean;
  script: string;
  lastPass: ChainPass | null;
  secrets: SecretBinding[];
  // Its script changed since the user gave it its secrets: it gets none until the user gives them again.
  secretsStale: boolean;
};

export type SecretBinding = { credential: number; env: string };

export type Run = {
  id: number;
  routineId: number;
  trigger: string;
  startedAt: number;
  endedAt: number | null;
  status: 'running' | 'ok' | 'error' | 'waiting';
  reason: string;
  durationMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  messageId: number | null;
  items: number[];
  said: Said[];
};

// What a run did, for a handler that leaves no message (#2062): sentences the cockpit translates and joins, in Settings ›
// Routines. A parameter named date is a day (YYYY-MM-DD).
export type Said = { key: string; params: Record<string, string> };

export type RunResult = { ok: boolean; script?: boolean; text?: string; reason?: string; durationMs?: number; inputTokens?: number; outputTokens?: number; costUsd?: number };

export const AGENTS = ['claude'];
export const HELD_CODE = 75;
export const ROUTINE_TIMEOUT_SECONDS = 1800;
// The outputs a chain may hand its agent's answer to: the inbox (''), the triage (decisions and To do), proposals.
export const CHAIN_OUTPUTS = ['', 'triage', 'proposals'];
const SOURCE_NAME = /^(gmail|calendar|asana|slack|webhook:[a-z0-9][a-z0-9_-]{0,39})$/;
const HISTORY = 20;

// What a product does with the runs of the routines naming it: the brief added to their prompt, the result taken instead of
// the inbox (the message it posted, or null, and what it says of the run when it posted none), the routines to run next, whether a scheduled run has anything to do (wanted:
// false moves it to its next time without a run; by hand or after another, it runs), the longest a run may last, the omac MCP role its
// agent is given (`omac mcp --role`): granted by the product alone, never by a routine's row or file (one without a handler
// gets ROUTINE_MCP_ROLE).
export type RoutineHandler = {
  brief?(db: DatabaseSync, routine: Routine, now: number): string;
  finish(db: DatabaseSync, routine: Routine, result: RunResult, now: number, stateDir?: string): number | null | { messageId: number | null; said: Said[] };
  after?(db: DatabaseSync, routine: Routine): number[];
  wanted?(db: DatabaseSync, routine: Routine, now: number): boolean;
  // What a chain's pass refreshes beside its sources, with the vault's credentials (#1885: the triage's context), on every
  // pass, new items or not; its failure stops nothing.
  refresh?(db: DatabaseSync, routine: Routine, vault: Vault & { by?: number }, now: number): Promise<void>;
  timeoutSeconds?: number;
  mcpRole?: string;
};

const HANDLERS = new Map<string, RoutineHandler>();

export function registerRoutineHandler(name: string, handler: RoutineHandler): void {
  HANDLERS.set(name, handler);
}

// The handler a routine names; Invalid when it names one no module registered.
export function routineHandler(routine: Pick<Routine, 'handler'>): RoutineHandler | null {
  if (!routine.handler) return null;
  const handler = HANDLERS.get(routine.handler);
  if (!handler) throw new Invalid(`no routine handler ${routine.handler}`);
  return handler;
}

export function routineTimeout(routine: Pick<Routine, 'handler'>): number {
  try {
    return routineHandler(routine)?.timeoutSeconds ?? ROUTINE_TIMEOUT_SECONDS;
  } catch {
    return ROUTINE_TIMEOUT_SECONDS;
  }
}

// The omac MCP role of a routine without a handler that is not a chain (#1933): it proposes cards to its project and reads
// the proposals already made (mcp.ts).
export const ROUTINE_MCP_ROLE = 'routine';

// What `omac routine run` needs beyond the row: the time it may last and its MCP role: its handler's ('' when it has none
// or is not loaded), none for a chain (its agent has no tool), else ROUTINE_MCP_ROLE.
export function routineLaunch(routine: Routine): Routine & { timeoutSeconds: number; mcpRole: string } {
  let handler: RoutineHandler | null = null;
  try {
    handler = routineHandler(routine);
  } catch {}
  const mcpRole = routine.handler ? (handler?.mcpRole ?? '') : routine.chain ? '' : ROUTINE_MCP_ROLE;
  return { ...routine, timeoutSeconds: handler?.timeoutSeconds ?? ROUTINE_TIMEOUT_SECONDS, mcpRole };
}

// What a routine's prompt gets after its task: a chain's items handed on its running run (#1582), then its handler's brief.
export function routineBrief(db: DatabaseSync, routine: Routine, now: number): string {
  const handler = routineHandler(routine)?.brief?.(db, routine, now) ?? '';
  if (!routine.chain) return handler;
  return [itemsBrief(handedItems(db, routine.id)), handler].filter(Boolean).join('\n\n');
}

// The items of the run of a chain still going on (none when it is not running).
export function handedItems(db: DatabaseSync, routineId: number): BufferedItem[] {
  const row = db.prepare("SELECT items FROM routine_runs WHERE routine_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1").get(routineId) as { items: string } | undefined;
  return itemsById(db, parsedOr<number[]>(row?.items, []));
}

// A chain's pass written on its routine: the state of its cards the page shows (a pass without new items included).
export function writePass(db: DatabaseSync, routineId: number, pass: ChainPass): void {
  db.prepare('UPDATE routines SET last_pass = ?, last_pass_at = ? WHERE id = ?').run(JSON.stringify(pass), pass.at, routineId);
  if (pass.runId !== null) db.prepare('UPDATE routine_runs SET trace = ? WHERE id = ?').run(JSON.stringify(pass), pass.runId);
}

// The routines a handler runs after this one (none without a handler, or when it is not loaded).
export function routinesAfter(db: DatabaseSync, routine: Routine): number[] {
  try {
    return routineHandler(routine)?.after?.(db, routine) ?? [];
  } catch {
    return [];
  }
}

// The modules of OMAC_ROUTINE_HANDLERS imported once: they register their handlers.
export async function loadRoutineHandlers(modules = process.env.OMAC_ROUTINE_HANDLERS ?? '') {
  for (const module of modules.split(/\s+/).filter(Boolean)) await import(pathToFileURL(path.resolve(module)).href);
}

export function nextAt(cron: string, from: number): number | null {
  try {
    const next = new Cron(cron, { paused: true }).nextRun(new Date(from * 1000));
    return next ? next.getTime() / 1000 : null;
  } catch {
    return null;
  }
}

// A chain's sources as given (names, or objects with a name and filters), checked: Invalid for an unknown name or a twice-named one.
export function validSources(given: unknown): ChainSource[] {
  if (given === undefined || given === null) return [];
  if (!Array.isArray(given)) throw new Invalid('sources: a list');
  const sources: ChainSource[] = [];
  for (const entry of given) {
    const fields = typeof entry === 'string' ? { name: entry } : entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null;
    const name = String(fields?.name ?? '').trim();
    if (!SOURCE_NAME.test(name)) throw new Invalid(`not a source: ${name || '(empty)'}: gmail, calendar, asana, slack or webhook:NAME`);
    if (sources.some((one) => one.name === name)) throw new Invalid(`the source ${name} is named twice`);
    const source: ChainSource = { name };
    if (typeof fields?.query === 'string' && fields.query.trim()) source.query = fields.query.trim();
    for (const key of ['channels', 'projects', 'calendars'] as const) {
      const list = fields?.[key];
      if (Array.isArray(list)) {
        const values = list.map((value) => String(value).trim()).filter(Boolean);
        if (values.length) source[key] = values;
      }
    }
    sources.push(source);
  }
  return sources;
}

export function validRoutine(input: RoutineInput): Required<Omit<RoutineInput, 'id'>> {
  const name = String(input.name ?? '').trim();
  const root = String(input.root ?? '').trim();
  const promptFile = String(input.promptFile ?? '').trim();
  const prompt = String(input.prompt ?? '').trim();
  const cron = String(input.cron ?? '').trim();
  const agent = String(input.agent ?? 'claude').trim() || 'claude';
  if (name === '') throw new Invalid('a routine needs a name');
  if (root === '') throw new Invalid('a routine needs a project');
  if (promptFile === '' && prompt === '') throw new Invalid('a routine needs a prompt');
  if (!PROMPT_FILE.test(promptFile) && promptFile !== '') throw new Invalid(`prompt file: a name under packages/conversation/prompts/routines/, got ${promptFile}`);
  if (!AGENTS.includes(agent)) throw new Invalid(`unknown agent: ${agent}`);
  if (nextAt(cron, 0) === null) throw new Invalid(`not a cron cadence: ${cron}`);
  const handler = String(input.handler ?? '').trim();
  if (!/^([a-z][a-z0-9_-]*)?$/.test(handler)) throw new Invalid(`not a handler name: ${handler}`);
  const chain = input.chain === true;
  if (chain && !CHAIN_OUTPUTS.includes(handler)) throw new Invalid(`a chain's output: the inbox, triage or proposals, not ${handler}`);
  const sources = chain ? validSources(input.sources) : [];
  const script = chain ? '' : String(input.script ?? '').trim();
  if (/[\r\n]/.test(script)) throw new Invalid('script: one command line');
  return { name, root, promptFile, prompt, agent, model: String(input.model ?? '').trim(), cron, active: input.active !== false, handler, chain, sources, tools: chain && input.tools === true, script };
}

type RoutineRow = { id: number; name: string; root: string; prompt_file: string; prompt: string; agent: string; model: string; cron: string; active: number; next_at: number | null; created_at: number; file: string; handler: string; chain: number; sources: string; tools: number; script: string; last_pass: string | null; secrets: string; secrets_script: string };
type RunRow = { id: number; routine_id: number; trigger: string; started_at: number; ended_at: number | null; status: string; reason: string; duration_ms: number | null; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null; message_id: number | null; items: string; trace: string | null; said: string };

const parsedOr = <T>(text: string | null | undefined, fallback: T): T => {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

const toRoutine = (row: RoutineRow): Routine => ({
  id: row.id, name: row.name, root: row.root, promptFile: row.prompt_file, prompt: row.prompt, agent: row.agent, model: row.model, cron: row.cron, active: row.active === 1, nextAt: row.next_at,
  createdAt: row.created_at, file: row.file, handler: row.handler, chain: row.chain === 1, sources: parsedOr<ChainSource[]>(row.sources, []), tools: row.tools === 1, script: row.script ?? '', lastPass: parsedOr<ChainPass | null>(row.last_pass, null),
  ...secretsOf(row),
});

function secretsOf(row: RoutineRow): Pick<Routine, 'secrets' | 'secretsStale'> {
  const secrets = parsedOr<SecretBinding[]>(row.secrets, []);
  return { secrets, secretsStale: secrets.length > 0 && (row.secrets_script ?? '') !== (row.script ?? '') };
}
const toRun = (row: RunRow): Run => ({ id: row.id, routineId: row.routine_id, trigger: row.trigger, startedAt: row.started_at, endedAt: row.ended_at, status: row.status as Run['status'], reason: row.reason, durationMs: row.duration_ms, inputTokens: row.input_tokens, outputTokens: row.output_tokens, costUsd: row.cost_usd, messageId: row.message_id, items: parsedOr<number[]>(row.items, []), said: parsedOr<Said[]>(row.said, []) });

export function getRun(db: DatabaseSync, runId: number): (Run & { trace: ChainPass | null }) | null {
  const row = db.prepare('SELECT * FROM routine_runs WHERE id = ?').get(runId) as RunRow | undefined;
  return row ? { ...toRun(row), trace: parsedOr<ChainPass | null>(row.trace, null) } : null;
}

export function getRoutine(db: DatabaseSync, id: number): Routine | null {
  const row = db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as RoutineRow | undefined;
  return row ? toRoutine(row) : null;
}

export function listRoutines(db: DatabaseSync): (Routine & { runs: Run[] })[] {
  const rows = db.prepare('SELECT * FROM routines ORDER BY name, id').all() as RoutineRow[];
  const history = db.prepare(`SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY started_at DESC, id DESC LIMIT ${HISTORY}`);
  return rows.map((row) => ({ ...toRoutine(row), runs: (history.all(row.id) as RunRow[]).map(toRun) }));
}

export function saveRoutine(db: DatabaseSync, input: RoutineInput, now: number): number {
  const before = input.id === undefined ? null : getRoutine(db, input.id);
  const routine = validRoutine({ ...input, handler: input.handler ?? before?.handler, chain: input.chain ?? before?.chain, sources: input.sources ?? before?.sources, tools: input.tools ?? before?.tools, script: input.script ?? before?.script });
  if (before && before.root !== routine.root) syncRoutineFiles(db, before.root, now);
  syncRoutineFiles(db, routine.root, now);
  if (isProjectFolder(routine.root)) {
    const file = routineFileName(routine.name);
    const others = (db.prepare('SELECT id, name, file FROM routines WHERE root = ? AND id != ?').all(routine.root, input.id ?? -1) as { id: number; name: string; file: string }[]);
    if (others.some((other) => (other.file || routineFileName(other.name)) === file)) throw new Invalid(`the project already has a routine ${file}`);
  }
  const next = routine.active ? nextAt(routine.cron, now) : null;
  const values = [routine.name, routine.root, routine.promptFile, routine.prompt, routine.agent, routine.model, routine.cron, routine.active ? 1 : 0, next, routine.handler, routine.chain ? 1 : 0, JSON.stringify(routine.sources), routine.tools ? 1 : 0, routine.script] as const;
  let id: number;
  if (input.id === undefined) {
    id = Number(db.prepare('INSERT INTO routines (name, root, prompt_file, prompt, agent, model, cron, active, next_at, handler, chain, sources, tools, script, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...values, now).lastInsertRowid);
  } else {
    const done = db.prepare('UPDATE routines SET name = ?, root = ?, prompt_file = ?, prompt = ?, agent = ?, model = ?, cron = ?, active = ?, next_at = ?, handler = ?, chain = ?, sources = ?, tools = ?, script = ? WHERE id = ?').run(...values, input.id);
    if (Number(done.changes) === 0) throw new Invalid(`no routine ${input.id}`);
    id = input.id;
  }
  if (before?.file && (before.root !== routine.root || before.file !== routineFileName(routine.name))) dropRoutineFile(db, before.root, before.file);
  writeRoutineFile(db, id);
  return id;
}

export function setActive(db: DatabaseSync, id: number, active: boolean, now: number): void {
  const found = getRoutine(db, id);
  if (!found) throw new Invalid(`no routine ${id}`);
  syncRoutineFiles(db, found.root, now);
  const routine = getRoutine(db, id) ?? found;
  db.prepare('UPDATE routines SET active = ?, next_at = ? WHERE id = ?').run(active ? 1 : 0, active ? nextAt(routine.cron, now) : null, id);
  writeRoutineFile(db, id);
}

// ── Its script's secrets (#1878) ────────────────────────────────────────────

const RESERVED_ENV = /^(PATH|HOME|SHELL|USER|LOGNAME|PWD|IFS|ENV|BASH_ENV|TMPDIR|TERM|LANG|PS4|SHELLOPTS|BASHOPTS|LC_.*|LD_.*|DYLD_.*|OMAC_.*|BASH_FUNC_.*)$/;

// The user gives a routine's script its secrets: each a secret of the routine's project or a common one, under a variable
// of its own; kept with the script as it is now. A binding the routine already has is kept though its secret was deleted (it
// stays missing, the run fails until it is made again or taken off): its missing secrets are then made again one by one.
export function setRoutineSecrets(db: DatabaseSync, id: number, bindings: SecretBinding[]): void {
  const routine = getRoutine(db, id);
  if (!routine) throw new Invalid(`no routine ${id}`);
  if (bindings.length && !routine.script) throw new Invalid('secrets: only a routine with a script gets some');
  const names = new Set<string>();
  const kept = bindings.map(({ credential, env }) => {
    const name = String(env ?? '').trim();
    if (!/^[A-Z_][A-Z0-9_]{0,63}$/.test(name) || RESERVED_ENV.test(name)) throw new Invalid(`env: ${name || 'a name'} is not a variable a script may get (A-Z, 0-9, _; not PATH, HOME, OMAC_…)`);
    if (names.has(name)) throw new Invalid(`env: ${name} is given twice`);
    names.add(name);
    const found = getCredential(db, Number(credential));
    if (!found && routine.secrets.some((had) => had.credential === Number(credential) && had.env === name)) return { credential: Number(credential), env: name };
    if (found?.type !== 'secret') throw new Invalid(`no secret ${credential}`);
    if (found.root && found.root !== routine.root) throw new Invalid(`the secret ${found.name} belongs to another project`);
    return { credential: found.id, env: name };
  });
  db.prepare('UPDATE routines SET secrets = ?, secrets_script = ? WHERE id = ?').run(JSON.stringify(kept), kept.length ? routine.script : '', id);
}

// What `omac routine run` exports to the script SCRIPT of the routine ID, and to it alone; each secret checked again as its
// project's or a common one.
export function scriptSecrets(vault: { db: DatabaseSync; stateDir: string }, id: number, script: string): [string, string][] {
  const routine = getRoutine(vault.db, id);
  if (!routine) throw new Invalid(`no routine ${id}`);
  if (!routine.secrets.length) return [];
  if (routine.secretsStale || script !== routine.script) throw new Invalid("its script changed since its secrets were given: give them again in Settings › Routines");
  for (const binding of routine.secrets) {
    const found = getCredential(vault.db, binding.credential);
    if (found?.root && found.root !== routine.root) throw new Invalid(`the secret given as ${binding.env} belongs to another project: give it again in Settings › Routines`);
  }
  const values = secretValues(vault, routine.secrets.map((binding) => binding.credential), id);
  return routine.secrets.map((binding) => [binding.env, values.get(binding.credential)!]);
}

export function deleteRoutine(db: DatabaseSync, id: number): void {
  const routine = getRoutine(db, id);
  db.prepare('DELETE FROM routine_runs WHERE routine_id = ?').run(id);
  db.prepare('DELETE FROM routines WHERE id = ?').run(id);
  if (routine?.file) dropRoutineFile(db, routine.root, routine.file);
}

// What migration 098 made of a triage poll (#1582): a chain of every source card of its project, the items in its prompt.
// A routine file written before it is read the same way.
export const TRIAGE_CHAIN = { chain: true, sources: [] as ChainSource[], promptFile: 'triage-chain.md' };

// A project folder's routine files (#1524).
export const ROUTINES_DIR = 'routines';

export const routineFileName = (name: string): string => `${name.replace(/[\\/\x00-\x1f]/g, '-').replace(/^\.+/, '').trim() || 'routine'}.md`;

const routinesDir = (root: string) => path.join(root, ROUTINES_DIR);
const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex');

function rememberFile(db: DatabaseSync, root: string, file: string, sha: string, error: string) {
  db.prepare(`INSERT INTO routine_files (root, file, sha, error) VALUES (?, ?, ?, ?)
    ON CONFLICT (root, file) DO UPDATE SET sha = excluded.sha, error = excluded.error`).run(root, file, sha, error);
}


export function renderRoutineFile(routine: Pick<Routine, 'cron' | 'agent' | 'model' | 'active' | 'promptFile' | 'prompt'> & Partial<Pick<Routine, 'handler' | 'chain' | 'sources' | 'tools' | 'script'>>): string {
  const header: Record<string, unknown> = { cron: routine.cron, agent: routine.agent };
  if (routine.model) header.model = routine.model;
  header.active = routine.active;
  if (routine.promptFile) header.prompt_file = routine.promptFile;
  if (routine.handler) header.handler = routine.handler;
  if (routine.script) header.script = routine.script;
  if (routine.chain) {
    header.chain = true;
    header.sources = (routine.sources ?? []).map((source) => (Object.keys(source).length === 1 ? source.name : source));
    if (routine.tools) header.tools = true;
  }
  return `---\n${stringify(header, { lineWidth: 0 })}---\n\n${routine.prompt.trim()}\n`;
}

// The routine a routines/<name>.md says, checked as the cockpit's would be; refused with Invalid.
export function parseRoutineFile(file: string, root: string, text: string): Required<Omit<RoutineInput, 'id'>> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!match) throw new Invalid('a routine file opens with its header between two --- lines');
  let header: unknown;
  try {
    header = parse(match[1]);
  } catch (error) {
    throw new Invalid(`its header: ${(error as Error).message.split('\n')[0]}`);
  }
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Invalid('its header is a map: cron, agent, model, active');
  const { cron, agent, model, active, prompt_file: promptFile, handler, chain, sources, tools, script, ...others } = header as Record<string, unknown>;
  const unknownKey = Object.keys(others)[0];
  if (unknownKey) throw new Invalid(`unknown key ${unknownKey}: cron, agent, model, active, prompt_file, handler, chain, sources, tools, script`);
  for (const [key, value] of Object.entries({ active, chain, tools })) if (value !== undefined && typeof value !== 'boolean') throw new Invalid(`${key}: true or false`);
  const asText = (value: unknown) => (value === undefined || value === null ? '' : String(value));
  const said = { name: file.replace(/\.md$/, ''), root, prompt: match[2], promptFile: asText(promptFile), cron: asText(cron), agent: asText(agent) || 'claude', model: asText(model), active: active !== false, handler: asText(handler), chain: chain === true, sources: sources as ChainSource[], tools: tools === true, script: asText(script) };
  return validRoutine(chain === undefined && said.handler === 'triage' && said.promptFile === 'triage-poll.md' ? { ...said, ...TRIAGE_CHAIN } : said);
}

// Writes the file of the routine ID when its project is a project folder, and links the routine to it.
export function writeRoutineFile(db: DatabaseSync, id: number): void {
  const routine = getRoutine(db, id);
  if (!routine || !isProjectFolder(routine.root)) return;
  const file = routineFileName(routine.name);
  fs.mkdirSync(routinesDir(routine.root), { recursive: true });
  const text = renderRoutineFile(routine);
  const before = readOr(path.join(routinesDir(routine.root), file));
  writeAtomic(path.join(routinesDir(routine.root), file), text, { mode: 0o600 });
  if (before !== text) void folderWritten(routine.root, `${before === null ? 'Add' : 'Update'} the routine ${routine.name}`, [`routines/${file}`]);
  if (routine.file !== file) db.prepare('UPDATE routines SET file = ? WHERE id = ?').run(file, id);
  rememberFile(db, routine.root, file, fingerprint(text), '');
}

function dropRoutineFile(db: DatabaseSync, root: string, file: string) {
  fs.rmSync(path.join(routinesDir(root), file), { force: true });
  void folderWritten(root, `Remove the routine file ${file}`, [`routines/${file}`]);
  db.prepare('DELETE FROM routine_files WHERE root = ? AND file = ?').run(root, file);
}

const readOr = (file: string): string | null => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
};

export type RoutineFileError = { root: string; file: string; error: string };

// The routine files of the project folder ROOT read again: a routine of omac.db without its file gets one; a file that
// changed since it was last read or written, or was refused (perhaps by an older omac), replaces its routine's values (a
// new file is a new routine), its next due time computed again when its cadence or its state changed; a routine whose
// file is gone is paused. Returns the files refused, each once (an invalid file keeps its routine's last values).
export function syncRoutineFiles(db: DatabaseSync, root: string, now: number): RoutineFileError[] {
  if (!isProjectFolder(root)) return [];
  const refused: RoutineFileError[] = [];
  const rows = () => (db.prepare('SELECT * FROM routines WHERE root = ? ORDER BY id').all(root) as RoutineRow[]).map(toRoutine);
  const names = new Set(fs.existsSync(routinesDir(root)) ? fs.readdirSync(routinesDir(root)).filter((name) => name.endsWith('.md')) : []);
  for (const routine of rows()) {
    if (routine.file) continue;
    const file = routineFileName(routine.name);
    if (names.has(file)) db.prepare('UPDATE routines SET file = ? WHERE id = ?').run(file, routine.id);
    else {
      writeRoutineFile(db, routine.id);
      names.add(file);
    }
  }
  const known = new Map((db.prepare('SELECT file, sha, error FROM routine_files WHERE root = ?').all(root) as { file: string; sha: string; error: string }[]).map((row) => [row.file, row]));
  const byFile = new Map(rows().map((routine) => [routine.file, routine]));
  for (const file of [...names].sort()) {
    const text = readOr(path.join(routinesDir(root), file));
    if (text === null) {
      names.delete(file);
      continue;
    }
    const sha = fingerprint(text);
    const routine = byFile.get(file);
    if (known.get(file)?.sha === sha && !known.get(file)?.error && routine) continue;
    let said: ReturnType<typeof parseRoutineFile>;
    try {
      said = parseRoutineFile(file, root, text);
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      if (known.get(file)?.sha !== sha) refused.push({ root, file, error: error.message });
      rememberFile(db, root, file, sha, error.message);
      continue;
    }
    const values = [said.name, said.promptFile, said.prompt, said.agent, said.model, said.cron, said.active ? 1 : 0, said.handler, said.chain ? 1 : 0, JSON.stringify(said.sources), said.tools ? 1 : 0, said.script] as const;
    if (routine) {
      const next = !said.active ? null : routine.active && routine.cron === said.cron && routine.nextAt !== null ? routine.nextAt : nextAt(said.cron, now);
      db.prepare('UPDATE routines SET name = ?, prompt_file = ?, prompt = ?, agent = ?, model = ?, cron = ?, active = ?, handler = ?, chain = ?, sources = ?, tools = ?, script = ?, next_at = ? WHERE id = ?').run(...values, next, routine.id);
    } else {
      db.prepare('INSERT INTO routines (name, prompt_file, prompt, agent, model, cron, active, handler, chain, sources, tools, script, next_at, root, file, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(...values, said.active ? nextAt(said.cron, now) : null, root, file, now);
    }
    rememberFile(db, root, file, sha, '');
  }
  for (const routine of rows()) {
    if (!routine.file || names.has(routine.file)) continue;
    if (routine.active) db.prepare('UPDATE routines SET active = 0, next_at = NULL WHERE id = ?').run(routine.id);
    db.prepare('DELETE FROM routine_files WHERE root = ? AND file = ?').run(root, routine.file);
  }
  return refused;
}

// Every project folder's routine files read again (the runner's beat, each minute).
export function syncAllRoutineFiles(db: DatabaseSync, now: number): RoutineFileError[] {
  const roots = new Set([
    ...(db.prepare('SELECT root FROM project_settings').all() as { root: string }[]).map((row) => row.root),
    ...(db.prepare('SELECT DISTINCT root FROM routines').all() as { root: string }[]).map((row) => row.root),
  ]);
  const refused: RoutineFileError[] = [];
  for (const root of roots) {
    try {
      refused.push(...syncRoutineFiles(db, root, now));
    } catch (error) {
      console.error(`omac: ${routinesDir(root)} not read: ${(error as Error).message}`);
    }
  }
  return refused;
}

export function isRunning(db: DatabaseSync, id: number): boolean {
  return db.prepare("SELECT 1 FROM routine_runs WHERE routine_id = ? AND status = 'running'").get(id) !== undefined;
}

// Active, due, and with no run going on: never twice at once. Several due beats (the server was off) make one run.
export function dueRoutines(db: DatabaseSync, now: number): Routine[] {
  const rows = db.prepare("SELECT * FROM routines WHERE active = 1 AND next_at IS NOT NULL AND next_at <= ? AND NOT EXISTS (SELECT 1 FROM routine_runs WHERE routine_id = routines.id AND status = 'running') ORDER BY next_at, id").all(now) as RoutineRow[];
  return rows.map(toRoutine).filter((routine) => {
    if (wantedNow(db, routine, now)) return true;
    db.prepare('UPDATE routines SET next_at = ? WHERE id = ?').run(nextAt(routine.cron, now), routine.id);
    return false;
  });
}

// Whether a routine due on its cadence has anything to do: its handler's wanted, true without one or when it fails.
function wantedNow(db: DatabaseSync, routine: Routine, now: number): boolean {
  try {
    return routineHandler(routine)?.wanted?.(db, routine, now) ?? true;
  } catch {
    return true;
  }
}

// A run begins: the next due time moves on at once, so the beat after it does not start it again. A run the budget held is
// taken back (same row) rather than piled up. A manual run leaves the cadence alone.
export function startRun(db: DatabaseSync, id: number, trigger: 'schedule' | 'manual', now: number): number {
  const routine = getRoutine(db, id);
  if (!routine) throw new Invalid(`no routine ${id}`);
  if (isRunning(db, id)) throw new Invalid(`${routine.name} is already running`);
  if (trigger === 'schedule') db.prepare('UPDATE routines SET next_at = ? WHERE id = ?').run(routine.active ? nextAt(routine.cron, now) : null, id);
  const waiting = db.prepare("SELECT id FROM routine_runs WHERE routine_id = ? AND status = 'waiting' ORDER BY id DESC LIMIT 1").get(id) as { id: number } | undefined;
  if (waiting) {
    db.prepare("UPDATE routine_runs SET status = 'running', trigger = ?, started_at = ?, reason = '' WHERE id = ?").run(trigger, now, waiting.id);
    return waiting.id;
  }
  return Number(db.prepare("INSERT INTO routine_runs (routine_id, trigger, started_at, status) VALUES (?, ?, ?, 'running')").run(id, trigger, now).lastInsertRowid);
}

// The budget holds the run: it waits, and a scheduled one is due again on the next beat.
export function holdRun(db: DatabaseSync, runId: number, reason: string, now: number): void {
  const run = db.prepare('SELECT routine_id, trigger FROM routine_runs WHERE id = ?').get(runId) as { routine_id: number; trigger: string } | undefined;
  if (!run) return;
  db.prepare("UPDATE routine_runs SET status = 'waiting', reason = ? WHERE id = ?").run(reason, runId);
  if (run.trigger === 'schedule') db.prepare('UPDATE routines SET next_at = ? WHERE id = ? AND active = 1').run(now, run.routine_id);
}

const spoken = (milliseconds: number) => (milliseconds < 60_000 ? `${Math.max(1, Math.round(milliseconds / 1000))} s` : `${Math.round(milliseconds / 60_000)} min`);

export function footer(result: RunResult): string {
  const parts: string[] = [];
  if (result.durationMs !== undefined) parts.push(spoken(result.durationMs));
  if (result.inputTokens !== undefined || result.outputTokens !== undefined) parts.push(`${result.inputTokens ?? 0} in / ${result.outputTokens ?? 0} out tokens`);
  if (result.costUsd !== undefined) parts.push(`$${result.costUsd.toFixed(2)}`);
  return parts.join(' · ');
}

// The run ends: its result goes to the routine's handler when it names one, which posts what it wants; otherwise, or when
// the handler is missing or fails, it is a message of the inbox (author = the routine), a failure marked as an error and important.
// The cards the run proposed are the message's (linkProposals).
export function finishRun(db: DatabaseSync, runId: number, given: RunResult, now: number, stateDir?: string): number | null {
  const run = db.prepare('SELECT * FROM routine_runs WHERE id = ?').get(runId) as RunRow | undefined;
  if (!run) return null;
  const routine = getRoutine(db, run.routine_id);
  if (!routine) return null;
  let result = given;
  let handled: { messageId: number | null; said: Said[] } | null = null;
  let outputError = '';
  try {
    const handler = routineHandler(routine);
    const left = handler?.finish(db, routine, result, now, stateDir);
    if (left !== undefined) handled = left !== null && typeof left === 'object' ? left : { messageId: left, said: [] };
  } catch (error) {
    if (given.ok) outputError = error instanceof Error ? error.message : String(error);
    result = { ...result, ok: false, reason: `its handler ${routine.handler}: ${error instanceof Error ? error.message : String(error)}` };
  }
  const messageId = handled ? handled.messageId : postResult(db, routine, result, now, stateDir);
  if (messageId !== null) linkProposals(db, messageId, routine.root, run.started_at);
  if (routine.chain) chainFinished(db, routine, toRun(run), given, result.ok, outputError, messageId, now);
  db.prepare('UPDATE routine_runs SET status = ?, ended_at = ?, reason = ?, duration_ms = ?, input_tokens = ?, output_tokens = ?, cost_usd = ?, message_id = ?, said = ? WHERE id = ?')
    .run(result.ok ? 'ok' : 'error', now, result.ok ? '' : String(result.reason ?? '').trim(), result.durationMs ?? Math.round((now - run.started_at) * 1000), result.inputTokens ?? null, result.outputTokens ?? null, result.costUsd ?? null, messageId, handled?.said.length ? JSON.stringify(handled.said) : '', runId);
  return messageId;
}

const ANSWER_MAX = 4000;

// A chain's run ended: the items handed to its agent are taken when its output ended well (else the next pass hands them
// again), and its trace says what each card gave: the agent's answer and cost, the output's result or error.
function chainFinished(db: DatabaseSync, routine: Routine, run: Run, given: RunResult, ok: boolean, outputError: string, messageId: number | null, now: number) {
  if (ok) takeItems(db, run.items, now);
  const before = getRun(db, run.id)?.trace;
  if (!before) return;
  const agentError = given.ok ? '' : String(given.reason ?? 'the agent failed').trim();
  const pass: ChainPass = {
    ...before,
    agent: { ...before.agent, ok: given.ok, error: agentError, answer: String(given.text ?? '').slice(0, ANSWER_MAX), inputTokens: given.inputTokens ?? null, outputTokens: given.outputTokens ?? null, costUsd: given.costUsd ?? null },
    output: { ...before.output, ran: given.ok, ok: ok, error: outputError, count: ok ? run.items.length : 0, messageId },
  };
  writePass(db, routine.id, pass);
}

function postResult(db: DatabaseSync, routine: Routine, result: RunResult, now: number, stateDir?: string): number {
  const note = footer(result);
  const text = String(result.text ?? '').trim();
  const reason = String(result.reason ?? '').trim();
  const failure = result.script ? reason : `The run failed: ${reason || 'no reason given'}`;
  const body = result.ok ? [text || '(no answer)', note && `---\n${note}`].filter(Boolean).join('\n\n') : [failure, text, note && `---\n${note}`].filter(Boolean).join('\n\n');
  return postMessage(db, { authorKind: 'routine', author: routine.name, root: routine.root, title: result.ok ? routine.name : `${routine.name}: ${result.script ? 'its script failed' : 'failed'}`, body, important: !result.ok, error: !result.ok }, now, stateDir);
}

export const INTERRUPTED = 'interrupted: OMAC stopped while it ran';

// A run still marked running when the Core starts: the machine or OMAC went down under it.
export function lostRuns(db: DatabaseSync, now: number, stateDir?: string): number {
  const rows = db.prepare("SELECT id FROM routine_runs WHERE status = 'running'").all() as { id: number }[];
  for (const { id } of rows) finishRun(db, id, { ok: false, reason: INTERRUPTED }, now, stateDir);
  return rows.length;
}

export function runStatus(db: DatabaseSync, runId: number): Run['status'] | null {
  const row = db.prepare('SELECT status FROM routine_runs WHERE id = ?').get(runId) as { status: Run['status'] } | undefined;
  return row?.status ?? null;
}

// No top-level await: a handler module imports this one, which must have ended its evaluation first.
async function command(stateDir: string, action: string, first: string, second?: string) {
  useFolderCommits();
  await import('./rhythm.ts');
  await import('./triage.ts');
  await import('./chain.ts');
  await loadRoutineHandlers();
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    if (action === 'get' || action === 'brief') {
      const routine = getRoutine(db, Number(first));
      if (!routine) throw new Invalid(`no routine ${first}`);
      if (action === 'get') process.stdout.write(`${JSON.stringify(routineLaunch(routine))}\n`);
      else process.stdout.write(routineBrief(db, routine, Date.now() / 1000));
    } else if (action === 'secrets') {
      const pairs = scriptSecrets({ db, stateDir }, Number(first), second ?? '');
      process.stdout.write(`${pairs.map(([env, value]) => `${env}=${value}\0`).join('')}\0`);
    } else if (action === 'hold') {
      holdRun(db, Number(first), second ?? '', Date.now() / 1000);
    } else {
      finishRun(db, Number(first), JSON.parse(fs.readFileSync(second!, 'utf8')), Date.now() / 1000, stateDir);
    }
  } finally {
    db.close();
  }
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, first, second] = process.argv.slice(2);
  if (!stateDir || !first || !['get', 'brief', 'hold', 'finish', 'secrets'].includes(action ?? '') || (action === 'finish' && !second)) {
    process.stderr.write('usage: node packages/conversation/core/routines.ts STATE_DIR get ID | brief ID | hold RUN_ID REASON | finish RUN_ID JSON_FILE | secrets ID SCRIPT\n');
    process.exit(2);
  }
  command(stateDir!, action!, first!, second).catch((error) => {
    process.stderr.write(`omac routine: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
