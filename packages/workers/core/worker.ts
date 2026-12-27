// omac — the worker daemon (#1155, docs/WORKERS.md), `omac worker`: it runs on a machine of the tailnet and calls the Core, which
// it never lets call it back (no port opens). Each POST /api/worker/poll is its heartbeat and carries its inventory; the orders
// that come back are the closed list of packages/workers/core/workers.ts, each run as `omac prim NAME ARGS` and answered by POST /api/worker/result.
// An order is run once: an id it knows is answered from memory (worker-orders.json), whatever the Core sends again after a cut.
// Every RELAY_MS it reports, for the tasks the poll says are its own, what their hooks, stream bridge and omac report wrote
// here as facts and declarations (#1190, docs/WORKERS.md § 3.5) by POST /api/worker/events: one numbered batch per task, of
// what changed since the last one the Core applied (what was sent, and the batch number, kept in worker-relay.json). The
// Core writes the task's state from them; nothing of this machine's state dir is copied there.

import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readHealth, type Health, type Level, type Memory as HealthReadings } from '@omac/base/health.ts';
import { osDeps } from '@omac/base/healthDeps.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { AGENT_ORDERS, LOAD_SECONDS, ORDERS, PROTOCOL, PROVE_SECONDS, READ_ORDERS, type GitFacts } from './workers.ts';
import { parseAsk, proofName, type EventBatch, type StrandedLesson, type WorkerEvent } from './relay.ts';
import { DatabaseSync } from 'node:sqlite';
import { strandedLessons } from '@omac/conversation/lessons.ts';
import { memoryName } from '@omac/agents/memory.ts';
import { layEnv } from './workerEnv.ts';
import { layPoolSkill, projectFileName, uploadFileName } from './workerFiles.ts';
import { domainLines } from '@omac/base/store.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';
import { runBounded } from '@omac/base/process.ts';

export type Received = { id: string; name: string; args: string[]; epoch: number; task: string };
export type Result = { code: number; out: string };

const POLL_SECONDS = 25;
const INVENTORY_SECONDS = 300;
const ORDER_SECONDS = 600;
const TEST_ORDER_SECONDS = 1200;
const secondsOf = (name: string) => (name === 'test-run' ? TEST_ORDER_SECONDS : name === 'env-prove' ? PROVE_SECONDS : ORDER_SECONDS);
const TEST_OUTPUT_CHARS = 20_000;
const KEPT_RESULTS = 200;
const MAX_ARG_BYTES = 200_000;
const RELAY_MS = 2000;
const GIT_SECONDS = 15;
const GIT_ORDERS = new Set(['commit', 'push', 'deliver-prepare']);
const LOOK_MS = 1000;
export const FILE_MAX_BYTES = 150_000;
// A batch as sent: its events once JSON escapes them, and its git. Only a line of the transcript or the commands sent alone goes over.
const BATCH_MAX_BYTES = 250_000;
// What a batch keeps for the rest beside a piece of an attachment (FILE_MAX_BYTES in base64).
const BESIDE_PIECE_BYTES = 45_000;
// The id and the time each event of a batch gets, and what holds the text of a transcript fact.
const EVENT_BYTES = 64;
const TRANSCRIPT_BYTES = 200;
// An attachment too large for one batch that changed since it was sent, or while it was, is sent again once left alone that
// long: a log that never stops growing is not sent again and again (#2012).
const SETTLED_MS = 30_000;

// What a product keeps beside the tasks this worker runs (registerTaskService), told at each relay the ports their facts gave
// (omac worker front): omac's relay in front of each task's front (packages/code/core/workerServices.ts). The modules of
// OMAC_WORKER_SERVICES (packages/code/lib/worker.sh) register theirs before the daemon starts. A service also hears which tasks
// are this worker's, and asks the Core through `core`, with this worker's token (the browser of their agents, #2071).
export type CoreCall = (route: string, body: Uint8Array<ArrayBuffer> | object, options?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;
export type TaskService = { sync(ports: number[], tasks: Watched[], core: CoreCall): void; close(): void };
const taskServices: TaskService[] = [];
export function registerTaskService(service: TaskService) {
  taskServices.push(service);
}
export async function loadTaskServices(modules = process.env.OMAC_WORKER_SERVICES ?? '') {
  for (const module of modules.split(/\s+/).filter(Boolean)) await import(pathToFileURL(path.resolve(module)).href);
}

export type Watched = { task: string; path: string; session: string; epoch: number };
// What the Core has of a task: the number of its last batch applied, the stamp (mtime:size) of each file sent, where the
// transcript sent stops (and `kept`, the size of the Core's copy, shorter once a line too large was left out, #1184) and the
// bytes of the task's commands file read (#1158). Its Supervisor's decisions are not relayed: the Core makes them (#1189).
// `parts`: an attachment larger than FILE_MAX_BYTES, sent a piece per batch, by source: its stamp and where the next piece starts.
// The report goes with the last piece, so the chat that reads it finds the files it names; it does not wait for a file that
// keeps changing, whose stamp here stays the one it was begun at until it settles (SETTLED_MS).
export type Sent = { seq: number; files: Record<string, string>; transcript: { file: string; offset: number; kept?: number }; git: string; commands?: number; parts?: Record<string, { stamp: string; offset: number }> };
const fresh = (): Sent => ({ seq: 0, files: {}, transcript: { file: '', offset: 0 }, git: '', commands: 0 });

export function parseConf(text: string): Record<string, string> {
  const conf: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) conf[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return conf;
}

// Why this order is not run (exit code 2, refused), nothing when it is one of the list with arguments of the right kind.
export function refusal(order: Received): string {
  if (!(ORDERS as readonly string[]).includes(order.name)) return `${String(order.name)} is not an order a worker runs`;
  if (!Array.isArray(order.args) || order.args.some((arg) => typeof arg !== 'string' || arg.includes('\0'))) return 'the arguments are not text';
  if (order.args.reduce((total, arg) => total + Buffer.byteLength(arg), 0) > MAX_ARG_BYTES) return 'the arguments are too long';
  if (typeof order.id !== 'string' || !/^[A-Za-z0-9:_\t #/.@-]{1,300}$/.test(order.id)) return 'the order has no valid id';
  return '';
}

export const refused = (reason: string): Result => ({ code: 2, out: JSON.stringify({ ok: false, error: `refused: ${reason}` }) });

export class Memory {
  private kept: Record<string, Result> = {};
  private file: string;
  constructor(file: string) {
    this.file = file;
    try {
      this.kept = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, Result>;
    } catch {}
  }

  get(id: string): Result | undefined {
    return this.kept[id];
  }

  set(id: string, result: Result): void {
    this.kept[id] = result;
    const ids = Object.keys(this.kept);
    for (const old of ids.slice(0, Math.max(0, ids.length - KEPT_RESULTS))) delete this.kept[old];
    writeAtomic(this.file, JSON.stringify(this.kept), { mode: 0o600 });
  }
}

export class RelayMemory {
  private kept: Record<string, Sent> = {};
  private file: string;
  constructor(file: string) {
    this.file = file;
    try {
      this.kept = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, Sent>;
    } catch {}
  }

  get(task: string): Sent {
    return this.kept[task] ?? fresh();
  }

  set(task: string, sent: Sent): void {
    this.kept[task] = sent;
    writeAtomic(this.file, JSON.stringify(this.kept), { mode: 0o600 });
  }

  keepOnly(tasks: string[]): void {
    for (const task of Object.keys(this.kept)) if (!tasks.includes(task)) delete this.kept[task];
  }
}

// The runs of the Test button this worker ran, by task, whose output the Core does not have yet (#1158): kept in a file so
// that a restart still reports them, taken off once a batch that carries them is applied.
export class TestReports {
  private kept: Record<string, string[]> = {};
  private file: string;
  constructor(file: string) {
    this.file = file;
    try {
      this.kept = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, string[]>;
    } catch {}
  }

  of(task: string): string[] {
    return [...(this.kept[task] ?? [])];
  }

  add(task: string, id: string): void {
    this.save({ ...this.kept, [task]: [...(this.kept[task] ?? []).filter((one) => one !== id), id] });
  }

  done(task: string, ids: string[]): void {
    const left = (this.kept[task] ?? []).filter((one) => !ids.includes(one));
    const kept = { ...this.kept };
    if (left.length) kept[task] = left;
    else delete kept[task];
    this.save(kept);
  }

  private save(kept: Record<string, string[]>): void {
    this.kept = kept;
    writeAtomic(this.file, JSON.stringify(kept), { mode: 0o600 });
  }
}

const stampOf = (file: string): string | null => {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? `${stat.mtimeMs}:${stat.size}` : null;
  } catch {
    return null;
  }
};

type Reported = Omit<WorkerEvent, 'id' | 'at'>;
// A state file this worker's hooks, stream bridge or omac report write for a task, and what it says as an event: its content,
// or null once it is gone (docs/WORKERS.md § 3.5). Null when it says nothing the Core keeps.
// `attachment`: a file of the proof folder, under that name, sent in pieces when it is larger than FILE_MAX_BYTES.
// A source is a file of the state dir, or what READ returns (a row of omac.db), null when there is none.
type Source = { name: string; event: (data: Buffer | null) => Reported | null; attachment?: string; read?: () => Buffer | null };

// The mtime of a file moves by the kernel's tick (a few ms): a file rewritten with the same size within one keeps its mtime:size.
// A file changed in the last seconds is told by its content too, so that its last write is never taken for one already sent.
const RECENT_MS = 2_000;
const fileStamp = (file: string): string | null => {
  const stamp = stampOf(file);
  if (!stamp || Date.now() - Number(stamp.split(':')[0]) > RECENT_MS) return stamp;
  try {
    return `${stamp}:${createHash('sha1').update(fs.readFileSync(file)).digest('hex')}`;
  } catch {
    return null;
  }
};
// A stamp taken while the file was recent (with its content) is the same as the one taken later of the same mtime and size.
const sameStamp = (was: string | undefined, now: string) => was === now || (was?.startsWith(`${now}:`) ?? false);

const sourceData = (state: string, source: Source): { stamp: string | null; data: () => Buffer } => {
  if (!source.read) return { stamp: fileStamp(path.join(state, source.name)), data: () => fs.readFileSync(path.join(state, source.name)) };
  const data = source.read();
  return { stamp: data ? createHash('sha1').update(data).digest('hex') : null, data: () => data ?? Buffer.alloc(0) };
};

const fact = (type: string, source: string, data: Record<string, unknown>): Reported => ({ kind: 'fact', type, source, data });
const declared = (type: string, tool: string, data: Record<string, unknown>): Reported => ({ kind: 'declaration', type, tool, data });
const parsed = (data: Buffer): Record<string, unknown> | null => {
  try {
    const value = JSON.parse(data.toString('utf-8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

// agents/<s> as its hook or stream bridge writes it (`status epoch session turn seq source`, the last ones optional): the
// fact `turn`, the agent's turn as it saw it.
export function turnFact(data: Buffer | null): Reported {
  if (!data) return fact('turn', 'hook', { state: null });
  const [state, at, session, turn, seq, by] = data.toString('utf-8').trim().split(/\s+/);
  const given = (value: string | undefined) => (value && value !== '-' ? value : null);
  return fact('turn', 'hook', { state: state || null, at: Number(at) || null, session: given(session), turn: given(turn), seq: Number(seq) || 0, by: given(by) });
}

// What the agent asks, by its hook (AskUserQuestion) or its stream bridge (a question, a plan to approve, a permission): the
// declaration, `question: null` once answered or withdrawn.
export function askDeclaration(data: Buffer | null, channel: 'hook' | 'stream'): Reported {
  const asked = data ? parseAsk(data.toString('utf-8')) : null;
  if (!asked) return declared('question', channel === 'hook' ? 'AskUserQuestion' : 'stream', { channel, question: null });
  if (asked.wait === 'plan') return declared('plan', 'ExitPlanMode', { channel, ...asked });
  if (asked.wait === 'permission') return declared('permission', asked.context?.split(' ')[0] || 'tool', { channel, ...asked });
  if (asked.wait === 'question') return declared('question', 'AskUserQuestion', { channel, ...asked });
  if (asked.context !== undefined) return declared('permission', asked.context.split(' ')[0] || 'tool', { channel, ...asked });
  if (channel === 'stream' && asked.question === 'Approve this plan?') return declared('plan', 'ExitPlanMode', { channel, ...asked });
  return declared('question', 'AskUserQuestion', { channel, ...asked });
}

// The auto memory of the task of worktree PATH here (#1191, worker_task_memory_dir): the project's memory on the VPS, got at
// its Start, a cache its agent writes in.
export const taskMemoryDir = (worktree: string) => `worker-memory/${worktree.replaceAll('/', '_')}`;

const memoryFact = (name: string) => (data: Buffer | null) => fact('file', 'memory', data ? { name, base64: data.toString('base64') } : { name, gone: true });

function memoryListed(state: string, dir: string, rel = ''): string[] {
  const found: string[] = [];
  for (const entry of safeEntries(path.join(state, dir, rel))) {
    const name = rel ? `${rel}/${entry.name}` : entry.name;
    if (!memoryName(name) || /\.(tmp|new)$/.test(name)) continue;
    if (entry.isDirectory()) found.push(...memoryListed(state, dir, name));
    else if (entry.isFile()) found.push(name);
  }
  return found;
}

// The console log the browser of an agent writes by itself in the proof folder (its --output-dir): nothing at the Core reads it,
// so it stays here. One given to `omac report --file` is copied there under another name (file-TIME-N-NAME) and goes.
const BROWSER_LOG = /^console-\d{4}-\d\d-\d\dT[\d-]+Z\.log$/;

// The sources of a task: its agent's status files, its activity, what its stream bridge says, its proof folder (what omac
// report wrote: the report, its attachments), the delivery requests for its worktree and the files of its auto memory.
export function sourcesOf(state: string, watched: Watched): Source[] {
  const sources: Source[] = [];
  const s = watched.session;
  if (s) {
    sources.push(
      { name: `agents/${s}`, event: turnFact },
      { name: `agents/${s}.session`, event: (data) => fact('session', 'hook', { session: data?.toString('utf-8').trim() || null }) },
      { name: `agents/${s}.prompt`, event: (data) => fact('prompt', 'hook', { at: Number(data?.toString('utf-8').trim()) || null }) },
      { name: `agents/${s}.ask`, event: (data) => askDeclaration(data, 'hook') },
      { name: `activity/${s}`, event: (data) => (data ? (parsed(data) ? fact('activity', 'hook', parsed(data)!) : null) : fact('activity', 'hook', { kind: null })) },
      { name: `stream/${s}/ask`, event: (data) => askDeclaration(data, 'stream') },
      { name: `stream/${s}/settings`, event: (data) => {
        const [mode, model] = (data?.toString('utf-8') ?? '').replace(/\n$/, '').split('\t');
        return fact('settings', 'stream', data ? { mode: mode ?? '', model: model ?? '' } : { mode: null });
      } },
      { name: `stream/${s}/suggestion`, event: (data) => declared('suggestion', 'stream', data ? (parsed(data) ?? { text: null }) : { text: null }) },
      { name: `stream/${s}/fallen`, event: (data) => fact('process', 'stream', data ? { state: 'stopped', reason: data.toString('utf-8').trim() } : { state: 'running' }) },
    );
  }
  const proof = `proof/${proofName(watched.path)}`;
  for (const name of safeList(path.join(state, proof))) {
    if (!/^[A-Za-z0-9._-]+$/.test(name) || /\.(tmp|new)$/.test(name) || name === 'reports.jsonl' || name === 'pages' || name === '.browser' || BROWSER_LOG.test(name)) continue;
    if (name === 'report.json') sources.push({ name: `${proof}/${name}`, event: (data) => (data ? (parsed(data) ? declared('report', 'omac report', { report: parsed(data) }) : null) : declared('report', 'omac report', { report: null })) });
    else sources.push({ name: `${proof}/${name}`, attachment: name, event: (data) => declared('attachment', 'omac report', data ? { name, base64: data.toString('base64') } : { name, gone: true }) });
  }
  for (const name of safeList(path.join(state, 'deliver'))) {
    if (!/^[0-9]+\.request$/.test(name)) continue;
    const [worktree, asked] = readOr(path.join(state, 'deliver', name)).trim().split('\t');
    if (worktree === watched.path) sources.push({ name: `deliver/${name}`, event: (data) => (data ? declared('deliver', 'Stop', { path: worktree, asked: asked || '0' }) : null) });
  }
  const memory = taskMemoryDir(watched.path);
  for (const name of memoryListed(state, memory)) sources.push({ name: `${memory}/${name}`, event: memoryFact(name) });
  sources.push(
    { name: 'stack-held', event: (data) => stackFact(data, watched.path), read: () => stackHeldLine(state, watched.path) },
    { name: stackProgressName(watched.path), event: (data) => fact('stack-progress', 'stack', { text: data ? data.toString('utf-8') : null }) },
    { name: checkName(watched.path), event: (data) => fact('check', 'omac check', { text: data ? data.toString('utf-8') : null }) },
  );
  return sources;
}

// The stack-held row of WORKTREE in omac.db, null when it has none.
const stackHeldLine = (state: string, worktree: string): Buffer | null => {
  const line = domainLines(state, 'stack-held').find((one) => one.split('\t')[0] === worktree);
  return line ? Buffer.from(line + '\n') : null;
};

// The stack-held row of worktree PATH (packages/code/lib/stack.sh: its environment held, coming up or failed, with the reason) as the fact
// `stack` (#1208), `state: null` once its agent started or the hold was cancelled.
export function stackFact(data: Buffer | null, worktree: string): Reported {
  const row = (data?.toString('utf-8') ?? '').split('\n').map((line) => line.split('\t')).find((fields) => fields[0] === worktree);
  if (!row) return fact('stack', 'stack', { state: null });
  return fact('stack', 'stack', { state: row[12] || null, reason: row[13] ?? '', tries: Number(row[15]) || 0 });
}

// The last omac check of a worktree (check_snapshot_file, packages/code/lib/check.sh): what its environment lacks on this machine (#1223).
export const checkName = (worktree: string) => `check/${worktree.replace(/[^A-Za-z0-9]/g, '_')}.txt`;

// What the chat of a held start shows (stack_note, packages/code/lib/stack.sh): its steps and the end of the logs that failed.
export const stackProgressName = (worktree: string) => `stack/${worktree.replace(/[^A-Za-z0-9]/g, '_')}.progress`;

// A source gone from the proof folder: the report withdrawn, or an attachment removed; or from the task's auto memory.
function sourceGone(name: string, watched: Watched): Source | null {
  const memory = `${taskMemoryDir(watched.path)}/`;
  if (name.startsWith(memory)) return { name, event: memoryFact(name.slice(memory.length)) };
  const proof = `proof/${proofName(watched.path)}/`;
  if (!name.startsWith(proof)) return null;
  const file = name.slice(proof.length);
  return { name, event: () => (file === 'report.json' ? declared('report', 'omac report', { report: null }) : declared('attachment', 'omac report', { name: file, gone: true })) };
}

const safeList = (dir: string): string[] => {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
};

const safeEntries = (dir: string): fs.Dirent[] => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch {
    return [];
  }
};

const readOr = (file: string): string => {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return '';
  }
};

// The next batch of a task, null when nothing changed since what the Core has: the events its state files say since they
// changed or went (sourcesOf), the transcript past what was sent (whole lines, the fact `transcript`), the git facts when they
// changed, the output of the Test button's runs TESTS and the commands its agent ran (commands/<proof name>.jsonl, past what
// was sent). With the Sent to keep once the Core applied it (without a batch, what was read of a commands file that holds no
// command); `more` when a piece of an attachment waits for the next batch. No file and no decision is sent: the Core writes the
// task's state from these (#1190).
export function nextBatch(state: string, watched: Watched, sent: Sent, git: GitFacts | null, tests: string[] = []): { batch: EventBatch | null; after: Sent; more: boolean } {
  const after: Sent = { ...sent, files: { ...sent.files }, transcript: { ...sent.transcript } };
  const facts: (Reported & { at?: number })[] = [];
  let bytes = jsonBytes({ task: watched.task, epoch: watched.epoch, seq: sent.seq, git });
  const sizeOf = (event: Reported) => jsonBytes(event) + EVENT_BYTES;
  const add = (event: Reported & { at?: number }) => {
    bytes += sizeOf(event);
    facts.push(event);
  };
  const fits = (size: number) => !facts.length || bytes + size <= BATCH_MAX_BYTES;
  const pinned = watched.session ? readOr(path.join(state, 'transcripts', watched.session)).split('\n')[0].trim() : '';
  const pinnedSize = pinned && stampOf(pinned) ? fs.statSync(pinned).size : 0;
  const from = pinned === sent.transcript.file && pinnedSize >= sent.transcript.offset ? sent.transcript.offset : 0;
  const journal = path.join(state, 'commands', `${proofName(watched.path)}.jsonl`);
  const journalSize = stampOf(journal) ? fs.statSync(journal).size : 0;
  const commandsRead = sent.commands ?? 0;
  const sources = sourcesOf(state, watched);
  const parts: NonNullable<Sent['parts']> = {};
  let more = false;
  // The Core took the agent's status off while its process was gone (#1964): it runs again, its status is told again.
  if (watched.session && git?.agent === 'up' && sent.git.includes('"agent":"gone"')) for (const name of [`agents/${watched.session}`, `agents/${watched.session}.ask`, `activity/${watched.session}`, `stream/${watched.session}/ask`]) delete sent.files[name];
  for (const source of sources) {
    const read = sourceData(state, source);
    const stamp = read.stamp;
    if (!stamp || sameStamp(sent.files[source.name], stamp)) continue;
    if (more && source.name.endsWith('/report.json')) continue;
    const data = read.data();
    if (data.length > FILE_MAX_BYTES) {
      if (!source.attachment) continue;
      const begun = sent.parts?.[source.name];
      const going = !!begun && sameStamp(begun.stamp, stamp) && begun.offset < data.length;
      if (begun) parts[source.name] = begun;
      if (!going && (begun || sent.files[source.name]) && Date.now() - Number(stamp.split(':')[0]) < SETTLED_MS) continue;
      const offset = going ? begun.offset : 0;
      const piece = data.subarray(offset, offset + FILE_MAX_BYTES);
      const event = declared('attachment', 'omac report', { name: source.attachment, base64: piece.toString('base64'), offset, size: data.length });
      if (bytes + sizeOf(event) > BATCH_MAX_BYTES || needsRoom(pinned, from, pinnedSize) || needsRoom(journal, commandsRead, journalSize)) {
        more = true;
        continue;
      }
      add(event);
      if (offset + piece.length >= data.length) {
        after.files[source.name] = stamp;
        delete parts[source.name];
      } else {
        parts[source.name] = { stamp, offset: offset + piece.length };
        more = true;
      }
      continue;
    }
    const event = source.event(data);
    if (event && !fits(sizeOf(event))) continue;
    if (event) add(event);
    after.files[source.name] = stamp;
  }
  for (const name of Object.keys(sent.files)) {
    const source = sources.find((one) => one.name === name);
    if (source && sourceData(state, source).stamp) continue;
    const event = (source ?? sourceGone(name, watched))?.event(null);
    if (event) add(event);
    delete after.files[name];
  }

  if (pinned && (pinnedSize > from || from !== sent.transcript.offset)) {
    const kept = from ? (sent.transcript.kept ?? from) : 0;
    const taken = wholeLines(pinned, from, pinnedSize, BATCH_MAX_BYTES - bytes - TRANSCRIPT_BYTES, !facts.length);
    const text = taken.over ? omittedLine(pinned, from, taken.read) : taken.lines.toString('utf-8');
    if (taken.read || from === 0) {
      add(fact('transcript', 'transcript', { offset: kept, text, ...(pinned.endsWith('.codex.jsonl') ? { codex: true } : {}) }));
      after.transcript = { file: pinned, offset: from + taken.read, kept: kept + Buffer.byteLength(text) };
    }
  }

  for (const id of tests) {
    const output = readOr(path.join(state, 'tests', id, 'output')).slice(-TEST_OUTPUT_CHARS);
    const event = { at: Date.now() / 1000, ...fact('test', 'order', { id, output }) };
    if (!fits(sizeOf(event))) break;
    add(event);
  }
  if (journalSize < commandsRead) after.commands = 0;
  else if (journalSize > commandsRead) {
    const lines = wholeLines(journal, commandsRead, journalSize, BATCH_MAX_BYTES - bytes, !facts.length);
    let taken = lines.over ? lines.read : 0;
    for (const line of lines.lines.toString('utf-8').split('\n').slice(0, -1)) {
      const command = commandFact(line);
      if (command && !fits(sizeOf(command))) break;
      if (command) add(command);
      taken += Buffer.byteLength(line) + 1;
    }
    after.commands = commandsRead + taken;
  }

  if (Object.keys(parts).length) after.parts = parts;
  else delete after.parts;
  const gitText = git ? JSON.stringify(git) : sent.git;
  after.git = gitText;
  if (!facts.length && gitText === sent.git) return { batch: null, after, more };
  after.seq = sent.seq + 1;
  const at = Date.now() / 1000;
  const batch: EventBatch = { task: watched.task, epoch: watched.epoch, seq: after.seq };
  if (facts.length) batch.events = facts.map((fact, rank) => ({ id: `${after.seq}.${rank + 1}`, at, ...fact }));
  if (git && gitText !== sent.git) batch.git = git;
  return { batch, after, more };
}

const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

// Whether the next line of FILE does not fit beside a piece of an attachment: the piece leaves it the batch.
function needsRoom(file: string, from: number, size: number): boolean {
  const end = file ? lineEnd(file, from, size) : -1;
  return end >= 0 && end - from <= BATCH_MAX_BYTES && jsonBytes(readRange(file, from, end - from).toString('utf-8')) > BESIDE_PIECE_BYTES;
}

export type RelayRound = { state: string; watched: Watched[]; relayed: RelayMemory; tests: TestReports; gitOf: (task: string) => GitFacts | null; send: (batch: EventBatch) => Promise<{ batch: string; seq?: number }>; stopped?: () => boolean };

// One batch of each task that has news, sent in turn: an attachment in pieces never holds the other tasks, nor the rest of its
// own (#2012). True when a piece waits for the next round, asked at once.
export async function relayRound({ state, watched, relayed, tests, gitOf, send, stopped = () => false }: RelayRound): Promise<boolean> {
  let again = false;
  for (const task of watched) {
    if (stopped()) return false;
    try {
      const sent = relayed.get(task.task);
      const { batch, after, more } = nextBatch(state, task, sent, gitOf(task.task), tests.of(task.task));
      if (!batch) {
        if (after.commands !== sent.commands) relayed.set(task.task, after);
        continue;
      }
      const answer = await send(batch);
      if (answer.batch === 'applied') {
        for (const name of Object.keys(after.files)) {
          if (!name.startsWith('deliver/')) continue;
          fs.rmSync(path.join(state, name), { force: true });
          delete after.files[name];
        }
        relayed.set(task.task, after);
        tests.done(task.task, (batch.events ?? []).filter((event) => event.type === 'test').map((event) => String(event.data?.id ?? '')));
        again ||= more;
      } else if (answer.batch === 'duplicate') relayed.set(task.task, { ...sent, seq: Math.max(sent.seq, answer.seq ?? 0) });
    } catch (error) {
      if (!stopped()) console.error(`omac worker: relay of ${task.task}: ${(error as Error).message}`);
    }
  }
  return again;
}

// A line the commands journal wrote on this worker (packages/agents/lib/commands.sh), as the fact `command` (docs/WORKERS.md § 3.5); null
// when it is not one.
function commandFact(line: string): Omit<WorkerEvent, 'id'> | null {
  try {
    const entry = JSON.parse(line) as { command?: unknown; exitCode?: unknown; failed?: unknown; durationMs?: unknown; output?: unknown; ended?: unknown };
    if (typeof entry.command !== 'string' || typeof entry.ended !== 'number') return null;
    const started = typeof entry.durationMs === 'number' ? entry.ended - entry.durationMs : null;
    return {
      at: entry.ended / 1000, kind: 'fact', type: 'command', source: 'hook',
      data: { command: entry.command, exit: typeof entry.exitCode === 'number' ? entry.exitCode : null, started, ended: entry.ended, failed: entry.failed === true, output: typeof entry.output === 'string' ? entry.output : '' },
    };
  } catch {
    return null;
  }
}

// The whole lines of FILE from FROM, at most BUDGET bytes of them once JSON escapes them, and how far they move the reading (`read`). A first line
// over the budget comes alone when the batch is still EMPTY and it fits a batch; one over a batch is left out (`over`, its
// bytes in `read`), so that a line never stops the reading. One still being written (no end of line yet) waits.
export function wholeLines(file: string, from: number, size: number, budget: number, empty: boolean): { lines: Buffer; read: number; over?: true } {
  const chunk = readRange(file, from, Math.min(size - from, budget));
  let fitting = 0;
  let left = budget;
  for (let end = chunk.indexOf(10) + 1; end > 0; end = chunk.indexOf(10, fitting) + 1) {
    left -= jsonBytes(chunk.toString('utf-8', fitting, end)) - 2;
    if (left < 0) break;
    fitting = end;
  }
  const lines = chunk.subarray(0, fitting);
  if (lines.length || from >= size) return { lines, read: lines.length };
  const end = lineEnd(file, from, size);
  const nothing = Buffer.alloc(0);
  if (end < 0) return { lines: nothing, read: 0 };
  if (end - from > BATCH_MAX_BYTES) return { lines: nothing, read: end - from, over: true };
  return empty ? { lines: readRange(file, from, end - from), read: end - from } : { lines: nothing, read: 0 };
}

function lineEnd(file: string, from: number, size: number): number {
  for (let at = from; at < size; at += 65536) {
    const newline = readRange(file, at, Math.min(65536, size - at)).indexOf(10);
    if (newline >= 0) return at + newline + 1;
  }
  return -1;
}

// What the Core's copy of a transcript holds in place of a line too large to relay: a short line its readers show as a
// note (core/conversation/transcript.ts), with the type and the size of the line left out, at its time.
function omittedLine(file: string, from: number, bytes: number): string {
  let entry: Record<string, unknown> = {};
  try {
    entry = JSON.parse(readRange(file, from, bytes).toString('utf-8')) as Record<string, unknown>;
  } catch {}
  const timestamp = typeof entry.timestamp === 'string' || typeof entry.timestamp === 'number' ? entry.timestamp : new Date().toISOString();
  return `${JSON.stringify({ type: 'omitted', uuid: entry.uuid, timestamp, omitted: { type: typeof entry.type === 'string' ? entry.type : 'unknown', bytes } })}\n`;
}

function readRange(file: string, from: number, length: number): Buffer {
  if (length <= 0) return Buffer.alloc(0);
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, length, from));
  } finally {
    fs.closeSync(fd);
  }
}

// What `omac worker ARGS` printed as JSON, within SECONDS (its whole process group stopped after, #1844); null when it
// failed or printed no JSON.
async function workerJson<T>(omac: string, args: string[], seconds = 30): Promise<T | null> {
  const ended = await runBounded(omac, ['worker', ...args], { seconds, env: process.env });
  try {
    return ended.code === 0 ? (JSON.parse(ended.stdout) as T) : null;
  } catch {
    return null;
  }
}

// What the Core shows of a task's worktree: its git and whether the agent of its session runs (omac worker stats) and the address of its front on the tailnet (omac
// worker front, #1158) and the state of its dev window, with the front's port, for the relay this daemon keeps in front of it;
// without an address, why the front is not published (#1290). The port is undefined when `omac worker front` gave no answer.
async function gitOf(omac: string, worktree: string, session: string): Promise<{ facts: GitFacts | null; port: number | null | undefined }> {
  const [facts, front] = await Promise.all([
    workerJson<GitFacts>(omac, ['stats', worktree, session]),
    workerJson<{ port?: number; url?: string; dev?: string; unpublished?: string }>(omac, ['front', worktree]),
  ]);
  return {
    facts: facts && {
      ...facts, ...(front?.url ? { front: front.url } : {}), ...(front?.dev ? { dev: front.dev } : {}),
      ...(typeof front?.port === 'number' ? { port: front.port } : {}), ...(front?.unpublished ? { unpublished: front.unpublished.slice(0, 300) } : {}),
    },
    port: front === null ? undefined : typeof front.port === 'number' ? front.port : null,
  };
}

export type Looked = { at: number; facts: GitFacts | null; port: number | null };

// A task's look after a read (gitOf): the git facts read, else the ones before (a git that failed once is not sent as
// gone); its front's port, kept once known while the task is this worker's, so that its relay stays open while the dev
// server restarts or is down (it answers a page that reloads itself, tailscale serve keeps its target) instead of
// closing and opening at each blink.
export function looked(before: Looked | undefined, seen: { facts: GitFacts | null; port: number | null | undefined }, at: number): Looked {
  return { at, facts: seen.facts ?? before?.facts ?? null, port: seen.port ?? before?.port ?? null };
}

const delay = (milliseconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });

// The order run as `omac prim NAME ARGS`; INPUT, when given, on its stdin (never in its arguments, #1804). One that
// outlasts its time is stopped with all it started (#1844): a test run, git, gh or an agent it launched.
export async function runOrder(omac: string, order: Received, input?: string, seconds = secondsOf(order.name)): Promise<Result> {
  const ended = await runBounded(omac, ['prim', order.name, ...order.args], { seconds, stdin: input, env: { ...process.env, OMAC_ACTION_ID: order.id, OMAC_ORIGIN: 'worker', OMAC_ORDER_EPOCH: String(order.epoch) } });
  return { code: ended.error ? 1 : ended.code, out: ended.stdout };
}

// The pool's status an Align order answered (prim_pool_align's result), null when it gave none.
export function poolOfResult(out: string): unknown {
  try {
    const result = (JSON.parse(out) as { result?: { state?: unknown } }).result;
    return result && typeof result.state === 'string' ? result : null;
  } catch {
    return null;
  }
}

// What the driver of computer use says after one of its orders (#1890, the `computerUse` of its result), null when none:
// sent at the next poll, so that the cockpit shows an install, a permission or a stop at once, not with the next inventory.
export function computerUseOfResult(out: string): unknown {
  try {
    const result = (JSON.parse(out) as { result?: { computerUse?: unknown } }).result;
    return result?.computerUse && typeof result.computerUse === 'object' ? result.computerUse : null;
  } catch {
    return null;
  }
}

// The machine's room (omac worker load, #1202), read more often than the inventory so that a start is decided on it; null
// when it could not be read.
const loadOf = (omac: string) => workerJson<Record<string, unknown>>(omac, ['load']);

// The inventory a poll carries: its load says how old its reading is, in seconds of this machine's clock, so that the Core
// judges its freshness without comparing two clocks.
export const withLoadAge = (inventory: Record<string, unknown>, load: unknown, loadAt: number, now: number): Record<string, unknown> =>
  load && typeof load === 'object' ? { ...inventory, load: { ...(load as Record<string, unknown>), ageSeconds: Math.max(0, Math.round((now - loadAt) / 1000)) } } : inventory;

// The machine's health as its card in the Machines view shows it (#1365), the way GET /api/health reads this server's: CPU,
// memory and fullest disk as ratios, and the worst level under the default thresholds; its host and OS for its panel (#1772).
export type WorkerHealth = { cpu: number | null; memory: number | null; disk: number | null; level: Level; host: string; os: string };
export const healthSummary = (health: Health): WorkerHealth => ({
  cpu: health.cpu?.ratio ?? null,
  memory: health.memory?.ratio ?? null,
  disk: health.disks.length ? Math.max(...health.disks.map((disk) => disk.ratio)) : null,
  level: health.worst?.level ?? 'ok',
  host: health.host,
  os: health.os,
});

const healthReadings: HealthReadings = {};
const healthOf = (): Promise<WorkerHealth | null> => readHealth({ ...osDeps(), agents: () => null }, undefined, healthReadings).then(healthSummary, () => null);

// What the machine tidies up on its own, whether the Core answers or not (omac worker sweep).
const sweep = (omac: string) => void runBounded(omac, ['worker', 'sweep'], { seconds: 60, env: process.env });

const inventoryOf = async (omac: string): Promise<Record<string, unknown>> => (await workerJson<Record<string, unknown>>(omac, ['inventory'], 60)) ?? { protocol: PROTOCOL };

// The lessons proposed in this machine's omac.db before its tasks' reports carried them to the Core (#1906), sent to it by
// SEND, which answers the ids it took: kept in worker-lessons.json under STATE, never sent again. Nothing in omac.db changes.
export async function sendStrandedLessons(state: string, send: (lessons: StrandedLesson[]) => Promise<number[]>): Promise<number[]> {
  const file = path.join(state, 'omac.db');
  if (!fs.existsSync(file)) return [];
  const kept = path.join(state, 'worker-lessons.json');
  let taken: number[] = [];
  try {
    taken = JSON.parse(fs.readFileSync(kept, 'utf-8'));
  } catch {}
  const db = new DatabaseSync(file, { readOnly: true });
  let due: StrandedLesson[];
  try {
    due = strandedLessons(db).filter((lesson) => !taken.includes(lesson.id)).map(({ id, root, path: worktree, number, text }) => ({ id, root, path: worktree, number, text }));
  } finally {
    db.close();
  }
  if (!due.length) return [];
  const now = await send(due);
  writeAtomic(kept, JSON.stringify([...taken, ...now]), { mode: 0o600 });
  return now;
}

async function main() {
  await loadTaskServices();
  const conf = parseConf(fs.readFileSync(process.env.OMAC_WORKER_CONF ?? '', 'utf-8'));
  const omac = process.env.OMAC_SERVE_BIN ?? 'omac';
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = conf;
  if (!url || !token) throw new Error('the worker is not joined: omac worker join URL TOKEN');
  const memory = new Memory(path.join(process.env.OMAC_WORKER_STATE ?? '.', 'worker-orders.json'));
  const stop = new AbortController();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => stop.abort());

  const call = async (route: string, body: unknown, headers: Record<string, string> = {}): Promise<any> => {
    const response = await fetch(`${url}${route}`, { method: 'POST', headers: { ...headers, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.any([stop.signal, AbortSignal.timeout((POLL_SECONDS + 30) * 1000)]) });
    if (!response.ok) throw new Error(`${route}: ${response.status}`);
    return response.json();
  };

  const core: CoreCall = (route, body, { headers = {}, signal } = {}) => {
    const raw = body instanceof Uint8Array;
    return fetch(`${url}${route}`, {
      method: 'POST', body: raw ? body : JSON.stringify(body), signal: signal ? AbortSignal.any([stop.signal, signal]) : stop.signal,
      headers: { ...headers, authorization: `Bearer ${token}`, 'content-type': raw ? 'application/octet-stream' : 'application/json' },
    });
  };

  const running = new Set<string>();
  const tests = new TestReports(path.join(process.env.OMAC_WORKER_STATE ?? '.', 'worker-tests.json'));
  const answer = async (order: Received, result: Result) => {
    for (let attempt = 0; !stop.signal.aborted; attempt++) {
      try {
        await call('/api/worker/result', { order: order.id, epoch: order.epoch, code: result.code, out: result.out });
        return;
      } catch {
        await delay(Math.min(30_000, 1000 * 2 ** attempt), stop.signal);
      }
    }
  };
  // The pool an Align order just gave (#1813): sent at the next poll, not with the inventory 5 minutes later.
  let alignedPool: unknown = null;
  let driverFacts: unknown = null;
  const handle = async (order: Received) => {
    const kept = memory.get(order.id);
    if (kept) return answer(order, kept);
    const why = refusal(order);
    const carried = !why && MESSAGE_ORDERS.has(order.name) ? await carryUploads(order.args, (name) => askUpload(url, token, order, name), path.join(process.env.OMAC_WORKER_STATE ?? '.', 'uploads'), lostLine(omac)) : null;
    const input = !why && INPUT_ORDERS.has(order.name) ? await askInput(url, token, order).then((text) => ({ text }), (error: Error) => ({ lost: error.message })) : null;
    const result = why ? refused(why) : input && 'lost' in input ? inputLost(input.lost) : withUploadsLost(await runOrder(omac, carried ? { ...order, args: carried.args } : order, input?.text), carried?.lost ?? []);
    if (!READ_ORDERS.has(order.name)) memory.set(order.id, result);
    if (!why && GIT_ORDERS.has(order.name)) lookAgain(order.task);
    if (!why && AGENT_ORDERS.has(order.name) && result.code === 0) lookAtAgent(order.task);
    if (!why && order.name === 'test-run' && order.args[1]) tests.add(order.task, order.args[1]);
    await answer(order, result);
    if (!why && order.name === 'update' && result.code === 0) execFile(omac, ['worker', 'restart'], { timeout: 60_000 }, () => undefined);
    if (!why && order.name === 'pool-align') alignedPool = poolOfResult(result.out) ?? alignedPool;
    if (!why && order.name.startsWith('computer-use-')) driverFacts = computerUseOfResult(result.out) ?? driverFacts;
  };

  let watched: Watched[] = [];
  const relayed = new RelayMemory(path.join(process.env.OMAC_WORKER_STATE ?? '.', 'worker-relay.json'));
  const state = process.env.OMAC_WORKER_STATE ?? '.';
  const gitAt = new Map<string, Looked>();
  // An order that moved a task's git (a commit, a push): its git read at the next look, not GIT_SECONDS later (#1622).
  const lookAgain = (task: string) => {
    const seen = gitAt.get(task);
    if (seen) gitAt.set(task, { ...seen, at: 0 });
  };
  // An order that stopped or started a task's agent: whether it runs is read at the next look, one read gone before not sent
  // again meanwhile (#1964).
  const lookAtAgent = (task: string) => {
    const seen = gitAt.get(task);
    if (!seen) return;
    const { agent, ...facts } = seen.facts ?? {};
    gitAt.set(task, { ...seen, at: 0, facts: agent === 'gone' ? facts : seen.facts });
  };
  // The git and the front of each task (omac worker stats and front), read apart from the relay of its facts: a slow git or
  // a Tailscale that hangs never delays a question, a turn or a transcript. The tasks due are read together, each every
  // GIT_SECONDS, a new one at once; then the relays in front of their fronts follow the ports (at the daemon's start too).
  const look = async () => {
    for (; !stop.signal.aborted; await delay(LOOK_MS, stop.signal)) {
      const due = watched.filter((task) => Date.now() - (gitAt.get(task.task)?.at ?? 0) > GIT_SECONDS * 1000);
      await Promise.all(due.map(async (task) => gitAt.set(task.task, looked(gitAt.get(task.task), await gitOf(omac, task.path, task.session), Date.now()))));
      for (const task of gitAt.keys()) if (!watched.some((one) => one.task === task)) gitAt.delete(task);
      const ports = [...gitAt.values()].map((seen) => seen.port).filter((port): port is number => port !== null);
      for (const service of taskServices) service.sync(ports, watched, core);
    }
    for (const service of taskServices) service.close();
  };
  void look();
  // The facts of each task (its hooks, stream bridge, omac report, transcript, commands, tests), every RELAY_MS, with the
  // last git and front read (sent only when they changed: nextBatch compares them with the last ones applied).
  const relay = async () => {
    const send = (batch: EventBatch) => call('/api/worker/events', batch, { 'x-omac-task': encodeURI(batch.task) });
    while (!stop.signal.aborted) {
      const again = await relayRound({ state, watched, relayed, tests, gitOf: (task) => gitAt.get(task)?.facts ?? null, send, stopped: () => stop.signal.aborted });
      if (!again) await delay(RELAY_MS, stop.signal);
    }
  };
  void relay();

  sweep(omac);
  let inventory = await inventoryOf(omac);
  let inventoryAt = Date.now();
  let load = inventory.load;
  let loadAt = inventoryAt;
  let loadTriedAt = inventoryAt;
  let health = await healthOf();
  // The first poll asks without waiting: the tasks of this worker are known at once after a restart (an update), and their
  // relays and facts start again without the 25 s of a long poll that has no order.
  let tasksKnown = false;
  for (let failures = 0; !stop.signal.aborted;) {
    if (Date.now() - inventoryAt > INVENTORY_SECONDS * 1000) {
      sweep(omac);
      inventory = await inventoryOf(omac);
      inventoryAt = Date.now();
      if (inventory.load) [load, loadAt] = [inventory.load, inventoryAt];
      loadTriedAt = inventoryAt;
      health = await healthOf();
    } else if (Date.now() - loadTriedAt > LOAD_SECONDS * 1000) {
      const fresh = await loadOf(omac);
      loadTriedAt = Date.now();
      if (fresh) [load, loadAt] = [fresh, loadTriedAt];
      health = await healthOf();
    }
    try {
      if (alignedPool) [inventory, alignedPool] = [{ ...inventory, pool: alignedPool }, null];
      if (driverFacts) [inventory, driverFacts] = [{ ...inventory, computerUse: driverFacts }, null];
      const sent = withLoadAge(health ? { ...inventory, health } : inventory, load, loadAt, Date.now());
      const { orders, tasks } = (await call('/api/worker/poll', { inventory: sent, wait: tasksKnown ? POLL_SECONDS : 0 })) as { orders: Received[]; tasks?: Watched[] };
      failures = 0;
      if (!tasksKnown) void sendStrandedLessons(state, async (lessons) => ((await call('/api/worker/lessons', { lessons })) as { taken: number[] }).taken)
        .catch((error) => console.error(`omac worker: lessons: ${(error as Error).message}`));
      tasksKnown = true;
      watched = tasks ?? [];
      relayed.keepOnly(watched.map((task) => task.task));
      for (const order of orders) {
        if (running.has(order.id)) continue;
        running.add(order.id);
        void handle(order).finally(() => running.delete(order.id));
      }
    } catch (error) {
      if (stop.signal.aborted) break;
      console.error(`omac worker: ${(error as Error).message}`);
      await delay(Math.min(30_000, 1000 * 2 ** failures++), stop.signal);
    }
  }
}

// `token TASK EPOCH` (#1188, omac worker with-token): the setup-token of the account the VPS picked for TASK, asked with this
// worker's own token for the lease at EPOCH, printed on stdout for the agent's environment alone; never written here.
async function printToken(task: string, epoch: number) {
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = parseConf(fs.readFileSync(process.env.OMAC_WORKER_CONF ?? '', 'utf-8'));
  if (!url || !token) throw new Error('the worker is not joined: omac worker join URL TOKEN');
  const response = await fetch(`${url}/api/worker/token`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ task, epoch }), signal: AbortSignal.timeout(60_000) });
  const answer = (await response.json().catch(() => ({}))) as { token?: string; error?: string; output?: string };
  if (!response.ok || !answer.token) throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  process.stdout.write(answer.token);
}

// `memory TASK EPOCH DIR` (#1191, packages/code/lib/worker.sh worker_memory_fetch): the auto memory of TASK's project on the VPS, asked with
// this worker's token for the lease at EPOCH, laid in DIR, the task's cache: each file written when it differs, the ones the
// VPS does not have removed. Fails, and the Start with it, when the VPS gave none.
async function fetchMemory(task: string, epoch: number, dir: string) {
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = parseConf(fs.readFileSync(process.env.OMAC_WORKER_CONF ?? '', 'utf-8'));
  if (!url || !token) throw new Error('the worker is not joined: omac worker join URL TOKEN');
  if (!dir) throw new Error('no folder for the memory');
  const response = await fetch(`${url}/api/worker/memory`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ task, epoch }), signal: AbortSignal.timeout(60_000) });
  const answer = (await response.json().catch(() => ({}))) as { files?: { name?: unknown; base64?: unknown }[]; error?: string; output?: string };
  if (!response.ok || !Array.isArray(answer.files)) throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  layMemory(dir, answer.files);
}

// `env TASK EPOCH DIR…` (#1208, packages/code/lib/worker.sh worker_env_fetch): the .env files of TASK's project on the VPS, asked once with
// this worker's token for the lease at EPOCH, laid in each DIR (the project's clone, whose main stack reads them, then the
// worktree; packages/workers/core/workerEnv.ts: never over a file it has). The names laid on stdout; never their content. Fails, and the
// Start with it, when the VPS gave no answer. `env-order ORDER ROOT DIR…` (#2059): the same for an order of no task it is running.
const fetchEnv = (task: string, epoch: number, dirs: string[]) => layEnvOf({ task, epoch }, dirs);
async function layEnvOf(asked: { task: string; epoch: number } | { order: string; root: string }, dirs: string[]) {
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = parseConf(fs.readFileSync(process.env.OMAC_WORKER_CONF ?? '', 'utf-8'));
  if (!url || !token) throw new Error('the worker is not joined: omac worker join URL TOKEN');
  if (!dirs.length || dirs.some((dir) => !dir)) throw new Error('no folder for the .env files');
  const response = await fetch(`${url}/api/worker/env`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(asked), signal: AbortSignal.timeout(60_000) });
  const answer = (await response.json().catch(() => ({}))) as { files?: { name?: unknown; base64?: unknown }[]; error?: string; output?: string };
  if (!response.ok || !Array.isArray(answer.files)) throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  for (const dir of dirs) for (const name of layEnv(dir, answer.files)) process.stdout.write(`${path.join(dir, name)}\n`);
}

// `test-account TASK EPOCH` (#2060, packages/workers/lib/worker.sh worker_test_account_fetch): the test account of TASK's project on
// the VPS, asked at each launch of its agent with this worker's token for the lease at EPOCH, its lines on stdout, nothing when
// the project has none. Fails when the VPS gave no answer: an older one, or one out of reach.
async function printTestAccount(task: string, epoch: number) {
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = parseConf(fs.readFileSync(process.env.OMAC_WORKER_CONF ?? '', 'utf-8'));
  if (!url || !token) throw new Error('the worker is not joined: omac worker join URL TOKEN');
  const response = await fetch(`${url}/api/worker/test-account`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ task, epoch }), signal: AbortSignal.timeout(10_000) });
  const answer = (await response.json().catch(() => ({}))) as { text?: unknown; error?: string; output?: string };
  if (!response.ok || typeof answer.text !== 'string') throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  process.stdout.write(answer.text);
}

// `files TASK EPOCH [NAME DIR]` (#1529, packages/workers/lib/files.sh omac files): the files/ of TASK's project folder on the VPS,
// asked with this worker's token for the lease at EPOCH. Without NAME, their list on stdout (`name<TAB>size`); with it, that
// one file laid in DIR/NAME (mode 600) and its path on stdout. Never the folder whole.
async function fetchProjectFile(task: string, epoch: number, name: string, dir: string) {
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = parseConf(fs.readFileSync(process.env.OMAC_WORKER_CONF ?? '', 'utf-8'));
  if (!url || !token) throw new Error('the worker is not joined: omac worker join URL TOKEN');
  if (name && (!projectFileName(name) || !dir)) throw new Error(`not a file name of files/: ${name}`);
  const response = await fetch(`${url}/api/worker/files`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(name ? { task, epoch, name } : { task, epoch }), signal: AbortSignal.timeout(120_000) });
  const answer = (await response.json().catch(() => ({}))) as { files?: { name?: unknown; size?: unknown }[]; base64?: unknown; error?: string; output?: string };
  if (!response.ok) throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  if (!name) {
    if (!Array.isArray(answer.files)) throw new Error('the server gave no list');
    for (const file of answer.files) if (projectFileName(file.name)) process.stdout.write(`${file.name}\t${Number(file.size) || 0}\n`);
    return;
  }
  if (typeof answer.base64 !== 'string') throw new Error('the server gave no file');
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeAtomic(file, Buffer.from(answer.base64, 'base64'), { mode: 0o600 });
  process.stdout.write(`${file}\n`);
}

// `pool` and `pool-skill NAME DIR` (#1813, packages/workers/lib/pool.sh): the Core's pool of plugins and skills printed, or one
// of its folder skills laid in DIR whole.
async function askPool(what: 'pool' | 'pool-skill', name = '', dir = '') {
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = parseConf(fs.readFileSync(process.env.OMAC_WORKER_CONF ?? '', 'utf-8'));
  if (!url || !token) throw new Error('the worker is not joined: omac worker join URL TOKEN');
  if (what === 'pool-skill' && (!name || !dir)) throw new Error('pool-skill NAME DIR');
  const response = await fetch(`${url}/api/worker/${what}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(what === 'pool' ? {} : { name }), signal: AbortSignal.timeout(120_000) });
  const answer = (await response.json().catch(() => ({}))) as { manifest?: unknown; files?: { path?: unknown; base64?: unknown; mode?: unknown }[]; error?: string; output?: string };
  if (!response.ok) throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  if (what === 'pool') {
    if (!answer.manifest || typeof answer.manifest !== 'object') throw new Error('the server gave no pool');
    process.stdout.write(`${JSON.stringify(answer.manifest)}\n`);
    return;
  }
  if (!Array.isArray(answer.files)) throw new Error('the server gave no files');
  layPoolSkill(dir, answer.files);
}

// The orders that carry a message the agent reads, whose `Image:`/`File:` lines of the chat's uploads travel with it (#1664).
export const MESSAGE_ORDERS = new Set(['agent-send', 'agent-answer', 'task-start']);
// A line the cockpit adds for a file uploaded on the server (packages/cockpit/web/src/attachedFiles.ts chatLine).
const UPLOAD_LINE = /^(Image|File): (\/\S*\/uploads\/([^/\s]+))\s*$/;

// ARGS with each upload line of the server's STATE/uploads rewritten to the file FETCH gave, laid in DIR (mode 600). A file
// not given becomes the line LOST says (`image`|`file`, why), and `name: why` in `lost`: never left as a path the agent here
// cannot read.
export async function carryUploads(args: string[], fetch: (name: string) => Promise<Buffer>, dir: string, lost: (kind: string, reason: string) => string): Promise<{ args: string[]; lost: string[] }> {
  const failed: string[] = [];
  const laid = new Map<string, string | Error>();
  const carry = async (name: string): Promise<string | Error> => {
    try {
      if (!uploadFileName(name)) throw new Error(`not a file name of uploads/: ${name}`);
      const data = await fetch(name);
      const file = path.join(dir, name);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeAtomic(file, data, { mode: 0o600 });
      return file;
    } catch (error) {
      return error as Error;
    }
  };
  const carried: string[] = [];
  for (const arg of args) {
    const lines: string[] = [];
    for (const line of arg.split('\n')) {
      const match = UPLOAD_LINE.exec(line);
      if (!match) {
        lines.push(line);
        continue;
      }
      const [, kind, , name] = match;
      if (!laid.has(name)) laid.set(name, await carry(name));
      const got = laid.get(name)!;
      if (typeof got === 'string') {
        lines.push(`${kind}: ${got}`);
      } else {
        lines.push(lost(kind.toLowerCase(), got.message));
        failed.push(`${name}: ${got.message}`);
      }
    }
    carried.push(lines.join('\n'));
  }
  return { args: carried, lost: failed };
}

// RESULT with the uploads that could not travel (`uploadsLost`), for the Core to say in the cockpit; as is when there are
// none or its output is no primitive's JSON answer.
export function withUploadsLost(result: Result, lost: string[]): Result {
  if (!lost.length) return result;
  try {
    const answer = JSON.parse(result.out) as { result?: Record<string, unknown> };
    if (!answer || typeof answer !== 'object') return result;
    return { ...result, out: JSON.stringify({ ...answer, result: { ...(answer.result ?? {}), uploadsLost: lost } }) };
  } catch {
    return result;
  }
}

// The orders that read their stdin from the server (#1804): env-set, a secret typed in the cockpit, asked by askInput just
// before it runs and given to it on stdin only.
export const INPUT_ORDERS = new Set(['env-set']);

// The stdin of ORDER, asked with this worker's token for the lease of ORDER at its epoch (POST /api/worker/input, given once).
async function askInput(url: string, token: string, order: Received): Promise<string> {
  const response = await fetch(`${url}/api/worker/input`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ task: order.task, epoch: order.epoch, order: order.id }), signal: AbortSignal.timeout(60_000) });
  const answer = (await response.json().catch(() => ({}))) as { text?: unknown; error?: string; output?: string };
  if (!response.ok || typeof answer.text !== 'string') throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  return answer.text;
}

// An order whose stdin did not come: failed with why, run with nothing.
export const inputLost = (reason: string): Result => ({ code: 1, out: JSON.stringify({ ok: false, error: `the value did not reach the worker (${reason}): set it again` }) });

// The file NAME of the server's uploads, asked with this worker's token for the lease of ORDER at its epoch (#1664).
async function askUpload(url: string, token: string, order: Received, name: string): Promise<Buffer> {
  const response = await fetch(`${url}/api/worker/upload`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ task: order.task, epoch: order.epoch, name }), signal: AbortSignal.timeout(120_000) });
  const answer = (await response.json().catch(() => ({}))) as { base64?: unknown; error?: string; output?: string };
  if (!response.ok || typeof answer.base64 !== 'string') throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  return Buffer.from(answer.base64, 'base64');
}

// The line said to the agent for an upload that did not travel: the prompt upload-lost, as the bash gives it.
function lostLine(omac: string): (kind: string, reason: string) => string {
  let text: string | null = null;
  return (kind, reason) => {
    if (text === null) {
      try {
        text = execFileSync(omac, ['prompts', '--text', 'upload-lost'], { encoding: 'utf-8', timeout: 30_000 }).replace(/\n+$/, '');
      } catch {
        text = '{kind}: {reason}';
      }
    }
    return text.replaceAll('{kind}', kind).replaceAll('{reason}', reason);
  };
}

// The files the VPS gave laid in DIR: written when they differ, the others of DIR removed; a name outside DIR is left out.
export function layMemory(dir: string, files: { name?: unknown; base64?: unknown }[]) {
  const given = new Map<string, Buffer>();
  for (const file of files) {
    const name = memoryName(file.name);
    if (name && typeof file.base64 === 'string') given.set(name, Buffer.from(file.base64, 'base64'));
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of memoryListed(dir, '.')) if (!given.has(name)) fs.rmSync(path.join(dir, name), { force: true });
  for (const [name, data] of given) {
    const file = path.join(dir, name);
    let here: Buffer | null = null;
    try {
      here = fs.readFileSync(file);
    } catch {}
    if (here?.equals(data)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeAtomic(file, data, { mode: 0o600 });
  }
}

// `supervise REQUEST` (#1189, packages/agents/lib/supervise.sh supervise_worker_answer): a permission request of the agent of a task here,
// sent to the Core with this worker's token; the hook's answer it decided printed as is. Fails, so the hook never allows,
// when no answer came within the request's seconds.
async function askSupervisor(request: string) {
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = parseConf(fs.readFileSync(process.env.OMAC_WORKER_CONF ?? '', 'utf-8'));
  if (!url || !token) throw new Error('the worker is not joined: omac worker join URL TOKEN');
  const seconds = Number((JSON.parse(request) as { seconds?: number }).seconds) || 10;
  const response = await fetch(`${url}/api/worker/supervise`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: request, signal: AbortSignal.timeout(seconds * 1000) });
  const answer = (await response.json().catch(() => ({}))) as { ok?: boolean; answer?: string; error?: string; output?: string };
  if (!response.ok || answer.ok !== true || typeof answer.answer !== 'string') throw new Error(answer.error || answer.output || `the server answered ${response.status}`);
  process.stdout.write(answer.answer);
}

if (runAsCommand(import.meta) && process.argv[2] === 'supervise') {
  askSupervisor(process.argv[3] ?? '{}').catch((error) => {
    console.error(`omac worker: no decision of the Supervisor: ${error.message}`);
    process.exit(1);
  });
} else if (runAsCommand(import.meta) && process.argv[2] === 'memory') {
  fetchMemory(process.argv[3] ?? '', Number(process.argv[4]), process.argv[5] ?? '').catch((error) => {
    console.error(`omac worker: no memory of the project from the server: ${error.message}`);
    process.exit(1);
  });
} else if (runAsCommand(import.meta) && process.argv[2] === 'env') {
  fetchEnv(process.argv[3] ?? '', Number(process.argv[4]), process.argv.slice(5)).catch((error) => {
    console.error(`omac worker: no .env files of the project from the server: ${error.message}`);
    process.exit(1);
  });
} else if (runAsCommand(import.meta) && process.argv[2] === 'env-order') {
  layEnvOf({ order: process.argv[3] ?? '', root: process.argv[4] ?? '' }, process.argv.slice(5)).catch((error) => {
    console.error(`omac worker: no .env files of the project from the server: ${error.message}`);
    process.exit(1);
  });
} else if (runAsCommand(import.meta) && process.argv[2] === 'test-account') {
  printTestAccount(process.argv[3] ?? '', Number(process.argv[4])).catch((error) => {
    console.error(`omac worker: no answer from the server on the project's test account: ${error.message}`);
    process.exit(1);
  });
} else if (runAsCommand(import.meta) && process.argv[2] === 'files') {
  fetchProjectFile(process.argv[3] ?? '', Number(process.argv[4]), process.argv[5] ?? '', process.argv[6] ?? '').catch((error) => {
    console.error(`omac files: ${error.message}`);
    process.exit(1);
  });
} else if (runAsCommand(import.meta) && (process.argv[2] === 'pool' || process.argv[2] === 'pool-skill')) {
  askPool(process.argv[2], process.argv[3] ?? '', process.argv[4] ?? '').catch((error) => {
    console.error(`omac worker: no pool from the server: ${error.message}`);
    process.exit(1);
  });
} else if (runAsCommand(import.meta) && process.argv[2] === 'token') {
  printToken(process.argv[3] ?? '', Number(process.argv[4])).catch((error) => {
    console.error(`omac worker: no setup-token: ${error.message}`);
    process.exit(1);
  });
} else if (runAsCommand(import.meta)) {
  main().catch((error) => {
    console.error(`omac worker: ${error.message}`);
    process.exit(1);
  });
}
