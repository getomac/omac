// omac — what a worker reports of a task it runs, applied here (#1156, #1190, docs/WORKERS.md § 3.5). The worker's daemon sends,
// for each of its tasks, facts (its agent's turn, session, activity, process, transcript lines, commands, test output, the
// files of its auto memory) and declarations (a question, a plan, a permission it asks, a report and its attachments, a
// suggestion, a delivery request), never a state file's name nor a decision. Each event is checked against the task's lease
// and kept in omac.db (worker_events); the Core then writes the task's state itself, in the files packages/base/core/bus.ts, core/chat.ts,
// packages/agents/core/lane.ts and the bash read for a local task (a projection, as tasks.tsv is one), and decides its status and its
// report's question (packages/agents/core/lane.ts), each decision kept with the ids of the events it rests on.

import fs from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import type { DatabaseSync } from 'node:sqlite';
import { OUTPUT_MAX_DEFAULT, recordCommand } from '@omac/agents/commands.ts';
import { laneAgent, laneReport, readSaid } from '@omac/agents/lane.ts';
import { MEMORY_FILE_MAX, applyMemoryFact, memoryName, sha256, taskMemoryDir } from '@omac/agents/memory.ts';
import { Refused as LessonRefused, proposeLesson } from '@omac/conversation/lessons.ts';
import { Refused, acceptBatch, agentEnded, complete, leaseOf, projectRemoteTasks, turnHeard, type Batch, type GitFacts, type Lease } from './workers.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export type EventBatch = { task: string; epoch: number; seq: number; git?: GitFacts; events?: WorkerEvent[] };

// A fact or a declaration of the worker (docs/WORKERS.md § 3.5): `id` is `<seq of the batch>.<rank in it>`, `at` the time on
// the machine that saw it. A decision never comes from a worker: a batch that holds one is refused whole.
export type WorkerEvent = { id: string; at: number; kind: 'fact' | 'declaration' | 'decision'; type: string; source?: string; tool?: string; text?: string; data?: Record<string, unknown> };

// What an agent asks, as the lines the ask verb prints (agents/<s>.ask, stream/<s>/ask): `context`, `question`, one `choice` per
// option (its key, its label, the key typed to choose it), and `wait`, the kind of what it waits on (#1357: plan, question,
// permission), as Claude Code's tool or event said it.
export type Asked = { wait?: string; context?: string; question: string; choices: { key: string; label: string; value: string }[] };

// The proof folder of a task path, as packages/code/lib/proof.sh's proof_dir names it.
export const proofName = (taskPath: string) => taskPath.replace(/^\/+/, '').replaceAll('/', '-').replaceAll(':', '-');

const plainName = (name: string) => /^[A-Za-z0-9._-]{1,200}$/.test(name) && name !== '.' && name !== '..';


const writeText = (file: string, text: string) => writeAtomic(file, Buffer.from(text, 'utf-8'), { mode: 0o600, mkdir: true });
const removeFile = (file: string) => fs.rmSync(file, { force: true });
const oneLine = (value: unknown) => String(value ?? '').replace(/[\t\n\r]+/g, ' ');
const word = (value: unknown): string | null => (typeof value === 'string' && /^[A-Za-z0-9._:-]{1,200}$/.test(value) ? value : null);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const WAITS = new Set(['plan', 'question', 'permission']);

// The lines of an ask file as the agent's hook or its stream bridge writes them, read back; null when they ask nothing.
export function parseAsk(text: string): Asked | null {
  const asked: Asked = { question: '', choices: [] };
  let found = false;
  for (const row of text.split('\n')) {
    const [kind, ...fields] = row.split('\t');
    if (kind === 'wait' && WAITS.has(fields[0] ?? '')) {
      asked.wait = fields[0];
      found = true;
    } else if (kind === 'context') asked.context = fields.join(' ');
    else if (kind === 'question') {
      asked.question = fields.join(' ');
      found = true;
    } else if (kind === 'choice' && fields.length >= 2) asked.choices.push({ key: fields[0], label: fields[1], value: fields[2] ?? fields[0] });
  }
  return found ? asked : null;
}

export const askLines = (asked: Asked) =>
  [...(asked.wait ? [`wait\t${oneLine(asked.wait)}`] : []), ...(asked.context !== undefined ? [`context\t${oneLine(asked.context)}`] : []), ...(asked.question || !asked.wait ? [`question\t${oneLine(asked.question)}`] : []),
    ...asked.choices.map((choice) => `choice\t${oneLine(choice.key)}\t${oneLine(choice.label)}\t${oneLine(choice.value)}`)].join('\n') + '\n';

function askedOf(data: Record<string, unknown>): Asked | null {
  if (typeof data.question !== 'string' || !Array.isArray(data.choices) || data.choices.length > 20) return null;
  const choices = data.choices.filter(isObject).map((choice) => ({ key: String(choice.key ?? ''), label: String(choice.label ?? ''), value: String(choice.value ?? choice.key ?? '') }));
  if (choices.length !== data.choices.length) return null;
  return { ...(typeof data.wait === 'string' && WAITS.has(data.wait) ? { wait: data.wait } : {}), ...(typeof data.context === 'string' ? { context: data.context } : {}), question: data.question, choices };
}

// The transcript the Core keeps for a remote session: written at OFFSET (cut there first, so that a batch sent again writes
// the same bytes), then pinned as the agent's hooks pin a local one (transcripts/<session>, the file's path on its first line).
// The daily purge (#1846): STATE/remote/<worker> of a worker no longer paired (PAIRED, the workers of serve.devices) that
// holds no lease still going is removed whole (its transcripts, stacks, checks). The folders removed.
export function pruneRemoteDirs(db: DatabaseSync, dir: string, paired: Set<string>): string[] {
  const root = path.join(dir, 'remote');
  let names: string[] = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const holding = db.prepare("SELECT 1 FROM task_leases WHERE worker = ? AND state != 'released' LIMIT 1");
  const removed: string[] = [];
  for (const name of names) {
    if (!plainName(name) || paired.has(name) || holding.get(name)) continue;
    fs.rmSync(path.join(root, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

export const remoteTranscript = (dir: string, worker: string, session: string) => path.join(dir, 'remote', worker, 'transcripts', `${session}.jsonl`);

function writeTranscript(dir: string, held: Lease, offset: number, text: string, codex: boolean) {
  const file = remoteTranscript(dir, held.worker, codex ? held.session + '.codex' : held.session);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  if (offset > size) return;
  const fd = fs.openSync(file, fs.existsSync(file) ? 'r+' : 'w', 0o600);
  try {
    fs.ftruncateSync(fd, offset);
    fs.writeSync(fd, text, offset, 'utf-8');
  } finally {
    fs.closeSync(fd);
  }
  const pin = path.join(dir, 'transcripts', held.session);
  if ((fs.existsSync(pin) ? fs.readFileSync(pin, 'utf-8').split('\n')[0].trim() : '') !== file) writeAtomic(pin, Buffer.from(`${file}\n`), { mode: 0o600, mkdir: true });
}

const TEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TEST_OUTPUT_CHARS = 200_000;
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// What applying an event asks of the Core next: `agent`, its status decided again (laneAgent); `report`, its report's question
// (laneReport); `stack`, the task's row of remote-tasks written again; true, nothing more; false, the event is refused.
type Effect = 'agent' | 'report' | 'stack' | boolean;

// The chat of a start held for its environment on a worker (#1208): the steps and log ends its stack_note wrote there, kept
// here for `omac transcript` (stack_remote_progress_of, packages/code/lib/stack.sh).
export const remoteStackProgress = (dir: string, worker: string, taskPath: string) => path.join(dir, 'remote', worker, 'stack', `${proofName(taskPath)}.progress`);
const STACK_PROGRESS_LINES = 200;

// The last omac check of a task a worker runs (#1223): what its environment lacks there, a line each with its cause (missing
// variable, binary, library, registry login, a service down), shown by `omac check PATH` here (check_remote_report).
export const remoteCheck = (dir: string, worker: string, taskPath: string) => path.join(dir, 'remote', worker, 'check', `${proofName(taskPath)}.txt`);
const CHECK_LINES = 200;

// A fact the Core keeps for the task of the lease, its own writer deciding (#1158, #1190), in the file a local task's hook
// would have written: `turn`, `session`, `prompt`, `activity` of its agent, `settings` and `process` of its stream bridge,
// `transcript` lines; `stack`, the state of the environment its Start holds for (held, starting, failed…, with the reason),
// and `stack-progress`, what the chat of that hold shows (#1208); `check`, the last omac check there (#1223); `file`, a file its agent wrote or removed in the project's auto memory (#1191), applied to this server's
// memory of the project (packages/agents/core/memory.ts) against the version the task last reported of it; `test`, the output of a run of the
// Test button the worker ran for this task (the run itself is the order's answer), written where latestTest reads it; `command`, a command its agent ran, given to the commands journal.
// False when it is not one of these, or not about this task.
function applyFact(db: DatabaseSync, dir: string, held: Lease, event: WorkerEvent): Effect {
  const data = event.data ?? {};
  const session = held.session;
  if (event.type === 'test') {
    const id = String(data.id ?? '');
    if (!TEST_ID.test(id) || typeof data.output !== 'string') return false;
    const run = db.prepare('SELECT path FROM test_runs WHERE id = ?').get(id) as { path: string } | undefined;
    if (run?.path !== held.path) return false;
    writeAtomic(path.join(dir, 'tests', id, 'output'), Buffer.from(data.output.slice(-TEST_OUTPUT_CHARS), 'utf-8'), { mode: 0o600, mkdir: true });
    return true;
  }
  if (event.type === 'file') {
    const name = memoryName(data.name);
    if (!name || (data.gone !== true && typeof data.base64 !== 'string')) return false;
    const bytes = data.gone === true ? null : Buffer.from(data.base64 as string, 'base64');
    if (bytes && bytes.length > MEMORY_FILE_MAX) return false;
    applyMemoryFact(taskMemoryDir(db, dir, held.task), held.worker, { name, data: bytes }, memoryVersion(db, held, name));
    return true;
  }
  if (event.type === 'command') {
    if (typeof data.command !== 'string' || !data.command.trim()) return false;
    const started = number(data.started);
    const ended = number(data.ended);
    recordCommand(db, {
      path: held.path, command: data.command, exitCode: number(data.exit), failed: data.failed === true,
      durationMs: started !== null && ended !== null && ended >= started ? Math.round(ended - started) : null,
      output: typeof data.output === 'string' ? data.output : '',
    }, number(event.at) ?? Date.now() / 1000, OUTPUT_MAX_DEFAULT);
    return true;
  }
  if (event.type === 'stack') {
    if (data.state === null) return 'stack';
    return word(data.state) && typeof data.reason === 'string' ? 'stack' : false;
  }
  if (event.type === 'check') {
    const file = remoteCheck(dir, held.worker, held.path);
    if (data.text === null) return (removeFile(file), true);
    if (typeof data.text !== 'string') return false;
    writeText(file, data.text.split('\n').slice(-CHECK_LINES).join('\n'));
    return true;
  }
  if (event.type === 'stack-progress') {
    const file = remoteStackProgress(dir, held.worker, held.path);
    if (data.text === null) return (removeFile(file), true);
    if (typeof data.text !== 'string') return false;
    writeText(file, data.text.split('\n').slice(-STACK_PROGRESS_LINES).join('\n'));
    return true;
  }
  if (!session) return false;
  if (event.type === 'turn') {
    const file = path.join(dir, 'agents', session);
    if (data.state === null) return (removeFile(file), 'agent');
    const state = word(data.state);
    if (!state) return false;
    const fields = [state, Math.trunc(number(data.at) ?? event.at), word(data.session) ?? '-', word(String(data.turn ?? '')) ?? '-', Math.trunc(number(data.seq) ?? 0), word(data.by) ?? '-'];
    writeText(file, `${fields.join(' ')}\n`);
    return 'agent';
  }
  if (event.type === 'session') {
    const file = path.join(dir, 'agents', `${session}.session`);
    if (data.session === null) return (removeFile(file), 'agent');
    const value = word(data.session);
    return value ? (writeText(file, `${value}\n`), 'agent') : false;
  }
  if (event.type === 'prompt') {
    const file = path.join(dir, 'agents', `${session}.prompt`);
    if (data.at === null) return (removeFile(file), true);
    const at = number(data.at);
    return at !== null ? (writeText(file, `${Math.trunc(at)}\n`), true) : false;
  }
  if (event.type === 'activity') {
    const file = path.join(dir, 'activity', session);
    if (data.kind === null) return (removeFile(file), true);
    return word(data.kind) ? (writeText(file, JSON.stringify(data)), true) : false;
  }
  if (event.type === 'settings') {
    const file = path.join(dir, 'stream', session, 'settings');
    if (data.mode === null) return (removeFile(file), true);
    return typeof data.mode === 'string' ? (writeText(file, `${oneLine(data.mode)}\t${oneLine(data.model)}\n`), true) : false;
  }
  if (event.type === 'process') {
    const file = path.join(dir, 'stream', session, 'fallen');
    if (data.state === 'running') return (removeFile(file), true);
    return data.state === 'stopped' ? (writeText(file, `${oneLine(data.reason)}\n`), true) : false;
  }
  if (event.type === 'transcript') {
    const offset = number(data.offset);
    if (offset === null || offset < 0 || typeof data.text !== 'string') return false;
    writeTranscript(dir, held, offset, data.text, data.codex === true);
    return true;
  }
  return false;
}

// The version (sha256) of the memory file NAME the task of the lease last reported at its epoch; null when it reported none,
// or its removal.
function memoryVersion(db: DatabaseSync, held: Lease, name: string): string | null {
  const row = db.prepare("SELECT data FROM worker_events WHERE task = ? AND epoch = ? AND kind = 'fact' AND type = 'file' AND json_extract(data, '$.name') = ? ORDER BY received DESC, rowid DESC LIMIT 1")
    .get(held.task, held.epoch, name) as { data: string } | undefined;
  const sha = row ? JSON.parse(row.data).sha256 : null;
  return typeof sha === 'string' ? sha : null;
}

const PROOF_OWN = new Set(['report.json', 'reports.jsonl', 'pages']);

// A lesson an agent proposed on a worker before its report carried lessons to the Core (#1906): the worker's own id, the
// checkout, the worktree and the issue it was proposed at there.
export type StrandedLesson = { id: number; root: string; path: string; number: number | null; text: string };

// The task on this server a lesson stranded on WORKER was proposed for, as ROOT#N: by the lease still held at its worktree,
// else by its issue and its branch (the worktree's folder name, which a released lease keeps), else by its issue and the
// name of its repo's folder when one task alone matches. Null when none does.
function strandedTask(db: DatabaseSync, worker: string, lesson: StrandedLesson): string | null {
  const live = db.prepare('SELECT task FROM task_leases WHERE worker = ? AND path = ? AND path != \'\'').get(worker, lesson.path) as { task: string } | undefined;
  if (live) return live.task;
  if (!lesson.number) return null;
  const rows = (db.prepare('SELECT task, branch FROM task_leases').all() as { task: string; branch: string }[]).filter((row) => row.task.endsWith(`#${lesson.number}`));
  const byBranch = rows.filter((row) => row.branch && row.branch === path.basename(lesson.path));
  if (byBranch.length === 1) return byBranch[0].task;
  const byRepo = rows.filter((row) => path.basename(row.task.slice(0, row.task.lastIndexOf('#'))) === path.basename(lesson.root));
  return byRepo.length === 1 ? byRepo[0].task : null;
}

// The lessons stranded on WORKER, proposed here at their task's checkout when it is found (a duplicate dropped, one refused
// left out). The worker's ids taken, for it not to send them again; one whose task is not found is sent again at its next start.
export function takeStrandedLessons(db: DatabaseSync, worker: string, lessons: StrandedLesson[], at: number): number[] {
  const taken: number[] = [];
  for (const lesson of lessons) {
    const task = strandedTask(db, worker, lesson);
    if (!task) continue;
    const cut = task.lastIndexOf('#');
    try {
      proposeLesson(db, { root: task.slice(0, cut), text: lesson.text, source: 'agent', path: lesson.path, number: lesson.number }, at);
    } catch (error) {
      if (!(error instanceof LessonRefused)) throw error;
    }
    taken.push(lesson.id);
  }
  return taken;
}

// The lessons a report of the agent of the lease proposes (omac report --lesson on the worker, #1906), proposed here at the
// task's checkout on this server with its issue and path, as a local task's are: a duplicate is dropped, one refused (a
// secret) left out. The ids proposed.
export function proposeReportLessons(db: DatabaseSync, held: Lease, report: Record<string, unknown>, at: number): number[] {
  const cut = held.task.lastIndexOf('#');
  const number = Number(held.task.slice(cut + 1));
  const proposed: number[] = [];
  for (const text of Array.isArray(report.lessons) ? report.lessons : []) {
    if (typeof text !== 'string') continue;
    try {
      const id = proposeLesson(db, { root: held.task.slice(0, cut), text, source: 'agent', path: held.path, number: Number.isSafeInteger(number) && number > 0 ? number : null }, at);
      if (id !== null) proposed.push(id);
    } catch (error) {
      if (!(error instanceof LessonRefused)) throw error;
    }
  }
  return proposed;
}

// The report the agent of the lease declared (omac report on the worker), written as proof_report_write writes it here:
// report.json, a line of reports.jsonl when it is a new report (another time or status than the last), its pages.
function writeReport(folder: string, report: Record<string, unknown>) {
  writeText(path.join(folder, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const log = path.join(folder, 'reports.jsonl');
  let last: Record<string, unknown> = {};
  try {
    last = JSON.parse(fs.readFileSync(log, 'utf-8').trimEnd().split('\n').pop() || '{}');
  } catch {}
  if (last.at !== report.at || last.status !== report.status) fs.appendFileSync(log, `${JSON.stringify(report)}\n`, { mode: 0o600 });
  const pages = path.join(folder, 'pages');
  const known = fs.existsSync(pages) ? fs.readFileSync(pages, 'utf-8').split('\n') : [];
  const added = (Array.isArray(report.pages) ? report.pages : []).map(oneLine).filter((page, at, all) => page && !known.includes(page) && all.indexOf(page) === at);
  if (added.length) fs.appendFileSync(pages, `${added.join('\n')}\n`, { mode: 0o600 });
}

// A declaration of the agent of the lease, relayed as it said it, kept where a local task's would be: what it asks
// (`question`, `plan`, `permission`, by its hook or its stream bridge: `channel`), its next-prompt `suggestion`, its `report`
// and each `attachment` of it, the `deliver` request of its stop. False when it is not one of these, or not about this task.
function applyDeclaration(dir: string, held: Lease, event: WorkerEvent): Effect {
  const data = event.data ?? {};
  const session = held.session;
  const folder = path.join(dir, 'proof', proofName(held.path));
  if (event.type === 'question' || event.type === 'plan' || event.type === 'permission') {
    if (!session || (data.channel !== 'hook' && data.channel !== 'stream')) return false;
    const file = data.channel === 'hook' ? path.join(dir, 'agents', `${session}.ask`) : path.join(dir, 'stream', session, 'ask');
    const effect = data.channel === 'hook' ? 'agent' : true;
    if (data.question === null) return (removeFile(file), effect);
    const asked = askedOf(data);
    return asked ? (writeText(file, askLines(asked)), effect) : false;
  }
  if (event.type === 'suggestion') {
    if (!session) return false;
    const file = path.join(dir, 'stream', session, 'suggestion');
    if (typeof data.text !== 'string' || !data.text) return (removeFile(file), true);
    writeText(file, JSON.stringify({ text: data.text, at: Math.trunc(number(data.at) ?? event.at) }));
    return true;
  }
  if (event.type === 'report') {
    if (data.report === null) return (removeFile(path.join(folder, 'report.json')), true);
    if (!isObject(data.report) || typeof data.report.status !== 'string') return false;
    writeReport(folder, data.report);
    return 'report';
  }
  if (event.type === 'attachment') {
    const name = typeof data.name === 'string' ? data.name : '';
    if (!plainName(name) || PROOF_OWN.has(name) || /\.(tmp|new)$/.test(name)) return false;
    if (data.gone === true) return (removeFile(path.join(folder, name)), true);
    if (typeof data.base64 !== 'string') return false;
    if (data.offset === undefined) return (writeAtomic(path.join(folder, name), Buffer.from(data.base64, 'base64'), { mode: 0o600, mkdir: true }), true);
    return addPiece(folder, name, Buffer.from(data.base64, 'base64'), data.offset, data.size);
  }
  if (event.type === 'deliver') {
    const asked = String(data.asked ?? '0');
    if (data.path !== held.path || !/^[0-9]{1,20}$/.test(asked)) return false;
    writeText(path.join(dir, 'deliver', `${crc32(held.path)}.request`), `${held.path}\t${asked}\n`);
    return true;
  }
  return false;
}

// A piece of an attachment the worker sends in pieces (nextBatch, packages/workers/core/worker.ts): gathered in .NAME.part, which no name the
// cockpit serves matches, and NAME once whole. A piece sent again (its batch applied, the answer lost) replaces what it
// covers; one past a gap is left out. The worker starts the file again from its first piece when it changed.
export function addPiece(folder: string, name: string, piece: Buffer, offset: unknown, size: unknown): Effect {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || (offset as number) < 0) return false;
  const part = path.join(folder, `.${name}.part`);
  if (offset === 0) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    fs.writeFileSync(part, piece, { mode: 0o600 });
  } else {
    let held = -1;
    try {
      held = fs.statSync(part).size;
    } catch {}
    if (held < (offset as number)) return false;
    fs.truncateSync(part, offset as number);
    fs.appendFileSync(part, piece);
  }
  if ((offset as number) + piece.length >= (size as number)) fs.renameSync(part, path.join(folder, name));
  return true;
}

const KEPT_DAYS = 30;
const BULKY = ['text', 'base64', 'output'];

// What omac.db keeps of an event: its data without the bulk the state dir holds (a transcript's lines, an attachment's
// bytes, an output), each replaced by its size; bytes also by their sha256, the version a memory file was reported at.
function keptData(data: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (BULKY.includes(key) && typeof value === 'string') kept[`${key}Bytes`] = Buffer.byteLength(value);
    else kept[key] = value;
    if (key === 'base64' && typeof value === 'string') kept.sha256 = sha256(Buffer.from(value, 'base64'));
  }
  return kept;
}

function keep(db: DatabaseSync, held: Lease, row: { id: string; kind: string; type: string; at: number; source?: string; tool?: string; data: Record<string, unknown>; basis?: string[] }, received: number) {
  db.prepare('INSERT OR REPLACE INTO worker_events (task, epoch, id, kind, type, at, received, source, tool, data, basis) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(held.task, held.epoch, row.id, row.kind, row.type, row.at, received, row.source ?? '', row.tool ?? '', JSON.stringify(row.data), JSON.stringify(row.basis ?? []));
}

// The events and decisions omac.db keeps of TASK, oldest first.
export function workerEvents(db: DatabaseSync, task: string): { epoch: number; id: string; kind: string; type: string; data: Record<string, unknown>; basis: string[] }[] {
  return (db.prepare('SELECT epoch, id, kind, type, data, basis FROM worker_events WHERE task = ? ORDER BY received, rowid').all(task) as { epoch: number; id: string; kind: string; type: string; data: string; basis: string }[])
    .map((row) => ({ ...row, data: JSON.parse(row.data), basis: JSON.parse(row.basis) }));
}

// The agent of the session SESSION runs no more: what it said it does and asks is taken off here, as agent_stop does for an
// agent of this machine (packages/agents/lib/sess.sh). Its conversation stays. True when it was in the middle of its turn.
function agentOff(dir: string, session: string): boolean {
  const said = session ? readSaid(dir, session)?.status : undefined;
  if (session) for (const file of [['agents', session], ['agents', `${session}.ask`], ['activity', session], ['stream', session, 'ask']]) removeFile(path.join(dir, ...file));
  return said === 'working' || said === 'blocked';
}

// What an order of no task answered, given to the brick that sent it (#2059), the server restarted since or not; its row goes.
export type OrderAnswer = { id: string; worker: string; args: string[]; code: number; out: string };
const ORDER_ANSWERS = new Map<string, (answer: OrderAnswer) => void>();
export function registerOrderAnswer(name: string, tell: (answer: OrderAnswer) => void) {
  ORDER_ANSWERS.set(name, tell);
}

// Told that an order of the name given was answered, whether a job still waits for that answer or not (#2119).
const ANSWER_LISTENERS = new Map<string, () => void>();
export function onOrderAnswered(name: string, tell: () => void) {
  ANSWER_LISTENERS.set(name, tell);
}

// The answer of WORKER to an order (complete): an agent-stop it answered ends the agent's status here too, even when it found
// none to stop (#1964). False when the answer is refused. MOVED is told when the task's agent changed.
export function answerOrder(db: DatabaseSync, dir: string, worker: string, answer: { order: string; epoch: number; code: number; out: string }, at: number, moved: () => void = () => undefined): boolean {
  const asked = db.prepare('SELECT name, task FROM worker_orders WHERE id = ?').get(answer.order) as { name: string; task: string } | undefined;
  const before = asked && leaseOf(db, asked.task)?.git.agent;
  if (!complete(db, answer.order, worker, answer.epoch, answer.code, answer.out, at)) return false;
  const told = ORDER_ANSWERS.get(asked!.name);
  if (told) {
    const args = JSON.parse((db.prepare('SELECT args FROM worker_orders WHERE id = ?').get(answer.order) as { args: string }).args) as string[];
    db.prepare('DELETE FROM worker_orders WHERE id = ?').run(answer.order);
    told({ id: answer.order, worker, args, code: answer.code, out: answer.out });
    return true;
  }
  const held = leaseOf(db, asked!.task);
  if (answer.code === 0 && asked!.name === 'agent-stop' && held?.worker === worker && held.epoch === answer.epoch) agentOff(dir, held.session);
  projectRemoteTasks(db, dir);
  if (held && held.git.agent !== before) moved();
  ANSWER_LISTENERS.get(asked!.name)?.();
  return true;
}

export type Applied = { batch: Batch; refused: string[]; seq?: number };

// One batch of a worker for one of its tasks: applied in order when acceptBatch takes it, else left whole. A batch that holds a
// decision is refused (Refused: 400): the Core alone decides. An event of another type, or about another task, is refused
// alone (named in the answer); the others are kept and applied, then the Core decides the task's status and its report's
// question from them (packages/agents/core/lane.ts), each decision kept with the ids of its events. A duplicate is answered with the last
// number applied, so that a worker that lost its count goes on past it. GITMOVED is told when the task's git facts changed (a
// commit or a push on the worker), for the state to be rebuilt at once rather than at the next tick (#1622). A worker that no
// longer sees the agent's process ends its status here (#1964).
export function applyEvents(db: DatabaseSync, dir: string, worker: string, batch: EventBatch, { gitMoved }: { gitMoved?: () => void } = {}): Applied {
  if ((batch.events ?? []).some((event) => event.kind !== 'fact' && event.kind !== 'declaration')) throw new Refused('a worker reports facts and declarations, never a decision: the Core decides');
  const before = leaseOf(db, batch.task);
  const verdict = acceptBatch(db, worker, batch.task, batch.epoch, batch.seq, batch.git);
  if (verdict === 'duplicate') return { batch: verdict, refused: [], seq: before?.seq ?? 0 };
  if (verdict !== 'applied') return { batch: verdict, refused: [] };
  let held = leaseOf(db, batch.task)!;
  const received = Date.now() / 1000;
  const refused: string[] = [];
  const said: string[] = [];
  const reported: { id: string; report: Record<string, unknown> }[] = [];
  let stacked = false;
  const starting = !turnHeard(db, held);
  for (const event of batch.events ?? []) {
    const effect = event.kind === 'fact' ? applyFact(db, dir, held, event) : applyDeclaration(dir, held, event);
    if (effect === false) {
      refused.push(`event ${event.id}`);
      continue;
    }
    keep(db, held, { ...event, data: keptData(event.data ?? {}) }, received);
    if (effect === 'agent') said.push(event.id);
    if (effect === 'stack') stacked = true;
    if (effect === 'report') reported.push({ id: event.id, report: event.data!.report as Record<string, unknown> });
  }
  for (const one of reported) proposeReportLessons(db, held, one.report, received);
  if (said.length && laneAgent(dir, held.session)) {
    const status = readSaid(dir, held.session);
    keep(db, held, { id: `${batch.seq}.status`, kind: 'decision', type: 'status', at: received, data: { status: status?.status ?? '', question: status?.question ?? '' }, basis: said }, received);
  }
  const last = reported.at(-1);
  if (last && laneReport(dir, held.path, last.report)) {
    keep(db, held, { id: `${batch.seq}.report`, kind: 'decision', type: 'report', at: received, data: { status: last.report.status, question: last.report.question ?? '' }, basis: [last.id] }, received);
  }
  db.prepare('DELETE FROM worker_events WHERE (task = ? AND epoch < ?) OR received < ?').run(held.task, held.epoch, received - KEPT_DAYS * 86400);
  if (batch.git?.agent === 'gone') {
    agentEnded(db, { ...held, git: before?.git ?? {} }, agentOff(dir, held.session));
    held = leaseOf(db, batch.task)!;
  }
  const moved = JSON.stringify(before?.git ?? {}) !== JSON.stringify(held.git);
  if (stacked || moved || (starting && turnHeard(db, held))) projectRemoteTasks(db, dir);
  if (moved) gitMoved?.();
  return { batch: verdict, refused };
}
