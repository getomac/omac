// omac — runs the routines (#1086): a beat each minute asks core/routines.ts which are due, and each one is run by
// `omac routine run ID RUN` (packages/conversation/lib/routine.sh) in its own process group, one at a time on the whole machine: a routine does not
// count in OMAC_MAX_AGENTS, and a second one waits its turn. The run's output goes to scheduler/routine-ID.log. A process that
// ends (or is killed after ROUTINE_TIMEOUT_SECONDS, or its handler's timeoutSeconds) without having left its result makes the
// run an error with its reason. Once a run is over, the routines its handler names (after) are run at once, as by hand.
// OMAC_SCHEDULER=off turns it off with the scheduler. Each beat first gives a project whose user writes to its companion
// its watch for repeated requests, once (rhythm.ts, #1541), and rereads the routine files of the project folders (#1524).
// A chain (#1582, chain.ts) reads its sources first: its run, and its agent, only when new items wait for it.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Cron } from 'croner';
import PQueue from 'p-queue';
import { OMAC, STATE, db, killGroup, now, omacEnv, statePath } from '@omac/base/state.ts';
import { passChain } from './chain.ts';
import { seedRhythmWatch } from './rhythm.ts';
import { HELD_CODE, ROUTINE_TIMEOUT_SECONDS, type Routine, dueRoutines, syncAllRoutineFiles, finishRun, getRoutine, holdRun, isRunning, lostRuns, routineTimeout, routinesAfter, runStatus, startRun } from './routines.ts';

export type Launch = (routineId: number, runId: number, timeoutSeconds: number) => Promise<{ code: number; timedOut: boolean }>;
export type ChainPasser = (routine: Routine, trigger: 'schedule' | 'manual', at: number) => Promise<number | null>;

const passOnState: ChainPasser = (routine, trigger, at) => passChain(db(), routine, trigger, at, { stateDir: STATE });

const spokenTimeout = (seconds: number) => (seconds % 60 === 0 ? `${seconds / 60} minutes` : `${seconds} seconds`);

export function launchProcess(routineId: number, runId: number, timeout = ROUTINE_TIMEOUT_SECONDS): Promise<{ code: number; timedOut: boolean }> {
  const folder = statePath('scheduler');
  fs.mkdirSync(folder, { recursive: true });
  const log = fs.openSync(path.join(folder, `routine-${routineId}.log`), 'w');
  return new Promise((resolve) => {
    let done = false;
    let timedOut = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fs.closeSync(log);
      resolve({ code, timedOut });
    };
    const child = spawn(OMAC, ['routine', 'run', String(routineId), String(runId)], { stdio: ['ignore', log, log], env: omacEnv({ OMAC_ORIGIN: 'watch' }), detached: true });
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child);
    }, (timeout + 30) * 1000);
    child.on('error', () => finish(127));
    child.on('exit', (code) => finish(code ?? 1));
  });
}

export class RoutineRunner {
  private queue = new PQueue({ concurrency: 1 });
  private queued = new Set<number>();
  private beatCron: Cron | null = null;

  private launch: Launch;
  private pass: ChainPasser;

  constructor(launch: Launch = launchProcess, pass: ChainPasser = passOnState) {
    this.launch = launch;
    this.pass = pass;
  }

  start() {
    try {
      lostRuns(db(), now(), STATE);
    } catch (error) {
      console.error(`omac serve: routines: ${error}`);
    }
    this.beatCron = new Cron('0 * * * * *', { protect: true, unref: true }, () => this.beat());
    this.beat();
  }

  stop() {
    this.beatCron?.stop();
    this.beatCron = null;
    this.queue.clear();
    this.queued.clear();
  }

  idle() {
    return this.queue.onIdle();
  }

  beat(at = now()) {
    try {
      seedRhythmWatch(db(), at);
    } catch (error) {
      console.error(`omac serve: the watch for repeated requests: ${error}`);
    }
    for (const refused of syncAllRoutineFiles(db(), at)) console.error(`omac serve: ${refused.root}/routines/${refused.file} not read, its last values kept: ${refused.error}`);
    for (const routine of dueRoutines(db(), at)) this.enqueue(routine.id, 'schedule');
  }

  runNow(id: number): boolean {
    if (!getRoutine(db(), id) || isRunning(db(), id) || this.queued.has(id)) return false;
    return this.enqueue(id, 'manual');
  }

  private enqueue(id: number, trigger: 'schedule' | 'manual'): boolean {
    if (this.queued.has(id)) return false;
    this.queued.add(id);
    this.queue.add(() => this.run(id, trigger)).catch((error) => console.error(`omac serve: routine ${id}: ${error}`));
    return true;
  }

  // A chain's pass first (#1582): without new items, no run and no agent.
  private async run(id: number, trigger: 'schedule' | 'manual') {
    let runId: number;
    try {
      const found = getRoutine(db(), id);
      const passed = found?.chain ? await this.pass(found, trigger, now()) : startRun(db(), id, trigger, now());
      if (passed === null) {
        this.queued.delete(id);
        return;
      }
      runId = passed;
    } catch (error) {
      if (getRoutine(db(), id)?.chain) console.error(`omac serve: the chain ${id}: ${error}`);
      this.queued.delete(id);
      return;
    }
    const routine = getRoutine(db(), id);
    const timeout = routine ? routineTimeout(routine) : ROUTINE_TIMEOUT_SECONDS;
    try {
      const { code, timedOut } = await this.launch(id, runId, timeout);
      if (runStatus(db(), runId) === 'running') {
        if (code === HELD_CODE) holdRun(db(), runId, 'held by the budget', now());
        else finishRun(db(), runId, { ok: false, reason: timedOut ? `stopped: it ran past ${spokenTimeout(timeout)}` : `the agent ended without a result (code ${code})` }, now(), STATE);
      }
    } catch (error) {
      if (runStatus(db(), runId) === 'running') finishRun(db(), runId, { ok: false, reason: String(error) }, now(), STATE);
    } finally {
      this.queued.delete(id);
    }
    if (routine && runStatus(db(), runId) !== 'waiting') for (const next of routinesAfter(db(), routine)) this.runNow(next);
  }
}

export const ROUTINES = new RoutineRunner();
