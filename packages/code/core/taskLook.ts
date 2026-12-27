// omac — how every view sees a task (#1708): whether it waits on you and on what, its lane on the board, its avatar's
// face, at work, available, at rest, asleep, starting. One rule, here, computed on each read of the tasks (the `tasks`
// domain of /api/state, `omac state looks`, the menu bar's count, the digest, the watches); the cockpit only composes
// what its browser alone knows (an agent's live status, a move under way) with it (packages/cockpit/web/src/taskState.ts).
// The task's attention (attention, attention_actor: taskAttention and loopActor, packages/code/core/observe.ts) is
// what the state decided; this adds what still runs for it (a job of omac, its CI, the loop) and whether it is a
// companion.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { cleanRows, revisionOf, tableRows, type Row } from '@omac/base/store.ts';
import { cleanContext, failuresStamp, keptWhy, loopRowOf, type CleanContext } from './mergedClean.ts';
import { lineSessions } from './checklist.ts';
import { isStarting } from './settled.ts';
import { companionsAtWork } from './threadWork.ts';

export const LOOK_FIELDS = ['waits_on_you', 'wait_kind', 'lane', 'bot', 'working', 'available', 'idle', 'asleep_since', 'starting', 'companion', 'threads_working', 'kept'] as const;
export type Look = Record<(typeof LOOK_FIELDS)[number], string>;

// What else the look of a task reads: the loop's rows, the keys of omac's jobs running (path, root#pr, root#issue),
// the companions, by their path, one of whose threads works in its own fork (#1992, threadWork.ts), what holds back a merged
// task's clean up (#2046, mergedClean.ts), and the time.
export type LookContext = { loop: Row[]; busy: Set<string>; threads?: Set<string>; clean?: Omit<CleanContext, 'loop'>; lines?: Set<string>; now: number };

// An agent that does not run is at rest once paused or after a day without anything.
export const IDLE_SECONDS = 24 * 3600;

// The stages of each lane of the board.
export const LANE_STAGES: Record<string, string[]> = {
  waiting: ['toi', 'merge', 'ship', 'review', 'idle'],
  running: ['working', 'shipping', 'ci', 'review', 'merging', 'cleaning', 'discarding'],
  done: ['cleanup'],
  parked: ['parked'],
};
const BOARD_STAGES = Object.values(LANE_STAGES).flat();
const RUNS = ['working', 'shipping', 'ci', 'merging', 'cleaning', 'discarding'];
const WAIT_KINDS = ['setup', 'plan', 'permission', 'question', 'report', 'blocked', 'merge', 'ship', 'conflict', 'ci', 'changes', 'review', 'toi', 'idle', 'finished'];
// What asks you for a decision, not only for a look. A companion waits on you only for one of these (#1702): its
// ended turn is to read.
export const ASKING = ['question', 'plan', 'permission', 'blocked', 'setup', 'report'];
const LOOP_DONE = ['needs', 'done', 'queued'];
const HELD_ON_YOU = /^(setup|agent-gone|start-stalled:)/;

const present = (value: string | undefined) => !!value && value !== '-';
const plain = (value: string | undefined) => (present(value) ? value! : '');

export const isCompanion = (task: Row) => task.orchestrator === '1' || task.main === '1' || task.stage === 'main';

export const taskKeys = (task: Row) =>
  [task.path, present(task.pr) ? `${task.root}#${task.pr}` : '', present(task.issue) ? `${task.root}#${task.issue}` : ''].filter(Boolean);

// It asks you something: a question (its screen's menu, its report's, omac's own on a start that failed), or it is blocked.
const asksYou = (task: Row) => present(task.asks) || task.agent_status === 'blocked' || HELD_ON_YOU.test(plain(task.held));

// The loop looks after a task of the For you lane when it merges it itself (merge auto or 1), or when it re-prompts an
// agent that stopped without a question; a row that needs you (step needs) leaves it to you. For a row whose
// attention_actor is not written (an older row); the state's loopActor says it otherwise.
function loopHandles(task: Row, stage: string, loop: Row[]): boolean {
  const row = loopRowOf(task, loop);
  if (!row || LOOP_DONE.includes(row.step)) return false;
  if (row.step === 'merged' && ['toi', 'idle', 'merge', 'ship'].includes(stage)) return !HELD_ON_YOU.test(plain(task.held));
  if (stage === 'merge' || stage === 'ship') return row.merge === 'auto' || row.merge === '1';
  if (stage === 'toi' || stage === 'idle' || stage === 'review') return !asksYou(task);
  return false;
}

// What still runs for a task once its agent stopped: the stages of work under way, its PR's CI not finished, a branch
// pushed whole whose PR the next GitHub read finds, or a job of omac on it (the delivery's commit, tests and push).
const runsInBackground = (task: Row, stage: string, busy: boolean) =>
  busy || task.agent_status === 'working' || RUNS.includes(stage) || (present(task.pr) ? task.ci === 'pending' : stage === 'review');

// Its lane (#1060): a question or a blocked agent waits on you until answered; anything else of the board waits on you
// once nothing runs for it any more until you look at it (attention_actor -); what the loop takes on runs. Read on the
// row as the state wrote it: - (looked at) is not an attention never written (an older row).
function laneOf(task: Row, stage: string, ctx: LookContext): string {
  if (stage === 'cleanup') return 'done';
  if (stage === 'parked') return 'parked';
  if (!BOARD_STAGES.includes(stage)) return '';
  const actor = task.attention_actor ?? '';
  if (actor ? actor === 'loop' : loopHandles(task, stage, ctx.loop)) return 'running';
  if (asksYou(task)) return 'waiting';
  if (actor && actor !== 'you') return 'running';
  const busy = taskKeys(task).some((key) => ctx.busy.has(key));
  return runsInBackground(task, stage, busy) ? 'running' : 'waiting';
}

// What it waits on: the state's attention when it says you act; else what it shows.
function kindOf(task: Row, stage: string): string {
  if (task.attention_actor === 'you' && WAIT_KINDS.includes(plain(task.attention))) return task.attention;
  if (HELD_ON_YOU.test(plain(task.held))) return 'setup';
  if (present(task.asks)) return task.source === 'report' ? 'report' : 'question';
  if (task.agent_status === 'blocked') return 'blocked';
  if (['merge', 'ship', 'review', 'idle'].includes(stage)) return stage;
  return task.agent_status === 'done' && !present(task.pr) ? 'finished' : 'toi';
}

// The stage the board shows: a PR whose CI runs is at ci.
export const boardStage = (task: Row) => (task.stage === 'review' && task.ci === 'pending' ? 'ci' : plain(task.stage));

export function taskLook(task: Row, ctx: LookContext): Look {
  const stage = boardStage(task);
  const companion = isCompanion(task);
  const lane = companion ? '' : laneOf(task, stage, ctx);
  const stopped = companion ? stage === 'toi' || task.agent_status === 'blocked' : lane === 'waiting';
  const kind = stopped ? kindOf(task, stage) : '';
  const lined = !!ctx.lines?.has(task.path) && (kind === 'setup' || !ASKING.includes(kind));
  const waits = stopped && !lined && (!companion || present(task.asks) || ASKING.includes(kind));
  const threads = companion && !!ctx.threads?.has(task.path);
  const own = task.agent_status === 'working';
  const bot = task.paused === '1' ? 'paused' : waits ? 'waiting' : own || threads ? 'working' : 'available';
  const held = plain(task.held);
  const asleep = held.startsWith('asleep:') && (!companion || task.paused === '1') ? held.slice(7) : '';
  const idle = bot === 'paused' || (bot !== 'working' && ctx.now - (Number(task.since) || 0) > IDLE_SECONDS);
  const flag = (value: boolean) => (value ? '1' : '');
  return {
    waits_on_you: flag(waits), wait_kind: waits ? kind : '', lane: stopped && !waits && !companion ? 'running' : lane, bot,
    working: flag(bot === 'working' && own), available: flag(bot === 'available'), idle: flag(idle), asleep_since: asleep,
    starting: flag(isStarting(held)), companion: flag(companion), threads_working: flag(threads),
    kept: ctx.clean ? keptWhy(task, { ...ctx.clean, loop: ctx.loop }) : '',
  };
}

export const withLooks = (tasks: Row[], ctx: LookContext): Row[] => tasks.map((task) => ({ ...task, ...taskLook(task, ctx) }));

const stateDirOf = (db: DatabaseSync) => (db.location() ? path.dirname(db.location()!) : '');
const threadsAtWork = (db: DatabaseSync): Set<string> => (stateDirOf(db) ? companionsAtWork(db, stateDirOf(db)) : new Set());

// The keys of omac's jobs running (STATE/jobs-running, runningKeys of packages/base/core/jobs.ts), beside omac.db.
const jobsFile = (db: DatabaseSync) => (stateDirOf(db) ? path.join(stateDirOf(db), 'jobs-running') : '');
function busyKeys(db: DatabaseSync): Set<string> {
  try {
    return new Set(fs.readFileSync(jobsFile(db), 'utf8').split('\n').filter(Boolean));
  } catch {
    return new Set();
  }
}

export function lookContext(db: DatabaseSync, now: number): LookContext {
  const loop = cleanRows(tableRows(db, 'loop'));
  return { loop, busy: busyKeys(db), threads: threadsAtWork(db), clean: cleanContext(db, loop), lines: lineSessions(db), now };
}

// The tasks as every view reads them: their rows, each with its look, then - read as empty (cleanRows).
export const lookedTasks = (db: DatabaseSync, now: number): Row[] => cleanRows(withLooks(tableRows(db, 'tasks'), lookContext(db, now)));

// What the look reads moved: the tasks, the loop, the jobs running, the companions whose threads work, a clean up that failed, or a task that came to rest (how many
// have had nothing for IDLE_SECONDS).
export function lookStamp(db: DatabaseSync, now: number): string {
  let jobs = '-';
  try {
    const stat = fs.statSync(jobsFile(db), { bigint: true });
    jobs = `${stat.mtimeNs}:${stat.size}`;
  } catch {}
  const resting = db.prepare("SELECT COUNT(*) AS n FROM state_rows WHERE domain = 'tasks' AND CAST(json_extract(data, '$.since') AS REAL) < ?").get(now - IDLE_SECONDS) as { n: number };
  return [revisionOf(db, 'tasks'), revisionOf(db, 'loop'), jobs, [...threadsAtWork(db)].sort().join(','), failuresStamp(db), resting.n].join('|');
}

// node packages/code/core/taskLook.ts STATE_DIR: each task's path and look, a TSV (`omac state looks`); - for empty.
if (runAsCommand(import.meta)) {
  const dir = process.argv[2] ?? '';
  if (!fs.existsSync(path.join(dir, 'omac.db'))) process.exit(0);
  const db = openDatabase(path.join(dir, 'omac.db'), { migrating: false });
  try {
    const fields = ['path', ...LOOK_FIELDS];
    const lines = withLooks(tableRows(db, 'tasks'), lookContext(db, Date.now() / 1000)).map((row) => fields.map((field) => row[field] || '-').join('\t'));
    process.stdout.write([fields.join('\t'), ...lines].map((line) => line + '\n').join(''));
  } finally {
    db.close();
  }
}
