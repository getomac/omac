// omac — the companion's threads apart at work (#1801, companionThreads.ts decides): a message the user sends a companion
// whose project runs its threads apart (PROJECT_COMPANION_THREADS=fork, else OMAC_COMPANION_THREADS) goes to the thread it
// answers, or opens one, held for that thread's fork (routeChat); the threads pass starts the forks a message waits for,
// rests the idle ones and closes them once they wrote their notebook section (passThreads); the held messages go to their
// fork through its stream bridge (sendToFork), as soon as the fork says it is ready or its turn over (forkMoved). Wired by
// startThreads (routes.ts).

import fs from 'node:fs';
import path from 'node:path';
import { BUS } from '@omac/base/bus.ts';
import { prim } from '@omac/base/prim.ts';
import { projectSetting } from '@omac/base/projects.ts';
import { transaction } from '@omac/base/db.ts';
import { STATE, db, now, omac, snapshotOf, statePath, type Row } from '@omac/base/state.ts';
import { watchFolder } from '@omac/base/watch.ts';
import { heldCancel, heldQuiet, heldQuietJoined, heldThreadDelivered, heldThreads, heldToMain, holdMessage, quietSaid, type ForkAgent, type Held } from '@omac/agents/held.ts';
import { agentReply } from '@omac/agents/agentActs.ts';
import { getProposal } from '@omac/conversation/agentProposals.ts';
import { TRANSCRIPTS, agentStatusOf, agentSuggestionOf, setTranscriptsExtra, withShell } from '@omac/conversation/chat.ts';
import { projectOf, repoCheckout } from '@omac/base/projectResources.ts';
import { tableRows } from '@omac/base/store.ts';
import { unmarked } from '@omac/conversation/companionChannel.ts';
import { READERS } from '@omac/conversation/decisionReaders.ts';
import { questionAnswered } from '@omac/conversation/decisionWords.ts';
import { SAID_KEY, companionSaid, saidKey } from '@omac/conversation/decisions.ts';
import { registerChatRouter, sendHeldNow, sendHeldToFork, setThreadForks } from '@omac/cockpit/api.ts';
import {
  FORK_IDLE_MINUTES, FORKS_MAX, allThreads, forkUp, openThread, threadAnswered, threadById, threadClosed, threadClosing, threadDropped, threadName, threadPinned, threadReopened, threadResting,
  threadHeaded, threadsOf, threadsPlan, threadStarted, threadTouched, type CompanionThread, type ForkNow,
} from './companionThreads.ts';
import type { Lookup as LaunchedLookup } from './launched.ts';
import { pilotOf, taskKey } from './pilotRule.ts';
import { givenLineId, launchesOf, launchesRead, pilotById, pilotForgotten, pilotGiven, pilotLines, pilotNotice, pilotOfTask, pilotQuiet, pilotsOf, pilotUndone, taskSaid, type PilotLine } from './taskPilots.ts';
import { forkOwn, launchesIn, mainOf, mergeThreads, threadExchanges, type Fork, type ThreadExchange, type ThreadPlace } from './threadView.ts';
import type { Recap } from './recap.ts';
import { failedStart } from './workerStarts.ts';
import { startWaits } from '@omac/workers/workers.ts';
import { movedOrder } from './threadOrder.ts';
import { mainClosed, mainThreadClosed, mainThreadReopened, threadOrder, threadsPlaced, type SeenThread } from './threadPlaces.ts';
import { forkNowIn, threadsNow } from './threadWork.ts';
import { getWatch } from './watches.ts';

type ThreadsConfig = { mode: string; max: number; idleSeconds: number };
const CONFIG_SECONDS = 60;
let configRead: { at: number; value: ThreadsConfig } | null = null;

// OMAC_COMPANION_THREADS (one, fork), OMAC_COMPANION_FORKS_MAX and OMAC_COMPANION_FORK_IDLE_MINUTES of config.sh, read
// again once older than a minute, beside what asks: a message never waits for the shell that reads them, but the first.
let configReading: Promise<ThreadsConfig> | null = null;
async function threadsConfig(): Promise<ThreadsConfig> {
  if (!configRead || now() - configRead.at >= CONFIG_SECONDS) {
    configReading ??= readThreadsConfig().finally(() => {
      configReading = null;
    });
  }
  return configRead?.value ?? configReading!;
}

async function readThreadsConfig(): Promise<ThreadsConfig> {
  const { code, out } = await omac(['config', 'list', 'OMAC_COMPANION_THREADS', 'OMAC_COMPANION_FORKS_MAX', 'OMAC_COMPANION_FORK_IDLE_MINUTES'], { timeout: 30, data: true });
  const values = new Map(code === 0 ? out.split('\n').map((line) => line.split('\t') as [string, string]) : []);
  const positive = (text: string | undefined, fallback: number) => (Number(text) > 0 ? Number(text) : fallback);
  const value = {
    mode: values.get('OMAC_COMPANION_THREADS') ?? 'one',
    max: positive(values.get('OMAC_COMPANION_FORKS_MAX'), FORKS_MAX),
    idleSeconds: positive(values.get('OMAC_COMPANION_FORK_IDLE_MINUTES'), FORK_IDLE_MINUTES) * 60,
  };
  configRead = { at: now(), value };
  return value;
}

// Whether the companion of ROOT runs its threads apart: the project's PROJECT_COMPANION_THREADS, else config.sh's.
export async function threadsApart(root: string): Promise<boolean> {
  return (projectSetting(db(), root, 'PROJECT_COMPANION_THREADS') || (await threadsConfig()).mode) === 'fork';
}

const companionAt = (tasks: Row[], verb: string, target: string) =>
  tasks.find((row) => row.orchestrator === '1' && (row.path === target || (verb !== 'feedback' && (row.agent === target || row.pane === target))));

// A text of the user to a companion whose threads run apart: held for the thread it answers (TO, else its quote:
// threadReplies.ts), else for a new thread; kept as the user's words (companionSaid, what relay_decision accepts), with
// the fork's message it answers straight away (questionAnswered). A shell (!) or slash (/) command,
// and a reply to a question the companion asks that quotes no thread, go to its main conversation as always (null); one to a
// question a thread asked by a report (its `thread`) goes to that thread, and the question is answered once told there. A fork
// that runs and took its thread's first message is given the text at once, at work or not, as the companion is in its main
// conversation (at its next step, or as the answer to what it asks). SAID: what the user wrote of the text when the rest is
// not theirs (a shared mail, /api/share), kept alone. TO: the thread it was written in, as the cockpit says (#2001), or the
// one a messaging app chose ('' : a new one; also when it is not known here), which TEXT cannot quote (#1981). Its output: sent, opening (its fork starts),
// or full (OMAC_COMPANION_FORKS_MAX others run: it waits for one to rest).
export async function routeChat(verb: string, args: unknown[], said?: string, to?: string): Promise<Record<string, unknown> | null> {
  const target = String(args[0] ?? '');
  const text = String(args[1] ?? '');
  if (!text.trim() || /^[!/]/.test(text)) return null;
  const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
  const companion = companionAt(tasks, verb, target);
  if (!companion) return null;
  if (!(await threadsApart(companion.root))) return null;
  const threads = threadsOf(db(), companion.path);
  const asker = companion.source === 'report' ? threads.find((one) => one.id === READERS.report(companion.path)?.thread) : undefined;
  const answered = to === undefined ? threadAnswered(threads, text) ?? (verb === 'reply' ? asker ?? null : null) : (threads.find((one) => one.id === to) ?? null);
  if (!answered && verb === 'reply' && (companion.agent_status === 'blocked' || (companion.asks && companion.asks !== '-'))) return null;
  const at = now();
  const question = answered?.transcript ? questionAnswered(forkOwn({ thread: answered, messages: await forkMessages(answered).catch(() => []) }, new Set()), text, true) : null;
  const thread = answered ?? openThread(db(), { root: companion.root, path: companion.path, text: to === undefined ? text : unmarked(text) }, at);
  threadTouched(db(), thread.id, at);
  const held = holdMessage(db(), companion.path, text, at, false, thread.id);
  if (asker?.id === thread.id) void prim('report-dismiss', [companion.path], {}, 60).catch((error) => console.error(`omac serve: threads: ${error}`));
  const userSaid = said ?? text;
  if (userSaid.trim()) companionSaid(db(), companion.root, userSaid, at, saidKey(statePath(SAID_KEY)), question);
  const running = forkNow(thread) !== null;
  const others = threadsOf(db(), companion.path).filter((one) => one.id !== thread.id && (STARTING.has(one.id) || forkNow(one) !== null)).length;
  if (running && heldThreadDelivered(db(), thread.id) !== null) await sendHeldToFork(held);
  void passThreads().catch((error) => console.error(`omac serve: threads: ${error}`));
  return { ok: true, output: running ? 'sent' : others >= (await threadsConfig()).max ? 'full' : 'opening', thread: thread.id, held: held.id };
}

// The thread ID of the companion at PATH closed by hand (#1977): the rest of an idle one, begun now rather than after
// its idle time, once its turn is over when it works (threadsPlan); one at rest already only leaves the list (#1986).
// Whether it is closed or on its way to: false for a thread not known, not started, or whose project's threads do not run
// apart. One of the main conversation, known by the message that opened it, has no session: it only leaves the list.
export async function closeThread(path: string, id: string): Promise<boolean> {
  const thread = threadById(db(), id);
  if (!thread) return closeMainThread(path, id);
  if (thread.path !== path || !(await threadsApart(thread.root))) return false;
  if (!threadClosing(db(), id, now())) return false;
  void passThreads().catch((error) => console.error(`omac serve: threads: ${error}`));
  return true;
}

async function closeMainThread(path: string, id: string): Promise<boolean> {
  const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
  const companion = tasks.find((row) => row.path === path && row.orchestrator === '1');
  const one = companion && (await companionExchanges(companion, tasks))[id];
  if (!one?.closable || 'thread' in one) return false;
  mainThreadClosed(db(), path, id, now());
  return true;
}

// The close by hand of thread ID of the companion at PATH taken back, whichever closeThread closed. Whether it was closed.
export function reopenThread(path: string, id: string): boolean {
  const thread = threadById(db(), id);
  if (!thread) return mainThreadReopened(db(), path, id);
  return thread.path === path && threadReopened(db(), id);
}

// The task at TASKPATH given to a thread of the companion at PATH (#2040): TO its id, `new` for one born of it, '' to take it
// out of every thread. The pilot is told as omac's notices are (held: a thread at rest opens again), and answers where the
// task stands; the thread it leaves only learns it with its next text (quiet), and the task's agent learns nothing. Told
// to the pilot before but not gone yet, that first notice is called off. Its id (GIVEN), the pilot's, the message that
// opens a new one (HEAD), or why it is refused.
export type Gave = { given: number; thread: string; head?: string } | { refused: string };
export async function giveTask(path: string, taskPath: string, to: string): Promise<Gave> {
  const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
  const companion = tasks.find((row) => row.path === path && row.orchestrator === '1');
  if (!companion || !(await threadsApart(companion.root))) return { refused: "this project's threads have no session of their own" };
  const row = tasks.find((one) => one.path === taskPath && one.main !== '1' && one.orchestrator !== '1');
  if (!row || projectOf(db(), row.root) !== projectOf(db(), companion.root)) return { refused: 'no such task in this project' };
  const [exchanges, texts] = await Promise.all([companionExchanges(companion, tasks), pilotTexts()]);
  const known = { root: row.root, path: row.path, issue: String(row.issue ?? '') };
  const key = taskKey(known);
  const chosen = pilotOfTask(db(), path, key);
  const holder = pilotOf(Object.values(exchanges) as ThreadExchange[], (one) => one.items, known).thread;
  const from = chosen ? chosen.thread : holder?.thread ?? '';
  // Held by a thread of the main conversation, which has no session of its own to tell.
  const inMain = !chosen && !!holder && !from;
  const target = to && to !== 'new' ? threadById(db(), to) : null;
  if (to && to !== 'new') {
    const shown = Object.values(exchanges).find((one) => (one as ThreadExchange).thread === to) as ThreadExchange | undefined;
    if (!target || target.path !== path || (target.ended_at !== null && (!shown || shown.archived))) return { refused: 'no such open thread' };
  }
  if (to ? from === to : !from && !inMain) return { refused: 'the task is already there' };
  const at = now();
  const title = String(row.title && row.title !== '-' ? row.title : row.branch || row.path);
  const gave = transaction(db(), () => {
    const thread = to === 'new' ? openThread(db(), { root: companion.root, path, text: title }, at).id : to;
    // A thread born of it is told all the same: it would never start otherwise.
    const told = chosen?.born === 1 || !(chosen?.notice && heldCancel(db(), chosen.notice));
    if (chosen && !told) pilotNotice(db(), chosen.id, '');
    const given = pilotGiven(db(), { path, task: key, task_path: row.path, title, thread, born: Number(to === 'new'), from_thread: from, at });
    if ((from && told) || inMain) pilotQuiet(db(), given, holdMessage(db(), path, texts.taken(key, title), at, true, from).id);
    if (thread) {
      if (to !== 'new') threadTouched(db(), thread, at);
      pilotNotice(db(), given, holdMessage(db(), path, texts.given(key, title, row.path), at, false, thread).id);
    }
    return { given, thread, ...(to === 'new' ? { head: givenLineId(given) } : {}) };
  });
  pilotsMoved();
  return gave;
}

// The gesture GIVEN undone, when it is still its task's last one: not told to its thread yet, nothing of it stays (a thread
// born of it goes too, what omac held for it meanwhile back to the main conversation); told, that thread learns it lost the
// task. The task goes back where it was, its thread told again what this gesture had called off. Whether it was.
export async function undoGive(path: string, given: number): Promise<boolean> {
  const texts = await pilotTexts();
  const row = pilotById(db(), path, given);
  if (!row || pilotOfTask(db(), path, row.task)?.id !== given) return false;
  const at = now();
  let dropped: CompanionThread | null = null;
  transaction(db(), () => {
    if (row.quiet && !heldCancel(db(), row.quiet)) holdMessage(db(), path, texts.back(row.task, row.title), at, true, row.from_thread);
    if (row.thread && !heldCancel(db(), row.notice)) {
      pilotUndone(db(), given, at);
      holdMessage(db(), path, texts.taken(row.task, row.title), at, true, row.thread);
    } else {
      pilotForgotten(db(), given);
      if (row.born) {
        dropped = threadById(db(), row.thread);
        threadDropped(db(), row.thread);
        heldToMain(db(), row.thread, '');
      }
    }
    const before = pilotOfTask(db(), path, row.task);
    if (before?.thread && !before.notice) pilotNotice(db(), before.id, holdMessage(db(), path, texts.given(row.task, row.title, before.task_path), at, false, before.thread).id);
  });
  await stopFork((dropped as CompanionThread | null)?.tmux);
  pilotsMoved();
  return true;
}

// What the threads are told of a task given, gone or back (prompts companion-thread-*).
async function pilotTexts() {
  const [given, taken, back] = await Promise.all(['given', 'taken', 'back'].map(async (name) => (await omac(['prompts', '--text', `companion-thread-${name}`])).out.trim()));
  const said = (template: string, key: string, title: string, path = '') =>
    template.replace(/\{(task|title|path)\}/g, (_, name: string) => ({ task: taskSaid(key), title, path })[name]!);
  return {
    given: (key: string, title: string, path: string) => `[omac] ${said(given, key, title, path)}`,
    taken: (key: string, title: string) => said(taken, key, title),
    back: (key: string, title: string) => said(back, key, title),
  };
}

function pilotsMoved() {
  fs.writeFileSync(statePath('held.request'), '');
  void passThreads().catch((error) => console.error(`omac serve: threads: ${error}`));
}

// What thread THREAD's fork does now: null when its bridge does not run.
export const forkNow = (thread: CompanionThread): ForkNow | null => forkNowIn(STATE, thread);

// The running forks, as heldDue reads them: each a companion's conversation, given its next message while only its work in
// the background is left (turnOver).
function forkAgents(): ForkAgent[] {
  return allThreads(db()).flatMap((thread) => {
    const fork = forkUp(thread) ? forkNow(thread) : null;
    return fork ? [{ thread: thread.id, agent: thread.tmux, agent_status: fork.status, since: fork.since, orchestrator: '1', activity: fork.activity }] : [];
  });
}

// What a thread is (prompt companion-thread), read while its fork starts: its first message does not wait for it.
const threadNote = async () => (await omac(['prompts', '--text', 'companion-thread'])).out.trim();
const NOTES = new Map<string, Promise<string>>();

// HELD given to its thread's fork, the first one of a thread with what a thread is (prompt companion-thread).
async function sendToFork(held: Held): Promise<{ code: number; out: string }> {
  const thread = threadById(db(), held.thread);
  if (!thread?.tmux) return { code: 1, out: 'its fork does not run' };
  let text = held.text;
  if (heldThreadDelivered(db(), thread.id) === null) {
    const note = await (NOTES.get(thread.id) ?? threadNote());
    NOTES.delete(thread.id);
    if (note) text = `${text}\n\n[omac] ${note}`;
  }
  // The quiet notices of the thread go with its text, as the main conversation's do (withDigest).
  const quiet = heldQuiet(db(), thread.path, thread.id);
  if (quiet.length) text = `${text}\n\n${quietSaid(quiet)}`;
  const sent = await agentReply(STATE, thread.tmux, text, agentStatusOf(thread.tmux)?.value, (given) => prim('agent-send', given, {}, 60));
  if (sent.code === 0) heldQuietJoined(db(), quiet.map((one) => one.id), now());
  return sent;
}

// The conversation the fork's hooks pinned (transcripts/<tmux>, its first line the transcript): kept on its thread.
function readPin(thread: CompanionThread) {
  if (!thread.tmux || thread.tmux.includes('/')) return;
  let file = '';
  try {
    file = fs.readFileSync(path.join(STATE, 'transcripts', thread.tmux), 'utf8').split('\n')[0].trim();
  } catch {
    return;
  }
  if (!file || file === thread.transcript || !fs.existsSync(file)) return;
  threadPinned(db(), thread.id, path.basename(file).replace(/\.jsonl$/, ''), file);
}

// What launchedOf reads of omac's state for the chat of COMPANION (a task's row, a card, a watch, a recap…).
export function launchedLookup(companion: Row, tasks: Row[]): LaunchedLookup {
  const recapOf = db().prepare('SELECT recap, ts FROM recaps WHERE root = ? AND number = ?');
  const rootsOf = (root: string, repo?: string) => [...new Set([root, repo ? repoCheckout(db(), root, repo) : root])];
  let facts: Row[] | undefined;
  return {
    root: companion.root,
    task: (root, issue, repo) => {
      const roots = rootsOf(root, repo);
      return tasks.find((row) => roots.includes(row.root) && row.issue === String(issue) && row.main !== '1') ?? null;
    },
    start: (root, issue, repo) => {
      const asked = rootsOf(root, repo).map((one) => `${one}#${issue}`);
      if (asked.some((task) => startWaits(db(), task))) return 'starting';
      return asked.some((task) => failedStart(db(), task)) ? 'failed' : null;
    },
    at: (path) => tasks.find((row) => row.path === path && row.main !== '1') ?? null,
    checkout: (root, repo) => repoCheckout(db(), root, repo),
    proposal: (id) => getProposal(db(), id),
    watch: (id) => getWatch(db(), id),
    recap: (root, issue, repo) => {
      for (const one of rootsOf(root, repo)) {
        const found = recapOf.get(one, issue) as { recap: string; ts: number } | undefined;
        if (!found) continue;
        const { outcome, issue: about, summary, pr, mergedAt } = JSON.parse(found.recap) as Recap;
        return { root: one, outcome: outcome ?? 'merged', title: about?.title ?? '', summary: summary ?? '', pr: pr ?? '', at: mergedAt ?? found.ts };
      }
      return null;
    },
    companion: (project) => tasks.find((row) => row.orchestrator === '1' && row.root !== companion.root && (row.project === project.trim() || row.root === project.trim())) ?? null,
    summary: (path) => {
      const said = (facts ??= tableRows(db(), 'task-facts')).find((row) => row.path === path)?.summary;
      return said && said !== '-' ? said : '';
    },
  };
}

// The threads of the companion of TASKS with what each launched and drives, by the message that opened each, and its place
// in your order (SEEN, threadOrder), where a thread is known by its id, one of the main conversation by that message (#2073). THREADS: the ids
// of all those omac knows, whether their conversation is read or not; PARTIAL: the main one could not be read now.
type Exchanges = Record<string, ReturnType<typeof threadExchanges>[string] & ThreadPlace>;
export async function companionThreads(companion: Row, tasks: Row[]): Promise<{ exchanges: Exchanges; seen: SeenThread[]; threads: string[]; partial: boolean }> {
  const { messages = [], stale } = await TRANSCRIPTS.read(companion.path);
  const read = await exchangesOf(companion, tasks, messages);
  const threads = threadsOf(db(), companion.path);
  const born = new Map([...messages.map((message) => [String(message.id), Number(message.time ?? 0)] as const), ...threads.map((thread) => [thread.id, thread.created_at] as const)]);
  const seen = Object.entries(read).map(([id, one]) => {
    const key = (one as ThreadExchange).thread ?? id;
    return { id, key, born: born.get(key) ?? 0, waits: one.state === 'waits' || one.state === 'failed', last: one.last ?? born.get(key) ?? 0 };
  });
  const order = threadOrder(db(), companion.path, seen);
  const exchanges = Object.fromEntries(seen.map(({ id, key, born: at }) => [id, { ...read[id], born: at, place: order.indexOf(key) }]));
  return { exchanges, seen, threads: threads.map((thread) => thread.id), partial: !!stale };
}
export const companionExchanges = async (companion: Row, tasks: Row[]): Promise<Exchanges> => (await companionThreads(companion, tasks)).exchanges;

// THREAD of the companion at PATH put just above BEFORE, or last when BEFORE is '': whether both are known.
export async function moveThread(path: string, thread: string, before: string): Promise<boolean> {
  const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
  const companion = tasks.find((row) => row.path === path && row.orchestrator === '1');
  if (!companion) return false;
  const { seen } = await companionThreads(companion, tasks);
  const order = movedOrder(threadOrder(db(), path, seen), thread, before);
  if (!order) return false;
  threadsPlaced(db(), path, order);
  return true;
}

async function exchangesOf(companion: Row, tasks: Row[], messages: Record<string, any>[]): Promise<ReturnType<typeof threadExchanges>> {
  const lookup = launchedLookup(companion, tasks);
  const forks = companion.orchestrator === '1' ? await forksOf(companion.path) : [];
  const apart = !!forks.length && (await threadsApart(companion.root));
  const mainNow = companion.orchestrator === '1' ? { closed: mainClosed(db(), companion.path), busy: companion.agent_status === 'working' } : null;
  return threadExchanges(mainOf(messages, forks), forks, messages, lookup, forkNow, heldThreads(db(), companion.path), apart, pilotsOf(db(), companion.path), launchesOf(db(), companion.path), mainNow, (thread) => agentSuggestionOf(thread.tmux));
}

// The forks of the threads of the companion at PATH whose conversation is known, each with its transcript's messages and
// the lines of the tasks you gave or took (taskPilots.ts), which alone show a thread just born of one. The message that
// opened a thread is put back when its conversation is read without it (too long, or not readable for now): the thread
// keeps its place, its id in the chat and its title (#2073).
export async function forksOf(path: string): Promise<Fork[]> {
  const threads = threadsOf(db(), path);
  const lines = pilotLines(db(), path, threads);
  return Promise.all(threads.filter((thread) => thread.transcript || thread.head || lines.has(thread.id)).map(async (thread) => {
    const messages = thread.transcript ? await forkMessages(thread) : NO_MESSAGES;
    const said: ThreadLine[] = lines.get(thread.id) ?? [];
    const lost = !!thread.head && ![...messages, ...said].some((message) => String(message.id) === thread.head);
    const opening = { id: thread.head, role: 'user', text: thread.title, time: thread.created_at };
    return { thread, messages: withLines(thread.id, messages, lost ? [opening, ...said] : said) };
  }));
}

type ThreadLine = PilotLine | { id: string; role: string; text: string; time: number };
// MESSAGES with LINES at their time, the same array while neither changed (mergedView compares them).
const NO_MESSAGES: Record<string, any>[] = [];
const LINED = new Map<string, { messages: Record<string, any>[]; said: string; lined: Record<string, any>[] }>();
function withLines(id: string, messages: Record<string, any>[], lines: ThreadLine[]): Record<string, any>[] {
  if (!lines.length) {
    LINED.delete(id);
    return messages;
  }
  const said = JSON.stringify(lines);
  const known = LINED.get(id);
  if (known && known.messages === messages && known.said === said) return known.lined;
  const lined = withShell<Record<string, any>>(messages, lines);
  LINED.set(id, { messages, said, lined });
  return lined;
}

const forkMessages = async (thread: CompanionThread) => (await TRANSCRIPTS.readOther(`${thread.path}#thread:${thread.id}`, thread.transcript, thread.path)).messages ?? [];

// What the thread ID alone says and does (#1981): its fork's messages and status, a fork at rest having ended its turn.
export async function threadTalk(id: string): Promise<{ messages: Record<string, any>[]; status: { value: string; at: number } | null }> {
  const thread = threadById(db(), id);
  if (!thread?.transcript) return { messages: [], status: null };
  return { messages: await forkMessages(thread), status: thread.tmux ? agentStatusOf(thread.tmux) : { value: 'done', at: now() } };
}

// The chat of a companion with threads apart: its conversation and its forks' after it (mergeThreads), the same array while
// none changed.
const VIEWS = new Map<string, { main: unknown[]; forks: unknown[][]; merged: unknown[] }>();
async function mergedView(path: string, main: unknown[]): Promise<unknown[] | null> {
  const forks = await forksOf(path);
  if (!forks.length) return null;
  const known = VIEWS.get(path);
  if (known && known.main === main && known.forks.length === forks.length && known.forks.every((messages, at) => messages === forks[at].messages)) return known.merged;
  const merged = mergeThreads(main as Record<string, unknown>[], forks);
  VIEWS.set(path, { main, forks: forks.map((fork) => fork.messages), merged });
  return merged;
}

// The thread that takes what is held for THREAD of the companion of ROOT (#2073), '' for its main conversation: one gone (a
// gift taken back), or whose project's threads run together again, where your own messages go there too.
export async function threadTaking(thread: string, root: string): Promise<string> {
  const known = thread ? threadById(db(), thread) : null;
  return known && known.root === root && (await threadsApart(root)) ? known.id : '';
}

// An omac notice TEXT for the companion at PATH, held for its thread THREAD (taskThreads: the one its tasks are of, #1799),
// '' for its main conversation: the one that takes it. A thread at rest opens again for it.
export async function holdNotice(path: string, text: string, at: number, thread: string): Promise<string> {
  const taking = await threadTaking(thread, threadById(db(), thread)?.root ?? '');
  holdMessage(db(), path, text, at, false, taking);
  return taking;
}

// What the conversations of the companion of PATH say that omac keeps, for a long one is read without its first messages:
// the message that opened each thread, and the tasks launched before omac wrote it (launchesRead).
async function keepRead(path: string, tasks: Row[]) {
  const companion = tasks.find((row) => row.path === path);
  if (!companion) return;
  const forks = await forksOf(path);
  for (const { thread, messages } of forks) {
    const head = thread.head ? undefined : forkOwn({ thread, messages }, new Set()).find((message) => message.role === 'user' || message.opens);
    if (head) threadHeaded(db(), thread.id, String(head.id));
  }
  const messages = (await TRANSCRIPTS.read(path)).messages ?? [];
  const lookup = launchedLookup(companion, tasks);
  const ended = (task: string) => {
    const [, root, issue] = /^(.*)#([1-9][0-9]*)$/.exec(task) ?? [];
    return issue ? lookup.recap(root, Number(issue))?.at ?? null : null;
  };
  launchesRead(db(), path, launchesIn(mainOf(messages, forks), forks, lookup), tasks, ended);
}

// The forks that failed to start in a row, by thread, while the server runs: none once nothing waits for the thread.
const FORK_FAILURES = new Map<string, number>();
const forkFailed = (id: string) => FORK_FAILURES.set(id, (FORK_FAILURES.get(id) ?? 0) + 1);

// The forks being started now, by thread: a start takes seconds, the pass and the other threads do not wait for it.
const STARTING = new Map<string, Promise<void>>();
export const forksStarting = () => Promise.all(STARTING.values());

function startFork(thread: CompanionThread) {
  if (heldThreadDelivered(db(), thread.id) === null) NOTES.set(thread.id, threadNote());
  const start = async () => {
    const answer = await prim('companion-fork', [thread.root, thread.id, thread.session], {}, 120);
    if (answer.outcome !== 'done' || typeof answer.result.tmux !== 'string' || !answer.result.tmux) throw new Error(answer.error || 'no session');
    // Taken back while it started (undoGive): nothing waits for it.
    if (!threadStarted(db(), thread.id, answer.result.tmux, now())) await stopFork(answer.result.tmux);
  };
  STARTING.set(thread.id, start().then(() => {
    STARTING.delete(thread.id);
    return forksMoved();
  }, (error) => {
    STARTING.delete(thread.id);
    forkFailed(thread.id);
    console.error(`omac serve: thread ${thread.id} of ${thread.path}: its fork did not start: ${(error as Error).message}`);
  }));
}

// A fork ready, or its turn over: its next message given to it, its conversation read. No task's row changes then, so
// nothing else says it.
async function forksMoved() {
  await Promise.all([sendHeldNow(), passThreads()]).catch((error) => console.error(`omac serve: threads: ${error}`));
}

// The status file FILE of the folder agents/ was written: a fork's, or another agent's (nothing then).
export async function forkMoved(file: string) {
  if (allThreads(db()).some((thread) => thread.tmux === file && forkUp(thread))) await forksMoved();
}

const stopFork = async (tmux: string | undefined) => {
  if (tmux) await prim('agent-stop', [tmux], {}, 60).catch(() => undefined);
};

// One pass over every companion's threads (threadsPlan), one at a time.
let passing: Promise<void> | null = null;
let again = false;
export async function passThreads(): Promise<void> {
  if (passing) {
    again = true;
    return passing;
  }
  passing = (async () => {
    do {
      again = false;
      await passOnce();
    } while (again);
  })().finally(() => {
    passing = null;
  });
  return passing;
}

// A message of yours since the plan calls a rest off (threadTouched). A thread closed while it asks you something is given
// its rest at once, as the answer: the queue would keep it until you give one.
async function passOnce() {
  const threads = allThreads(db());
  if (!threads.length) return;
  const config = await threadsConfig();
  const byCompanion = new Map<string, CompanionThread[]>();
  for (const thread of threads) byCompanion.set(thread.path, [...(byCompanion.get(thread.path) ?? []), thread]);
  let rested = false;
  const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
  for (const [companion, own] of byCompanion) {
    for (const thread of own) readPin(thread);
    const at = now();
    const queued = heldThreads(db(), companion);
    for (const thread of own) if (!queued.has(thread.id)) FORK_FAILURES.delete(thread.id);
    const plan = threadsPlan(threadsOf(db(), companion), {
      now: forkNow, queued, delivered: (thread) => heldThreadDelivered(db(), thread.id), at, max: config.max, idleSeconds: config.idleSeconds,
      failures: (thread) => FORK_FAILURES.get(thread.id) ?? 0, starting: (thread) => STARTING.has(thread.id),
    });
    const tmuxOf = new Map(own.map((thread) => [thread.id, thread.tmux]));
    const touchedAt = new Map(own.map((thread) => [thread.id, thread.last_at]));
    for (const id of plan.lost) {
      threadClosed(db(), id);
      // With a message waiting, its session is left: companion-fork takes back a fork that was only slow to start.
      if (queued.has(id)) forkFailed(id);
      else await stopFork(tmuxOf.get(id));
    }
    for (const id of plan.failed) {
      const thread = threadById(db(), id);
      threadClosed(db(), id);
      FORK_FAILURES.delete(id);
      const template = (await omac(['prompts', '--text', 'companion-thread-failed'])).out.trim();
      await stopFork(tmuxOf.get(id));
      const back = heldToMain(db(), id, `[omac] ${template.replaceAll('{thread}', thread ? threadName(thread) : id)}`);
      rested = true;
      const main = tasks.find((row) => row.path === companion && row.orchestrator === '1');
      if (back && main && (!main.agent || main.agent === '-')) await omac(['orchestrator', '--wake-asleep', main.root]).catch(() => undefined);
    }
    for (const id of plan.close) {
      // A message of yours since the plan called its rest off (threadTouched): it goes on.
      if (threadById(db(), id)?.state !== 'resting') continue;
      threadClosed(db(), id);
      await stopFork(tmuxOf.get(id));
    }
    if (plan.rest.length) {
      const text = (await omac(['prompts', '--text', 'companion-thread-rest'])).out.trim();
      for (const id of plan.rest) {
        const thread = threadById(db(), id);
        if (!thread || thread.last_at !== touchedAt.get(id)) continue;
        const suggested = agentSuggestionOf(thread.tmux);
        const held = holdMessage(db(), companion, `[omac] ${text}`, at, false, id);
        threadResting(db(), id, at, text, suggested);
        rested = true;
        if (forkNow(thread)?.status === 'blocked') await sendHeldToFork(held);
      }
    }
    for (const id of plan.start) {
      const thread = threadById(db(), id);
      if (thread) startFork(thread);
    }
  }
  for (const companion of byCompanion.keys()) await keepRead(companion, tasks).catch((error) => console.error(`omac serve: threads: ${error}`));
  if (rested) fs.writeFileSync(statePath('held.request'), '');
}

// The chat's texts routed to the threads, the forks given their messages.
export function wireThreads() {
  registerChatRouter(routeChat);
  setTranscriptsExtra(mergedView);
  setThreadForks({ agents: forkAgents, send: sendToFork, taking: threadTaking, live: (path) => threadsNow(db(), STATE, path) });
}

// The threads at work: wired, the pass on each change of the tasks, on each status a fork writes (which changes no task)
// and every 30 s.
export function startThreads() {
  wireThreads();
  void threadsConfig();
  fs.mkdirSync(statePath('agents'), { recursive: true });
  watchFolder(statePath('agents'), "forks' statuses", (file) => void forkMoved(file).catch((error) => console.error(`omac serve: threads: ${error}`)));
  BUS.follow('tasks', () => void passThreads().catch((error) => console.error(`omac serve: threads: ${error}`)));
  setInterval(() => void passThreads().catch((error) => console.error(`omac serve: threads: ${error}`)), 30_000).unref();
}
