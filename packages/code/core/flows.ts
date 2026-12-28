// omac — the board's long verbs decided here (#546): each is a flow of steps, run as an XState
// machine whose persisted snapshot is kept with its job (jobs.snapshot), so that a restart of the
// server resumes it at the step it was in. A step asks the system through `omac prim`
// (packages/base/core/prim.ts) and decides what comes next; the bash carries out, it no longer decides.
//
// A step's primitive is retried (p-retry) when it is idempotent and failed or found its lock
// held; refused or broken, never; and a primitive that is not idempotent is never run twice:
// a job that the server lost in such a step is left `interrupted`, for a person to look at.
// What follows the main result in the background (a pull after a merge, the issue closed after
// a clean up) runs after the job is done and never holds it (#547).

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import pRetry, { AbortError } from 'p-retry';
import { assign, createActor, fromPromise, setup, type AnyActorRef, type Snapshot } from 'xstate';
import { IDEMPOTENT, prim, type PRIMITIVES, type PrimAnswer } from '@omac/base/prim.ts';
import { STATE, db, now, omac, readText, snapshot, snapshotOf, statePath, type Row } from '@omac/base/state.ts';
import { projectWorker } from '@omac/base/projects.ts';
import { proofFolder } from '@omac/conversation/chat.ts';
import { rest } from './github.ts';
import { prepareRecap } from './recap.ts';
import { journalEvent } from '@omac/base/store.ts';
import { shellStarted, shellFailed, shellFinished } from '@omac/agents/shell.ts';
import { testFailed, testFinished, testStarted } from './testRuns.ts';
import { deliveryOf, omacRunAt, precheckLines, refusal, testsUnconfirmed, type Prepared } from './deliver.ts';
import { GITHUB, settleMerged, targetFor } from './sync.ts';
import { addToBatch, attachGroup, groupOf, membersToClose, releaseUnstartedGroup, reserveGroup, type Member } from './issueGroups.ts';
import { forgetStart, noteStart, outcomeOf, startLeft, type WorkerStart as NotedStart } from './workerStarts.ts';
import { applyTransition, batchAt, batchOf, batchState, declareAfter, doingAt, itemRefusal, lastHead, nextItem, parseAfter, projectBatches, type BatchEvent, type Item } from './batches.ts';
import { HERE, Refused as WorkerRefused, asksVps, pickMachine, type Placement, enabled as workersEnabled, inventoryOf, leaseAccount, leaseFor, leaseOf, leaseTitle, moveLease, omacVersion, openLease, projectRemoteTasks, seenAt, startWaits, versionRefusal, waitLease, type Inventory, type Lease } from '@omac/workers/workers.ts';
import { offered as computerUseOffered, withComputerUse } from '@omac/workers/computerUse.ts';
import { parkTask, parkedDrafted, parkedOf, unparkTask } from './parked.ts';

export type Notes = { lines: string[]; data: Record<string, any>; failed: string[] };
// ENV: what a step adds to the environment of its primitive (OMAC_BATCH_ITEM for the start of a batch).
export type FlowJob = { id: string; verb: string; args: string[]; key: string; timeout?: number; deadline?: number; env?: Record<string, string> };
type StepResult = { lines?: string[]; data?: Record<string, any>; failed?: string; end?: boolean };
type Step = { name: string; replayable: boolean; run: (job: FlowJob, notes: Notes) => Promise<StepResult> };
// follow runs after a job done, and after a failed one too when evenFailed: a discard that kept a
// branch has still removed its worktree, and its issue still closes.
// VERSION (1 when left out) goes up when a flow's steps change meaning under the same names: a
// snapshot kept by another version is not resumed (#617).
type Flow = { steps: Step[]; finish?: (job: FlowJob, notes: Notes) => Promise<void> | void; follow?: (job: FlowJob, notes: Notes) => Promise<void>; evenFailed?: boolean; version?: number };

// LEASED: a start on a worker that failed once its lease was taken (it is not tried again on this server).
export class StepFailed extends Error {
  leased = false;
}

export const RETRY = { failed: 2, busy: 5, minTimeout: 1000 };
type Runner = typeof prim;
let runner: Runner = prim;
// Tests run the flows against answers of their own instead of `omac prim`.
export const runPrimitivesWith = (run: Runner) => {
  runner = run;
};

// A flow has one deadline for all its steps, retries included: FLOW_DEADLINE_FACTOR times the time of one step. Every
// attempt gets what is left of it, and none starts after it (#1012, F28).
export const FLOW_DEADLINE_FACTOR = 3;
const DEFAULT_STEP_SECONDS = 600;
export const deadlineOf = (job: FlowJob, from = now()) => from + FLOW_DEADLINE_FACTOR * (job.timeout ?? DEFAULT_STEP_SECONDS);
const testRun = (worktree: string, job: FlowJob) => step('test-run', [worktree, job.id], job);

type ReadRemote = (root: string, route: string, number: string) => Promise<any>;
const PULL = 'GET /repos/{owner}/{repo}/pulls/{number}';
const ISSUE = 'GET /repos/{owner}/{repo}/issues/{number}';
let readRemote: ReadRemote = async (root, route, number) => {
  const target = await targetFor(root);
  const [owner, repo] = target.repo.split('/');
  return rest(target.token, route, { owner, repo, number: Number(number) });
};
// Tests answer for GitHub themselves.
export const readRemoteWith = (read: ReadRemote) => {
  readRemote = read;
};

// What GitHub says of a mutation that outlasted its time: its result when it took effect after all, else null (it did
// not, or it cannot be told). Read before the mutation is tried again.
const RECONCILE: Record<string, (args: string[]) => Promise<Record<string, unknown> | null>> = {
  'pr-merge': async ([root, number]) => ((await readRemote(root, PULL, number)).merged ? { number: Number(number), merged: true, reconciled: true } : null),
  'pr-close': async ([root, number]) => ((await readRemote(root, PULL, number)).state === 'closed' ? { number: Number(number), reconciled: true } : null),
  'issue-close': async ([root, number]) => ((await readRemote(root, ISSUE, number)).state === 'closed' ? { number: Number(number), reconciled: true } : null),
};

function journalFlow(job: FlowJob, field: string, before: string, after: string, reason: string) {
  try {
    journalEvent(db(), 'flow', job.key, field, before, after, reason, now(), { action: job.id });
  } catch {}
}

// One primitive, retried as its kind allows; its answer when done, else StepFailed with its error.
export async function step(name: (typeof PRIMITIVES)[number], args: string[], job: FlowJob, run: Runner = runner): Promise<PrimAnswer> {
  const replayable = IDEMPOTENT.has(name);
  const left = () => (job.deadline === undefined ? job.timeout : Math.min(job.timeout ?? DEFAULT_STEP_SECONDS, job.deadline - now()));
  const attempt = async () => {
    const seconds = left();
    if (seconds !== undefined && seconds <= 0) {
      journalFlow(job, 'deadline', '', 'reached', name);
      throw new AbortError(new StepFailed(`${name}: the flow's deadline passed`));
    }
    const answer = await run(name, args, { ...job.env, OMAC_ACTION_ID: job.id, OMAC_ORIGIN: 'cockpit' }, seconds);
    if (answer.outcome === 'done') return answer;
    if (answer.timedOut && RECONCILE[name]) {
      const settled = await RECONCILE[name](args).catch(() => null);
      journalFlow(job, 'reconcile', 'timeout', settled ? 'done' : 'retry', name);
      if (settled) return { outcome: 'done', result: settled, error: '' } as PrimAnswer;
    }
    const error = new StepFailed(answer.error || `${name} ${answer.outcome}`);
    if (!replayable || answer.outcome === 'refused' || answer.outcome === 'broken') throw new AbortError(error);
    throw error;
  };
  try {
    return await pRetry(attempt, { retries: RETRY.busy, minTimeout: RETRY.minTimeout, factor: 2, shouldRetry: ({ error, retriesConsumed }) => (job.deadline === undefined || now() < job.deadline) && (retriesConsumed < RETRY.failed || /lock|running|busy/i.test(error.message)) });
  } catch (error) {
    throw error instanceof StepFailed ? error : new StepFailed((error as Error).message);
  }
}

async function taskOf(path: string): Promise<Row> {
  return ((await snapshot()).tasks as Row[]).find((row) => row.path === path) ?? {};
}

const titleOf = (task: Row, path: string) => (task.main === '1' ? task.project : task.title || task.branch) || path.split('/').pop() || path;
const issueOf = (branch: string) => /^([0-9]+)-/.exec(branch ?? '')?.[1] ?? '';
const issuesOf = (root: string, branch: string) => {
  const issue = issueOf(branch);
  if (!root || !issue) return [];
  const group = groupOf(db(), root, issue);
  return group.length && group[0].branch === branch ? membersToClose(group) : issue ? [issue] : [];
};
const notify = (message: string) => omac(['notify', 'OMAC', message], { timeout: 30 }).catch(() => undefined);
const parking = (job: FlowJob) => ({ db: db(), dir: STATE, action: job.id });
const followed = (job: FlowJob) => fs.appendFileSync(statePath('action-follows.tsv'), `${job.id}\t${Math.trunc(Date.now() / 1000)}\n`);

// The fields of the start contract before the machine (packages/base/core/actions.ts): the machine is the next one.
const START_FIELDS = 13;
// The machine field of batch-start (packages/base/core/actions.ts).
const BATCH_MACHINE = 10;
const given = (value: string | undefined) => (value && value !== '-' ? value : '');
// The machine a Start runs on (#1201), '' for this one: the one it names (vps is this one), else this one when the issue's
// LABELS carry OMAC_VPS_LABEL (#1291), else its project's PROJECT_WORKER when workers are on, else this one without workers.
// Null when workers are on and nothing imposes one: omac places the task (#1204, placeNow). The cockpit, the orchestrator's
// start and the loop all come here.
export const startMachine = (named: string, projectWorker: string, workersOn: boolean, labels = ''): string | null => {
  if (named) return named === 'vps' ? '' : named;
  if (!workersOn || asksVps(labels)) return '';
  return projectWorker && projectWorker !== 'vps' ? projectWorker : null;
};
const issueLabels = (root: string, number: string): string =>
  (db().prepare('SELECT labels FROM issues WHERE root = ? AND number = ?').get(root, Number(number)) as { labels?: string } | undefined)?.labels ?? '';
type ReadWorker = (root: string) => Promise<string>;
let readProjectWorker: ReadWorker = async (root) => projectWorker(db(), root);
// Tests say which machine each project names themselves.
export const projectWorkerWith = (read: ReadWorker) => {
  readProjectWorker = read;
};
// The machine imposed on issue NUMBER of ROOT (startMachine): HERE for this one, null when omac places it.
export const imposedMachine = async (root: string, number: string, named = ''): Promise<string | null> => {
  const labels = named || !workersEnabled() ? '' : issueLabels(root, number);
  const projectWorker = named || !workersEnabled() || asksVps(labels) ? '' : await readProjectWorker(root);
  const machine = startMachine(named, projectWorker, workersEnabled(), labels);
  return machine === null ? null : machine || HERE;
};
// Where omac places issue NUMBER of ROOT now (#1204): pickMachine on the rooms of the machines, the agents counted as the loop
// counts them (the issue's own task left out). Null without a paired worker, or when no machine has room (this one then).
async function placeNow(root: string, number: string, agent: string): Promise<Placement | null> {
  const [{ placesAndRooms, roomsWithPlaces }, { maxAgents }] = await Promise.all([import('./machinePlaces.ts'), import('@omac/base/healthSampler.ts')]);
  const tasks = ((await snapshotOf(['tasks'])).tasks as Row[]).filter((task) => !(task.root === root && task.issue === number));
  const { places, rooms } = await placesAndRooms(db(), now(), tasks, [], await maxAgents());
  if (!rooms) return null;
  const eligible = rooms.filter(room => agent !== 'codex' || room.machine === HERE || inventoryOf(db(), room.machine)?.codexReady === true);
  return pickMachine(roomsWithPlaces(eligible, places));
}
// The machine a start runs on ('' for this one) and, when omac placed it, why. A placement the loop already decided comes in the
// job's OMAC_START_PLACED (MACHINE TAB WHY, startRow) so that the start goes where the loop counted it.
type Target = { machine: string; placed: Placement | null };
const placedBy = (job: FlowJob): Placement | null => {
  const [machine, why = ''] = (job.env?.OMAC_START_PLACED ?? '').split('\t');
  return machine ? { machine, why } : null;
};
const machineFor = async (job: FlowJob, field = START_FIELDS): Promise<Target> => {
  const [root, number] = [job.args[0], job.args[1].split(' ')[0]];
  const agent = given(job.args[field === BATCH_MACHINE ? 4 : 3]);
  const imposed = await imposedMachine(root, number, given(job.args[field]));
  if (imposed !== null) return { machine: imposed === HERE ? '' : imposed, placed: null };
  const placed = placedBy(job) ?? (await placeNow(root, number, agent));
  return { machine: !placed || placed.machine === HERE ? '' : placed.machine, placed };
};
const placedSaid = (placed: Placement | null) => (placed?.why ? ` (placed by omac: ${placed.why})` : placed ? ' (placed by omac)' : '');

// The project's settings issue-branch or resume-brief read on the VPS, the last argument of task-start (#1178): the worker writes
// them in its own project settings. Nothing when the primitive gave none.
const projectSettings = (result: Record<string, unknown>) =>
  result.settings && typeof result.settings === 'object' ? [JSON.stringify(result.settings)] : [];

// The tail of task-start's arguments from the brief of issue-branch or resume-brief: SETTINGS, then the PROJECT and ROLE that
// lay the worker's clone as here, ~/Projets/<project>/dev/<role> (#1529), when the repo is one of a project folder; the
// PROJECT alone, no role, for a free session of a folder without a repository (#1917), the worker's folder of that project.
const startTail = (result: Record<string, unknown>) => {
  const settings = projectSettings(result);
  const { project, role, repo } = result;
  if (typeof project !== 'string' || !project) return settings;
  if (typeof role === 'string' && role) return [settings[0] ?? '', project, role];
  return repo ? settings : [settings[0] ?? '', project, ''];
};

// The lease of the task whose worktree is WORKTREE when a worker runs it (#1156): its agent is reached through that worker,
// its PR opened here from the branch it pushed. Null for a task of this machine, and always without OMAC_WORKERS.
const remoteLease = (worktree: string): Lease | null => (workersEnabled() && worktree ? leaseFor(db(), 'push', [worktree]) : null);

// What keeps the recap of TASK, at PATH on a worker, once its worktree is gone there: from the report, the captures and the
// transcript its worker relayed here. Nothing for a task of this machine (recap_keep, packages/code/lib/loop.sh); a recap that could not be prepared is a missing card, never a task kept.
function remoteRecap(worktree: string, task: Row): () => void {
  const held = remoteLease(worktree);
  const number = Number(issueOf(task.branch || held?.branch || ''));
  if (!held) return () => undefined;
  const said = (error: unknown) => console.error(`omac serve: the recap of ${held.task}: ${(error as Error).message}`);
  try {
    const transcript = (readText(statePath(`transcripts/${held.session}`)) ?? '').split('\n')[0].trim();
    const store = prepareRecap(STATE, {
      root: held.task.slice(0, held.task.lastIndexOf('#')), number, project: task.project ?? '', worktree, proofDir: proofFolder(worktree), branch: task.branch || held.branch,
      outcome: '', transcriptKind: held.agent === 'codex' || transcript.endsWith('.codex.jsonl') ? 'codex' : 'claude', transcriptFile: transcript,
    }, now());
    return () => {
      try {
        store();
      } catch (error) {
        said(error);
      }
    };
  } catch (error) {
    said(error);
    return () => undefined;
  }
}

// TEXT given to the agent of WORKTREE: by its worker's stream inbox for a remote task, else as agent-prompt does. Either
// starts the agent again when it is gone (#1964: the worker is told the worktree for it).
const promptAgent = (worktree: string, text: string, job: FlowJob) => {
  const held = remoteLease(worktree);
  return held ? step('agent-send', [held.session, text, held.path], job) : step('agent-prompt', [worktree, text], job);
};

// A job's lines for the chat's uploads a worker could not lay on its side (#1664, packages/workers/core/worker.ts
// carryUploads): its agent was told so in the message, the cockpit says it too.
const uploadsLost = (result: Record<string, unknown>): string[] =>
  Array.isArray(result.uploadsLost) ? result.uploadsLost.map((lost) => `Not passed on to the worker: ${String(lost)}`) : [];

// The delivery of a remote task: its worker pushes the branch, the PR is opened here from it (gh pr create --head), assigned
// as ship assigns it, a draft when DRAFT.
async function shipRemote(worktree: string, job: FlowJob, draft = false): Promise<string> {
  const pushed = (await step('push', [worktree], job)).result;
  const opened = (await step('pr-open', draft ? [worktree, 'draft'] : [worktree], job)).result;
  return opened.opened ? `Pushed ${String(pushed.branch ?? '')} and opened ${String(opened.url)}` : `Pushed to the open PR ${String(opened.url)}`;
}

// A Start on a worker (#1155): the VPS does the GitHub half (the branch and the brief), the lease is taken, and the worker does
// the machine half (the worktree, the agent in stream mode) in the mode the brief's contract was written for, with the Start's
// effort, model, environment and stack (#1158), and the project's settings of the VPS (#1178). A worker that is offline keeps the order for its first heartbeat (held:
// worker-offline): the task starts nowhere else. A start the worker refused or failed leaves no lease, and the branch made
// for it is deleted from GitHub: the next Start makes it again rather than a suffixed one. A free worker on another omac than
// this server's updates first (#1474): the lease is taken and task-start queued, held back until then; a busy one takes the task
// with the omac it has (startHeld, #1999). One that does not say its version is
// refused before any branch or lease (#1186). Its Claude account is the one issue-branch picked in this VPS's pool
// (#1188), kept on the lease: the worker asks for its setup-token by the lease, never by an argument of the order.
// WorkerStart: what a Start on a worker is given, read from the start contract's fields (startFields) or from batch-start's;
// ENV goes to issue-branch (OMAC_BATCH_ITEM: the brief of a batch's item), STARTED is told the branch and the worktree on the
// worker once task-start answered (empty while the worker is offline).
type WorkerStart = { root: string; number: string; env: string; agent: string; base: string; mode: string; stack: string; effort: string; model: string; brief?: Record<string, string>; started?: (branch: string, worktree: string) => void };
const startFields = (args: string[]): WorkerStart => ({
  root: args[0], number: args[1], env: given(args[2]), agent: given(args[3]), base: given(args[4]), mode: given(args[5]), stack: given(args[10]), effort: given(args[11]), model: given(args[12]),
});

// What a start its worker has not made yet says (#2119), never « started »: WHAT happens once the worker is back, or has
// updated its omac (#1474), the update that goes now or runs already (startHeld): the two commits.
function waitingFor(worker: string, held: unknown, what: string): string {
  const short = (commit: string | undefined) => (commit ?? '?').slice(0, 7);
  return held === 'worker-update'
    ? `Waiting for ${worker}: it updates omac first (${short(inventoryOf(db(), worker)?.omac?.commit)} → ${short(omacVersion().commit)}), then ${what}`
    : `Waiting for ${worker}: it is offline, ${what} at its first heartbeat`;
}

// task-start sent to a worker, the one way every start there takes (#2119): the start is noted before the order goes, and
// forgotten once this flow has its answer. One the flow leaves unanswered (held, or out of time) stays noted: startSettle.ts
// says how it ended.
async function startThere(job: FlowJob, start: Pick<NotedStart, 'task' | 'worker'> & Partial<Pick<NotedStart, 'verb' | 'args' | 'branch' | 'fresh' | 'title'>>, args: string[]): Promise<PrimAnswer> {
  const noted = { verb: job.verb, args: job.args, branch: '', fresh: false, title: '', ...start, action: job.id };
  noteStart(db(), noted, now());
  let held = false;
  try {
    const started = await step('task-start', args, job);
    held = !!started.result.held;
    return started;
  } finally {
    startLeft(db(), noted, !held && outcomeOf(db(), noted)?.state !== 'pending');
  }
}

// JOB for the step that writes a brief: the machine its agent starts on, whose proof of the environment it is told (#2059).
const briefedFor = (job: FlowJob, machine: string, env: Record<string, string> = job.env ?? {}): FlowJob => ({ ...job, env: { ...env, OMAC_START_MACHINE: machine } });

// What a start on WORKER checks before anything is made for it: workers on, the worker connected once, and an omac that says
// its version. Its inventory.
function workerReady(worker: string): Inventory | null {
  if (!workersEnabled()) throw new StepFailed('workers are not enabled (OMAC_WORKERS)');
  if (!seenAt(db(), worker)) throw new StepFailed(`the worker ${worker} has never connected: omac worker pair ${worker}, then omac worker join on the machine`);
  const inventory = inventoryOf(db(), worker);
  const refusal = versionRefusal(worker, inventory, omacVersion());
  if (refusal) throw new StepFailed(refusal);
  return inventory;
}

async function startOnWorker(job: FlowJob, worker: string, start: WorkerStart = startFields(job.args)): Promise<StepResult> {
  const inventory = workerReady(worker);
  const { root, number } = start;
  // Asked twice (its card and the card of its end both offer it, #2119): the start that waits is the one, never a second agent.
  if (job.verb === 'start' && startWaits(db(), `${root}#${number}`)) return { lines: [`Waiting for ${leaseOf(db(), `${root}#${number}`)!.worker}: #${number} was already given to it`] };
  const fallback = !start.agent && !start.model && inventory?.codexPool === true;
  if (start.agent === 'codex' && inventory?.codexReady === false) throw new StepFailed(`Connect Codex on ${worker} first`);
  const branched = (await step('issue-branch', [root, number, start.agent, start.base, start.mode, ...(fallback ? ['codex'] : [])], briefedFor(job, worker, start.brief))).result;
  const task = `${root}#${number}`;
  const branch = String(branched.branch);
  try {
    openLease(db(), task, worker, now());
    const agent = start.agent || String(branched.agent || 'claude');
    const account = agent === 'codex' ? '' : String(branched.account ?? '');
    leaseAccount(db(), task, account, agent);
    const choices = [String(branched.mode ?? ''), start.effort, start.model, start.env, start.stack];
    const settled = { ...branched, settings: withComputerUse(branched.settings, agent === 'claude' && computerUseOffered(db(), worker)) };
    const started = await startThere(job, { task, worker, branch, fresh: branched.fresh === true, title: String(branched.title ?? '') }, [task, String(branched.repo), branch, agent, account, String(branched.prompt), ...choices, ...startTail(settled)]);
    start.started?.(branch, started.result.held ? '' : String(started.result.path ?? ''));
    return { lines: [started.result.held ? waitingFor(worker, started.result.held, `${branch} starts`) : `Started ${branch} on ${worker}`, ...uploadsLost(started.result)] };
  } catch (error) {
    if (branched.fresh === true && !leaseOf(db(), task)) await step('branch-delete', [root, branch, 'empty'], job).catch(() => undefined);
    throw error instanceof WorkerRefused ? new StepFailed(error.message) : error;
  }
}

// A free session on a worker (#1904, docs/FREE-SESSION.md): the VPS writes its brief (free-brief: the prompt, or the metier's
// brief, and the account of its pool), the lease ROOT#free-<slug>-<hex> is taken with the session's title, and the worker
// lays a worktree detached on the base and starts the agent there in the free flow (task-start with no branch). No issue, no
// branch on GitHub, no delivery; Clean or Discard removes the worktree there and ends the lease. A worker offline keeps the
// order for its first heartbeat; one behind this server's omac updates first when it is free, as for a task.
const FREE_PLACE = 'free';
async function freeOnWorker(job: FlowJob, worker: string, prompt: string): Promise<StepResult> {
  const inventory = workerReady(worker);
  const [root, , agentAsked, env, metier, model] = job.args;
  if (given(agentAsked) === 'codex' && inventory?.codexReady === false) throw new StepFailed(`Connect Codex on ${worker} first`);
  const brief = (await step('free-brief', [root, prompt, given(agentAsked), given(metier), given(model)], briefedFor(job, worker))).result;
  const task = `${root}#${String(brief.name)}`;
  const agent = String(brief.agent || 'claude');
  const account = agent === 'codex' ? '' : String(brief.account ?? '');
  const settled = { ...brief, settings: withComputerUse(brief.settings, agent === 'claude' && computerUseOffered(db(), worker)) };
  try {
    openLease(db(), task, worker, now());
    leaseAccount(db(), task, account, agent);
    leaseTitle(db(), task, String(brief.title ?? ''));
    const started = await startThere(job, { task, worker, title: String(brief.title ?? '') }, [task, String(brief.repo), '', agent, account, String(brief.prompt), '', '', String(brief.model ?? ''), given(env), '', ...startTail(settled)]);
    return { lines: [started.result.held ? waitingFor(worker, started.result.held, 'the free session starts') : `Started a free session on ${worker}`, ...uploadsLost(started.result)] };
  } catch (error) {
    const failed = error instanceof WorkerRefused || error instanceof StepFailed ? new StepFailed(error.message) : error;
    if (failed instanceof StepFailed) failed.leased = !!leaseOf(db(), task);
    throw failed;
  }
}

// worker-lost WORKTREE MOVE [MACHINE] (#1157): the user's answer to a task whose worker is lost, never omac's. wait: the task
// goes on by itself at the worker's next heartbeat; abandon: the worker is fenced off, the pushed branch and its PR stay;
// resume: the task starts again on MACHINE (vps or empty: this one) from its pushed branch, its brief the resume one, at the
// next epoch, so that the worker it left can never write for it again.
async function answerLostWorker(job: FlowJob): Promise<StepResult> {
  if (!workersEnabled()) throw new StepFailed('workers are not enabled (OMAC_WORKERS)');
  const [worktree, move, machine] = job.args;
  const held = remoteLease(worktree);
  if (!held) throw new StepFailed(`no worker runs ${worktree}`);
  const lease = (change: () => unknown) => {
    try {
      change();
    } catch (error) {
      throw error instanceof WorkerRefused ? new StepFailed(error.message) : error;
    }
    projectRemoteTasks(db(), STATE, job.id);
  };
  if (move === 'wait') {
    lease(() => waitLease(db(), held.task));
    return { lines: [`Waiting for ${held.worker}: the task goes on when it is back`] };
  }
  if (held.state !== 'lost' && held.state !== 'waited') throw new StepFailed(`the worker of ${held.task} is ${held.state}: only a lost task moves`);
  if (move === 'abandon') {
    lease(() => moveLease(db(), held.task, null, now()));
    return { lines: [held.branch ? `Abandoned on ${held.worker}: ${held.branch} stays on GitHub` : `Abandoned on ${held.worker}`] };
  }
  if (!held.branch) throw new StepFailed(`${held.task} is a free session: it has no pushed branch to resume from, wait for ${held.worker} or abandon it`);
  const to = given(machine) && machine !== 'vps' ? machine : HERE;
  if (to === held.worker) throw new StepFailed(`${held.task} already belongs to ${to}`);
  if (to !== HERE && seenAt(db(), to) === null) throw new StepFailed(`the worker ${to} has never connected`);
  const refusal = to === HERE ? null : versionRefusal(to, inventoryOf(db(), to), omacVersion());
  if (refusal) throw new StepFailed(refusal);
  const cut = held.task.lastIndexOf('#');
  const brief = (await step('resume-brief', [held.task.slice(0, cut), held.task.slice(cut + 1), held.branch, held.path], briefedFor(job, to))).result;
  const agent = held.agent ?? 'claude';
  if (to !== HERE && agent === 'codex' && inventoryOf(db(), to)?.codexReady !== true) throw new StepFailed(`Connect Codex on ${to} first`);
  const account = to === HERE || agent === 'codex' ? '' : String(brief.account ?? '');
  if (to !== HERE && agent === 'claude' && !account) throw new StepFailed(String(brief.accountRefusal || 'no Claude account of the pool can take it'));
  lease(() => moveLease(db(), held.task, to, now()));
  if (to !== HERE) leaseAccount(db(), held.task, account, agent);
  const tail = startTail(to === HERE ? brief : { ...brief, settings: withComputerUse(brief.settings, agent === 'claude' && computerUseOffered(db(), to)) });
  const order = [held.task, String(brief.repo), held.branch, agent, account, String(brief.prompt), ...(tail.length ? ['', '', '', '', '', ...tail] : [])];
  // Relaunched, it is a start on the branch it had: the lease this answer was about is gone.
  const again = ['start', held.task.slice(0, cut), held.task.slice(cut + 1), '-', agent, '-', '-', '-', 'off', '-', '-', '-', '-', '-', to];
  const started = to === HERE ? await step('task-start', order, job) : await startThere(job, { task: held.task, worker: to, verb: again[0], args: again.slice(1), branch: held.branch, title: String(brief.title ?? '') }, order);
  const where = to === HERE ? 'here' : `on ${to}`;
  return { lines: [started.result.held ? waitingFor(to, started.result.held, `${held.branch} resumes there`) : `Resumed ${held.branch} ${where} from its pushed branch`] };
}

// The record of a delivery (deliver-record) for the agent of WORKTREE, a refusal sent back to it when the record says so.
const recordDelivery = async (worktree: string, prepared: Prepared, outcome: Record<string, unknown>, job: FlowJob) => {
  const answer = (await step('deliver-record', [worktree, JSON.stringify({ ...outcome, loop: prepared.loop === true })], job)).result;
  if (answer.resend && typeof answer.text === 'string') await promptAgent(worktree, answer.text, job);
};

// The question omac writes for an item that failed without one (docs/BATCH.md § 4): the user retries it or skips it.
export const OMAC_OPTIONS = ['Retry', 'Skip'];
// The refusals in a row (precheck, commit, work list, push) after which an item is blocked instead of sent back again.
const BATCH_REFUSALS = 2;

// Item NUMBER of the batch of PRIMARY made blocked on QUESTION, the work it left set aside (batch-wip save) so that the next
// item starts from a clean tree. On a worker (HELD) the work stays in its worktree: there is no order to set it aside.
async function blockItem(job: FlowJob, root: string, primary: string, number: string, worktree: string, question: { text: string; options?: string[]; by: string }, held: Lease | null): Promise<string[]> {
  applyTransition(db(), STATE, root, primary, number, { kind: 'blocked', question });
  if (held) return [`#${number} is blocked: ${question.text}`];
  const saved = (await step('batch-wip', ['save', worktree, number], job)).result;
  return [`#${number} is blocked: ${question.text}`, ...(saved.commit ? [`The work of #${number} is set aside in ${String(saved.ref)}`] : [])];
}

// What follows once no item of the batch of PRIMARY is doing: the next item that can start begins, from BASE, in a fresh session
// on its own brief (its work set aside before put back), or on a worker (HELD) task-start again on the same task and branch;
// else the batch's single PR once every item is done or skipped; else the batch waits. A worker's batch with a blocked item
// waits for the answer: its work is still in the worktree.
async function startNextItem(job: FlowJob, root: string, primary: string, worktree: string, base: string, held: Lease | null): Promise<string[]> {
  const items = batchOf(db(), root, primary);
  const next = nextItem(items);
  if (next && !(held && items.some((item) => item.state === 'blocked'))) {
    applyTransition(db(), STATE, root, primary, next.number, { kind: 'begin', base });
    if (held) {
      const brief = (await step('batch-brief', [root, worktree, next.number, held.branch], briefedFor(job, held.worker))).result;
      await step('agent-stop', [held.session], job);
      const started = await startThere(job, { task: held.task, worker: held.worker, branch: held.branch }, [held.task, String(brief.repo), held.branch, held.agent ?? 'claude', held.account, String(brief.prompt), 'code', '', '', '', '', ...startTail(brief)]);
      return [started.result.held ? waitingFor(held.worker, started.result.held, `#${next.number} starts`) : `#${next.number} started in a fresh session on ${held.worker}`];
    }
    const restored = (await step('batch-wip', ['restore', worktree, next.number], job)).result;
    const conflicts = Array.isArray(restored.conflicts) ? restored.conflicts.map(String) : [];
    const brief = (await step('batch-brief', [root, worktree, next.number], job)).result;
    await step('agent-fresh', [worktree, String(brief.file)], job);
    return [
      ...(!Array.isArray(restored.conflicts) ? [] : [`The work set aside for #${next.number} is back${conflicts.length ? `, in conflict on ${conflicts.join(', ')}` : ''}`]),
      `#${next.number} started in a fresh session`,
    ];
  }
  if (batchState(items) !== 'ready') return ['The batch waits: no other issue can start'];
  if (held) return [await shipRemote(worktree, job)];
  return shipBatch(job, root, primary, worktree);
}

// The batch's single PR opened (ship), then its primary issue put in the loop when the batch asks for its review (batch-enroll,
// the batch-review kv of WORKTREE, #1255): decide adopts the task and takes it through the review, the QA and the merge.
async function shipBatch(job: FlowJob, root: string, primary: string, worktree: string): Promise<string[]> {
  const said = String((await step('ship', [worktree], job)).result.said ?? '').trimEnd();
  const enrolled = (await step('batch-enroll', [root, worktree, primary], job)).result;
  return [said || 'Shipped the batch', ...(enrolled.enrolled ? [`#${primary} is in the loop for its review`] : [])];
}

// batch-advance PATH [ASKED] (#1251, docs/BATCH.md § 2): the agent of the item `doing` in PATH stopped. Its work is prepared as
// a delivery's (commit " (#N)", guards, fast checks) and pushed, the item is done, then the next item that can start begins in
// a fresh session on its own brief, or the batch's single PR is opened once every item is done or skipped. An item is blocked
// (#1252, § 4), its question for the user and its work set aside, and the batch goes on with the next item that does not wait
// for it: on a question pending (AskUserQuestion) or a report `blocked`; on its second refusal in a row (precheck, commit, work
// list, push), the first one sent back to its agent; on a stop without a change nor a report (omac's question: Retry or Skip).
// A report without a change leaves the item doing. A batch on a worker (#1256) keeps its one
// lease root#PRIMARY from the first item to the PR: its worker prepares and pushes each item (the gates decided here, the item
// given since the worker has no batch), then its agent is stopped and task-start sent again on the same task and branch with
// the next item's brief, made here; the PR is opened here from the pushed branch.
async function advanceBatch(job: FlowJob, resumed: { question: string; at: number } | null = null): Promise<StepResult> {
  const [worktree, asked] = job.args;
  const doing = doingAt(db(), worktree);
  if (!doing) throw new StepFailed(`no item of a batch is in progress in ${worktree}`);
  const { root, primary, number, base } = doing;
  const held = remoteLease(worktree);
  if (held) attachGroup(db(), root, primary, held.branch, held.path);
  const gate = held ? String((await step('deliver-gate', [root, primary, worktree], job)).result.gate ?? 'on') : '';
  const prepared = (await step('deliver-prepare', held ? [worktree, asked || '0', gate, '', number] : [worktree, asked || '0'], job)).result as Prepared;
  const block = async (question: { text: string; options?: string[]; by: string }) => {
    const lines = await blockItem(job, root, primary, number, worktree, question, held);
    return { lines: [...lines, ...(await startNextItem(job, root, primary, worktree, lastHead(batchOf(db(), root, primary)) || base, held))] };
  };
  if (prepared.outcome === 'blocked') return block({ text: prepared.question || `#${number} waits on a question`, options: prepared.options ?? [], by: 'agent' });
  if (prepared.outcome === 'nothing' && prepared.why === 'blocked') return block({ text: prepared.question || `#${number} is blocked`, options: prepared.options ?? [], by: 'agent' });
  const unchanged = prepared.outcome === 'ready' && !prepared.committed && base && prepared.head === base;
  if (resumed && (prepared.outcome === 'nothing' || unchanged)) {
    applyTransition(db(), STATE, root, primary, number, { kind: 'blocked', question: JSON.parse(resumed.question) }, resumed.at);
    return { lines: [`The batch waits: #${number} is blocked`] };
  }
  if ((prepared.outcome === 'nothing' && prepared.why === 'empty') || (unchanged && !prepared.reported)) {
    return block({ text: `The agent of #${number} stopped without a change nor a report`, options: OMAC_OPTIONS, by: 'omac' });
  }
  if (prepared.outcome === 'nothing' || unchanged) return { lines: [`Nothing to deliver for #${number}`] };
  const refuse = async (refused: ReturnType<typeof refusal>) => {
    const answer = (await step('deliver-record', [worktree, JSON.stringify({ ...refused, loop: true })], job)).result;
    if (Number(answer.refusals ?? 0) >= BATCH_REFUSALS) return block({ text: `#${number} not delivered twice in a row: ${refused.reason}`, options: OMAC_OPTIONS, by: 'omac' });
    if (answer.resend && typeof answer.text === 'string') await promptAgent(worktree, answer.text, job);
    return { lines: [`#${number} not delivered: ${refused.reason}`] };
  };
  if (prepared.outcome === 'refused') return refuse(refusal(prepared.kind ?? 'delivery', prepared.reason ?? '', true, prepared.next ?? ''));
  try {
    await step('push', [worktree], job);
  } catch (error) {
    return refuse(refusal('push', (error as Error).message, true));
  }
  applyTransition(db(), STATE, root, primary, number, { kind: 'done', head: prepared.head ?? '', summary: prepared.summary || prepared.last || '' });
  const outcome = deliveryOf(prepared, testsUnconfirmed({ omac: omacRunAt(db(), STATE, worktree, prepared.head ?? ''), agent: prepared.tests ?? null }));
  await recordDelivery(worktree, prepared, { ...outcome, message: prepared.message }, job);
  const lines = [`#${number} done: ${prepared.message ?? ''} pushed`, ...precheckLines(prepared.precheck)];
  return { lines: [...lines, ...(await startNextItem(job, root, primary, worktree, prepared.head ?? '', held))] };
}

// A delivery in the worktree of a batch with no item doing that is not ready: the agent of the item blocked last (the session
// still there, no item started since) did its work after the user answered it in its chat. That item is doing again and
// advances as any (#1327): done, then the next item or the PR; with no work left, it is blocked again on the same question.
// Without a blocked item (items waiting for one skipped), the batch waits: no PR before every item is done or skipped.
async function resumeBatch(job: FlowJob, batch: Member[]): Promise<StepResult> {
  const blocked = batch.filter((item) => item.state === 'blocked').sort((a, b) => b.at - a.at || b.position - a.position)[0];
  if (!blocked) return { lines: ['The batch waits: no other issue can start'] };
  const { root, primary_number: primary } = batch[0];
  applyTransition(db(), STATE, root, String(primary), blocked.number, { kind: 'resume', base: lastHead(batch) || blocked.base }, now());
  return advanceBatch(job, { question: blocked.question, at: blocked.at });
}

// batch-item ROOT PRIMARY NUMBER OP [VALUE] (#1252, docs/BATCH.md § 4): what the user does to item NUMBER of the batch of
// PRIMARY with no session to ask. skip, retry, answer (VALUE kept for the item's next brief) and move (VALUE: its rank among the
// todo items) change the item as packages/code/core/batches.ts allows; add puts issue VALUE last; stop stops the agent of the doing item, its
// work set aside and the item todo again; ship-blocked skips the blocked items and those that wait for them, then opens the PR.
// After skip, retry or answer, when no item is doing, the next one that can start begins (retry also takes up a stopped batch).
async function changeItem(job: FlowJob): Promise<StepResult> {
  const [root, primary, number, op, value = ''] = job.args;
  let batch;
  try {
    batch = batchOf(db(), root, primary);
  } catch (error) {
    throw new StepFailed((error as Error).message);
  }
  const refused = itemRefusal(batch, number, op, value);
  if (refused) throw new StepFailed(refused);
  const worktree = batch[0].path;
  const held = remoteLease(worktree);
  const change = (item: string, event: BatchEvent) => {
    try {
      return applyTransition(db(), STATE, root, primary, item, event, now());
    } catch (error) {
      throw new StepFailed((error as Error).message);
    }
  };
  const goOn = async (lines: string[]) => {
    const items = batchOf(db(), root, primary);
    if (!worktree || items.some((item) => item.state === 'doing') || batchState(items, await taskOf(worktree)) === 'shipped') return { lines };
    return { lines: [...lines, ...(await startNextItem(job, root, primary, worktree, lastHead(items), held))] };
  };
  switch (op) {
    case 'skip':
      change(number, { kind: 'skip' });
      return goOn([`Skipped #${number}`]);
    case 'retry':
      if (batch.find((item) => item.number === number)?.state !== 'todo') change(number, { kind: 'retry' });
      return goOn([`#${number} is to do again`]);
    case 'answer':
      change(number, { kind: 'answer', answer: value });
      return goOn([`Answered #${number}`]);
    case 'move':
      change(number, { kind: 'move', position: Number(value) });
      return { lines: [`Moved #${number}`] };
    case 'add': {
      const state = await snapshot();
      try {
        addToBatch(db(), root, primary, value, state.backlog, state.tasks, state.loop);
      } catch (error) {
        throw new StepFailed((error as Error).message);
      }
      projectBatches(db(), STATE, 'batch-add', job.id);
      return { lines: [`Added #${value} to the batch`] };
    }
    case 'stop': {
      const agent = held ? held.session : (await taskOf(worktree)).agent;
      if (agent) await step('agent-stop', [agent], job);
      if (!held && worktree) await step('batch-wip', ['save', worktree, number], job);
      change(number, { kind: 'stop' });
      return { lines: [`Stopped the batch: #${number} is to do again`] };
    }
    default: {
      let items: Item[] = batch;
      for (const item of items.filter((row) => row.state === 'blocked')) items = change(item.number, { kind: 'skip' });
      if (nextItem(items)) throw new StepFailed(`#${nextItem(items)!.number} can still start: skip it or let the batch go on`);
      for (const item of items.filter((row) => row.state === 'todo')) items = change(item.number, { kind: 'skip' });
      const skipped = items.filter((row) => row.state === 'skipped').map((row) => `#${row.number}`);
      if (!items.some((row) => row.state === 'done')) return { lines: [`Skipped ${skipped.join(', ')}: no item is done, no PR to open`] };
      const shipped = held ? [await shipRemote(worktree, job) || 'Shipped the batch'] : await shipBatch(job, root, primary, worktree);
      return { lines: [`Skipped ${skipped.join(', ')}`, ...shipped] };
    }
  }
}

const FLOWS: Record<string, Flow> = {
  'group-start': {
    steps: [
      {
        name: 'reserve', replayable: true,
        run: async (job) => {
          const state = await snapshot();
          reserveGroup(db(), job.args[0], job.args[1].split(' '), job.id, state.backlog, state.tasks, state.loop);
          return {};
        },
      },
      {
        name: 'issue-start', replayable: false,
        run: async (job) => {
          try {
            const answer = await step('issue-start', [job.args[0], job.args[1].split(' ')[0], ...job.args.slice(2)], job);
            return { lines: [String(answer.result.said ?? '')] };
          } catch (error) {
            releaseUnstartedGroup(db(), job.id);
            throw error;
          }
        },
      },
    ],
  },
  // batch-start ROOT NUMBERS [AFTER ENV AGENT BASE BUDGET STACK EFFORT MODEL MACHINE] (#1251): the issues reserved as a batch
  // (kind batch, each item todo, AFTER its dependencies N:M; the backlog read again first when one is not in it yet, an issue
  // created a moment ago), the first item that can start made doing, then issue-start of the
  // primary issue in code mode with OMAC_BATCH_ITEM: its brief is that item's alone. On a worker (MACHINE, else the project's,
  // #1256), a Start there under the lease root#PRIMARY, the brief made here; the batch kept attached to its branch and worktree.
  'batch-start': {
    steps: [
      {
        name: 'reserve', replayable: true,
        run: async (job) => {
          let state = await snapshot();
          const [root, numbers, after] = job.args;
          const list = numbers.split(' ');
          if (list.some((number) => !(state.backlog as Row[]).some((row) => row.root === root && row.number === number))) {
            await step('backlog-sync', [root], job).catch(() => {});
            state = await snapshot();
          }
          let waits: Map<string, string>;
          try {
            waits = parseAfter(given(after), list);
          } catch (error) {
            throw new StepFailed((error as Error).message);
          }
          reserveGroup(db(), root, list, job.id, state.backlog, state.tasks, state.loop, 'batch');
          declareAfter(db(), root, list[0], waits);
          const batch = batchOf(db(), root, list[0]);
          if (!batch.some((item) => item.state === 'doing')) {
            const first = nextItem(batch);
            if (!first) {
              releaseUnstartedGroup(db(), job.id);
              throw new StepFailed('no issue of the batch can start: every one waits for another');
            }
            applyTransition(db(), STATE, root, list[0], first.number, { kind: 'begin', base: '' });
          }
          return {};
        },
      },
      {
        name: 'issue-start', replayable: false,
        run: async (job) => {
          const [root, numbers, , env, agent, base, budget, stack, effort, model] = job.args;
          const primary = numbers.split(' ')[0];
          const item = batchOf(db(), root, primary).find((row) => row.state === 'doing')?.number ?? primary;
          const field = (value: string | undefined) => given(value) || '-';
          try {
            const target = await machineFor(job, BATCH_MACHINE);
            const here = async (before: string[] = []) => {
              forgetStart(db(), `${root}#${primary}`);
              const answer = await step('issue-start', [root, primary, field(env), field(agent), field(base), 'code', '-', '-', field(budget), '-', field(stack), field(effort), field(model)], { ...job, env: { OMAC_BATCH_ITEM: item } });
              return { lines: [...before, String(answer.result.said ?? ''), ...(target.placed ? [`On this server${placedSaid(target.placed)}`] : [])] };
            };
            if (!target.machine) return await here();
            return await startPlaced(job, target, () => startOnWorker(job, target.machine, {
              root, number: primary, env: given(env), agent: given(agent), base: given(base), mode: 'code', stack: given(stack), effort: given(effort), model: given(model),
              brief: { OMAC_BATCH_ITEM: item }, started: (branch, worktree) => attachGroup(db(), root, primary, branch, worktree),
            }), here);
          } catch (error) {
            releaseUnstartedGroup(db(), job.id);
            throw error;
          } finally {
            projectBatches(db(), STATE, 'batch-start', job.id);
          }
        },
      },
    ],
  },
  'batch-advance': {
    steps: [{ name: 'advance', replayable: false, run: (job) => advanceBatch(job) }],
    follow: async () => GITHUB.request(),
  },
  'batch-item': {
    steps: [{ name: 'item', replayable: false, run: changeItem }],
    follow: async () => GITHUB.request(),
  },
  push: {
    steps: [{
      name: 'push', replayable: true,
      run: async (job) => ({ lines: [`Pushed ${(await step('push', [job.args[0]], job)).result.branch}`] }),
    }],
    follow: async () => GITHUB.request(),
  },
  // commit PATH MESSAGE: what is left in the worktree committed (the guards of the agent's report: git identity, no .env,
  // hooks). Not replayable: a second commit would take what changed meanwhile.
  commit: {
    steps: [{
      name: 'commit', replayable: false,
      run: async (job) => {
        const answer = await step('commit', [job.args[0], job.args[1]], job);
        return { lines: [answer.result.already ? 'Nothing to commit' : `Committed: ${answer.result.message}`] };
      },
    }],
    follow: async () => GITHUB.request(),
  },
  // test PATH: the project's test command run at the root of the worktree (primitive test-run), the run kept as a fact of
  // the task (test_runs). A command that fails fails the job, with its exit code as the reason.
  test: {
    steps: [{
      name: 'run', replayable: false,
      run: async (job) => {
        testStarted(db(), job.id, job.args[0]);
        try {
          const result = (await testRun(job.args[0], job)).result;
          testFinished(db(), job.id, { command: String(result.command), sha: String(result.sha), code: Number(result.code), seconds: Number(result.seconds) });
          if (result.code !== 0) throw new StepFailed(result.timedOut ? `Tests timed out after ${result.seconds}s` : `Tests failed with exit code ${result.code}`);
          return { lines: [`Tests passed in ${result.seconds}s`] };
        } catch (error) {
          testFailed(db(), job.id, (error as Error).message);
          throw error;
        }
      },
    }],
  },
  // deliver PATH [ASKED]: the work an agent left when it stopped (#1048): the question it waits on put on the card, else the guards
  // of the report (contract, work list, commit's; for a task on a worker, the contract and whether the gates apply decided here
  // by deliver-gate with this server's settings and state, #1187) and the project's fast checks (#1138, a refusal when they fail), then ship, to review when the tests leave the commit unconfirmed (they are never
  // run nor a refusal here: the Test button runs them on demand); what came of it recorded (delivery.json, the card). A refusal is a
  // result of the job, never an error: it is on the card as "not delivered" and, for a loop's agent, sent back to it once. Not
  // replayable: it commits.
  deliver: {
    steps: [{
      name: 'deliver', replayable: false,
      run: async (job) => {
        const [worktree, asked] = job.args;
        if (doingAt(db(), worktree)) return advanceBatch(job);
        const batch = batchAt(db(), worktree);
        if (batch && batchState(batch, await taskOf(worktree)) !== 'shipped' && batchState(batch) !== 'ready') return resumeBatch(job, batch);
        const held = remoteLease(worktree);
        const cut = held ? held.task.lastIndexOf('#') : -1;
        const gate = held ? (await step('deliver-gate', [held.task.slice(0, cut), held.task.slice(cut + 1), worktree], job)).result : null;
        const gated = gate ? [String(gate.gate ?? 'on'), String(gate.refusal ?? '')] : [];
        const prepared = (await step('deliver-prepare', [worktree, asked || '0', ...gated], job)).result as Prepared;
        if (prepared.outcome === 'nothing') return { lines: ['Nothing to deliver'] };
        const record = async (outcome: Record<string, unknown>) => {
          const answer = (await step('deliver-record', [worktree, JSON.stringify({ ...outcome, loop: prepared.loop === true })], job)).result;
          if (answer.resend && typeof answer.text === 'string') await promptAgent(worktree, answer.text, job);
        };
        if (prepared.outcome === 'blocked') {
          await record({ blocked: true, question: prepared.question, options: prepared.options ?? [] });
          return { lines: [`Waiting on a question: ${prepared.question}`] };
        }
        if (prepared.outcome === 'refused') {
          const refused = refusal(prepared.kind ?? 'delivery', prepared.reason ?? '', prepared.loop === true, prepared.next ?? '');
          await record(refused);
          return { lines: [`Not delivered: ${refused.reason}`] };
        }
        const omac = omacRunAt(db(), STATE, worktree, prepared.head ?? '');
        const outcome = deliveryOf(prepared, testsUnconfirmed({ omac, agent: prepared.tests ?? null }));
        try {
          const said = held ? await shipRemote(worktree, job) : String((await step('ship', [worktree], job)).result.said ?? '').trimEnd();
          await record({ ...outcome, message: prepared.message });
          return { lines: [said || 'Delivered', ...precheckLines(prepared.precheck)] };
        } catch (error) {
          const refused = refusal('push', (error as Error).message, prepared.loop === true);
          await record(refused);
          return { lines: [`Not delivered: ${refused.reason}`] };
        }
      },
    }],
    follow: async () => GITHUB.request(),
  },
  // dismiss PATH: the question on the card set aside without a word to the agent (#1093): its report no longer waits on you,
  // "Not delivered" stays on the card; a new question of the agent asks again. Replayable: set aside twice is set aside.
  dismiss: {
    steps: [{
      name: 'dismiss', replayable: true,
      run: async (job) => {
        const answer = await step('report-dismiss', [job.args[0]], job);
        return { lines: [answer.result.already ? 'Nothing waits on you' : 'Set aside'] };
      },
    }],
  },
  merge: {
    steps: [{
      name: 'merge', replayable: true,
      run: async (job) => {
        const [root, number, method, head] = job.args;
        // No method chosen: the primitive's, OMAC_MERGE_METHOD of config.sh (#615). `head` is the commit the user saw
        // and validated: GitHub merges that one or refuses (#1009).
        const answer = await step('pr-merge', head ? [root, number, method ?? '', head] : method ? [root, number, method] : [root, number], job);
        if (answer.result.requested) return { lines: [`Merge of PR #${number} requested: GitHub has not merged it yet`], data: { root, number, requested: true } };
        settleMerged(root, Number(number));
        return { lines: [answer.result.already ? `PR #${number} was merged already` : `Merged PR #${number}`], data: { root, number } };
      },
    }],
    finish: (_job, notes) => void notify(notes.data.requested ? `PR #${notes.data.number}: merge requested, not merged yet` : `PR #${notes.data.number} merged`),
    follow: async (job, notes) => {
      GITHUB.request({ root: notes.data.root, number: Number(notes.data.number) });
      await step('pull', [notes.data.root], job).catch((error: Error) => notify(`PR #${notes.data.number} merged, but its pull failed: ${error.message}`));
    },
  },
  // clean PATH [force]: the worktree, its agent and its front gone, its issue closed once its PR is merged. A task a worker runs
  // leaves its recap here (#2046): the one its machine writes stays there.
  clean: {
    version: 2,
    steps: [{
      name: 'remove', replayable: true,
      run: async (job) => {
        const [path, force] = job.args;
        const task = await taskOf(path);
        const issues = issuesOf(task.root, task.branch);
        const keep = remoteRecap(path, task);
        const answer = await step('worktree-remove', force ? [path, 'force'] : [path], job).catch((error: Error) => {
          throw new StepFailed(`Kept ${titleOf(task, path)}: ${error.message}`);
        });
        keep();
        const title = titleOf(task, path);
        return { lines: [answer.result.already ? `${title} is already cleaned up` : `Removed ${title}`], data: { root: task.root, branch: task.branch, title, issues } };
      },
    }],
    finish: (_job, notes) => void notify(`Removed ${notes.data.title}`),
    follow: async (job, notes) => {
      const issues: string[] = notes.data.issues ?? [];
      if (issues.length && notes.data.root) {
        const prs = await step('pr-for-branch', [notes.data.root, notes.data.branch], job).catch(() => null);
        const merged = prs?.result.merged;
        if (merged) for (const issue of issues) {
          const closed = await step('issue-close', [notes.data.root, issue, 'completed', `Closed by OMAC at clean up: PR #${merged} merged.`], job).catch(() => null);
          if (closed && !closed.result.already) void notify(`Closed #${issue}: PR #${merged} merged`);
          if (!closed) void notify(`GitHub refused to close #${issue}`);
        }
      }
      GITHUB.request();
    },
  },
  discard: {
    version: 2,
    steps: [
      {
        name: 'check', replayable: true,
        run: async (job) => {
          const [path, reason] = job.args;
          const task = await taskOf(path);
          const title = titleOf(task, path);
          if (!task.path) throw new StepFailed(`No checkout at ${path}`);
          if (task.main === '1') throw new StepFailed(`${title} is the project's main checkout: nothing to discard`);
          const base = (task.base ?? '').replace(/^origin\//, '');
          if (task.branch && task.branch === base) throw new StepFailed(`${title} is on ${base}, the project's base`);
          const prs = task.branch ? (await step('pr-for-branch', [task.root, task.branch], job)).result : {};
          const note = `Discarded from the cockpit${reason ? `: ${reason}` : ''}`;
          const issues = prs.merged ? [] : issuesOf(task.root, task.branch);
          return { data: { root: task.root, branch: task.branch, title, issues, open: prs.open ?? null, remote: !!prs.remote, note, keepIssue: job.args[2] === 'keep' } };
        },
      },
      {
        name: 'close-pr', replayable: true,
        run: async (job, { data }) => {
          if (!data.open) return {};
          await step('pr-close', [data.root, String(data.open), data.note], job).catch(() => {
            throw new StepFailed(`GitHub refused to close PR #${data.open}`);
          });
          return {};
        },
      },
      {
        name: 'remove', replayable: true,
        run: async (job, { data }) => {
          await step('worktree-remove', [job.args[0], 'force'], job).catch((error: Error) => {
            throw new StepFailed(`Kept ${data.title}: ${error.message}`);
          });
          return { data: { removed: true } };
        },
      },
      {
        name: 'branch', replayable: true,
        run: async (job, { data }) => {
          if (!data.branch) return {};
          const answer = await step('branch-delete', data.remote ? [data.root, data.branch, 'remote'] : [data.root, data.branch], job).catch((error: Error) => error);
          return answer instanceof Error ? { failed: answer.message } : {};
        },
      },
      {
        name: 'report', replayable: true,
        run: async (_job, { data, failed }) => {
          if (failed.length) throw new StepFailed(`Discarded ${data.title} but ${failed.join(', ')}`);
          void notify(`Discarded ${data.title}`);
          return { lines: [`Discarded ${data.title}`] };
        },
      },
    ],
    evenFailed: true,
    follow: async (job, { data }) => {
      if (!data.removed) return;
      for (const issue of data.issues ?? []) {
        if (data.keepIssue) await step('issue-assign', [data.root, issue, 'remove'], job).catch(() => notify(`Discarded ${data.title}, but GitHub kept you on issue #${issue}`));
        else await step('issue-close', [data.root, issue, 'not-planned', data.note], job).catch(() => notify(`Discarded ${data.title}, but GitHub left issue #${issue} open`));
      }
      if (data.issues?.length && data.keepIssue) await step('backlog-sync', [data.root], job).catch(() => {});
      GITHUB.request();
    },
  },
};

// park PATH (#911): the task set aside as it is (packages/code/core/parked.ts). Marked first, so that nothing (the loop, the CI
// fix, Needs you) acts on it while its agent stops; then its open PR turned into a draft, its agent stopped and its
// issue taken out of Next. Its worktree, its branch and its PR stay. A PR GitHub keeps ready is said, the rest done.
// unpark PATH: the task back in the flow, its PR ready for review again when park made it a draft, then its agent
// given what the PR needs (conflicts, red CI, a review), as feedback does: once.
Object.assign(FLOWS, {
  park: {
    steps: [
      {
        name: 'check', replayable: true,
        run: async (job: FlowJob) => {
          const [path] = job.args;
          const task = await taskOf(path);
          const title = titleOf(task, path);
          if (!task.path) throw new StepFailed(`No checkout at ${path}`);
          if (task.main === '1') throw new StepFailed(`${title} is the project's main checkout: nothing to set aside`);
          const prs = task.branch ? (await step('pr-for-branch', [task.root, task.branch], job)).result : {};
          const backlog = (await snapshot()).backlog as Row[];
          const pinned = issuesOf(task.root, task.branch).filter((issue) => backlog.some((row) => row.root === task.root && row.number === issue && row.next));
          parkTask(parking(job), { path, root: task.root, branch: task.branch || '-', pr: prs.open ? String(prs.open) : '-' });
          return { data: { root: task.root, title, open: prs.open ?? null, agent: task.agent || task.pane || '', pinned } };
        },
      },
      {
        name: 'draft', replayable: true,
        run: async (job: FlowJob, { data }: Notes) => {
          if (!data.open) return {};
          const answer = await step('pr-ready', [data.root, String(data.open), 'off'], job).catch((error: Error) => error);
          if (answer instanceof Error) return { failed: `PR #${data.open} stayed ready for review (${answer.message})` };
          if (!answer.result.already) parkedDrafted(parking(job), job.args[0]);
          return {};
        },
      },
      {
        name: 'stop', replayable: true,
        run: async (job: FlowJob, { data }: Notes) => (data.agent && (await step('agent-stop', [data.agent], job)), {}),
      },
      {
        name: 'next', replayable: true,
        run: async (job: FlowJob, { data }: Notes) => {
          for (const issue of data.pinned as string[]) await step('next', [data.root, issue, 'drop'], job);
          return {};
        },
      },
      {
        name: 'report', replayable: true,
        run: async (_job: FlowJob, { data, failed }: Notes) => {
          if (failed.length) throw new StepFailed(`Set aside ${data.title} but ${failed.join(', ')}`);
          return { lines: [`Set aside ${data.title}`] };
        },
      },
    ],
    follow: async () => GITHUB.request(),
  },
  unpark: {
    steps: [
      {
        name: 'check', replayable: true,
        run: async (job: FlowJob) => {
          const [path] = job.args;
          const title = titleOf(await taskOf(path), path);
          const row = parkedOf(db(), path);
          if (!row) throw new StepFailed(`${title} is not set aside`);
          return { data: { root: row.root, title, pr: row.drafted === '1' && /^[0-9]+$/.test(row.pr) ? row.pr : '' } };
        },
      },
      {
        name: 'ready', replayable: true,
        run: async (job: FlowJob, { data }: Notes) => (data.pr && (await step('pr-ready', [data.root, data.pr, 'on'], job)), {}),
      },
      {
        name: 'unpark', replayable: true,
        run: async (job: FlowJob) => (unparkTask(parking(job), job.args[0]), {}),
      },
      {
        name: 'compose', replayable: true,
        run: async (job: FlowJob) => ({ data: { text: (await step('feedback-text', [job.args[0]], job)).result.text } }),
      },
      {
        name: 'send', replayable: false,
        run: async (job: FlowJob, { data }: Notes) => (await promptAgent(job.args[0], data.text, job), { lines: [`Took ${data.title} back: sent to its agent`] }),
      },
    ],
    follow: async () => GITHUB.request(),
  },
} satisfies Record<string, Flow>);

// The backlog's verbs: GitHub first, then the backlog read again, so that the card shows it.
const synced = (said: (job: FlowJob) => string): Step => ({
  name: 'sync', replayable: true,
  run: async (job) => (await step('backlog-sync', [job.args[0]], job), { lines: [said(job)] }),
});
const asked = (name: string, run: (job: FlowJob) => Promise<unknown>): Step => ({ name, replayable: true, run: async (job) => (await run(job), {}) });

Object.assign(FLOWS, {
  close: {
    steps: [
      asked('close', (job) => step('issue-close', [job.args[0], job.args[1], job.args[2] === 'not planned' ? 'not-planned' : 'completed'], job)),
      synced((job) => `Closed #${job.args[1]}`),
    ],
  },
  assign: { steps: [asked('assign', (job) => step('issue-assign', [job.args[0], job.args[1], 'add'], job)), synced((job) => `Assigned you #${job.args[1]}`)] },
  unassign: { steps: [asked('unassign', (job) => step('issue-assign', [job.args[0], job.args[1], 'remove'], job)), synced((job) => `Took you off #${job.args[1]}`)] },
  sync: { steps: [synced(() => 'Synced')] },
  pin: {
    steps: [{
      name: 'pin', replayable: false,
      run: async (job: FlowJob) => {
        const answer = await step('next', [job.args[0], job.args[1], 'toggle'], job);
        return { lines: [answer.result.next ? `Pinned #${job.args[1]} in Next` : `Took #${job.args[1]} out of Next`] };
      },
    }],
  },
  move: {
    steps: [{
      name: 'move', replayable: false,
      run: async (job: FlowJob) => (await step('next', [job.args[0], job.args[1], 'swap', job.args[2] || '1'], job), { lines: [`Moved #${job.args[1]}`] }),
    }],
  },
  // place ROOT N next|mine|rest: in Next, or out of it and assigned to you (mine) or not (rest).
  place: {
    steps: [
      {
        name: 'next', replayable: true,
        run: async (job: FlowJob) => {
          const [root, number, column] = job.args;
          await step('next', [root, number, column === 'next' ? 'add' : 'drop'], job);
          if (column === 'next') return { lines: [`Moved #${number} to Next`], end: true };
          const row = ((await snapshot()).backlog as Row[]).find((one) => one.root === root && one.number === number) ?? {};
          const mine = row.mine === '1';
          return { data: { assign: column === 'mine' && !mine ? 'add' : column === 'rest' && mine ? 'remove' : '' } };
        },
      },
      {
        name: 'assign', replayable: true,
        run: async (job: FlowJob, { data }: Notes) => {
          if (data.assign) await step('issue-assign', [job.args[0], job.args[1], data.assign], job);
          await step('backlog-sync', [job.args[0]], job);
          return { lines: [`Moved #${job.args[1]}`] };
        },
      },
    ],
  },
  shell: {
    steps: [{
      name: 'run', replayable: false,
      run: async (job) => {
        const command = Buffer.from(job.args[1], 'base64').toString('utf8');
        shellStarted(db(), job.id, job.args[0], command);
        try {
          const answer = await step('shell-run', [job.args[0], job.id, command], job);
          const code = answer.result.code;
          if (typeof code !== 'number' || !Number.isInteger(code) || code < 0 || code > 255) throw new StepFailed('Shell returned no exit code');
          shellFinished(db(), job.id, code);
          if (code !== 0) throw new StepFailed(`Shell exited with code ${code}`);
          return { lines: ['Shell exited with code 0'] };
        } catch (error) {
          shellFailed(db(), job.id, (error as Error).message);
          throw error;
        }
      },
    }],
  },
  // feedback PATH [NOTE]: the text composed (the note and what the PR needs; without either, refused), then given to the agent once: a job lost while sending ends interrupted, never sent twice. A remote task's text is composed here from its branch's PR (#1158) and reaches its agent through its worker (#1156).
  feedback: {
    steps: [
      {
        name: 'compose', replayable: true,
        run: async (job: FlowJob) => ({ data: { text: (await step('feedback-text', job.args[1] ? [job.args[0], job.args[1]] : [job.args[0]], job)).result.text } }),
      },
      {
        name: 'send', replayable: false,
        run: async (job: FlowJob, { data }: Notes) => ({ lines: ['Sent to the agent', ...uploadsLost((await promptAgent(job.args[0], data.text, job)).result)] }),
      },
    ],
  },
  // checkpoint-restore PATH EPOCH: the checkout's files as they were before the message sent at
  // EPOCH (packages/code/lib/checkpoint.sh), a snapshot of them now kept first so that it can be undone.
  'checkpoint-restore': {
    steps: [{
      name: 'restore', replayable: false,
      run: async (job: FlowJob) => {
        const answer = await step('checkpoint-restore', [job.args[0], job.args[1]], job);
        return { lines: [`Restored ${answer.result.files} files as they were before that message`], data: { saved: answer.result.saved } };
      },
    }],
  },
  // agent-switch PATH AGENT: the task moved to another agent in the same worktree, told what was
  // said so far (packages/agents/core/handoff.ts): the text composed first, then the switch, once.
  'agent-switch': {
    steps: [
      {
        name: 'compose', replayable: true,
        run: async (job: FlowJob) => {
          const [path, agent] = job.args;
          const held = remoteLease(path);
          if (!held) return { data: { text: (await step('handoff-text', [path, agent], job)).result.text } };
          if (held.state !== 'live' || !['claude', 'codex'].includes(agent)) throw new StepFailed('A live worker and a supported agent are required');
          const root = held.task.slice(0, held.task.lastIndexOf('#'));
          const account = agent === 'claude' ? (await step('worker-account', [root], job)).result.account : '';
          return { data: { worker: held.worker, epoch: held.epoch, account } };
        },
      },
      {
        name: 'switch', replayable: false,
        run: async (job: FlowJob, { data }: Notes) => {
          const [path, agent, interrupt] = job.args;
          const held = remoteLease(path);
          if (held?.worker !== data.worker || held?.epoch !== data.epoch) throw new StepFailed('The task moved during the handoff');
          const args = held ? [path, agent, '', interrupt ?? '', data.account] : [path, agent, data.text, ...job.args.slice(2)];
          await step('agent-switch', args, job);
          return { lines: [`${agent} took over, with the conversation so far`] };
        },
      },
    ],
  },
  review: {
    steps: [{
      name: 'open', replayable: false,
      run: async (job: FlowJob) => (await step('review-open', [job.args[0], job.args[1]], job), { lines: [`Review started for PR #${job.args[1]}`] }),
    }],
  },
  takeover: {
    steps: [{
      name: 'takeover', replayable: false,
      run: async (job: FlowJob) => (await step('takeover', [job.args[0], job.args[1], job.args[2] ?? '', job.args[3] || '-', job.args[4] || '-'], job), { lines: [`Took over PR #${job.args[1]}`] }),
    }],
  },
} satisfies Record<string, Flow>);

// The verbs that are one action run whole (prim_whole, packages/code/lib/prim.sh): the job says what the
// action printed, as before; the action rings, notifies and refreshes itself.
const whole = (name: (typeof PRIMITIVES)[number], args: (job: FlowJob) => string[]): Flow => ({
  steps: [{
    name, replayable: IDEMPOTENT.has(name),
    run: async (job: FlowJob) => {
      const said = String((await step(name, args(job), job)).result.said ?? '').trimEnd();
      return { lines: said ? [said] : [] };
    },
  }],
});

// ship / draft PATH: a task a worker runs is pushed by that worker and its PR opened here (shipRemote), as deliver does.
const shipFlow = (draft: boolean): Flow => {
  const local = whole('ship', (job) => (draft ? [job.args[0], 'draft'] : [job.args[0]])).steps[0];
  const run: Step['run'] = async (job, notes) => (remoteLease(job.args[0]) ? { lines: [await shipRemote(job.args[0], job, draft)] } : local.run(job, notes));
  return { steps: [{ ...local, run }], follow: async () => GITHUB.request() };
};

// A start on TARGET's worker: as asked when the machine was imposed; placed by omac (#1204), the line says why, and a start the
// worker refused before any lease was taken (no Claude account of the pool for it, another omac) runs on this server instead.
async function startPlaced(job: FlowJob, target: Target, onWorker: () => Promise<StepResult>, here: (before: string[]) => Promise<StepResult>): Promise<StepResult> {
  if (!target.placed) return onWorker();
  try {
    const started = await onWorker();
    return { ...started, lines: (started.lines ?? []).map((line) => `${line}${placedSaid(target.placed)}`) };
  } catch (error) {
    const task = `${job.args[0]}#${job.args[1].split(' ')[0]}`;
    if (!(error instanceof StepFailed) || leaseOf(db(), task)) throw error;
    return here([`${target.machine} could not take it (${error.message}): started on this server`]);
  }
}

Object.assign(FLOWS, {
  ship: shipFlow(false),
  draft: shipFlow(true),
  start: {
    steps: [{
      name: 'issue-start', replayable: false,
      run: async (job: FlowJob) => {
        const target = await machineFor(job);
        const here = async (before: string[] = []) => {
          forgetStart(db(), `${job.args[0]}#${job.args[1]}`);
          const said = String((await step('issue-start', job.args.slice(0, START_FIELDS), job)).result.said ?? '').trimEnd();
          return { lines: [...before, ...(said ? [said] : []), ...(target.placed ? [`On this server${placedSaid(target.placed)}`] : [])] };
        };
        if (!target.machine) return here();
        return startPlaced(job, target, () => startOnWorker(job, target.machine), here);
      },
    }],
  },
  // free-start ROOT PROMPT [AGENT [ENV [METIER [MODEL]]]]: a free session (docs/FREE-SESSION.md), on this machine even for a project
  // with workers: no issue, no lease. PROMPT arrives in base64 (packages/base/core/actions.ts) and goes to the primitive as typed.
  'free-start': {
    steps: [{
      name: 'free-start', replayable: false,
      run: async (job: FlowJob) => {
        const prompt = Buffer.from(job.args[1], 'base64').toString('utf8');
        const here = async (before: string[] = []) => {
          const answer = await step('free-start', [job.args[0], prompt, job.args[2] || '-', job.args[3] || '-', job.args[4] || '-', job.args[5] || '-'], job);
          return { lines: [...before, `Started a free session in ${path.basename(String(answer.result.path ?? job.args[0]))}`] };
        };
        const named = given(job.args[6]);
        if (!named || named === 'vps' || named === HERE) return here();
        if (named !== 'auto') return freeOnWorker(job, named, prompt);
        const placed = workersEnabled() ? await placeNow(job.args[0], FREE_PLACE, given(job.args[2])) : null;
        if (!placed || placed.machine === HERE) return here();
        try {
          const started = await freeOnWorker(job, placed.machine, prompt);
          return { ...started, lines: (started.lines ?? []).map((line) => `${line}${placedSaid(placed)}`) };
        } catch (error) {
          if (!(error instanceof StepFailed) || error.leased) throw error;
          return here([`${placed.machine} could not take it (${error.message}): started on this server`]);
        }
      },
    }],
  },
  'restart-front': whole('front-restart', (job) => job.args.slice(0, 2)),
  'orchestrator-fresh': whole('orchestrator', (job) => [job.args[0], 'fresh']),
  'orchestrator-pause': whole('orchestrator', (job) => [job.args[0], 'pause']),
  'orchestrator-resume': whole('orchestrator', (job) => [job.args[0], 'resume']),
  'stack-hold': whole('stack-decide', (job) => [job.args[0], job.args.slice(1).join('\t')]),
  'agent-update': whole('agent-update', (job) => [job.args[0]]),
  'worker-lost': { steps: [{ name: 'worker-lost', replayable: false, run: answerLostWorker }] },
});

export const flowVerb = (verb: string) => Object.hasOwn(FLOWS, verb);

function machineOf(verb: string, job: FlowJob) {
  const flow = FLOWS[verb];
  const names = flow.steps.map((one) => one.name);
  const states: Record<string, any> = {};
  flow.steps.forEach((one, index) => {
    const next = names[index + 1] ?? 'done';
    states[one.name] = {
      invoke: {
        src: one.name,
        input: ({ context }: { context: Notes }) => context,
        onDone: [
          { guard: ({ event }: any) => !!event.output.end, target: 'done', actions: 'note' },
          { target: next, actions: 'note' },
        ],
        onError: { target: 'failed', actions: assign({ data: ({ context, event }: any) => ({ ...context.data, reason: String((event.error as Error)?.message ?? event.error) }) }) },
      },
    };
  });
  const actors = Object.fromEntries(flow.steps.map((one) => [one.name, fromPromise(({ input }: { input: Notes }) => one.run(job, input))]));
  return setup({
    types: { context: {} as Notes },
    actors,
    actions: {
      note: assign(({ context, event }: any) => ({
        lines: [...context.lines, ...(event.output.lines ?? [])],
        data: { ...context.data, ...(event.output.data ?? {}) },
        failed: event.output.failed ? [...context.failed, event.output.failed] : context.failed,
      })),
    },
  }).createMachine({
    id: verb,
    initial: names[0],
    context: { lines: [], data: {}, failed: [] },
    states: { ...states, done: { type: 'final' }, failed: { type: 'final' } },
  });
}

export const RESUME_FAILED = 'could not resume: check the card';
export const RESUME_CHANGED = 'could not resume: omac changed this action since, check the card';

const versionOf = (verb: string) => FLOWS[verb]?.version ?? 1;

// The step of SNAPSHOT that may not run twice, while the flow of VERB is in it: what a restart
// of the server would interrupt (omac update waits for it, flows-unsafe).
export function unsafeStep(verb: string, snapshot: unknown): string | null {
  const state = snapshot as { status?: string; value?: unknown } | null;
  if (!state || state.status !== 'active' || typeof state.value !== 'string') return null;
  const current = FLOWS[verb]?.steps.find((one) => one.name === state.value);
  return current && !current.replayable ? current.name : null;
}

export type FlowEnd ={ code: number; output: string; reason: string; notes: Notes };

// Runs (or resumes, from SAVED) the flow of JOB; SAVE gets each snapshot to keep with the job.
// A saved snapshot in a step that may not run twice ends `interrupted` without running it.
export function runFlow(job: FlowJob, save: (snapshot: Snapshot<unknown>) => void, saved?: Snapshot<unknown>): Promise<FlowEnd> {
  const machine = machineOf(job.verb, job);
  const version = versionOf(job.verb);
  if (saved) {
    const { flowVersion, ...plain } = saved as any;
    if ((flowVersion ?? 1) !== version) return Promise.resolve({ code: 1, output: '', reason: RESUME_CHANGED, notes: { lines: [], data: {}, failed: [] } });
    saved = plain as Snapshot<unknown>;
    const at = (saved as any).value as string;
    const current = FLOWS[job.verb].steps.find((one) => one.name === at);
    if (!current) {
      return Promise.resolve({ code: 1, output: '', reason: RESUME_FAILED, notes: { lines: [], data: {}, failed: [] } });
    }
    if (!current.replayable) {
      return Promise.resolve({ code: 1, output: '', reason: `interrupted in ${at}: not run again, check the card`, notes: { lines: [], data: {}, failed: [] } });
    }
  }
  const deadline = deadlineOf(job);
  job.deadline = deadline;
  return new Promise((resolve) => {
    const actor: AnyActorRef = createActor(machine, saved ? { snapshot: saved } : {});
    const guard = setTimeout(() => {
      journalFlow(job, 'deadline', '', 'reached', 'flow');
      actor.stop();
      resolve({ code: 1, output: '', reason: `The flow outlasted its deadline of ${FLOW_DEADLINE_FACTOR * (job.timeout ?? DEFAULT_STEP_SECONDS)} s`, notes: { lines: [], data: {}, failed: [] } });
    }, (deadline - now() + 5) * 1000);
    guard.unref();
    actor.subscribe({
      next: (state: any) => {
        save({ ...(actor.getPersistedSnapshot() as object), flowVersion: version } as unknown as Snapshot<unknown>);
        if (state.status !== 'done') return;
        clearTimeout(guard);
        const notes = state.context as Notes;
        const failed = state.value === 'failed';
        resolve({ code: failed ? 1 : 0, output: [...notes.lines, ...(failed ? [notes.data.reason] : [])].join('\n'), reason: failed ? notes.data.reason : '', notes });
      },
      error: () => {
        clearTimeout(guard);
        resolve({ code: 1, output: '', reason: RESUME_FAILED, notes: { lines: [], data: {}, failed: [] } });
      },
    });
    actor.start();
  });
}

// Whether a flow has something to do after its main result, given how it ended.
export const hasFollow = (verb: string, done: boolean) => !!FLOWS[verb]?.follow && (done || !!FLOWS[verb].evenFailed);

export const FOLLOW_ATTEMPTS = 3;

// What a flow does once its job is done: the notification of its main result, then its follow-ups. The follow-up is
// written to omac.db (follows) before it runs and marked done when it ends, so that a server that stops in between
// runs it again at the next start (resumeFollows, idempotent: GitHub reads and primitives that look before they act),
// instead of losing it (#1012, F29). The journal still measures the end of each (action-follows.tsv). Resolves when
// the follow-up has ended, never holds the job.
export function afterFlow(job: FlowJob, notes: Notes, done = true, quiet = false): Promise<void> {
  const flow = FLOWS[job.verb];
  if (!done && !flow.evenFailed) return Promise.resolve();
  if (done && !quiet) {
    try {
      flow.finish?.(job, notes);
    } catch {}
  }
  if (!flow.follow) return Promise.resolve();
  const id = `${job.id}-${randomUUID().slice(0, 8)}`;
  try {
    db().prepare('INSERT INTO follows (id, job, verb, args, state, attempts, at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(id, job.id, job.verb, JSON.stringify({ job, notes }), 'queued', now());
  } catch {}
  return runFollow(id);
}

function setFollow(id: string, state: string, error = '') {
  const row = db().prepare('SELECT state, verb, job FROM follows WHERE id = ?').get(id) as { state: string; verb: string; job: string } | undefined;
  db().prepare('UPDATE follows SET state = ?, error = ?, done_at = ? WHERE id = ?').run(state, error, state === 'done' || state === 'failed' ? now() : null, id);
  if (row) journalFlow({ id: row.job, verb: row.verb, args: [], key: row.job }, 'follow', row.state, state, row.verb);
}

// One follow-up of the table, run once: its state follows it. Errors are kept with it, not thrown.
export async function runFollow(id: string): Promise<void> {
  const row = db().prepare('SELECT * FROM follows WHERE id = ? AND state IN (?, ?)').get(id, 'queued', 'running') as { verb: string; args: string; attempts: number } | undefined;
  if (!row) return;
  const flow = FLOWS[row.verb];
  if (!flow?.follow) return setFollow(id, 'failed', 'no such flow');
  if (row.attempts >= FOLLOW_ATTEMPTS) return setFollow(id, 'failed', 'gave up after too many attempts');
  db().prepare('UPDATE follows SET attempts = attempts + 1 WHERE id = ?').run(id);
  setFollow(id, 'running');
  const { job, notes } = JSON.parse(row.args) as { job: FlowJob; notes: Notes };
  try {
    await flow.follow(job, notes);
    setFollow(id, 'done');
  } catch (error) {
    setFollow(id, 'queued', (error as Error).message);
  } finally {
    try {
      followed(job);
    } catch {}
  }
}

// The daily purge (#1846): a follow-up ended (done or failed) more than FOLLOWS_KEPT_DAYS ago; those still to run stay.
export const FOLLOWS_KEPT_DAYS = 30;
export const pruneFollows = (database: DatabaseSync, at: number): number =>
  Number(database.prepare("DELETE FROM follows WHERE state IN ('done', 'failed') AND done_at < ?").run(at - FOLLOWS_KEPT_DAYS * 86400).changes);

// At the start of the server: the follow-ups a stop left unfinished, one after the other.
export async function resumeFollows(): Promise<void> {
  const rows = db().prepare("SELECT id FROM follows WHERE state IN ('queued', 'running') ORDER BY at").all() as { id: string }[];
  for (const { id } of rows) await runFollow(id);
}

// A flow run outside a job, by the loop's pass (packages/code/core/loopPass.ts): the same steps as the cockpit's, without its card.
// Its finish is said when it is done; FOLLOW false leaves out what follows it (the loop pulls after a merge itself).
// QUIET says nothing of the main result.
// TIMEOUT bounds each step, as a job's does; ENV is given to its primitives.
export async function runBare(verb: string, args: string[], key: string, { follow = true, quiet = false, timeout, env }: { follow?: boolean; quiet?: boolean; timeout?: number; env?: Record<string, string> } = {}): Promise<FlowEnd> {
  const job: FlowJob = { id: `loop-${randomUUID().replaceAll('-', '').slice(0, 12)}`, verb, args, key, ...(timeout ? { timeout } : {}), ...(env ? { env } : {}) };
  const end = await runFlow(job, () => {});
  if (follow) await afterFlow(job, end.notes, end.code === 0, quiet);
  else if (end.code === 0 && !quiet) {
    try {
      await FLOWS[verb].finish?.(job, end.notes);
    } catch {}
  }
  return end;
}
