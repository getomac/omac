// omac — what the chat and the screen follow: an agent's transcript read by
// `omac transcript`, what it does now, its pane's frames, and the captures of
// a task's proof directory.

import fs from 'node:fs';
import path from 'node:path';
import { shellMessages } from '@omac/agents/shell.ts';
import { decisionMessages } from './decisions.ts';
import { db, DOMAINS, STATE, omac, readText, snapshot } from '@omac/base/state.ts';
import { known } from '@omac/base/actions.ts';
import { TranscriptReader, plansFallback } from './transcript.ts';
import { chatDelta, fileChanges, fileStamp } from './conversation/index.ts';

export { chatDelta, fileChanges, fileStamp };
export type { FileStamp } from './conversation/index.ts';

type Messages = { source: string; file?: string; messages: any[]; [key: string]: any };
type Found = [kind: string, file: string];

// The last read of each worktree's transcript, read again only when it
// changed, by one reader at a time (core/transcript.ts: only the lines
// appended are parsed). A read that fails gives the last one
// that did not, marked stale: the chat keeps what it shows. The readers of
// the PARSERS_KEPT transcripts read last are kept, and a transcript gone
// drops its own: a worktree removed leaves nothing behind.
const PARSERS_KEPT = 32;
// A chat opened asks for its transcript twice at once (/api/transcript and /api/chat): one
// `omac transcript --find` answers both, and any other asked within FIND_FRESH_MS.
const FIND_FRESH_MS = 3000;

class Transcripts {
  private cache = new Map<string, { stamp: string; data: Messages }>();
  private readers = new Map<string, Promise<unknown>>();
  private parsers = new Map<string, TranscriptReader>();
  private finds = new Map<string, { at: number; found: Promise<Found | null> }>();
  // The last conversation given with its shell commands: the same object while neither changed, so
  // that a chat's stream has nothing to compare.
  private merged = new Map<string, { agent: Messages; shell: any[]; data: Messages }>();

  // "kind", "file" of PATH's transcript ("", "" without one); null when
  // `omac transcript --find` failed, so the caller keeps what it found before.
  // The transcript the task's agent pinned is read here every time, no shell:
  // the shell (`omac transcript --find`) only looks for a task without one,
  // and of those searches, one begun less than FRESH ms ago is shared, unless
  // the file it found is gone since (a transcript removed with its worktree, a
  // session cleared); 0 always looks again.
  async find(path: string, fresh = FIND_FRESH_MS): Promise<Found | null> {
    const pinned = await pinnedTranscript(path);
    if (pinned) return pinned;
    const known = this.finds.get(path);
    if (known && Date.now() - known.at < fresh) {
      const result = await known.found;
      if (result === null || !result[1] || fs.existsSync(result[1])) return result;
      if (this.finds.get(path) === known) this.finds.delete(path);
    }
    const found = this.lookFor(path);
    const entry = { at: Date.now(), found };
    this.finds.set(path, entry);
    // A search that failed, or found nothing (a conversation about to begin), is shared only while
    // it runs: the next look asks again, a transcript may have appeared meanwhile.
    void found.then((result) => {
      if ((result === null || !result[1]) && this.finds.get(path) === entry) this.finds.delete(path);
    });
    for (const [other, { at }] of this.finds) if (Date.now() - at >= FIND_FRESH_MS) this.finds.delete(other);
    return found;
  }

  private async lookFor(path: string): Promise<Found | null> {
    const { code, out } = await omac(['transcript', '--find', path], { timeout: 30, data: true });
    if (code !== 0) return null;
    if (!out.includes('\t')) return ['', ''];
    const at = out.indexOf('\t');
    return [out.slice(0, at), out.slice(at + 1)];
  }

  private cached(path: string, stamp: string): Messages | null {
    const hit = this.cache.get(path);
    return hit && hit.stamp === stamp ? hit.data : null;
  }

  private stale(path: string, why: string): Messages {
    const hit = this.cache.get(path);
    const data: Messages = hit ? { ...hit.data } : { source: '', file: '', messages: [] };
    data.stale = true;
    data.error = (why || 'omac transcript did not answer').slice(-300);
    return data;
  }

  // The transcript's messages, the shell commands run on the worktree and the decisions the companion relayed to it since the conversation
  // shown began (conversationSince): those run for the conversation before are not this one's. They push out the first
  // messages of the conversation, never those the product added to it (a companion's threads, #2073).
  // `starting` when a new conversation was launched (its pin empty) and nothing is written yet.
  async read(path: string, found?: Found | null): Promise<Messages> {
    let data = await this.readAgent(path, found);
    const extra = EXTRA ? await EXTRA(path, data.messages ?? []).catch(() => null) : null;
    if (extra && extra !== data.messages) data = this.withExtra(path, data, extra);
    const pin = await pinnedAt(path);
    if (!data.file && pin?.empty) data = { ...data, starting: true };
    const since = conversationSince(data.messages, pin?.at ?? null);
    const kept = [...shellMessages(db(), STATE, path, true, since === null ? null : since - 2), ...decisionMessages(db(), path, since === null ? null : since - 2)];
    if (!kept.length) return data;
    const known = this.merged.get(path);
    if (known && known.agent === data && sameMessages(known.shell, kept)) return known.data;
    const merged = { ...data, messages: withShell(data.messages, kept).slice(-Math.max(400, data.messages.length)) };
    this.merged.delete(path);
    this.merged.set(path, { agent: data, shell: kept, data: merged });
    for (const oldest of this.merged.keys()) {
      if (this.merged.size <= PARSERS_KEPT) break;
      this.merged.delete(oldest);
    }
    return merged;
  }

  // The conversation of PATH with what the product added (EXTRA): the same object while neither changed.
  private extras = new Map<string, { agent: Messages; messages: any[]; data: Messages }>();
  private withExtra(path: string, agent: Messages, messages: any[]): Messages {
    const known = this.extras.get(path);
    if (known && known.agent === agent && known.messages === messages) return known.data;
    const data = { ...agent, messages };
    this.extras.delete(path);
    this.extras.set(path, { agent, messages, data });
    for (const oldest of this.extras.keys()) {
      if (this.extras.size <= PARSERS_KEPT) break;
      this.extras.delete(oldest);
    }
    return data;
  }

  // Another conversation shown with PATH's (#1801: a thread's fork of a companion), its FILE read as KIND, under its own KEY.
  async readOther(key: string, file: string, root: string, kind = 'claude'): Promise<Messages> {
    return this.readAgent(key, [kind, file], root);
  }

  // PATH's own conversation, without what the product adds to it (EXTRA) nor the shell commands and decisions.
  async readOwn(path: string): Promise<Messages> {
    return this.readAgent(path);
  }

  private async readAgent(path: string, found?: Found | null, root = path): Promise<Messages> {
    found = found ?? (await this.find(path));
    if (found === null) return this.stale(path, 'omac transcript --find failed');
    const [kind, file] = found;
    const stamp = file ? fileStamp(file) : null;
    if (!stamp) {
      this.parsers.delete(path);
      this.cache.delete(path);
      return { source: '', file: '', messages: [] };
    }
    const hit = this.cached(path, stamp.key);
    if (hit) return hit;
    const previous = this.readers.get(path) ?? Promise.resolve();
    const reading = previous.then(async () => {
      const again = this.cached(path, stamp.key);
      if (again) return again;
      let parser = this.parsers.get(path);
      this.parsers.delete(path);
      if (!parser || parser.file !== file || parser.kind !== kind) parser = new TranscriptReader(file, kind, root, false, plansFallback());
      this.parsers.set(path, parser);
      for (const oldest of this.parsers.keys()) {
        if (this.parsers.size <= PARSERS_KEPT) break;
        this.parsers.delete(oldest);
      }
      let data: Messages;
      try {
        data = (await parser.read()).data;
      } catch (error) {
        this.parsers.delete(path);
        return this.stale(path, error instanceof Error ? error.message : String(error));
      }
      this.cache.set(path, { stamp: stamp.key, data });
      return data as Messages;
    });
    this.readers.set(path, reading.catch(() => {}));
    return reading;
  }
}

export const TRANSCRIPTS = new Transcripts();

// What a product adds to the conversation of PATH, given its MESSAGES (#1801: the forks of a companion's threads, read
// after it): the messages to show, the same array while nothing changed; null to show PATH's alone.
export type TranscriptsExtra = (path: string, messages: any[]) => Promise<any[] | null>;
let EXTRA: TranscriptsExtra | null = null;
export function setTranscriptsExtra(extra: TranscriptsExtra) {
  EXTRA = extra;
}

const sameMessages = (a: Record<string, any>[], b: Record<string, any>[]) =>
  a.length === b.length && a.every((message, at) => {
    const keys = Object.keys(message);
    return keys.length === Object.keys(b[at]).length && keys.every((key) => message[key] === b[at][key]);
  });

// The conversation with the shell commands run meanwhile, each before the first message written
// after it. The transcript's messages keep their order, one without a time stays where it is.
export function withShell<M extends { time?: number | null }>(messages: M[], shell: M[]): M[] {
  const commands = [...shell].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  const out: M[] = [];
  let next = 0;
  for (const message of messages) {
    if (typeof message.time === 'number') {
      while (next < commands.length && (commands[next].time ?? 0) < message.time) out.push(commands[next++]);
    }
    out.push(message);
  }
  return out.concat(commands.slice(next));
}

// When the conversation shown began, in epoch seconds: its first message, or the pin of its
// agent's transcript (transcripts/<agent>, written empty when a new conversation is launched,
// sess_transcript_fresh, then with the file by the agent's hooks), the earlier of the two. Null
// when neither is known: a worktree without an agent shows every shell command run there.
export function conversationSince(messages: { time?: number | null }[], pinnedAt: number | null): number | null {
  const times = messages.map((message) => message.time).filter((time): time is number => typeof time === 'number');
  const began = times.length ? Math.min(...times) : null;
  if (began === null) return pinnedAt;
  return pinnedAt === null ? began : Math.min(began, pinnedAt);
}

async function pinnedAt(taskPath: string): Promise<{ at: number; empty: boolean } | null> {
  const tasks = ((await DOMAINS.tasks.read()) ?? []) as Record<string, string>[];
  const agent = tasks.find((task) => task.path === taskPath)?.agent ?? '';
  if (!agent || agent === '-' || agent.includes('/')) return null;
  try {
    const stat = fs.statSync(path.join(STATE, 'transcripts', agent));
    return { at: stat.mtimeMs / 1000, empty: stat.size === 0 };
  } catch {
    return null;
  }
}

// The transcript the agent of TASKPATH's row pins (transcripts/<agent>, packages/agents/lib/sess.sh): what
// `omac transcript --find` would take for a worktree, without the shell; for a main checkout,
// its chat shows the conversation whose status the row shows (`--find` takes the orchestrator's,
// the row the most urgent session there). Null without a pin, or with one that names no file yet
// (a conversation about to begin, sess_transcript_fresh).
async function pinnedTranscript(taskPath: string): Promise<Found | null> {
  const tasks = ((await DOMAINS.tasks.read()) ?? []) as Record<string, string>[];
  const agent = tasks.find((task) => task.path === taskPath)?.agent ?? '';
  if (!agent || agent === '-' || agent.includes('/')) return null;
  const file = (readText(path.join(STATE, 'transcripts', agent)) ?? '').split('\n')[0].trim();
  if (!file || !fs.existsSync(file)) return null;
  return [file.endsWith('.codex.jsonl') ? 'codex' : 'claude', file];
}


export function chatActivity(agent: string) {
  if (!agent || agent.includes('/')) return null;
  let now: any;
  try {
    now = JSON.parse(fs.readFileSync(path.join(STATE, 'activity', agent), 'utf-8'));
  } catch {
    return null;
  }
  if (!now || typeof now !== 'object' || typeof now.since !== 'number') return null;
  return { ...now, age: Math.max(0, Date.now() / 1000 - now.since) };
}

// What the chat's stream sends of the agent's activity NOW, given the text SENT before on this stream: a text that goes on
// the one sent (same `since`, the sent text its start) goes as what was added (`from`, the length the chat holds, and
// `append`), not whole again each time the bridge writes it (packages/agents/lib/stream.ts); anything else goes whole.
export type SentText = { since: number; text: string } | null;
export function activityPiece(now: any, sent: SentText): { now: any; sent: SentText } {
  if (!now || now.kind !== 'text' || typeof now.text !== 'string') return { now, sent: null };
  const next = { since: now.since, text: now.text };
  if (!sent || !sent.text || sent.since !== now.since || !now.text.startsWith(sent.text)) return { now, sent: next };
  const { text, ...rest } = now;
  return { now: { ...rest, from: sent.text.length, append: text.slice(sent.text.length) }, sent: next };
}

// The threads of a chat that work each in its own agent (#1992), as the chat's stream sends them: `threads`, those at work,
// each time that changes (first on a stream, whole: a page back from a cut has no old one left), and `thread-now`, what one
// at work does, as activityPiece has it. LIVE lists them (null: a chat without any), read every THREADS_EVERY seconds, and at
// once when an activity is withdrawn: its turn ends. `thread-suggest`: a reply was just predicted in one, to read in its
// thread (threadSuggested, packages/code/core/companionThreads.ts).
export type LiveThread = { thread: string; agent: string; working: boolean };
const THREADS_EVERY = 0.25;
export class ThreadsStream {
  private live: () => LiveThread[] | null;
  private working: LiveThread[] | null = null;
  private readAt = -Infinity;
  private told: string | null = null;
  private suggested: Map<string, string> | null = null;
  private seen = new Map<string, { stamp: string; sent: SentText }>();

  constructor(live: () => LiveThread[] | null) {
    this.live = live;
  }

  private stampOf(agent: string): string {
    return agent && !agent.includes('/') ? fileStamp(path.join(STATE, 'activity', agent))?.key ?? '' : '';
  }

  private newSuggestion(live: LiveThread[]): boolean {
    const known = this.suggested;
    this.suggested = new Map(live.filter((one) => one.agent && !one.agent.includes('/'))
      .map(({ agent }) => [agent, fileStamp(path.join(STATE, 'stream', agent, 'suggestion'))?.key ?? '']));
    return !!known && [...this.suggested].some(([agent, stamp]) => stamp && stamp !== known.get(agent));
  }

  next(at: number): [string, Record<string, unknown>][] {
    const events: [string, Record<string, unknown>][] = [];
    const withdrawn = this.working?.some((one) => this.seen.get(one.thread)?.stamp && !this.stampOf(one.agent));
    if (withdrawn || at - this.readAt >= THREADS_EVERY) {
      this.readAt = at;
      const live = this.live();
      this.working = live?.filter((one) => one.working) ?? null;
      const working = this.working?.map((one) => one.thread) ?? [];
      if (working.join(' ') !== this.told && (this.working || this.told !== null)) {
        this.told = working.join(' ');
        events.push(['threads', { working }]);
      }
      if (this.newSuggestion(live ?? [])) events.push(['thread-suggest', {}]);
      for (const thread of this.seen.keys()) if (!working.includes(thread)) this.seen.delete(thread);
    }
    for (const { thread, agent } of this.working ?? []) {
      const stamp = this.stampOf(agent);
      const seen = this.seen.get(thread);
      if (stamp === (seen?.stamp ?? '')) continue;
      const piece = activityPiece(stamp ? chatActivity(agent) : null, seen?.sent ?? null);
      this.seen.set(thread, { stamp, sent: piece.sent });
      events.push(['thread-now', { thread, now: piece.now }]);
    }
    return events;
  }
}

// The agent's status as its hooks or its stream bridge last wrote it (`status epoch`,
// sess_status_set, packages/agents/lib/stream.ts): {value, at}, null without one.
export function agentStatusOf(agent: string) {
  if (!agent || agent.includes('/')) return null;
  let line: string;
  try {
    line = fs.readFileSync(path.join(STATE, 'agents', agent), 'utf-8');
  } catch {
    return null;
  }
  const [value, at] = line.trim().split(/\s+/);
  return value ? { value, at: Number(at) || 0 } : null;
}

// The message Claude predicts the user sends next (stream/<agent>/suggestion, packages/agents/lib/stream.ts): {text, at},
// null without one.
export function agentSuggestionOf(agent: string) {
  if (!agent || agent.includes('/')) return null;
  const value = jsonFile(path.join(STATE, 'stream', agent, 'suggestion'));
  return value && typeof value.text === 'string' && value.text ? { text: value.text, at: Number(value.at) || 0 } : null;
}

type Report = Record<string, any> & { at?: number };

// What the chat shows of a task's reports, by the rules of board_proof_summary (packages/code/lib/proof.sh):
// `report`, the agent's report.json, unless it is older than what you last asked (it speaks of
// work that has moved on) or than the conversation shown began; `reports`, those of
// reports.jsonl since that beginning, oldest first, the last 50, without the current one.
// MAIN: the task is a project's main checkout, whose orchestrator's reports do not follow on
// from each other, so none carries the captures of an earlier one.
const REPORTS_KEPT = 50;
export function reportSelection(messages: { role?: string; time?: number | null; shell?: boolean }[], since: number | null, report: Report | null, history: Report[], main = false) {
  const asked = messages.filter((message) => !message.shell && (message.role === 'user' || message.role === 'omac')).at(-1);
  const askedAt = asked === undefined ? null : typeof asked.time === 'number' ? asked.time : -1e18;
  const recent = (at: number | undefined) => (askedAt === null || (at ?? 0) >= askedAt - 2) && (since === null || (at ?? 0) >= since - 2);
  const said = report && recent(report.at) ? report : null;
  const reported = history.filter((entry) => since === null || (entry.at ?? 0) >= since - 2);
  const reports = (said ? reported.slice(0, -1) : reported).slice(-REPORTS_KEPT);
  const carry = (shown: Report, earlier: Report[]) => (main ? shown : carried(shown, earlier));
  if (said) return { report: carry(said, reported.filter((entry) => (entry.at ?? 0) < (said.at ?? 0))), reports };
  if (!reports.length) return { report: null, reports };
  const latest = reports.at(-1)!;
  return { report: null, reports: [...reports.slice(0, -1), carry(latest, reported.slice(0, reported.lastIndexOf(latest)))] };
}

// The report shown open keeps the captures and pages of the last report before it, in the
// conversation shown, that had some:
// a report again without --file (CI fixed) still shows them; one with its own replaces them.
function carried(report: Report, earlier: Report[]): Report {
  let shown = report;
  for (const key of ['files', 'pages']) {
    if (Array.isArray(report[key]) && report[key].length) continue;
    const from = earlier.findLast((entry) => Array.isArray(entry[key]) && entry[key].length);
    if (from) shown = { ...shown, [key]: from[key] };
  }
  return shown;
}

function jsonFile(file: string): Report | null {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function jsonLines(file: string): Report[] {
  const entries: Report[] = [];
  for (const line of (readText(file) ?? '').split('\n')) {
    if (!line.trim()) continue;
    try {
      const { pr, ...entry } = JSON.parse(line);
      if (entry && typeof entry === 'object') entries.push(entry);
    } catch {}
  }
  return entries;
}

// The reports of TASK's conversation for the chat (GET /api/report): null for an unknown task.
// Cheap: the transcript comes from the reader the chat's stream keeps, the files are two small ones.
export async function reportOf(task: string): Promise<{ report: Report | null; reports: Report[] } | null> {
  const tasks = known(await snapshot());
  if (!tasks.path.has(task)) return null;
  const data = await TRANSCRIPTS.read(task);
  const pin = await pinnedAt(task);
  const since = conversationSince(data.messages, pin?.at ?? null);
  const folder = proofFolder(task);
  return reportSelection(data.messages, since, jsonFile(path.join(folder, 'report.json')), jsonLines(path.join(folder, 'reports.jsonl')), !tasks.worktree.has(task));
}

// A PNG of a task's proof directory (packages/code/lib/proof.sh's proof_dir), by its name:
// nothing else of the machine is served, not even through a link in it.
const SHOT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.png$/;

export const proofFolder = (task: string) => path.join(STATE, 'proof', task.replace(/^\/+/, '').replaceAll('/', '-').replaceAll(':', '-'));

/** The PNG captures kept in a task's proof folder (front-N.png, the ones the agent dropped), by name; none when the folder is not there. */
export function proofShots(task: string): string[] {
  try {
    return fs.readdirSync(proofFolder(task)).filter((name) => SHOT.test(name)).sort();
  } catch {
    return [];
  }
}

/** When each of these captures was taken (seconds), by its name. */
export function proofShotTimes(task: string): Record<string, number> {
  return Object.fromEntries(proofShots(task).flatMap((name) => {
    const at = fs.statSync(path.join(proofFolder(task), name), { throwIfNoEntry: false })?.mtimeMs;
    return at ? [[name, Math.floor(at / 1000)]] : [];
  }));
}

// What the QA agent of a task did (#798), from the stream-json lines `omac qa run` writes in its proof folder
// (qa-run.jsonl): its words and its tools, the last LIMIT, oldest first.
export type QaStep = { kind: 'text' | 'tool'; text: string };
const QA_STEP_CHARS = 300;
export async function qaSteps(task: string, limit = 60): Promise<QaStep[] | null> {
  if (!known(await snapshot()).path.has(task)) return null;
  const text = readText(path.join(proofFolder(task), 'qa-run.jsonl')) ?? '';
  const steps: QaStep[] = [];
  for (const line of text.split('\n')) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event?.type !== 'assistant') continue;
    for (const block of event.message?.content ?? []) {
      if (block.type === 'text' && block.text?.trim()) steps.push({ kind: 'text', text: block.text.trim().slice(0, QA_STEP_CHARS) });
      if (block.type === 'tool_use') {
        const input = block.input ?? {};
        const detail = input.command ?? input.url ?? input.element ?? input.file_path ?? input.pattern ?? input.text ?? '';
        steps.push({ kind: 'tool', text: `${String(block.name).replace(/^mcp__omac-browser__/, '')} ${String(detail)}`.trim().slice(0, QA_STEP_CHARS) });
      }
    }
  }
  return steps.slice(-limit);
}

// A page the agent shows in the chat (omac report --view), kept in the proof folder.
const VIEW = /^view-[A-Za-z0-9][A-Za-z0-9._-]{0,140}\.html$/;
export async function proofView(task: string, name: string): Promise<string | null> {
  if (!VIEW.test(name)) return null;
  return (await proofFile(task, name))?.toString('utf-8') ?? null;
}

export async function proofShot(task: string, name: string): Promise<Buffer | null> {
  if (!SHOT.test(name)) return null;
  return proofFile(task, name);
}

// A file the agent hands over (omac report --file), kept in the proof folder as file-TIME-N-NAME: served as a download.
const DOWNLOAD = /^file-[0-9]+-[0-9]+-[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
export async function proofDownload(task: string, name: string): Promise<{ body: Buffer; filename: string } | null> {
  if (!DOWNLOAD.test(name)) return null;
  const body = await proofFile(task, name);
  return body === null ? null : { body, filename: name.replace(/^file-[0-9]+-[0-9]+-/, '') };
}

async function proofFile(task: string, name: string): Promise<Buffer | null> {
  if (!known(await snapshot()).path.has(task)) return null;
  const folder = proofFolder(task);
  try {
    const base = fs.realpathSync(folder);
    const file = path.join(base, name);
    if (fs.lstatSync(file).isSymbolicLink() || !fs.statSync(file).isFile() || path.dirname(fs.realpathSync(file)) !== base) return null;
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}
