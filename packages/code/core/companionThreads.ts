// omac — the companion's threads apart (#1801): on a project with PROJECT_COMPANION_THREADS=fork, each message the user
// sends the companion from its chat opens a thread that lives in a fork of the companion's conversation (`claude --resume
// MAIN --fork-session`, packages/code/lib/orchestrator.sh orchestrator_fork_start): it inherits all that was said until
// then, then lives alone, beside the others. The replies in a thread go to its fork alone; what is shared stays in omac
// (tasks, cards, watches, the notebook). The companion's main conversation stays the one out of every thread: omac's
// notices on nothing a thread launched, the brief, the source of each new fork.
//
// The writer of companion_threads (migration 114), and what the threads pass decides (threadsPlan): a fork started for a
// thread with a message waiting, at most MAX at once; a fork idle for IDLE minutes, or whose thread you close by hand (#1977,
// closing), asked to write its notebook section, then closed once it did; a closed one resumed by its next message. A thread
// you closed by hand also leaves the list (threadStanding, #1986), until something in it concerns you again.

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isSilent } from '@omac/agents/silent.ts';
import { firstLine, replyTo } from './threadReplies.ts';

export type ThreadState = 'opening' | 'live' | 'closing' | 'resting' | 'closed';
// The states of a thread whose fork runs: a new message, its status or its loss concerns them.
const RUNNING = new Set<ThreadState>(['live', 'closing', 'resting']);
export const forkUp = (thread: CompanionThread) => RUNNING.has(thread.state);
export type CompanionThread = {
  id: string; root: string; path: string; title: string; tmux: string; session: string; transcript: string;
  state: ThreadState; created_at: number; last_at: number; rest_at: number | null;
  // When you closed it by hand, null for a thread that rests by itself.
  ended_at: number | null;
  // What it was last asked to rest with.
  rest_text: string;
  // The name you gave it, '' for none: shown in place of TITLE, which stays its first line, what a reply quotes.
  name: string;
  // The id of the message that opened it, '' until read (threadHeaded).
  head: string;
  // The reply Claude predicted for you before its rest was asked, '' for none, and when (threadSuggested).
  suggestion: string; suggested_at: number;
};

const COLUMNS = 'id, root, path, title, tmux, session, transcript, state, created_at, last_at, rest_at, ended_at, rest_text, name, head, suggestion, suggested_at';

export const FORKS_MAX = 3;
export const FORK_IDLE_MINUTES = 20;
// A fork just started has no bridge yet for this long: neither lost nor started again meanwhile.
export const FORK_START_SECONDS = 120;
// A thread whose fork failed to start (its primitive failed, or it had no bridge FORK_START_SECONDS after) this many times
// in a row is given up: closed, its messages back to the companion's main conversation.
export const FORK_TRIES = 3;

// The thread opened by the message TEXT the user sent the companion of ROOT at PATH, as the chat shows it (a messaging
// app's mark off).
export function openThread(db: DatabaseSync, { root, path, text }: { root: string; path: string; text: string }, at: number): CompanionThread {
  const id = randomUUID().replaceAll('-', '').slice(0, 12);
  const title = firstLine(text);
  db.prepare('INSERT INTO companion_threads (id, root, path, title, created_at, last_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, root, path, title, at, at);
  return { id, root, path, title, tmux: '', session: '', transcript: '', state: 'opening', created_at: at, last_at: at, rest_at: null, ended_at: null, rest_text: '', name: '', head: '', suggestion: '', suggested_at: 0 };
}

export const threadsOf = (db: DatabaseSync, path: string): CompanionThread[] =>
  db.prepare(`SELECT ${COLUMNS} FROM companion_threads WHERE path = ? ORDER BY created_at, rowid`).all(path) as CompanionThread[];

export const allThreads = (db: DatabaseSync): CompanionThread[] =>
  db.prepare(`SELECT ${COLUMNS} FROM companion_threads ORDER BY created_at, rowid`).all() as CompanionThread[];

export const threadById = (db: DatabaseSync, id: string): CompanionThread | null =>
  (db.prepare(`SELECT ${COLUMNS} FROM companion_threads WHERE id = ?`).get(id) as CompanionThread | undefined) ?? null;

// The thread a reply TEXT that names none answers: the latest whose first line it quotes (threadReplies.ts).
export function threadAnswered(threads: CompanionThread[], text: string): CompanionThread | null {
  const id = replyTo(text, new Map(threads.map((thread) => [thread.id, thread.title])));
  return threads.find((thread) => thread.id === id) ?? null;
}

// What omac calls a thread: the name you gave it, else its first line.
export const threadName = (thread: CompanionThread) => thread.name || thread.title;

export const THREAD_NAME_CHARS = 80;
// Named NAME, on one line of THREAD_NAME_CHARS at most ('' takes its first line back). Whether it is a thread of PATH's.
export function threadNamed(db: DatabaseSync, path: string, id: string, name: string): boolean {
  const line = [...name.replace(/[\s\p{Cc}]+/gu, ' ').trim()].slice(0, THREAD_NAME_CHARS).join('').trimEnd();
  return Number(db.prepare('UPDATE companion_threads SET name = ? WHERE id = ? AND path = ?').run(line, id, path).changes) > 0;
}

// Its fork started in tmux session TMUX: live, its rest called off. Whether the thread is still there (threadDropped).
export const threadStarted = (db: DatabaseSync, id: string, tmux: string, at: number): boolean =>
  Number(db.prepare("UPDATE companion_threads SET tmux = ?, state = 'live', rest_at = NULL, last_at = ? WHERE id = ?").run(tmux, at, id).changes) > 0;

// Gone: one born of a task you gave a new thread, then took back before it read anything (#2040).
export const threadDropped = (db: DatabaseSync, id: string) => db.prepare('DELETE FROM companion_threads WHERE id = ?').run(id);

// Known in the chat by the message HEAD that opened it: kept once, whatever is read of its conversation later (#2073).
export const threadHeaded = (db: DatabaseSync, id: string, head: string) => db.prepare("UPDATE companion_threads SET head = ? WHERE id = ? AND head = ''").run(head, id);

// Its fork's conversation, read from its pin: what a rest resumes, what the chat reads.
export const threadPinned = (db: DatabaseSync, id: string, session: string, transcript: string) =>
  db.prepare('UPDATE companion_threads SET session = ?, transcript = ? WHERE id = ?').run(session, transcript, id);

// Closed by hand: the rest of a live one is asked as soon as its turn is over (threadsPlan); one that rests already, or is
// at rest, only leaves the list. One that starts has not read its message yet: it cannot be. Whether it was.
export const threadClosing = (db: DatabaseSync, id: string, at: number): boolean =>
  Number(db.prepare("UPDATE companion_threads SET state = CASE WHEN state = 'live' THEN 'closing' ELSE state END, ended_at = ? WHERE id = ? AND state != 'opening'").run(at, id).changes) > 0;

// What the companion did in a thread on omac's notices given after ENDED: whether it was given one (NOTICED) and whether a
// turn on one ended on a text for you (SPOKE). A turn that ended on `[rien]` shows its tools last, or nothing: the
// transcript drops that answer (isSilent). The turn under way at ENDED, its work in the background and the rest are none.
type Said = { id?: unknown; role?: string; text?: unknown; time?: unknown };
function sinceEnded(thread: CompanionThread, messages: Said[], busy: boolean): { noticed: boolean; spoke: boolean } {
  let [noticed, spoke, onNotice, said] = [false, false, false, false];
  let sent = '';
  for (const message of messages) {
    const id = String(message.id);
    const text = String(message.text ?? '').trim();
    if (message.role === 'user' || (message.role === 'omac' && !(sent && id.startsWith(`${sent}.omac`)))) {
      spoke ||= onNotice && said;
      sent = id.replace(/\.omac[0-9]+$/, '');
      onNotice = message.role === 'omac' && Number(message.time ?? 0) > thread.ended_at! && text !== thread.rest_text.trim();
      noticed ||= onNotice;
      said = false;
    } else if (message.role === 'tool') said = false;
    else if (message.role === 'agent' && text) said = !isSilent(text);
  }
  return { noticed, spoke: spoke || (onNotice && said && !busy) };
}

// Where a thread stands for you, its MESSAGES its fork's own: whether it is out of the list (ARCHIVED, #1986) and whether you
// can close it. Closed by hand, it leaves the list once the turn it was in is over (BUSY: its fork at work), and is back when
// something in it waits on you (WAITS), when the companion says something new in it, or when you write in it (threadTouched).
export function threadStanding(thread: CompanionThread, messages: Said[], { busy, waits }: { busy: boolean; waits: boolean }): { archived: boolean; closable: boolean } {
  const { noticed, spoke } = thread.ended_at === null ? { noticed: false, spoke: false } : sinceEnded(thread, messages, busy);
  const ending = thread.state === 'closing' && busy && !noticed;
  const archived = thread.ended_at !== null && !waits && !spoke && !ending;
  const rests = thread.state === 'resting' || thread.state === 'closed';
  return { archived, closable: !archived && (thread.state === 'live' || (rests && (thread.ended_at === null || spoke))) };
}

// A message of yours for it: its idle time starts again, a rest asked or a close by hand is called off.
export const threadTouched = (db: DatabaseSync, id: string, at: number) =>
  db.prepare("UPDATE companion_threads SET last_at = ?, state = CASE WHEN state IN ('closing', 'resting') THEN 'live' ELSE state END, rest_at = CASE WHEN state = 'resting' THEN NULL ELSE rest_at END, ended_at = NULL WHERE id = ?").run(at, id);

// Closed by hand by mistake: listed again, a rest not over yet called off. Its place and its idle time do not move. Whether
// it was closed.
export const threadReopened = (db: DatabaseSync, id: string): boolean =>
  Number(db.prepare("UPDATE companion_threads SET state = CASE WHEN state IN ('closing', 'resting') THEN 'live' ELSE state END, rest_at = CASE WHEN state = 'resting' THEN NULL ELSE rest_at END, ended_at = NULL WHERE id = ? AND ended_at IS NOT NULL").run(id).changes) > 0;

// Asked, with TEXT, to write its notebook section before it closes; the reply SUGGESTED to you until then is kept.
export type Suggestion = { text: string; at: number };
export const threadResting = (db: DatabaseSync, id: string, at: number, text: string, suggested: Suggestion | null = null) =>
  db.prepare("UPDATE companion_threads SET state = 'resting', rest_at = ?, rest_text = ?, suggestion = ?, suggested_at = ? WHERE id = ?").run(at, text, suggested?.text ?? '', suggested?.at ?? 0, id);

// The reply suggested to you in THREAD, its MESSAGES its fork's own: the one kept before its rest, else the one its bridge
// wrote (LIVE), never the one that follows the rest. '' once something was said to it since.
const SUGGESTION_SLACK = 2;
export function threadSuggested(thread: CompanionThread, messages: Said[], live: Suggestion | null): string {
  const asked = messages.filter((message) => message.role === 'user' || message.role === 'omac');
  const isRest = (message: Said | undefined) => !!thread.rest_text && message?.role === 'omac' && String(message.text ?? '').trim() === thread.rest_text.trim();
  const since = Math.max(thread.last_at, Number(asked.findLast((message) => !isRest(message))?.time ?? 0)) - SUGGESTION_SLACK;
  if (thread.suggestion && thread.suggested_at >= since) return thread.suggestion;
  return live && live.at >= since && !isRest(asked.at(-1)) ? live.text : '';
}

// Its fork stopped (or gone): resumed by its next message.
export const threadClosed = (db: DatabaseSync, id: string) =>
  db.prepare("UPDATE companion_threads SET state = 'closed', tmux = '', rest_at = NULL WHERE id = ?").run(id);

// What a fork does now: its agent's status (idle, done, working, blocked…), SINCE when, and what it is at (its ACTIVITY's
// kind: text, tool, thinking, waiting once only its work in the background is left).
export type ForkNow = { status: string; since: number; activity?: string };

// Whether the companion works in THREAD, for you (#1992), the only rule: its FORK's turn is under way (one ended on work in
// the background only is over, as in its main conversation), or a message waits for it (QUEUED) and it is about to: its fork
// starts, or takes it. A fork that asks you something does not work; what waits for one closing is only its rest.
export function atWork(thread: CompanionThread, fork: ForkNow | null, queued: boolean): boolean {
  if (fork?.status === 'working' && fork.activity !== 'waiting') return true;
  return queued && fork?.status !== 'blocked' && thread.state !== 'closing' && thread.state !== 'resting';
}
export type ThreadsPlan = { start: string[]; rest: string[]; close: string[]; lost: string[]; failed: string[] };

const ENDED = new Set(['idle', 'done']);

// What the threads pass does now, for one companion's THREADS: NOW(thread) what its fork does; QUEUED the threads with a
// message waiting for them; DELIVERED(thread) when its last message went (null for none); STARTING(thread) whether its fork
// is being started right now: it holds its place.
// - lost: a thread live, closing or resting whose fork no longer runs (stopped by hand, the machine restarted), FORK_START_SECONDS
//   after it was started: closed, resumed by its next message;
// - start: a thread with a message waiting and no fork running, while fewer than MAX forks run; when MAX run, the one
//   idle the longest is asked to rest, the start waits for its place;
// - rest: a live fork idle for IDLE seconds with nothing waiting, or one closed by hand (closing) as soon as
//   its turn is over, or while it only waits for your answer: asked to write its notebook section;
// - close: a resting fork whose rest message went and whose turn on it ended;
// - failed: a thread with a message waiting whose fork failed to start TRIES times in a row (FAILURES(thread) the earlier
//   failures, a fork lost with its message still waiting one more): given up instead of started again.
export function threadsPlan(threads: CompanionThread[], { now: forkNow, queued, delivered, at, max = FORKS_MAX, idleSeconds = FORK_IDLE_MINUTES * 60, failures = () => 0, tries = FORK_TRIES, starting: startingNow = () => false }: {
  now: (thread: CompanionThread) => ForkNow | null; queued: Set<string>; delivered: (thread: CompanionThread) => number | null; at: number; max?: number; idleSeconds?: number;
  failures?: (thread: CompanionThread) => number; tries?: number; starting?: (thread: CompanionThread) => boolean;
}): ThreadsPlan {
  const plan: ThreadsPlan = { start: [], rest: [], close: [], lost: [], failed: [] };
  const running = new Map<string, ForkNow>();
  const starting = new Set<string>();
  for (const thread of threads) {
    const fork = thread.tmux ? forkNow(thread) : null;
    if (fork) running.set(thread.id, fork);
    else if (startingNow(thread) || (thread.tmux && at - thread.last_at < FORK_START_SECONDS)) starting.add(thread.id);
    else if (forkUp(thread)) plan.lost.push(thread.id);
  }
  const idleSince = (thread: CompanionThread) => Math.max(thread.last_at, running.get(thread.id)?.since ?? 0, delivered(thread) ?? 0);
  const idle = (thread: CompanionThread) => {
    const fork = running.get(thread.id);
    return !!fork && ENDED.has(fork.status) && !queued.has(thread.id);
  };
  for (const thread of threads) {
    if (thread.state === 'resting' && thread.rest_at !== null && idle(thread)) {
      const went = delivered(thread);
      const fork = running.get(thread.id)!;
      if (went !== null && went >= thread.rest_at && fork.since > went) plan.close.push(thread.id);
    } else if (thread.state === 'closing' && (idle(thread) || running.get(thread.id)?.status === 'blocked')) plan.rest.push(thread.id);
    else if (thread.state === 'live' && idle(thread) && at - idleSince(thread) >= idleSeconds) plan.rest.push(thread.id);
  }
  let free = max - running.size - starting.size + plan.close.length;
  for (const thread of threads) {
    if (!queued.has(thread.id) || running.has(thread.id) || starting.has(thread.id)) continue;
    if (failures(thread) + (plan.lost.includes(thread.id) ? 1 : 0) >= tries) {
      plan.failed.push(thread.id);
      continue;
    }
    if (free > 0) {
      plan.start.push(thread.id);
      free -= 1;
      continue;
    }
    // A place is already on its way (a fork resting): wait for it.
    if (plan.rest.length || threads.some((one) => one.state === 'resting' && running.has(one.id))) break;
    const oldest = threads.filter((one) => one.state === 'live' && idle(one)).sort((a, b) => idleSince(a) - idleSince(b))[0];
    if (oldest) plan.rest.push(oldest.id);
    break;
  }
  return plan;
}
