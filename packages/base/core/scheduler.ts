// omac — the scheduler (#548, #565): omac watch's pass run by the Core as workers, one business
// responsibility each (`omac tick`, packages/code/lib/watch.sh), on its own triggers instead of one fixed 3 s
// loop. A worker runs on an event (an agent's hook writes its status, a GitHub
// sync changed the caches, the worker it depends on ended) and on a periodic safety net whose
// cadence is a row of scheduler_tasks, never twice at once: asked again while it runs, it runs
// once more after. A worker with a cooldown (observe, #1034) rests that long after its last run,
// unless an agent's hook says something new. A worker has its timeout and its row (trigger, start, end, code), its log in
// scheduler/<name>.log; one failing or hanging touches no other. The agents, what is observed (`observe`: the state rebuilt) and the loop's decisions each have a
// lane of their own, so slow work (quotas, maintenance, network) never queues them and a merge or a pull stuck in the
// loop holds neither an agent's word nor the state rebuilt (#1011). The scheduler's
// own beat (scheduler.beat) is kept from the first agents pass on, whatever a worker returns; while
// it is fresh omac watch has nothing to say. Always on with omac serve; OMAC_SCHEDULER=off turns it
// off (the captures).

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Cron } from 'croner';
import PQueue from 'p-queue';
import { OMAC, db, now, omacEnv, statePath } from './state.ts';
import { beginCollect } from './store.ts';
import { OBSERVE, linuxMemoryPressure, parseProcessCount, parseSwapPages, parseTimes } from './schedulerStats.ts';
import { AGENTS_BUSY, INPUTS, ageWhile, branchRefStamps } from './tickInput.ts';
import { watchFolder } from './watch.ts';

type Task = {
  name: string;
  every: number;
  timeout: number;
  args: (runs: number) => string[];
  pass?: (step: (text: string) => void) => Promise<number>;
  due?: () => boolean;
  lane?: 'agents' | 'loop';
  then?: string[];
  atStart?: false;
  input?: () => string;
  maxAge?: () => number;
  cooldown?: number;
  observe?: true;
};

// What another brick runs for a worker of the pass (#1410): `run`, the worker itself in this process instead of a tick
// (the loop's pass, packages/code/core/loopPass.ts), which tells by `step` where it is, for the anomaly of a killed worker
// (#1418); `facts`, the facts file its tick wrote, applied here before what follows (the
// state observed, packages/code/core/observe.ts); `agentFile`, an agent's status or question file that changed (packages/agents/core/lane.ts).
export type Pass = { run?: (step: (text: string) => void) => Promise<number>; facts?: (text: string, began: number) => void; agentFile?: (name: string) => void };
const PASSES = new Map<string, Pass>();
export function registerPass(worker: string, pass: Pass) {
  PASSES.set(worker, { ...PASSES.get(worker), ...pass });
}

const mtime = (name: string) => {
  try {
    return fs.statSync(statePath(name)).mtimeMs;
  } catch {
    return 0;
  }
};

// A pass is skipped, on its cadence or after the worker before it, while what it reads has not changed (`input`, a
// fingerprint made of file stamps, no process) and its last pass is younger than `maxAge`: the safety net that
// catches what no file says. A hook, a start, a GitHub sync or a run asked while it ran always run (FORCED).
const TASKS: Task[] = [
  { name: 'agents', every: 3, timeout: 120, lane: 'agents', then: ['observe'], args: () => ['tick', 'agents', String(process.pid)], input: INPUTS.agents, maxAge: ageWhile(AGENTS_BUSY, 2, 60) },
  { name: 'observe', every: 3, timeout: OBSERVE.timeout, lane: 'agents', atStart: false, cooldown: OBSERVE.cooldown, then: ['loop'], args: () => ['tick', 'observe'], observe: true, input: INPUTS.observe, maxAge: ageWhile(AGENTS_BUSY, OBSERVE.busy, OBSERVE.idle) },
  // The loop's pass outlasts one of its actions at its limit (ACTION_SECONDS, 120 s, packages/code/core/loopPass.ts), its slow ones
  // (start, review, pull, clean) leaving it after a grace (#1418).
  { name: 'loop', every: 3, timeout: 300, lane: 'loop', atStart: false, args: () => [], input: INPUTS.loop, maxAge: ageWhile(INPUTS.loopActive, 30, 300) },
  { name: 'ports', every: 300, timeout: 120, args: () => ['tick', 'ports'] },
  { name: 'net', every: 300, timeout: 600, args: (runs) => (runs % 5 === 0 ? ['tick', 'net', 'slow'] : ['tick', 'net']) },
  { name: 'relay', every: 5, timeout: 300, args: () => ['tick', 'net', 'relay'], due: () => mtime('github.synced') > mtime('github.seen') },
  { name: 'updates', every: 300, timeout: 300, args: () => ['tick', 'updates'] },
  { name: 'quotas', every: 300, timeout: 300, args: () => ['tick', 'quotas'] },
  { name: 'maintenance', every: 300, timeout: 600, args: () => ['tick', 'maintenance'] },
  { name: 'health', every: 300, timeout: 120, args: () => ['tick', 'health'] },
  { name: 'night', every: 300, timeout: 180, args: () => [] },
  { name: 'morning', every: 300, timeout: 60, args: () => [] },
  { name: 'projects', every: 60, timeout: 60, args: () => [] },
  { name: 'feed', every: 60, timeout: 60, args: () => [] },
  { name: 'handoffs', every: 60, timeout: 120, args: () => [] },
  { name: 'lessons', every: 300, timeout: 60, args: () => [] },
  { name: 'first-triage', every: 60, timeout: 300, args: () => [] },
  { name: 'env-proof', every: 300, timeout: 180, args: () => [] },
];

const FORCED = new Set(['start', 'hook', 'github.synced', 'again']);

export class Scheduler {
  private lanes = { agents: new PQueue({ concurrency: 2 }), loop: new PQueue({ concurrency: 1 }), other: new PQueue({ concurrency: 3 }) };
  private agentsDone = false;
  private crons: Cron[] = [];
  private watchers: fs.FSWatcher[] = [];
  private state = new Map<string, 'resting' | 'queued' | 'running'>();
  private again = new Map<string, boolean>();
  private urgent = new Set<string>();
  private ended = new Map<string, number>();
  private rests = new Map<string, ReturnType<typeof setTimeout>>();
  private words = new Map<string, string>();
  private branches: { local: string; remote: string } | null = null;
  private tasks: Map<string, Task>;
  private passed = new Map<string, { input: string; at: number }>();
  private started = false;
  private stopped = false;

  constructor(tasks: Task[] = TASKS) {
    this.tasks = new Map(tasks.map((task) => [task.name, task]));
  }

  start() {
    this.started = true;
    this.stopped = false;
    // The cadence is the task's: a row seeded by an older omac takes it (#1038), its counts started again so that
    // omac doctor measures the new cadence.
    const seed = db().prepare(`INSERT INTO scheduler_tasks (name, every_seconds) VALUES (?, ?)
      ON CONFLICT (name) DO UPDATE SET every_seconds = excluded.every_seconds, runs = 0, skips = 0, cpu_user = 0, cpu_system = 0, procs = NULL, since = NULL
      WHERE every_seconds != excluded.every_seconds`);
    for (const task of this.tasks.values()) seed.run(task.name, task.every);
    db().prepare('UPDATE scheduler_tasks SET since = ? WHERE since IS NULL').run(now());
    const periodic: string[] = [];
    for (const task of this.tasks.values()) {
      const every = task.every;
      if (every <= 0) continue;
      if (!task.due && task.atStart !== false) periodic.push(task.name);
      const startAt = new Date(Date.now() + every * 1000);
      this.crons.push(new Cron('* * * * * *', { interval: every, protect: true, unref: true, startAt }, () => {
        if (!task.due || task.due()) this.trigger(task.name, 'every');
      }));
    }
    this.crons.push(new Cron('* * * * * *', { interval: 3, protect: true, unref: true }, () => this.beat()));
    this.crons.push(new Cron('* * * * * *', { interval: 1, protect: true, unref: true }, () => this.branchesMoved()));
    this.watch(statePath(''), (file) => {
      if (file === 'github.synced') this.trigger('relay', 'github.synced');
    });
    const agents = statePath('agents');
    fs.mkdirSync(agents, { recursive: true });
    // A hook that lands while the pass runs asks for one more after it; the pass writes there only
    // when a status changes, so its own writing settles after that one. An agent whose status word
    // changed or that asks a question is urgent: what follows the pass runs at once, past its cooldown.
    this.watch(agents, (file) => {
      this.lane(file);
      this.trigger('agents', 'hook', this.saidAnew(agents, file));
    });
    // As omac watch's first pass: every periodic part once at start, then on its cadence.
    for (const name of periodic) this.trigger(name, 'start');
  }

  // What runs goes on to its end; nothing follows it.
  stop() {
    this.stopped = true;
    for (const cron of this.crons) cron.stop();
    for (const watcher of this.watchers) watcher.close();
    for (const [name, timer] of this.rests) {
      clearTimeout(timer);
      this.state.delete(name);
    }
    this.rests.clear();
    this.crons = [];
    this.watchers = [];
    this.lanes.agents.clear();
    this.lanes.loop.clear();
    this.lanes.other.clear();
  }

  idle() {
    return Promise.all([this.lanes.agents.onIdle(), this.lanes.loop.onIdle(), this.lanes.other.onIdle()]).then(() => undefined);
  }

  private beat() {
    if (!this.agentsDone) return;
    try {
      fs.writeFileSync(statePath('scheduler.beat'), '');
    } catch (error) {
      console.error(`omac serve: beat: ${error}`);
    }
  }

  private watch(folder: string, changed: (file: string) => void) {
    const watcher = watchFolder(folder, `scheduler's ${folder}`, changed);
    if (watcher) this.watchers.push(watcher);
  }

  // A task's branch moved (a commit, a push, a fetch, by the agent or from the cockpit): the state is rebuilt at once, past
  // observe's cooldown, so that its card's commits, Push and PR buttons follow; moved on GitHub, the PRs are read again
  // too (github.request), so that a PR's head and its CI are the pushed commit's, not a minute later.
  private branchesMoved() {
    let refs: { local: string; remote: string };
    try {
      refs = branchRefStamps();
    } catch (error) {
      console.error(`omac serve: branches: ${error}`);
      return;
    }
    const known = this.branches;
    this.branches = refs;
    if (!known) return;
    if (known.remote !== refs.remote) {
      try {
        fs.writeFileSync(statePath('github.request'), '');
      } catch {}
    }
    if (known.local !== refs.local || known.remote !== refs.remote) this.trigger('observe', 'git', true);
  }

  // A task's git moved where no ref of this machine says it (a commit or a push on a worker, #1622): the state is rebuilt at
  // once, past observe's cooldown, as branchesMoved does for a task of this machine. Nothing while the scheduler is off.
  stateMoved(why: string) {
    if (this.started) this.trigger('observe', why, true);
  }

  // An agent's status or question file changed: its task's row says so now (packages/agents/core/lane.ts), before the rebuild of every
  // task that the worker runs next. Only NAME and NAME.ask are the agent's word; the others (prompt, hook…) are not.
  private lane(file: string) {
    const name = file.endsWith('.ask') ? file.slice(0, -'.ask'.length) : file;
    const agentFile = PASSES.get('agents')?.agentFile;
    if (!agentFile || !name || name.includes('.')) return;
    try {
      agentFile(name);
    } catch (error) {
      console.error(`omac serve: lane ${name}: ${error}`);
    }
  }

  // Whether an agents/ file says something new: a question asked, or a status word other than the last one read.
  private saidAnew(folder: string, file: string) {
    if (file.endsWith('.ask')) return !file.slice(0, -'.ask'.length).includes('.');
    if (!file || file.includes('.')) return false;
    let word = '';
    try {
      word = fs.readFileSync(path.join(folder, file), 'utf-8').split(/\s/, 1)[0] ?? '';
    } catch {}
    if (this.words.get(file) === word) return false;
    this.words.set(file, word);
    return true;
  }

  // A part asked to run: queued once, run once more if asked while it runs. A part with a cooldown
  // rests that long after its last run, then runs once for all it was asked meanwhile; an urgent
  // ask (an agent that said something new, and the parts that follow it) does not wait.
  trigger(name: string, why: string, urgent = false) {
    const task = this.tasks.get(name);
    if (!task || this.stopped) return;
    if (this.unchanged(task, why)) return;
    const state = this.state.get(name);
    if (state === 'queued') {
      if (urgent) this.urgent.add(name);
      return;
    }
    if (state === 'running') {
      this.again.set(name, urgent || (this.again.get(name) ?? false));
      return;
    }
    if (state === 'resting') {
      if (!urgent) return;
      clearTimeout(this.rests.get(name));
      this.rests.delete(name);
    }
    const wait = urgent || !task.cooldown ? 0 : (this.ended.get(name) ?? -Infinity) + task.cooldown * 1000 - Date.now();
    if (wait > 0) {
      this.state.set(name, 'resting');
      const timer = setTimeout(() => {
        this.rests.delete(name);
        this.state.delete(name);
        this.trigger(name, why);
      }, wait);
      timer.unref?.();
      this.rests.set(name, timer);
      return;
    }
    this.state.set(name, 'queued');
    if (urgent) this.urgent.add(name);
    this.lanes[task.lane ?? 'other'].add(() => this.run(task, why)).catch((error) => console.error(`omac serve: ${task.name}: ${error}`));
  }

  // Skipped, and counted, when the worker's input is what its last good pass read and that pass is younger than its max age.
  private unchanged(task: Task, why: string): boolean {
    if (!task.input || FORCED.has(why) || !(why === 'every' || this.tasks.has(why))) return false;
    const last = this.passed.get(task.name);
    if (!last || now() - last.at >= (task.maxAge?.() ?? 0) || task.input() !== last.input) return false;
    try {
      db().prepare('UPDATE scheduler_tasks SET skips = skips + 1 WHERE name = ?').run(task.name);
    } catch {}
    return true;
  }

  private async run(task: Task, why: string) {
    this.state.set(task.name, 'running');
    const urgent = this.urgent.delete(task.name);
    let code = 1;
    const swapBefore = swapPages();
    const startedAt = Date.now();
    try {
      const started = now();
      const input = task.input?.();
      const row = db().prepare('SELECT runs FROM scheduler_tasks WHERE name = ?').get(task.name) as { runs: number } | undefined;
      const run = task.pass ?? PASSES.get(task.name)?.run ?? (task.args(0).length || task.observe ? undefined : async () => 0);
      const measured = run ? await inProcess(run, task.name, task.timeout) : task.observe ? await observePass(task, row?.runs ?? 0) : await tick(task.args(row?.runs ?? 0), task.name, task.timeout);
      code = measured.code;
      db().prepare('UPDATE scheduler_tasks SET runs = runs + 1, last_trigger = ?, last_started = ?, last_ended = ?, last_code = ?, cpu_user = cpu_user + ?, cpu_system = cpu_system + ?, last_cpu_user = ?, last_cpu_system = ?, procs = CASE WHEN ? IS NULL THEN procs ELSE COALESCE(procs, 0) + ? END, last_procs = ? WHERE name = ?')
        .run(why, started, now(), code, measured.user ?? 0, measured.system ?? 0, measured.user, measured.system, measured.processes, measured.processes, measured.processes, task.name);
      if (code === 0 && input !== undefined) this.passed.set(task.name, { input, at: started });
    } catch {
    } finally {
      this.ended.set(task.name, Date.now());
      this.state.delete(task.name);
    }
    if (code === 124) {
      try {
        const pressure = memoryPressure(swapBefore, (Date.now() - startedAt) / 1000);
        fs.appendFileSync(statePath('scheduler-timeouts.tsv'), `${Math.trunc(now())}\t${task.name}\t${task.timeout}\t${pressure.level}\t${os.loadavg()[0].toFixed(2)}\t${pressure.detail}\n`);
      } catch {}
    }
    if (task.name === 'agents') {
      this.agentsDone = true;
      this.beat();
    }
    if (code === 0) for (const next of task.then ?? []) this.trigger(next, task.name, urgent);
    const again = this.again.get(task.name);
    if (again !== undefined) {
      this.again.delete(task.name);
      this.trigger(task.name, 'again', again);
    }
  }
}

// What scheduler-timeouts.tsv says of a killed worker's machine: the memory pressure level (macOS's, or its Linux equivalent
// from PSI and the pages swapped since the run began, #1511) and what it was read from.
function memoryPressure(swapBefore: number | null, seconds: number): { level: string; detail: string } {
  if (process.platform === 'darwin') {
    try {
      return { level: execFileSync('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { encoding: 'utf-8', timeout: 5000 }).trim() || '-', detail: '-' };
    } catch {
      return { level: '-', detail: '-' };
    }
  }
  let psi: string | null = null;
  try {
    psi = fs.readFileSync('/proc/pressure/memory', 'utf-8');
  } catch {}
  const swapNow = swapPages();
  return linuxMemoryPressure(psi, swapBefore !== null && swapNow !== null && seconds > 0 ? (swapNow - swapBefore) / seconds : null);
}

function swapPages(): number | null {
  if (process.platform !== 'linux') return null;
  try {
    return parseSwapPages(fs.readFileSync('/proc/vmstat', 'utf-8'));
  } catch {
    return null;
  }
}

// A worker the Core runs in its own process (the loop's pass, packages/code/core/loopPass.ts): its exit code, 124 once it outlasts its
// timeout (it then ends on its own: it holds its lock until then, so no second pass runs over it). The last step it told is
// written to <name>.timeout.log, the last step the worker-timeout anomaly shows (packages/code/lib/anomaly.sh).
async function inProcess(pass: (step: (text: string) => void) => Promise<number>, name: string, timeout: number): Promise<Measure> {
  let timer: NodeJS.Timeout | undefined;
  let lastStep = '';
  const late = new Promise<number>((resolve) => {
    timer = setTimeout(() => {
      try {
        const folder = statePath('scheduler');
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, `${name}.timeout.log`), lastStep ? `${lastStep}\n` : '');
      } catch {}
      resolve(124);
    }, timeout * 1000);
  });
  const code = await Promise.race([pass((text) => void (lastStep = text)).catch((error: Error) => (console.error(`omac serve: ${name}: ${error.message}`), 1)), late]);
  clearTimeout(timer);
  return { code, user: null, system: null, processes: null };
}

// The state observed (#1378): the Core opens the collection of the tasks, the bash reads tmux, git and the caches into a
// file of facts (`omac tick observe`, OMAC_OBSERVE_FACTS), the Core computes the rows and writes them into omac.db in
// this process (packages/code/core/observe.ts), then the bash tells what follows from them (`omac tick observed`: notifications, the
// restore record, the Needs you count, the front's ports, watch.beat).
async function observePass(task: Task, runs: number): Promise<Measure> {
  const facts = path.join(statePath('scheduler'), `${task.name}.facts`);
  fs.rmSync(facts, { force: true });
  const began = Date.now() / 1000;
  const seq = beginCollect(db(), 'tasks');
  const read = await tick(task.args(runs), task.name, task.timeout, { OMAC_COLLECT_SEQ: String(seq), OMAC_OBSERVE_FACTS: facts });
  if (read.code !== 0) return read;
  try {
    PASSES.get(task.name)?.facts?.(fs.readFileSync(facts, 'utf-8'), began);
  } catch (error) {
    console.error(`omac serve: ${task.name}: ${error}`);
    return { ...read, code: 1 };
  }
  const told = await tick(['tick', 'observed'], 'observed', task.timeout);
  const sum = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  return { code: told.code, user: sum(read.user, told.user), system: sum(read.system, told.system), processes: sum(read.processes, told.processes) };
}

// Its output goes to a file, never a pipe: what a part leaves running (caffeinate, an agent
// started by the orchestrator's check) would hold a pipe open. The last run's log is kept, and
// a killed run's output is copied to <name>.timeout.log, which only the next kill overwrites.
// The worker leads its own process group, so a timeout kills its children with it.
type Measure = { code: number; user: number | null; system: number | null; processes: number | null };

function processCount(): number | null {
  try {
    return parseProcessCount(fs.readFileSync('/proc/stat', 'utf-8'));
  } catch {
    return null;
  }
}

function tick(args: string[], name: string, timeout: number, extra: Record<string, string> = {}): Promise<Measure> {
  const folder = statePath('scheduler');
  fs.mkdirSync(folder, { recursive: true });
  const log = fs.openSync(path.join(folder, `${name}.log`), 'w');
  const usage = path.join(folder, `${name}.usage`);
  fs.rmSync(usage, { force: true });
  const before = processCount();
  return new Promise((resolve) => {
    let done = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fs.closeSync(log);
      const after = processCount();
      let times = null;
      try {
        times = parseTimes(fs.readFileSync(usage, 'utf-8'));
      } catch {}
      resolve({ code, user: times?.user ?? null, system: times?.system ?? null, processes: before !== null && after !== null ? Math.max(0, after - before - 1) : null });
    };
    const child = spawn(OMAC, args, { stdio: ['ignore', log, log], env: omacEnv({ OMAC_ORIGIN: 'watch', OMAC_TICK_USAGE: usage, ...extra }), detached: true });
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
      finish(124);
      try {
        fs.copyFileSync(path.join(folder, `${name}.log`), path.join(folder, `${name}.timeout.log`));
      } catch {}
    }, timeout * 1000);
    child.on('error', () => finish(127));
    child.on('exit', (code) => finish(code ?? 1));
  });
}

export const SCHEDULER = new Scheduler();
