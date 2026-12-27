// omac — the lines of a checklist handed to the companion or to an agent (#2108), from the click to their end. An agent is
// a free session on this server (free-start), the companion gets the line in a thread of its own, or in its main
// conversation when its threads run together. The line ends on the word of who has it: line_report for an agent, which
// must have published a document (lineReported), checklist for the companion. Without that word, the pass reads what they
// do (factsOf) and decides (decide, pure): a question waits on the user, an ended turn is asked once how it ended, then the
// line comes back to do with why. The lines are written by checklist.ts alone.

import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '@omac/base/db.ts';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { JOBS } from '@omac/base/jobs.ts';
import { prim } from '@omac/base/prim.ts';
import { catalog, db, now, omac, readText, statePath, type Row } from '@omac/base/state.ts';
import { tableRows } from '@omac/base/store.ts';
import { AGENT_GONE, HELD_ATTEMPTS, heldById, heldCancel, heldOf, heldThreads, holdMessage, type Held } from '@omac/agents/held.ts';
import { closeOutdated } from '@omac/conversation/agentProposals.ts';
import { listArtifacts } from '@omac/conversation/artifacts.ts';
import { liveLine } from '@omac/cockpit/liveLine.ts';
import { READERS } from '@omac/conversation/decisionReaders.ts';
import { Refused, getLine, lineBack, lineDoing, lineDone, lineLive, lineMissing, lineNudged, lineOfSession, lineStarting, lineThread, lineWaits, runningLines, takeLine, type Back, type Line } from './checklist.ts';
import { openThread, threadById, threadDropped } from './companionThreads.ts';
import { ASKING, lookedTasks } from './taskLook.ts';
import { forkNow, passThreads, threadsApart } from './threadsPass.ts';

// How long an ended turn is left before it counts: a message or a card's answer may be on its way to it.
export const SETTLE_SECONDS = 30;
// A session not seen for this long is stopped: its row comes at the next collection, or left it for good.
export const ABSENT_SECONDS = 20;
export const UNSEEN_SECONDS = 180;
const DELIVERED_KEPT_SECONDS = 86400;
const REPASS_MS = 10_000;

// What who has a line does now. ABSENT: gone for GONE (its text why), once it stays so that many seconds (0: at once);
// WAITS: what waits on the user (Line.waits); ENDED: when its turn ended, null while it works or was not told yet.
export type Facts = { absent: number | null; gone: Back; text: string; waits: string; ended: number | null };
export type Decision = { do: 'none' | 'missing' | 'seen' | 'nudge' } | { do: 'waits'; waits: string } | { do: 'back'; back: Back; text: string };

export function decide(line: Pick<Line, 'missingAt' | 'waits' | 'nudgedAt'>, facts: Facts, at: number): Decision {
  if (facts.absent !== null) {
    if (facts.absent === 0 || (line.missingAt !== null && at - line.missingAt >= facts.absent)) return { do: 'back', back: facts.gone, text: facts.text };
    return { do: line.missingAt === null ? 'missing' : 'none' };
  }
  if (line.missingAt !== null) return { do: 'seen' };
  if (facts.waits !== line.waits) return { do: 'waits', waits: facts.waits };
  if (facts.waits || facts.ended === null || at - facts.ended < SETTLE_SECONDS) return { do: 'none' };
  return line.nudgedAt === null ? { do: 'nudge' } : { do: 'back', back: 'silent', text: '' };
}

const WORKING: Facts = { absent: null, gone: 'stopped', text: '', waits: '', ended: null };
const ENDED = new Set(['idle', 'done']);

// Whether a message will never be sent: it failed as often as it is tried.
const lost = (message: Held) => message.state === 'failed' && message.attempts >= HELD_ATTEMPTS;
export const toCome = (messages: Held[]) => messages.some((one) => !lost(one));

// The facts of an agent's session: its row among the tasks (ROW, undefined when it has none), whether its folder is
// there, the message omac last sent it, and whether others wait for it.
export function sessionFacts(line: Pick<Line, 'handedAt'>, row: Row | undefined, folder: boolean, sent: Held | null, queued: boolean): Facts {
  if (!row) return { ...WORKING, absent: folder ? UNSEEN_SECONDS : ABSENT_SECONDS, gone: folder ? 'stopped' : 'gone' };
  const held = row.held ?? '';
  if (held.startsWith('start-stalled:')) return { ...WORKING, absent: 0, gone: 'start', text: held.slice('start-stalled:'.length) };
  if (held === AGENT_GONE) return { ...WORKING, absent: 0 };
  if (row.waits_on_you === '1' && ASKING.includes(row.wait_kind ?? '')) return { ...WORKING, waits: 'point' };
  const present = !!row.agent && row.agent !== '-';
  if (!present) return held && held !== '-' ? { ...WORKING, ended: held.startsWith('asleep:') ? Number(row.since) || line.handedAt : null } : { ...WORKING, absent: ABSENT_SECONDS };
  const since = Number(row.since) || 0;
  if (!ENDED.has(row.agent_status ?? '') || queued || (sent && sent.state !== 'delivered' && !lost(sent))) return WORKING;
  // The status is kept to the second: a short turn on what it was sent may bear the second it was sent in.
  return { ...WORKING, ended: Math.max(since, sent?.sent_at ?? 0) };
}

// The facts of the companion: what it was SENT for the line (null once dropped from its messages: called off, or old),
// what the conversation that took it does (STATUS, null when it does not run), and the cards or question it left there.
export type Talk = { status: string; since: number } | null;
export function companionFacts(line: Pick<Line, 'handedAt' | 'nudgedAt'>, sent: Held | null, talk: Talk, queued: boolean, asks: { waits: string; answered: number }, at: number): Facts {
  const told = Math.max(line.handedAt ?? 0, line.nudgedAt ?? 0);
  if (!sent && at - told < DELIVERED_KEPT_SECONDS) return { ...WORKING, absent: 0, gone: 'unsent' };
  if (sent && lost(sent)) return { ...WORKING, absent: 0, gone: 'unsent', text: sent.receipt };
  if (sent && sent.state !== 'delivered') return WORKING;
  if (asks.waits) return { ...WORKING, waits: asks.waits };
  if (talk?.status === 'blocked') return { ...WORKING, waits: 'point' };
  const went = sent?.sent_at ?? told;
  if (queued || (talk && !ENDED.has(talk.status))) return WORKING;
  return { ...WORKING, ended: Math.max(talk?.since ?? 0, went, asks.answered) };
}

// What the companion of ROOT left to the user in THREAD since AT: its card still waiting, and when the last one was answered.
function cardsOf(database: DatabaseSync, root: string, thread: string, since: number): { waits: string; answered: number } {
  const row = database.prepare(`SELECT MIN(CASE WHEN state = 'pending' THEN id END) AS waiting, MAX(answered) AS answered FROM agent_proposals
    WHERE root = ? AND COALESCE(thread, '') = ? AND created >= ? AND source != 'omac'`).get(root, thread, since) as { waiting: number | null; answered: number | null };
  return { waits: row.waiting === null ? '' : `card:${row.waiting}`, answered: row.answered ?? 0 };
}

const companionOf = (tasks: Row[], root: string) => tasks.find((row) => row.orchestrator === '1' && row.root === root && row.path);

function factsOf(line: Line, tasks: Row[], at: number): Facts {
  if (line.hands === 'agent') {
    const row = tasks.find((one) => one.path === line.session);
    const sent = line.nudgedAt === null ? null : heldById(db(), line.message);
    return sessionFacts(line, row, fs.existsSync(line.session), sent, toCome(heldOf(db(), line.session)));
  }
  const companion = companionOf(tasks, line.root);
  const path = companion?.path ?? line.root;
  const sent = heldById(db(), line.message);
  const thread = line.thread ? threadById(db(), line.thread) : null;
  const asks = cardsOf(db(), line.root, line.thread, line.handedAt ?? 0);
  if (!asks.waits && companion?.source === 'report' && companion.asks && (READERS.report(path)?.thread ?? '') === line.thread) asks.waits = 'point';
  const running = !!companion?.agent && companion.agent !== '-';
  const talk = thread ? forkNow(thread) : running ? { status: companion.agent_status ?? '', since: Number(companion.since) || 0 } : null;
  const queued = thread ? heldThreads(db(), path).has(thread.id) : toCome(heldOf(db(), path).filter((one) => !one.thread));
  return companionFacts(line, sent, talk, queued, asks, at);
}

// What who has LINE does now, in one word (read, web, thinking…), '' when its agent says nothing.
function doingOf(line: Line, tasks: Row[]): string {
  const thread = line.thread ? threadById(db(), line.thread) : null;
  const agent = thread ? thread.tmux : (line.hands === 'agent' ? tasks.find((one) => one.path === line.session) : companionOf(tasks, line.root))?.agent;
  if (!agent || agent === '-' || agent.includes('/')) return '';
  try {
    return liveLine(JSON.parse(readText(statePath(`activity/${agent}`)) || '{}')).key.replace(/^phone\.live\.(tool\.)?/, '').replace(/_file$/, '');
  } catch {
    return '';
  }
}

const promptText = async (name: string, values: Record<string, string>): Promise<string> => {
  const { code, out, stdout } = await omac(['prompts', '--text', name], { timeout: 30 });
  if (code !== 0) throw new Error(`prompt ${name}: ${out}`);
  return String(stdout ?? out).replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole).replace(/\n{3,}/g, '\n\n').trim();
};
// What is said of a line that is a task of another tool, '' for one of omac's own.
const outsideText = async (line: Line) => (line.source ? promptText('checklist-outside', { source: OUTSIDE_NAMES[line.source] ?? line.source, link: line.outsideLink }) : '');
const OUTSIDE_NAMES: Record<string, string> = { asana: 'Asana' };
const labelOf = (root: string) => declaredProjects(db()).find((one) => one.root === root)?.label ?? root.split('/').filter(Boolean).pop() ?? root;

// ---- The launch

const launching = new Set<number>();
// One session started at a time: two of a project would take the same name.
let starts: Promise<unknown> = Promise.resolve();
const inTurn = (start: () => Promise<void>): Promise<void> => {
  const started = starts.then(start);
  starts = started.catch(() => undefined);
  return started;
};

async function startSession(line: Line): Promise<void> {
  if (!lineStarting(db(), line, now())) return;
  const prompt = await promptText('checklist-agent', { title: line.title, note: line.note, project: labelOf(line.root), due: line.due ? `, wanted for ${line.due}` : '', outside: await outsideText(line) });
  const { outcome, result, error } = await prim('free-start', [line.root, prompt], {}, 600);
  const session = String(result.path ?? '');
  if (outcome !== 'done' || !session) return void lineBack(db(), line, 'start', error, null, now());
  // Taken back while it started: its session is stopped, its folder stays.
  if (!lineLive(db(), line, { session }, now())) await prim('agent-stop', [session], {}, 60);
}

async function tellCompanion(line: Line): Promise<void> {
  const companion = companionOf(tableRows(db(), 'tasks'), line.root);
  if (!companion) return void lineBack(db(), line, 'unsent', '', null, now());
  const { text } = await catalog();
  // The title first: it names the thread.
  const say = text['checklist.hand.say'] ?? 'Take care of this line of my checklist.';
  const brief = await promptText('checklist-companion', { id: String(line.id), list: text['checklist.title'] ?? 'Checklist', outside: await outsideText(line) });
  const said = [line.title, line.note, say, `[omac] ${brief}`].filter(Boolean).join('\n\n');
  const apart = await threadsApart(line.root);
  const at = now();
  // One write, so that a stop of omac leaves it either not told, to be told at the next start, or told and followed.
  transaction(db(), () => {
    const current = getLine(db(), line.id);
    if (current?.state !== 'running' || current.handedAt !== line.handedAt || current.step !== 'asked') return;
    const thread = apart ? openThread(db(), { root: line.root, path: companion.path, text: line.title }, at).id : '';
    lineLive(db(), line, { message: holdMessage(db(), companion.path, said, at, false, thread).id, thread }, at);
  });
  await companionTold(companion, apart);
}

// What was held for the companion sent: by its thread's pass, or by its main conversation, woken if it sleeps.
async function companionTold(companion: Row, apart: boolean) {
  fs.writeFileSync(statePath('held.request'), '');
  if (apart) await passThreads();
  else if (!companion.agent || companion.agent === '-') await omac(['orchestrator', '--wake-asleep', companion.root]).catch(() => undefined);
}

async function launch(line: Line): Promise<void> {
  if (launching.has(line.id)) return;
  launching.add(line.id);
  try {
    await JOBS.during(() => (line.hands === 'agent' ? inTurn(() => startSession(line)) : tellCompanion(line)));
  } catch (error) {
    lineBack(db(), line, line.hands === 'agent' ? 'start' : 'unsent', (error as Error).message, null, now());
  } finally {
    launching.delete(line.id);
  }
}

// A session whose start a stop of omac cut: the one of that line that appeared since, taken; none after a while, the line
// comes back. It is never started twice.
export function cutStart(line: Line, tasks: Row[], at: number) {
  const row = tasks.find((one) => one.mode === 'free' && one.root === line.root && one.title === line.title && Date.parse(one.started_at ?? '') / 1000 >= (line.handedAt ?? 0) - 1);
  if (row) lineLive(db(), line, { session: row.path }, at);
  else if (line.missingAt === null) lineMissing(db(), line, at, at);
  else if (at - line.missingAt >= UNSEEN_SECONDS) lineBack(db(), line, 'cut', '', null, at);
}

// ---- The pass

// The document of the session of LINE since it was handed, the last published; null for none.
export function documentOf(database: DatabaseSync, line: Pick<Line, 'session' | 'handedAt'>): number | null {
  return line.session ? listArtifacts(database, { path: line.session }).find((one) => one.updated >= (line.handedAt ?? 0))?.id ?? null : null;
}

async function nudge(line: Line, tasks: Row[]) {
  const agent = line.hands === 'agent';
  const text = `[omac] ${await promptText('checklist-nudge', { id: String(line.id), title: line.title, tool: agent ? 'line_report' : 'checklist', ask: agent ? '`omac report --status blocked --question "…"`' : '`report`' })}`;
  const companion = agent ? undefined : companionOf(tasks, line.root);
  if (!agent && !companion) return;
  const held = holdMessage(db(), agent ? line.session : companion!.path, text, now(), false, line.thread);
  if (!lineNudged(db(), line, held.id, now())) heldCancel(db(), held.id);
  else if (companion) await companionTold(companion, !!line.thread);
  else fs.writeFileSync(statePath('held.request'), '');
}

let passing: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

// One pass over the lines handed: those asked launched, the others followed. Run on each change of the lines, the tasks
// and the cards, and every few seconds while a line is under way (a thread's fork changes none of them).
export async function passLines(): Promise<void> {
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

async function passOnce() {
  closeOutdated(db(), now());
  const lines = runningLines(db());
  if (timer) clearTimeout(timer);
  timer = lines.length ? setTimeout(() => void passLines().catch(failedPass), REPASS_MS) : null;
  timer?.unref?.();
  if (!lines.length) return;
  const at = now();
  const tasks = lookedTasks(db(), at);
  for (const line of lines) {
    if (launching.has(line.id)) continue;
    if (line.step === 'asked') void launch(line).catch(failedPass);
    else if (line.step === 'starting') cutStart(line, tasks, at);
    else await follow(line, tasks, at).catch(failedPass);
  }
}
export const failedPass = (error: unknown) => console.error(`omac serve: checklist: ${error}`);

async function follow(line: Line, tasks: Row[], at: number) {
  // A thread that could not start gave its message to the main conversation (heldToMain): the line is there now.
  const held = line.thread ? heldById(db(), line.message) : null;
  if (held && !held.thread) line = lineThread(db(), line, '', at) ?? line;
  const doing = doingOf(line, tasks);
  if (doing !== line.doing) line = lineDoing(db(), line, doing, at) ?? line;
  const next = decide(line, factsOf(line, tasks, at), at);
  if (next.do === 'missing') lineMissing(db(), line, at, at);
  else if (next.do === 'seen') lineMissing(db(), line, null, at);
  else if (next.do === 'waits') lineWaits(db(), line, next.waits, at);
  else if (next.do === 'nudge') await nudge(line, tasks);
  else if (next.do === 'back') lineBack(db(), line, next.back, next.text, documentOf(db(), line), at);
}

// ---- What who has a line says of it

// line_report, by the agent of the session at PATH: done only with a document published since the line was handed.
export function lineReported(database: DatabaseSync, path: string, { done, text }: { done: boolean; text: string }, at: number): Line {
  const line = lineOfSession(database, path);
  if (!line) throw new Refused('no line of a checklist is linked to this session: if you were handed one, omac may not have linked it yet, call line_report again in a moment');
  if (line.state !== 'running' || line.deleted) throw new Refused(`line ${line.id} is not yours any more: the user took it back, or it ended`);
  const document = documentOf(database, line);
  if (done && document === null) throw new Refused('done needs its document: publish it with artifact, then call line_report again');
  return (done ? lineDone(database, line, text, document, at) : lineBack(database, line, 'failed', text, document, at))!;
}

// The companion of ROOT on line ID, handed to it: done with the document it names, if any, or failed.
export function lineAnswered(database: DatabaseSync, root: string, id: number, { done, text, artifact }: { done: boolean; text: string; artifact?: number }, at: number): Line {
  const line = getLine(database, id);
  if (!line || line.deleted || line.root !== root) throw new Refused(`no line ${id} in your project's checklist`);
  if (line.state !== 'running' || line.hands !== 'companion') throw new Refused(`line ${id} is not with you: the user took it back, or it ended`);
  if (artifact !== undefined && !listArtifacts(database, { root }).some((one) => one.id === artifact)) throw new Refused(`no artifact ${artifact} in your project`);
  return (done ? lineDone(database, line, text, artifact ?? null, at) : lineBack(database, line, 'failed', text, artifact ?? null, at))!;
}

// ---- Taken back

// Line ID taken back by you, back to do at once; then who had it stopped: a session's agent, the fork of the companion's
// thread. The main conversation is told, its turn not cut: it may be about something else.
export async function takeBack(id: number): Promise<Line> {
  const { was, line } = takeLine(db(), id, now());
  await JOBS.during(() => stopRun(was)).catch(failedPass);
  return line;
}

async function stopRun(was: Line) {
  if (was.hands === 'user' || was.step !== 'live') return;
  const unsent = !!was.message && heldCancel(db(), was.message);
  if (was.hands === 'agent') return void (await prim('agent-stop', [was.session], {}, 60));
  const thread = was.thread ? threadById(db(), was.thread) : null;
  if (thread) {
    if (thread.tmux) await prim('agent-stop', [thread.tmux], {}, 60);
    if (unsent && was.nudgedAt === null) threadDropped(db(), thread.id);
    return;
  }
  const companion = companionOf(tableRows(db(), 'tasks'), was.root);
  if (!companion || (unsent && was.nudgedAt === null)) return;
  const working = companion.agent_status === 'working';
  holdMessage(db(), companion.path, `${working ? '[omac] ' : ''}The user took back the line ${was.id} of the checklist, « ${was.title} »: stop working on it, and do not report on it.`, now(), !working);
  if (working) fs.writeFileSync(statePath('held.request'), '');
}
