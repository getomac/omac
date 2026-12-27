// omac — the jobs: an action that takes a while is a process the server
// started and follows, so that it outlives the page that asked for it and every
// browser sees it. The CI is followed as omac watch writes it, not run here.

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boardValue, checkedRoot, checkedText } from './actions.ts';
import { BUS } from './bus.ts';
import { transaction } from './db.ts';
import { Busy, OMAC, PREVIEW, REPO, Refused, STATE, TABLES, db, now, omac, omacEnv, readTail, snapshot, snapshotOf, writeAtomic, type Row } from './state.ts';
import { actionBegan, actionEnded } from './timings.ts';
import { finishOrKill } from './process.ts';

type Job = Record<string, any>;

// What it is doing, the short label on its card while it runs, what it did.
// The other verbs (details, diff, screen, logs, start-options, keys, reply,
// proof without capture) answer with their output: the page reads it at once.
const JOB_VERBS: Record<string, [string, string, string]> = {
  ship: ['Shipping', 'shipping…', 'Shipped'],
  push: ['Pushing', 'pushing…', 'Pushed'],
  commit: ['Committing', 'committing…', 'Committed'],
  test: ['Testing', 'testing…', 'Tested'],
  deliver: ['Delivering', 'delivering…', 'Delivered'],
  'batch-advance': ['Moving on the batch of', 'moving on…', 'Moved on the batch of'],
  dismiss: ['Setting aside the question of', 'setting aside…', 'Set aside the question of'],
  'restart-front': ['Restarting the front of', 'restarting front…', 'Restarted the front of'],
  draft: ['Shipping a draft of', 'shipping draft…', 'Shipped a draft of'],
  shell: ['Running a shell command in', 'running…', 'Shell command finished in'],
  feedback: ['Sending to the agent of', 'sending…', 'Sent to the agent of'],
  'checkpoint-restore': ['Restoring the files of', 'restoring…', 'Restored the files of'],
  'agent-switch': ['Handing over', 'handing over…', 'Handed over'],
  'pool-switch': ['Changing the account of', 'changing account…', 'Changed the account of'],
  clean: ['Cleaning up', 'cleaning up…', 'Cleaned up'],
  discard: ['Discarding', 'discarding…', 'Discarded'],
  park: ['Setting aside', 'setting aside…', 'Set aside'],
  unpark: ['Taking back', 'taking back…', 'Took back'],
  merge: ['Merging', 'merging…', 'Merged'],
  review: ['Starting the review of', 'starting review…', 'Review started for'],
  takeover: ['Taking over', 'taking over…', 'Took over'],
  start: ['Starting', 'starting…', 'Started'],
  'free-start': ['Starting a free session in', 'starting…', 'Started a free session in'],
  'group-start': ['Grouping', 'grouping…', 'Grouped'],
  'batch-start': ['Starting the batch', 'starting…', 'Started the batch'],
  'batch-item': ['Changing the batch of', 'changing…', 'Changed the batch of'],
  close: ['Closing', 'closing…', 'Closed'],
  assign: ['Assigning you', 'assigning…', 'Assigned you'],
  unassign: ['Taking you off', 'unassigning…', 'Took you off'],
  place: ['Moving', 'moving…', 'Moved'],
  pin: ['Pinning', 'pinning…', 'Next updated for'],
  move: ['Moving', 'moving…', 'Moved'],
  sync: ['Syncing', 'syncing…', 'Synced'],
  capture: ['Capturing the front of', 'capturing…', 'Captured the front of'],
  'orchestrator-fresh': ['Starting afresh the orchestrator of', 'fresh start…', 'Started afresh the orchestrator of'],
  'orchestrator-pause': ['Pausing the orchestrator of', 'pausing…', 'Paused the orchestrator of'],
  'orchestrator-resume': ['Resuming the orchestrator of', 'resuming…', 'Resumed the orchestrator of'],
  'stack-hold': ['Answering the environment of', 'answering…', 'Answered the environment of'],
  'worker-lost': ['Answering the lost machine of', 'answering…', 'Answered the lost machine of'],
  'agent-update': ['Updating', 'updating…', 'Updated'],
};
const JOB_TIMEOUT = 600;
const RESERVATION_TTL = 2 * 3600;
const KEEP_SECONDS = 3600;
const KEEP_FINISHED = 50;
// What a job keeps of its output (the end), and of its last line as the reason it failed.
const OUTPUT_MAX = 20000;
const REASON_MAX = 300;
const PRIVATE_KEYS = ['args', 'value', 'idea', 'argv', 'process', 'snapshot', 'after'];
const JSON_COLUMNS = ['args', 'argv', 'snapshot'];
const COLUMNS = ['id', 'kind', 'key', 'title', 'short', 'said', 'state', 'reason', 'output', 'started', 'finished', 'url', 'root', 'setup', 'verb',
  'args', 'value', 'idea', 'argv', 'timeout', 'canceled', 'snapshot', 'chat', 'after'];
const LOST_WITH_THE_SERVER = ['action', 'draft', 'update', 'workflow', 'settings'];

// The card actions that wait for the one running on their card instead of being refused (#1041): one at a time per
// worktree, in the order asked. A text sent to the agent waits too (#1152): a commit's long hook never refuses it.
export const QUEUED_VERBS = ['commit', 'test', 'deliver', 'batch-advance', 'push', 'ship', 'draft', 'merge', 'clean', 'discard', 'feedback'];
// What a server asked to stop says to a new action, and the kinds of job it lets end first (#1950): not an update, which
// is what restarts it, nor a workflow, a run of GitHub it only watches.
export const STOPPING = 'OMAC is restarting: try again in a moment';
const endsBeforeStop = (kind: string) => kind === 'action' || kind === 'settings' || isDraft(kind);
export const NEVER_RAN = 'The server restarted before this action ran: retry it.';

// A kind of job another brick runs in the Core instead of `omac dashboard --act` (#1410): the verbs it decides
// (packages/code/core/flows.ts), each run from a snapshot kept with the job at each step and resumed from it after a restart.
// `unsafeStep`: the step a snapshot is in when it may not run twice; `follows`: whether the job has follow-ups to wait
// for once it ended (`after`, which frees it); `resume`: the follow-ups a server that stopped left, run again at start.
export type JobRun = { id: string; verb: string; args: string[]; key: string; timeout: number };
export type JobEnd = { code: number; output: string; reason: string };
export type JobKind<End extends JobEnd = JobEnd> = {
  handles: (verb: string) => boolean;
  run: (job: JobRun, save: (snapshot: unknown) => void, saved?: unknown) => Promise<End>;
  unsafeStep: (verb: string, snapshot: unknown) => string | null;
  follows: (verb: string, done: boolean) => boolean;
  after: (job: JobRun, end: End, done: boolean) => Promise<void>;
  resume: () => Promise<void>;
};
const KINDS: JobKind<any>[] = [];
export function registerJobKind<End extends JobEnd>(kind: JobKind<End>) {
  KINDS.push(kind);
}
const kindOf = (job: Job): JobKind<any> | undefined => (job.kind === 'action' ? KINDS.find((kind) => kind.handles(job.verb ?? '')) : undefined);

// The reservations taken around a job (#1012, F27): the rows of a task, its PR and its worktree, the same ones the CLI
// and the loop take (packages/code/core/reserve.ts). Without a brick that sets them, every job takes what it asks.
export type Taken = { ok: true } | { ok: false; by: { holder: string; verb: string } };
export type Reservations = {
  take: (resources: string[], holder: string, verb: string, ttl: number) => Taken;
  release: (holder: string) => void;
  resourcesOf: (card: Row) => string[];
};
let reservations: Reservations = { take: () => ({ ok: true }), release: () => undefined, resourcesOf: () => [] };
export function setReservations(given: Reservations) {
  reservations = given;
}

// A verb the Core decides is resumed after a restart from its kept snapshot.
const resumable = (job: Job) => !!kindOf(job) && !!job.snapshot;

// A message typed in a chat is said there: its job is listed only when it failed.
const listed = (job: Job) => !job.chat || job.state === 'failed';

// The keys of the jobs that keep a task off Needs you, one a line (STATE/jobs-running): each task's look reads them
// (packages/code/core/taskLook.ts, #1708).
export const runningKeys = (jobs: Job[]) =>
  [...new Set(jobs.filter((job) => listed(job) && job.kind !== 'ci' && job.state === 'running' && job.key).map((job) => `${job.key}\n`))].join('');

function jobOfRow(row: Record<string, any>): Job {
  const job: Job = {};
  for (const column of COLUMNS) {
    if (row[column] === null && column !== 'finished') continue;
    job[column] = JSON_COLUMNS.includes(column) ? JSON.parse(row[column]) : row[column];
  }
  if (job.canceled) job.canceled = true;
  else delete job.canceled;
  return job;
}

function rowOfJob(job: Job, position: number) {
  const row: Record<string, any> = { position };
  for (const column of COLUMNS) {
    const value = job[column];
    if (column === 'canceled') row[column] = value ? 1 : 0;
    else row[column] = value === undefined ? null : JSON_COLUMNS.includes(column) ? JSON.stringify(value) : value;
  }
  return row;
}

// A job that waited for another when the server stopped never ran: it is failed, so that the page puts its card back. An
// update that waited runs instead (#1988, resumeFlows).
const neverRan = (job: Job, at: number): Job => {
  if (job.state !== 'running' || !job.after || job.kind === 'update') return job;
  const { after: _waited, ...rest } = job;
  return { ...rest, state: 'failed', finished: at, reason: NEVER_RAN };
};

// The other AI drafts than an issue's, each `draft:<name>`, registered by the brick that reads them (registerDraft):
// the omac command that drafts (its root and its idea file appended), the job's title and what it says when ready.
export type DraftKind = { command: string[]; title: (project: string, idea: string) => string; said: (project: string) => string };
const labelOf = (text: string) => text.trim().split('\n')[0].slice(0, 50);
const DRAFT_KINDS = new Map<string, DraftKind>([['draft', {
  command: ['dashboard', '--draft'],
  title: (project, idea) => `AI draft for ${project}: “${labelOf(idea)}”`,
  said: (project) => `AI draft ready for ${project}: New issue to review it`,
}]]);
export { labelOf as draftLabel };
export function registerDraft(name: string, kind: DraftKind) {
  DRAFT_KINDS.set(`draft:${name}`, kind);
}

// omac update's three ways (startUpdate), and how long the restart it announced may take (update_wait_flows waits 300 s).
type UpdateMode = 'update' | 'rollback' | 'pull';
const UPDATE_SAID: Record<UpdateMode, string> = { update: 'OMAC updated: restarting', rollback: 'OMAC rolled back: restarting', pull: 'OMAC updated' };
const updateArgv = (mode: UpdateMode) => [OMAC, 'update', ...(mode === 'pull' ? [] : [mode === 'rollback' ? '--rollback' : '--restart'])];
const RESTART_SECONDS = 360;

const isDraft = (kind: string) => kind === 'draft' || kind.startsWith('draft:');

const waitingUpdate = (job: Job) => job.kind === 'update' && job.state === 'running' && !!job.after;
const survivesRestart = (job: Job) => (job.state === 'running' ? resumable(job) || waitingUpdate(job) || !(LOST_WITH_THE_SERVER.includes(job.kind) || isDraft(job.kind)) : job.kind !== 'update' || job.state === 'failed');

// What the last run left: the CI followed again, the failed
// jobs to read. An action, a draft or an update that was running died with the
// server, and an update that went through is the new server itself.
export function storedJobs(): Job[] {
  if (PREVIEW) return [];
  const rows = db().prepare('SELECT * FROM jobs ORDER BY position').all() as Record<string, any>[];
  const at = now();
  return rows.map(jobOfRow).map((job) => neverRan(job, at)).filter(survivesRestart);
}

// Its name in JOB_VERBS when the action is a job: `proof PATH capture` is.
export function jobVerb(verb: unknown, args: unknown): string | null {
  if (typeof verb !== 'string') return null;
  const rest = Array.isArray(args) ? args.slice(1) : [];
  if (verb === 'proof') return rest.length === 1 && rest[0] === 'capture' ? 'capture' : null;
  if (verb === 'stack-hold' && rest.length === 1 && rest[0] === 'show') return null;
  return Object.hasOwn(JOB_VERBS, verb) ? verb : null;
}

const WITH_WORKTREE = ['shell', 'deliver', 'batch-advance', 'dismiss', 'ship', 'push', 'commit', 'test', 'draft', 'feedback', 'checkpoint-restore', 'agent-switch', 'pool-switch', 'clean', 'discard', 'park', 'unpark', 'proof', 'orchestrator-fresh', 'orchestrator-pause', 'orchestrator-resume', 'restart-front', 'stack-hold', 'worker-lost'];

// The card a job holds and how to name it: a worktree by its path, a PR or an
// issue by its root and number, a project by its root.
async function jobCard(verb: string, args: string[]): Promise<[string, string, string]> {
  const state = await snapshotOf(['tasks', 'backlog', 'reviews', 'update', ...TABLES]);
  if (verb === 'group-start' || verb === 'batch-start') {
    const ref = args[1].split(' ').map((number) => `#${number}`).join(', ');
    return [`${args[0]}#${args[1].split(' ')[0]}`, ref, ref];
  }
  if (WITH_WORKTREE.includes(verb)) {
    const task = (state.tasks as Row[]).find((row) => row.path === args[0]) ?? {};
    const title = task.title || task.branch || path.basename(args[0]);
    const ref = task.issue ? `#${task.issue}` : title;
    return [args[0], task.issue ? `#${task.issue} ${title}` : title, ref];
  }
  if (verb === 'free-start') {
    const project = TABLES.map((name) => (state[name] as Row[]).find((row) => row.root === args[0] && row.project)?.project).find(Boolean) || path.basename(args[0]);
    return [`${args[0]}#free-${createHash('sha256').update(args[1]).digest('hex').slice(0, 8)}`, project, project];
  }
  if (verb === 'agent-update') {
    const agent = ((state.update?.agents as Row[] | undefined) ?? []).find((row) => row.name === args[0]) ?? {};
    const label = agent.label || args[0];
    return ['agent:' + args[0], label, label];
  }
  if (verb === 'sync') {
    let project = '';
    for (const name of TABLES) {
      const hit = (state[name] as Row[]).find((row) => row.root === args[0] && row.project);
      if (hit) {
        project = hit.project;
        break;
      }
    }
    return [args[0], project || path.basename(args[0]), project || path.basename(args[0])];
  }
  const [root, number] = args;
  const tables = verb === 'merge' || verb === 'review' || verb === 'takeover' ? ['reviews', 'tasks'] : ['backlog', 'tasks'];
  let title = '';
  for (const name of tables) {
    const hit = (state[name] as Row[]).find((row) => row.root === root && [row.number, row.pr, row.issue].includes(number) && row.title);
    if (hit) {
      title = hit.title;
      break;
    }
  }
  return [`${root}#${number}`, `#${number} ${title}`.trim(), `#${number}`];
}

function stopProcessGroup(child: ChildProcess) {
  try {
    process.kill(-child.pid!, 'SIGTERM');
  } catch {}
}

class Jobs {
  jobs: Job[] = storedJobs();
  version = 0;
  private waiters: (() => void)[] = [];
  private sent = new Map<string, () => void>();
  private unsafe = new Map<string, string>();
  private publishing: NodeJS.Immediate | null = null;

  publicJob(job: Job): Job {
    const shown = Object.fromEntries(Object.entries(job).filter(([key]) => !PRIVATE_KEYS.includes(key)));
    return job.after && job.state === 'running' ? { ...shown, queued: true } : shown;
  }

  listing() {
    this.prune();
    return { jobs: this.jobs.filter(listed).map((job) => this.publicJob(job)), now: now(), version: this.version };
  }

  changed() {
    this.version += 1;
    const waiting = this.waiters;
    this.waiters = [];
    for (const wake of waiting) wake();
    this.checkEnded();
    this.publishing ??= setImmediate(() => {
      this.publishing = null;
      try {
        this.store();
      } catch (error) {
        console.error(`omac serve: jobs: ${error}`);
      }
      BUS.publish({ event: 'jobs', data: this.listing() });
    });
  }

  private store() {
    if (PREVIEW) return;
    const names = ['position', ...COLUMNS];
    const insert = db().prepare(`INSERT INTO jobs (${names.join(', ')}) VALUES (${names.map((name) => ':' + name).join(', ')})`);
    transaction(db(), () => {
      db().exec('DELETE FROM jobs');
      this.jobs.forEach((job, position) => insert.run(rowOfJob(job, position)));
    });
    writeAtomic(path.join(STATE, 'jobs-running'), runningKeys(this.jobs), { mode: 0o600 });
  }

  // Until the list changes from what the caller saw, or SECONDS.
  wait(seen: number, seconds: number): Promise<void> {
    if (this.version !== seen) return Promise.resolve();
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((waiter) => waiter !== wake);
        resolve();
      }, seconds * 1000);
      this.waiters.push(wake);
    });
  }

  private prune() {
    const at = now();
    const kept: Job[] = [];
    let finished = 0;
    for (const job of this.jobs) {
      if (job.state !== 'running') {
        if (at - job.finished > KEEP_SECONDS || finished >= KEEP_FINISHED) {
          this.changed();
          continue;
        }
        finished += 1;
      }
      kept.push(job);
    }
    this.jobs = kept;
  }

  private following = new Set<string>();
  private freedWaiters = new Map<string, (() => void)[]>();

  // The job's reservations given back, and the jobs queued after it told.
  private free(id: string) {
    reservations.release(id);
    const waiting = this.freedWaiters.get(id) ?? [];
    this.freedWaiters.delete(id);
    for (const wake of waiting) wake();
    this.checkEnded();
  }

  // Once JOB holds nothing any more: done or failed, its follow-ups over.
  private freed(id: string): Promise<void> {
    const held = this.jobs.some((job) => job.id === id && job.state === 'running') || this.following.has(id);
    if (!held) return Promise.resolve();
    return new Promise((resolve) => this.freedWaiters.set(id, [...(this.freedWaiters.get(id) ?? []), resolve]));
  }
  private settled = new Map<string, (ended: { id: string; state: string; reason: string }) => void>();

  private running(predicate: (job: Job) => boolean) {
    return this.jobs.find((job) => job.state === 'running' && predicate(job));
  }

  // Asked to stop (#1950): no new action from here on, the queued ones left as they are (neverRan at the next start), and
  // back once nothing is under way any more, or after SECONDS.
  stopping = false;
  private underway = 0;
  private allEnded: () => void = () => undefined;

  async stop(seconds: number) {
    this.stopping = true;
    if (this.unfinished()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, seconds * 1000);
        this.allEnded = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    this.store();
  }

  private unfinished() {
    return this.underway > 0 || this.following.size > 0 || this.jobs.some((job) => job.state === 'running' && !job.after && endsBeforeStop(job.kind));
  }

  private checkEnded() {
    if (this.stopping && !this.unfinished()) this.allEnded();
  }

  private refuseWhenStopping() {
    if (this.stopping) throw new Busy(STOPPING);
  }

  // An action that is no job (an answer to an agent, a message to a thread): the stop waits for it as for a job.
  async during<T>(work: () => Promise<T>): Promise<T> {
    this.refuseWhenStopping();
    this.underway += 1;
    try {
      return await work();
    } finally {
      this.underway -= 1;
      this.checkEnded();
    }
  }

  // The run of an agent's proposal the user accepted (#1988): the stop waits for it, and flows-unsafe names it, so that
  // omac update holds its restart until the card has its result.
  async card<T>(id: number, title: string, work: () => Promise<T>): Promise<T> {
    this.refuseWhenStopping();
    const held = { id: `card-${id}`, title };
    this.markUnsafe(held, 'card');
    try {
      return await this.during(work);
    } finally {
      this.markUnsafe(held, null);
    }
  }

  private launch(job: Job) {
    const kind = kindOf(job);
    const running = kind ? this.runDecided(job, kind) : this.run(job);
    running.catch((error) => console.error(`omac serve: a job failed to run: ${error}`));
  }

  // After a restart: the board's verbs the Core decides pick up where they were (registerJobKind).
  resumeFlows() {
    // What a server that died left in flows-unsafe never holds an update back.
    fs.rmSync(path.join(STATE, 'flows-unsafe'), { force: true });
    for (const kind of KINDS) void kind.resume().catch((error) => console.error(`omac serve: follow-ups: ${error}`));
    for (const job of this.jobs) {
      if (job.state !== 'running' || !resumable(job)) continue;
      reservations.take([`card:${job.key}`], job.id, job.verb, RESERVATION_TTL);
      this.launch(job);
    }
    this.launchWaitingUpdate();
  }

  // A verb the Core decides: its flow, its snapshot kept with the job at each step. Whatever fails at its end (its journal,
  // a follow-up that throws), its follow-ups run and its reservations are given back (#1844).
  private async runDecided(job: Job, kind: JobKind<any>) {
    const flowJob: JobRun = { id: job.id, verb: job.verb, args: job.args, key: job.key, timeout: job.timeout ?? JOB_TIMEOUT };
    let end: JobEnd;
    try {
      end = await kind.run(flowJob, (snapshot) => {
        job.snapshot = snapshot;
        this.markUnsafe(job, kind.unsafeStep(job.verb, snapshot));
        this.changed();
      }, job.snapshot ?? undefined);
    } catch (error) {
      end = { code: 1, output: '', reason: `Failed: ${error}` };
    }
    job.finished = now();
    job.output = end.output.slice(-20000);
    job.state = end.code === 0 ? 'done' : 'failed';
    job.reason = end.code === 0 ? '' : end.reason || 'Failed: check omac doctor.';
    delete job.snapshot;
    try {
      this.markUnsafe(job, null);
      if (kind.follows(job.verb, end.code === 0)) this.following.add(job.id);
      this.ended(job);
      this.journal(job.id, end.code, job.finished);
      this.changed();
    } finally {
      void Promise.resolve().then(() => kind.after(flowJob, end, end.code === 0)).catch((error) => console.error(`omac serve: follow-ups: ${error}`)).finally(() => {
        this.following.delete(job.id);
        this.free(job.id);
      });
    }
  }

  // The job's end in the actions' journal (timings.ts): one that could not be written is said, never a job left running.
  private journal(id: string, code: number, at: number) {
    try {
      actionEnded(db(), STATE, id, code, at);
    } catch (error) {
      console.error(`omac serve: the end of job ${id} could not be journaled: ${error}`);
    }
  }

  // One job per card at a time: a second action on a busy card is refused, or, for a card action (QUEUED_VERBS), waits
  // for the last one asked there and runs after it (#1041). Every await comes
  // before the busy test: between them, a second call would pass it too (#605). SENT runs once
  // the job is done. CHAT: typed in a chat, listed only if it fails.
  async start(verb: string, args: unknown, sent?: () => void, chat = false, settled?: (ended: { id: string; state: string; reason: string }) => void) {
    const value = await boardValue(verb, args);
    const values = value.split('\t').slice(1);
    const [key, heading, ref] = await jobCard(verb, values);
    const words = jobVerb(verb, values)!;
    const [doing, short, done] = JOB_VERBS[words];
    // A clean frees an agent: the page offers the next issue of its project (queue.tsv).
    const root = verb === 'clean' ? ((await snapshotOf(['tasks'])).tasks as Row[]).find((task) => task.path === values[0])?.root ?? '' : null;
    const issueKeys = (action: string, fields: string[]) => ['start', 'group-start', 'batch-start'].includes(action)
      ? fields[1].split(' ').map((number) => `${fields[0]}#${number}`) : [];
    const keys = [key, ...issueKeys(verb, values)];
    const tasks = ((await snapshotOf(['tasks'])).tasks as Row[]);
    const card = WITH_WORKTREE.includes(verb) ? tasks.find((row) => row.path === values[0]) : tasks.find((row) => row.root === values[0] && [row.pr, row.issue].includes(values[1]));
    const resources = [...new Set([`card:${key}`, ...keys.map((one) => `task:${one}`), ...(card ? reservations.resourcesOf(card) : [])])];
    this.refuseWhenStopping();
    const busy = this.running((job) => job.kind === 'action' && [job.key, ...issueKeys(job.verb, job.args)].some((one) => keys.includes(one)));
    let after = busy ? this.queueAfter(verb, values, key, busy.id) : undefined;
    if (busy && !after) throw new Busy(`${heading}: already ${busy.short}`);
    // The same rows are taken by the CLI and the loop (packages/code/core/reserve.ts): a task, its PR and its worktree have one owner at a time.
    const id = randomUUID().replaceAll('-', '').slice(0, 12);
    if (!after) {
      const taken = reservations.take(resources, id, verb, RESERVATION_TTL);
      after = taken.ok ? undefined : this.queueAfter(verb, values, key, taken.by.holder);
      if (!taken.ok && !after) throw new Busy(`${heading}: already ${taken.by.verb}`);
    }
    this.jobs = this.jobs.filter((job) => job.kind !== 'action' || job.key !== key || job.state === 'running');
    const job: Job = {
      id, kind: 'action', title: `${doing} ${heading}`, short,
      said: `${done} ${ref}`, key, started: now(), finished: null, state: 'running', reason: '', output: '',
      verb, args: values, value,
      // What the page says in its own language (job.WORDS.title|short|said of i18n/, #616).
      words, heading, ref,
    };
    if (verb === 'restart-front' && values[1]) {
      job.said += ` on ${values[1]}`;
      delete job.words;
    }
    if (root !== null) job.root = root;
    if (after) job.after = after.id;
    if (chat) job.chat = 1;
    if (sent) this.sent.set(job.id, sent);
    if (settled) this.settled.set(job.id, settled);
    this.jobs.unshift(job);
    actionBegan(db(), job.id, verb, key, job.started);
    this.changed();
    if (after) void this.launchAfter(job, after.id, resources, heading);
    else this.launch(job);
    return this.publicJob(job);
  }

  // The job a card action VERB on KEY waits for, when what holds its card is a card action of ours: the last one asked
  // on that card, or the holder itself. The same action asked again (a double tap, #605) is refused, not queued.
  private queueAfter(verb: string, args: string[], key: string, holder: string): Job | undefined {
    if (!QUEUED_VERBS.includes(verb)) return undefined;
    const card = (job: Job) => job.state === 'running' && job.kind === 'action' && QUEUED_VERBS.includes(job.verb);
    const holding = this.jobs.find((job) => job.id === holder && card(job));
    if (!holding) return undefined;
    const last = this.jobs.find((job) => card(job) && (job.key === key || job.key === holding.key)) ?? holding;
    const again = last.verb === verb && JSON.stringify(last.args) === JSON.stringify(args);
    return again ? undefined : last;
  }

  // A queued card action: run once the job before it holds nothing, else failed when someone else took the card meanwhile.
  private async launchAfter(job: Job, before: string, resources: string[], heading: string) {
    await this.freed(before);
    if (job.state !== 'running' || this.stopping) return;
    delete job.after;
    const taken = reservations.take(resources, job.id, job.verb, RESERVATION_TTL);
    if (!taken.ok) {
      Object.assign(job, { state: 'failed', finished: now(), reason: `${heading}: already ${taken.by.verb}` });
      this.ended(job);
      this.journal(job.id, 1, job.finished);
      this.changed();
      return;
    }
    this.changed();
    this.launch(job);
  }

  // The AI draft of an issue from an idea (`--draft`), one per project at a
  // time: its output is the draft the page puts in its composer. KIND
  // `draft:<name>`: another draft (registerDraft), one per project too.
  async startDraft(root: string, idea: string, kind = 'draft') {
    const spec = DRAFT_KINDS.get(kind);
    if (!spec) throw new Refused(`unknown draft: ${kind}`);
    const state = await snapshot();
    let project = '';
    for (const name of TABLES) {
      const hit = (state[name] as Row[]).find((row) => row.root === root && row.project);
      if (hit) {
        project = hit.project;
        break;
      }
    }
    project = project || path.basename(root);
    const key = `${kind}:${root}`;
    this.refuseWhenStopping();
    if (this.running((job) => job.key === key)) throw new Busy(`${project}: already drafting`);
    this.jobs = this.jobs.filter((job) => job.key !== key);
    const job: Job = {
      id: randomUUID().replaceAll('-', '').slice(0, 12), kind, title: spec.title(project, idea),
      short: 'drafting…', said: spec.said(project), key, root,
      started: now(), finished: null, state: 'running', reason: '', output: '', idea,
    };
    this.jobs.unshift(job);
    this.changed();
    this.launch(job);
    return this.publicJob(job);
  }

  // `omac update --restart`, the badge's Update & restart: one at a time. It
  // restarts this server once it is done.
  // omac update --restart, or --rollback: back on the commit before the last update, then the same restart (#1292); or
  // plain omac update, the server left running (`pull`, a merge card's « update », #1734). Asked while one runs or while the
  // server stops, it waits (#1988, `after`): one waits at most, the next requests join it, with a restart as soon as one
  // of them asked for it. A rollback never waits nor is waited for: chained with an update, one would undo the other.
  startUpdate(mode: UpdateMode = 'update') {
    const under = this.running((job) => job.kind === 'update' && !job.after);
    const waiting = this.running(waitingUpdate);
    if (!under && !waiting && !this.stopping) {
      this.jobs = this.jobs.filter((job) => job.kind !== 'update');
      const job = this.updateJob(mode);
      this.jobs.unshift(job);
      this.changed();
      this.launch(job);
      return this.publicJob(job);
    }
    if (mode === 'rollback') this.refuseWhenStopping();
    if (mode === 'rollback' || under?.argv?.includes('--rollback')) throw new Busy('OMAC: already updating');
    const next = waiting ?? { ...this.updateJob(mode), after: under?.id ?? 'restart' };
    if (!waiting) this.jobs.unshift(next);
    else if (mode === 'update') Object.assign(waiting, { argv: updateArgv(mode), said: UPDATE_SAID[mode] });
    this.changed();
    return this.publicJob(next);
  }

  private updateJob(mode: UpdateMode): Job {
    return {
      id: randomUUID().replaceAll('-', '').slice(0, 12), kind: 'update', title: mode === 'rollback' ? 'Rolling OMAC back' : 'Updating OMAC', short: 'updating…',
      said: UPDATE_SAID[mode], key: 'omac-update', started: now(), finished: null, state: 'running', reason: '', output: '', argv: updateArgv(mode),
    };
  }

  // The update that waited, once the one before it ended: at once, or by the next server when that one restarts this one
  // (resumeFlows); RESTART_SECONDS later all the same if no restart came.
  private afterUpdate(ended: Job) {
    if (!this.running(waitingUpdate)) return;
    if (ended.state === 'done' && ended.argv?.includes('--restart')) setTimeout(() => this.launchWaitingUpdate(), RESTART_SECONDS * 1000).unref();
    else this.launchWaitingUpdate();
  }

  private launchWaitingUpdate() {
    const job = this.running(waitingUpdate);
    if (!job || this.stopping || this.running((one) => one.kind === 'update' && !one.after)) return;
    delete job.after;
    job.started = now();
    this.changed();
    this.launch(job);
  }

  // A merge of OMAC's own PR pulls its checkout when it ends (packages/code/lib/github.sh):
  // the update waits for it, so that both never pull at once.
  private async waitOmacMerges(job: Job) {
    const home = fs.realpathSync(REPO);
    const real = (file: string) => {
      try {
        return fs.realpathSync(file);
      } catch {
        return file;
      }
    };
    const merging = () => this.jobs.some((other) => other.kind === 'action' && other.state === 'running' && other.verb === 'merge'
      && other.args?.length && real(other.args[0]) === home);
    if (!merging()) return;
    job.short = 'waiting for the merge…';
    this.changed();
    const deadline = now() + JOB_TIMEOUT;
    while (merging() && now() < deadline) await this.wait(this.version, deadline - now());
    job.short = 'updating…';
    this.changed();
  }

  // Its output goes to a file, not a pipe: what the action leaves running
  // (an agent, a dev server) keeps the pipe open, and the job would wait for it.
  // A draft's stderr goes apart: on success, its output is the draft alone.
  // A capture runs in its own process group, so that Cancel stops its Chrome too.
  private async run(job: Job) {
    let code = 1;
    let out = '';
    let folder = '';
    try {
      folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-job-'));
      let argv: string[];
      const draft = DRAFT_KINDS.get(job.kind);
      if (draft) {
        const ideaFile = path.join(folder, 'idea.md');
        fs.writeFileSync(ideaFile, job.idea);
        argv = [OMAC, ...draft.command, job.root, ideaFile];
      } else if (job.kind === 'update') {
        await this.waitOmacMerges(job);
        argv = job.argv;
      } else {
        argv = [OMAC, 'dashboard', '--act', 'board', job.value];
      }
      const logFile = path.join(folder, 'log');
      const errorFile = path.join(folder, 'errors');
      const log = fs.openSync(logFile, 'w');
      let errors = log;
      const seconds = job.timeout ?? JOB_TIMEOUT;
      try {
        if (isDraft(job.kind)) errors = fs.openSync(errorFile, 'w');
        const env = omacEnv(job.kind === 'action' ? { OMAC_ACTION_ID: job.id } : {});
        const child = spawn(argv[0], argv.slice(1), { stdio: ['ignore', log, errors], detached: true, env });
        job.process = child;
        if (job.canceled) stopProcessGroup(child);
        const ended = await finishOrKill(child, seconds);
        const read = (file: string) => readTail(file, OUTPUT_MAX);
        if (ended.error) {
          code = 127;
          out = `Could not launch omac: ${ended.error}`;
        } else if (ended.timedOut) {
          code = 124;
          out = `omac did not answer in ${seconds} s`;
        } else {
          code = ended.code;
          out = code === 0 ? read(logFile) : read(logFile) + (isDraft(job.kind) ? read(errorFile) : '');
        }
      } finally {
        fs.closeSync(log);
        if (errors !== log) fs.closeSync(errors);
      }
    } catch (error) {
      const failure = error as NodeJS.ErrnoException;
      code = failure.code === 'ENOENT' || failure.code === 'EACCES' ? 127 : 1;
      out = code === 127 ? `Could not launch omac: ${failure.message}` : `Could not run the action: ${failure.message}`;
    } finally {
      try {
        if (folder) fs.rmSync(folder, { recursive: true, force: true });
      } catch (error) {
        console.error(`omac serve: ${folder}: ${error}`);
      }
      this.settle(job, code, out);
    }
  }

  // A job run by `omac` over: its state, its output, the jobs after it told, its end journaled.
  private settle(job: Job, code: number, text: string) {
    const out = (text || '').trim();
    const lines = out.split('\n').filter((line) => line.trim());
    job.finished = now();
    job.output = out.slice(-OUTPUT_MAX);
    if (code === 0) {
      job.state = 'done';
    } else if (job.canceled) {
      job.state = 'failed';
      job.reason = 'canceled';
    } else {
      job.state = 'failed';
      job.reason = lines.length ? lines.at(-1)!.trim().slice(0, REASON_MAX) : 'Failed: check omac doctor.';
    }
    try {
      this.ended(job);
    } finally {
      if (job.kind === 'action') this.journal(job.id, code, job.finished);
      this.changed();
      if (job.kind === 'update') this.afterUpdate(job);
    }
  }

  // flows-unsafe: one line `id<TAB>step<TAB>title` per job in a step that may not run twice;
  // omac update waits for it to empty before restarting the server (#617).
  private markUnsafe(job: Job, step: string | null) {
    if ((this.unsafe.get(job.id) ?? null) === (step ? `${step}\t${job.title}` : null)) return;
    if (step) this.unsafe.set(job.id, `${step}\t${job.title}`);
    else this.unsafe.delete(job.id);
    if (PREVIEW) return;
    try {
      writeAtomic(path.join(STATE, 'flows-unsafe'), [...this.unsafe].map(([id, what]) => `${id}\t${what}\n`).join(''));
    } catch (error) {
      console.error(`omac serve: flows-unsafe: ${error}`);
    }
  }

  private ended(job: Job) {
    const settled = this.settled.get(job.id);
    this.settled.delete(job.id);
    const sent = this.sent.get(job.id);
    this.sent.delete(job.id);
    try {
      settled?.({ id: job.id, state: job.state, reason: job.reason });
    } finally {
      if (!this.following.has(job.id)) this.free(job.id);
    }
    if (sent && job.state === 'done') sent();
  }

  private find(id: string) {
    return this.jobs.find((job) => job.id === id);
  }

  dismiss(id: string) {
    const job = this.find(id);
    if (!job) throw new Refused('no such job');
    if (job.state === 'running') throw new Busy(`${job.title}: still running`);
    this.jobs = this.jobs.filter((other) => other !== job);
    this.changed();
  }

  // Only a capture: it holds its card, so its chat waits for it, and it
  // changes nothing a stop would leave half done.
  cancel(id: string) {
    const job = this.find(id);
    if (!job) throw new Refused('no such job');
    if (job.state !== 'running') throw new Refused(`${job.title}: already over`);
    if (job.verb !== 'proof') throw new Refused(`${job.title}: only a capture can be canceled`);
    job.canceled = true;
    if (job.process) stopProcessGroup(job.process);
  }

  async retry(id: string) {
    const job = this.find(id);
    if (!job) throw new Refused('no such job');
    if (job.state === 'running') throw new Busy(`${job.title}: still running`);
    if (job.kind === 'ci') throw new Refused('nothing to retry: push to the PR to run its CI again');
    if (job.kind === 'workflow') throw new Refused('nothing to retry: start the workflow again from Actions');
    if (isDraft(job.kind)) return this.startDraft(job.root, job.idea, job.kind);
    if (job.kind === 'update') return this.startUpdate(job.argv?.includes('--rollback') ? 'rollback' : job.argv?.includes('--restart') ? 'update' : 'pull');
    return this.start(job.verb, [...job.args]);
  }

  // The CI of your tasks' PRs, as omac watch sees it (the ci column of
  // tasks.tsv): listed while it runs, done or failed when it ends. Not a
  // process of ours, and it holds no card: the card's actions stay free.
  followCi(tasks: Row[]) {
    const prs = new Map<string, Row>();
    for (const task of tasks) if (task.root && task.pr) prs.set(`${task.root}#${task.pr}`, task);
    let changed = false;
    for (const job of this.jobs.filter((other) => other.kind === 'ci' && other.state === 'running')) {
      const task = prs.get(job.key);
      const ci = task ? task.ci : '';
      // A CI job is an attempt on one commit (#1010): the PR's head moved, that attempt ended, its result is not the PR's.
      if (task && job.sha && task.pr_head && task.pr_head !== '-' && task.pr_head !== job.sha) {
        this.jobs = this.jobs.filter((other) => other !== job);
        changed = true;
        continue;
      }
      if (ci === 'pending') continue;
      if (ci === 'pass' || ci === 'fail') {
        job.finished = now();
        job.state = ci === 'pass' ? 'done' : 'failed';
        job.reason = ci === 'pass' ? '' : 'a check failed: see the PR';
      } else {
        this.jobs = this.jobs.filter((other) => other !== job);
      }
      changed = true;
    }
    for (const [key, task] of prs) {
      if (task.ci !== 'pending') continue;
      if (this.jobs.some((job) => job.kind === 'ci' && job.key === key && job.state === 'running')) continue;
      this.jobs = this.jobs.filter((job) => job.kind !== 'ci' || job.key !== key);
      const title = task.title || task.branch || '';
      this.jobs.unshift({
        id: randomUUID().replaceAll('-', '').slice(0, 12), kind: 'ci', title: `CI on #${task.pr} ${title}`.trim(),
        short: 'CI running…', said: `CI passed on #${task.pr}`, key, sha: task.pr_head && task.pr_head !== '-' ? task.pr_head : '', url: task.pr_url ?? '',
        started: now(), finished: null, state: 'running', reason: '', output: '',
      });
      changed = true;
    }
    if (changed) this.changed();
  }

  // A job another brick follows (a workflow started by hand, packages/code/core/workflows.ts): listed while FOLLOW goes, done or
  // failed with what it ends on, its link the one it gives. Followed here, so it is lost with the server; the phone and
  // the Mac hear of its end as of any job's.
  startFollowed(fields: { kind: string; title: string; said: string; key: string; url: string; root: string },
    follow: (update: (change: { short?: string; url?: string }) => void) => Promise<{ state: string; reason: string; url?: string; seconds?: number; output?: string }>): Job {
    if (endsBeforeStop(fields.kind)) this.refuseWhenStopping();
    const job: Job = { id: randomUUID().replaceAll('-', '').slice(0, 12), ...fields, short: 'running…', started: now(), finished: null, state: 'running', reason: '', output: '' };
    this.jobs.unshift(job);
    this.changed();
    void this.follow(job, follow);
    return job;
  }

  private async follow(job: Job, follow: Parameters<Jobs['startFollowed']>[1]) {
    const title = job.title as string;
    try {
      const end = await follow((change) => {
        if ((change.short ?? job.short) === job.short && (change.url || job.url) === job.url) return;
        job.short = change.short ?? job.short;
        job.url = change.url || job.url;
        this.changed();
      });
      job.finished = now();
      if (end.seconds) job.started = job.finished - end.seconds;
      job.state = end.state;
      job.reason = end.reason;
      job.url = end.url || job.url;
      if (end.output !== undefined) job.output = end.output.slice(-20000);
    } catch (error) {
      job.finished = now();
      job.state = 'failed';
      job.reason = error instanceof Error ? error.message : String(error);
    }
    this.changed();
    const failed = job.state === 'failed';
    void omac(['notify', '--phone', failed ? 'job-failed' : 'job-done', title, failed ? `${title} failed: ${job.reason}` : `${title} succeeded`], { timeout: 30 }).catch(() => undefined);
  }

  clear() {
    this.jobs = this.jobs.filter((job) => job.state === 'running');
    this.changed();
  }
}

export const JOBS = new Jobs();

export async function issueDraft(data: Record<string, any>) {
  const root = await checkedRoot(data.root);
  const idea = checkedText(data.text, 20000);
  if (!idea.trim()) throw new Refused('write the idea first');
  return JOBS.startDraft(root, idea);
}
