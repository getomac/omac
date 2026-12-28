// omac — omac loop's pass (#1379): the Core decides each row's next step (packages/code/core/loop.ts) and carries it out itself.
// It takes loop.lock (the same lock the bash's `omac loop` commands take, packages/code/lib/loop.sh), writes loop.tsv (its steps, notes
// and waits) through the store, records the QA outcome of a merge, asks GitHub to be read again, runs the project's checks,
// gates an autopilot merge, writes the handoff and the recap of a merge, posts the loop's summary in the inbox and says what
// happened (`omac notify`, in the user's language). It asks the bash (`omac prim loop-do`, packages/code/lib/loop.sh) only for what git,
// GitHub and the project's settings say, and for the actions it still runs: review, QA, the budget, the restart, the
// "needs you" notice (its words are `omac loop status`'s and the Supervisor's too, loop_need_text).
// The start, the merge, the clean up and the work sent back to an agent are the cockpit's flows (packages/code/core/flows.ts, runBare), the pull
// its primitive, the delivery a request the server turns into its job, run by the Core itself (CORE_ACTIONS). Each action's exit code picks the operations that follow it.
//
// Run by the scheduler in its process (the `loop` worker, packages/base/core/scheduler.ts); `node packages/code/core/loopPass.ts [NOW]` runs one pass
// when the scheduler does not (loop_tick, packages/code/lib/loop.sh), OMAC_SERVE_BIN, OMAC_SERVE_STATE and OMAC_SERVE_TOKEN_FILE set.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recordOutcome } from './calibration.ts';
import { openDatabase } from '@omac/base/db.ts';
import { askDelivery } from './deliver.ts';
import { imposedMachine, runBare } from './flows.ts';
import { failedStart, forgetStart } from './workerStarts.ts';
import { LOOP_COLUMNS, decideAll, filesOf, inputOf, type Input, type Op } from './loop.ts';
import { cleanMerged } from './mergedCleanPass.ts';
import { placesAndRooms } from './machinePlaces.ts';
import { HERE, leaseOf, startWaits } from '@omac/workers/workers.ts';
import { postMessage } from '@omac/conversation/inbox.ts';
import { freshnessOf } from '@omac/agents/lane.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { prim } from '@omac/base/prim.ts';
import { put } from '@omac/base/put.ts';
import { markPosted, writeRecap } from './recap.ts';
import { release, reserve, resourcesOf } from './reserve.ts';
import { catalog, db as stateDb, omac } from '@omac/base/state.ts';
import { domainLines } from '@omac/base/store.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';
import { finishOrKill } from '@omac/base/process.ts';
import { dropLock, takeLock } from '@omac/base/lock.ts';
import { AUTOPILOT_HOLD_DEFAULT } from '@omac/base/settings.ts';

const SETTLE = 45;
const STALL = 300;
// A pass stuck this long (seconds) loses loop.lock, so the loop never stays blocked (LOOP_LOCK_AGE, packages/code/lib/loop.sh).
const LOCK_AGE = 900;
const ACTION_SECONDS = 120;

type Row = { root: string; number: string };
// What the bash says of a project of the loop (loop_projects_json, packages/code/lib/loop.sh).
// holdDefault: OMAC_AUTOPILOT_HOLD is not set, its default is the Core's (AUTOPILOT_HOLD_DEFAULT, packages/base/core/settings.ts).
type Project = { root: string; issues: string; ci: string; base: string; checks: string[]; hold: string[]; holdDefault?: boolean; omac: boolean };
type Context = { state: string; now: number; task: Record<string, string> | null; project?: Project; step: (text: string) => void } & Row;

class ActionBroken extends Error {}

function writeLoop(state: string, header: string[], rows: string[][], now: number) {
  put(state, 'loop', [header.join('\t'), ...rows.map((row) => row.join('\t'))].join('\n') + '\n', now);
}

function readLoop(state: string): { header: string[]; rows: string[][] } {
  const [header, ...rows] = domainLines(state, 'loop');
  return { header: (header ?? '').split('\t'), rows: rows.map((row) => row.split('\t')) };
}

// A loop.tsv written before a column existed gets it: the name is the project, the profile auto, the review ai, the qa off.
function addColumns(state: string, now: number) {
  const { header, rows } = readLoop(state);
  if (header.join('\t') === LOOP_COLUMNS.join('\t')) return;
  const have = header.length;
  const fill = (row: string[]) => LOOP_COLUMNS.map((name, i) => {
    if (i < have) return row[i] ?? '';
    if (name === 'name') return row[0] ? row[0] : '-';
    return ({ profile: 'auto', review: 'ai', qa: 'off' } as Record<string, string>)[name] ?? '-';
  });
  writeLoop(state, LOOP_COLUMNS, rows.map(fill), now);
}

// The row's fields set as loop_update sets them: a column the file lacks is skipped, a tab or a newline becomes a space,
// an empty value "-".
export function updateRow(state: string, { root, number }: Row, set: Record<string, string>, now: number) {
  const { header, rows } = readLoop(state);
  const at = (name: string) => header.indexOf(name);
  let changed = false;
  for (const row of rows) {
    if (row[at('root')] !== root || row[at('number')] !== number) continue;
    for (const [name, value] of Object.entries(set)) {
      const column = at(name);
      if (column < 0) continue;
      const clean = value.replace(/[\t\n\r]/g, ' ') || '-';
      if (row[column] !== clean) {
        row[column] = clean;
        changed = true;
      }
    }
  }
  if (changed) writeLoop(state, header, rows, now);
}

function field(state: string, { root, number }: Row, name: string): string {
  const { header, rows } = readLoop(state);
  const row = rows.find((one) => one[header.indexOf('root')] === root && one[header.indexOf('number')] === number);
  return row?.[header.indexOf(name)] ?? '';
}

const notesOf = (state: string, row: Row) => {
  const list = field(state, row, 'notified');
  return list === '-' || list === '' ? [] : list.split(',');
};
const said = (state: string, row: Row, note: string) => notesOf(state, row).includes(note);
const say = (state: string, row: Row, note: string, now: number) => updateRow(state, row, { notified: [...notesOf(state, row), note].join(',') }, now);
const forget = (state: string, row: Row, note: string, now: number) => updateRow(state, row, { notified: notesOf(state, row).filter((one) => one !== note).join(',') }, now);

// The row's step, as loop_go took it; a merge also records what came of its QA verdict (packages/code/core/calibration.ts).
function go(context: Context, step: string, need: string) {
  const { state, now } = context;
  updateRow(state, context, { step, need, since: String(now), wait: '-' }, now);
  if (step !== 'merged') return;
  const worktree = field(state, context, 'path');
  if (!worktree || worktree === '-') return;
  const by = ['1', 'auto'].includes(field(state, context, 'merge')) ? 'loop' : 'user';
  try {
    const db = openDatabase(path.join(state, 'omac.db'));
    try {
      recordOutcome(db, fs.existsSync(worktree) ? fs.realpathSync(worktree) : worktree, 'merged', by, '', Date.now() / 1000);
    } finally {
      db.close();
    }
  } catch {}
}

// Needs you: the step it returns to kept, the card says why, told once.
async function needs(context: Context, cause: string, step: string, need: string) {
  const { state, now } = context;
  let back = '-';
  if (['question', 'prompt', 'setup', 'report', 'tests', 'nocommit', 'stalled', 'row'].includes(cause)) back = `${step}/${need}`;
  if (['ship', 'ci', 'review', 'hold', 'takeover'].includes(cause)) back = `head:${context.task?.head ?? ''}`;
  updateRow(state, context, { step: 'needs', need: cause, back, since: String(now), wait: '-' }, now);
  if (said(state, context, `needs-${cause}`)) return;
  say(state, context, `needs-${cause}`, now);
  await action('needs', [context.root, context.number, cause]);
}

// The PR cache refetched, asked at most every 30 s while a verdict is not the pushed commit's.
function refreshPrs(state: string, now: number) {
  const stamp = path.join(state, 'loop.refresh');
  const last = Number((fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf-8') : '').trim()) || 0;
  if (now - last < 30) return;
  fs.writeFileSync(path.join(state, 'github.request'), '');
  writeAtomic(stamp, `${now}\n`);
}

// The files the bash reads for a row's "needs you" note (loop_need_text, packages/code/lib/loop.sh): state_file and state_slug's names.
const slug = (text: string) => text.replace(/[^A-Za-z0-9]/g, '_');
const pullWhyFile = (state: string, root: string) => path.join(state, `loop-pull-${slug(root)}.why`);
const reviewWhyFile = (state: string, root: string, number: string) => path.join(state, `loop-review-${slug(root)}-${number}.why`);
const gateWhyFile = (state: string, root: string, number: string) => path.join(state, `loop-gate-${slug(root)}-${number}.why`);
const qaWhyFile = (state: string, root: string, number: string) => path.join(state, `loop-qa-${slug(root)}-${number}.why`);
// A task's proof folder (proof_dir, packages/code/lib/proof.sh): its report.json, its captures.
const proofFolder = (state: string, worktree: string) => path.join(state, 'proof', worktree.replace(/^\/+/, '').replace(/[/:]/g, '-'));

// KEY's words in the user's language (omac_text, lib/core.sh): i18n/<lang>.tsv over en.tsv, each {NAME} its value.
async function textOf(key: string, vars: Record<string, string> = {}): Promise<string> {
  const { text } = await catalog();
  return Object.entries(vars).reduce((words, [name, value]) => words.replaceAll(`{${name}}`, value), text[key] ?? key);
}

// Said on the desktop (and to the cockpit's window, on CARD) or on the phone (EVENT, `omac notify --phone`): what the
// machine knows how to say is the bash's. A notice that could not be said stops nothing.
// On the desktop, as a background event: told only when the rule of what disturbs the user lets EVENT through (#1900).
const tell = (title: string, message: string, card: string, event = 'done') => omac(['notify', title, message, card, event], { timeout: 30 }).catch(() => undefined);
const tellPhone = (event: string, title: string, message: string, card: string) => omac(['notify', '--phone', event, title, message, card], { timeout: 30 }).catch(() => undefined);

// The process whose pid FILE holds is alive and is omac's (pid_is FILE '*omac*', lib/platform.sh).
function pidIs(file: string): boolean {
  const pid = Number((fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : '').trim());
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf-8' }).includes('omac');
  } catch {
    return false;
  }
}

// What a slow action may take of a pass (a Docker stack's clean up, a pull waiting for another): past it, the action
// goes on in the Core and the row waits (2) for its end, read once by a later pass of this process. A pass in its own
// process (loop_tick) waits for it before it exits, and the next one runs it again: the clean up and the pull look
// before they act.
export const loopTiming = { graceMs: 5000, checksMs: 30 * 60 * 1000 };
const detachedRunning = new Map<string, Promise<number | ActionBroken>>();
const detachedEnded = new Map<string, number | ActionBroken>();

const endOf = (code: number | ActionBroken): number => {
  if (code instanceof ActionBroken) throw code;
  return code;
};

async function detached(key: string, run: () => Promise<number>): Promise<number> {
  if (detachedEnded.has(key)) {
    const code = detachedEnded.get(key)!;
    detachedEnded.delete(key);
    return endOf(code);
  }
  let running = detachedRunning.get(key);
  if (!running) {
    running = run().catch((error) => (error instanceof ActionBroken ? error : 1)).then((code) => {
      detachedRunning.delete(key);
      detachedEnded.set(key, code);
      return code;
    });
    detachedRunning.set(key, running);
  }
  const waited = await Promise.race([running, new Promise<null>((resolve) => setTimeout(resolve, loopTiming.graceMs, null).unref())]);
  if (waited === null) return 2;
  detachedEnded.delete(key);
  return endOf(waited);
}

// A detached action whose end a pass in its own process (loop_tick) leaves in FILE, read once by the next pass: the
// project's checks and the recap are not run twice because the process that started them is gone.
async function persisted(file: string, key: string, run: () => Promise<number>): Promise<number> {
  if (!detachedRunning.has(key) && !detachedEnded.has(key) && fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf-8').trim();
    fs.rmSync(file, { force: true });
    const code = text === '' ? 1 : Number(text);
    return Number.isInteger(code) ? code : 1;
  }
  const code = await detached(key, async () => {
    const ended = await run();
    writeAtomic(file, `${ended}\n`);
    return ended;
  });
  if (code !== 2) fs.rmSync(file, { force: true });
  return code;
}

// RUN while the task's rows are the loop's (packages/code/core/reserve.ts), as the cockpit's jobs hold them: 1 when another holds one.
async function reserved(resources: string[], verb: string, run: () => Promise<number>): Promise<number> {
  const holder = `loop-${process.pid}-${verb}-${Math.random().toString(36).slice(2, 8)}`;
  const at = () => Math.trunc(Date.now() / 1000);
  if (!reserve(stateDb(), resources, holder, verb, at(), 900).ok) return 1;
  try {
    return await run();
  } finally {
    release(stateDb(), holder, at());
  }
}

const taskRow = (state: string, match: (row: Record<string, string>) => boolean) => {
  const [header, ...rows] = domainLines(state, 'tasks');
  const names = (header ?? '').split('\t');
  return rows.map((line) => Object.fromEntries(line.split('\t').map((value, i) => [names[i], value]))).find((row) => row.main !== '1' && match(row));
};
const pathResources = (state: string, worktree: string) => resourcesOf(taskRow(state, (row) => row.path === worktree) ?? { path: worktree });
const prResources = (state: string, root: string, pr: string) => {
  const task = taskRow(state, (row) => row.root === root && row.pr === pr);
  return [...new Set([`pr:${root}#${pr}`, ...(task ? resourcesOf(task) : [])])];
};

// A prompt of prompts/ as the bash gives it (its override included).
async function promptText(name: string): Promise<string> {
  const answer = await omac(['prompts', '--text', name], { timeout: 30 });
  if (answer.code !== 0) throw new ActionBroken(`prompt ${name}: ${answer.out || `exit ${answer.code}`}`);
  return (answer.stdout ?? '').replace(/\n+$/, '');
}

// Work sent back to the worktree's agent by the cockpit's feedback flow: what the loop says is omac's ([omac],
// transcript_parse), not the user's; without a note, what the PR needs. 1 when the agent waits on you or did not take it.
const sendBack = (state: string, worktree: string, note: string) =>
  reserved(pathResources(state, worktree), 'feedback', async () => ((await runBare('feedback', note ? [worktree, `[omac] ${note}`] : [worktree], worktree, { timeout: ACTION_SECONDS })).code === 0 ? 0 : 1));

const NETWORK = /Could not resolve host|unable to access|timed out|Connection|early EOF|remote end hung up|index\.lock/;

// The main checkout fast-forwarded after a merge (the pull primitive): 0 done, 3 to try again at the next pass
// (another pull holds its lock, the network or GitHub did not answer), 1 for you. Why it did not pull is kept for
// `omac loop status` and the "needs you" note (#582).
async function pull(state: string, root: string): Promise<number> {
  const why = pullWhyFile(state, root);
  fs.rmSync(why, { force: true });
  const answer = await prim('pull', [root], { OMAC_ORIGIN: 'watch' }, 180);
  const keep = (text: string, code: number) => (fs.writeFileSync(why, `${text}\n`), code);
  if (answer.outcome === 'done') return answer.result.pulled === true ? 0 : answer.result.why ? keep(String(answer.result.why), 1) : 1;
  if (answer.outcome === 'busy') return keep('another pull of it is running', 3);
  if (answer.outcome === 'failed') return keep(`git pull: ${answer.error}`, NETWORK.test(answer.error) || answer.timedOut ? 3 : 1);
  return keep(answer.error || 'it could not be pulled', 1);
}

// The files of a row's start (loop_checks_file, packages/code/lib/loop.sh): why it failed (start.exit, start.err: the "needs you" note,
// agent_start_failure).
const checksFile = (state: string, root: string, number: string, suffix: string) => path.join(state, `loop-checks-${`${root.replace(/^\//, '')}-${number}`.replace(/[/:]/g, '-')}.${suffix}`);

// The handoff the issue before it in the loop left (a dependent profile), given to its brief.
function handoffOf(state: string, { root, number }: Row): string {
  const { header, rows } = readLoop(state);
  const ours = rows.filter((row) => row[header.indexOf('root')] === root).map((row) => row[header.indexOf('number')]);
  const previous = ours[ours.indexOf(number) - 1];
  const file = previous ? checksFile(state, root, previous, 'handoff.md') : '';
  return file && fs.existsSync(file) && fs.statSync(file).size > 0 ? file : '';
}

const heldByBudget = (state: string, root: string, number: string) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(state, 'budget', `${slug(root)}-${number}.json`), 'utf-8'))?.held === true;
  } catch {
    return false;
  }
};

// The row's issue started by the cockpit's start flow, with the row's environment, agent, mode and autopilot, the task held
// while it starts: 0 started, 1 not (refused, or held by the budget, which the loop asks again), 2 still starting. A start on
// a worker that is offline, or updates first (#1474), waits for it (startWaits): COLLECT, which never starts anything, gives 2
// while it does, 1 once that worker failed it (#2119), 3 when nothing is running nor waiting to be read. PLACED and WHY: the machine decideAll placed the row on
// (#1204), where the start goes.
async function startRow(context: Context, [, , profile, collect, placed, why]: string[]): Promise<number> {
  const { state, root, number } = context;
  const key = `${root}#${number}#start`;
  const task = `${root}#${number}`;
  const failed = (code: number, why: string) => {
    fs.writeFileSync(checksFile(state, root, number, 'start.exit'), `${code}\n`);
    fs.writeFileSync(checksFile(state, root, number, 'start.err'), why ? `${why}\n` : '');
  };
  if (collect === 'collect' && !detachedRunning.has(key) && !detachedEnded.has(key)) {
    const late = failedStart(stateDb(), task);
    if (!late) return startWaits(stateDb(), task) ? 2 : 3;
    failed(1, late.reason);
    forgetStart(stateDb(), task, late.action);
    return 1;
  }
  return detached(key, async () => {
    const value = (name: string) => field(state, context, name) || '-';
    const args = [root, number, value('env'), value('agent'), '-', value('mode'), '-', value('merge') === 'auto' ? 'on' : 'off', '-', '-', '-', '-', '-', '-'];
    const env = { OMAC_BUDGET_LOOP: '1', OMAC_START_HANDOFF: profile === 'dependent' ? handoffOf(state, context) : '', ...(placed ? { OMAC_START_PLACED: `${placed}\t${why ?? ''}` } : {}) };
    const holder = `loop-${process.pid}-start-${number}`;
    const at = () => Math.trunc(Date.now() / 1000);
    if (!reserve(stateDb(), [`task:${root}#${number}`], holder, 'start', at(), 900).ok) return 2;
    let end;
    try {
      end = await runBare('start', args, `${root}#${number}`, { env });
    } finally {
      release(stateDb(), holder, at());
    }
    const code = end.code === 0 && !heldByBudget(state, root, number) ? 0 : 1;
    if (code === 0) fs.rmSync(checksFile(state, root, number, 'start.exit'), { force: true });
    else failed(end.code || 1, end.reason);
    return code;
  });
}

// What the bash says of a task's PR (loop-do pr-target, pr-merged): its answer, or the row stops for this pass.
async function fact(name: string, args: string[]): Promise<Record<string, unknown>> {
  const answer = await prim('loop-do', [name, ...args], {}, ACTION_SECONDS);
  if (answer.outcome !== 'done') throw new ActionBroken(`${name}: ${answer.error || answer.outcome}`);
  return answer.result;
}
const words = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown) => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []);

// The project's checks, one command after the other in its main checkout, each one's output in the log (loop-checks-….log):
// 0 they passed, 1 one failed. One that outlasts loopTiming.checksMs is stopped with all it started, and the log says so
// (#1844): a stuck test never holds the row forever.
async function runChecks(root: string, log: string, commands: string[]): Promise<number> {
  fs.writeFileSync(log, '');
  for (const command of commands) {
    fs.appendFileSync(log, `$ ${command}\n`);
    const out = fs.openSync(log, 'a');
    let ended;
    try {
      const child = spawn('bash', ['-c', command], { cwd: root, stdio: ['ignore', out, out], detached: true });
      ended = await finishOrKill(child, loopTiming.checksMs / 1000);
    } finally {
      fs.closeSync(out);
    }
    if (ended.timedOut) fs.appendFileSync(log, `omac: timed out after ${Math.round(loopTiming.checksMs / 1000)} s: ${command}\n`);
    if (ended.code !== 0) return 1;
  }
  return 0;
}

// A shell pattern (a `case` glob: * and ? cross a /, [...] a class, [!...] its negation) as a regular expression.
function globRegExp(glob: string): RegExp {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    const close = char === '[' ? glob.indexOf(']', i + 2) : -1;
    if (char === '*') source += '.*';
    else if (char === '?') source += '.';
    else if (close > 0) {
      const inside = glob.slice(i + 1, close);
      source += `[${inside.startsWith('!') ? `^${inside.slice(1)}` : inside}]`;
      i = close;
    } else source += char.replace(/[\\^$.|+(){}[\]]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 's');
}

// The name globs (*secret*, *credentials*) aim at data and config files, never a test nor a code file
// (core/conversation/secrets.ts, tests/fixtures/x-secrets.txt).
const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|sh|bash|py|rb|go|rs|php|java|kt|swift|c|h|cpp|cs|md)$/;
const spared = (file: string, glob: string) => ['*secret*', '*credentials*'].includes(glob) && (/(^|\/)tests?\//.test(file) || CODE_FILE.test(file));

// The globs a project's autopilot merge may not touch: OMAC_AUTOPILOT_HOLD, or its default, then the project's .omac-hold.
export const holdGlobs = (project?: Pick<Project, 'hold' | 'holdDefault'>) =>
  [...(project?.holdDefault ? AUTOPILOT_HOLD_DEFAULT.split(' ') : []), ...(project?.hold ?? [])];

// Those of FILES a hold glob matches (OMAC_AUTOPILOT_HOLD, then the project's .omac-hold: loop_hold_globs, packages/code/lib/loop.sh).
export const sensitiveFiles = (files: string[], globs: string[]) => files.filter((file) => globs.some((glob) => !spared(file, glob) && globRegExp(glob).test(file)));

// The checks before an autopilot merge: 0 go on, 4 the PR does not target the project's base, 5 the diff touches a
// sensitive path, 1 it could not be read. Why is kept for the "needs you" note (loop_need_text, packages/code/lib/loop.sh).
async function gate({ state, root, number, project }: Context, [, , worktree, pr]: string[]): Promise<number> {
  const why = gateWhyFile(state, root, number);
  fs.rmSync(why, { force: true });
  const base = project?.base ?? '';
  const facts = await fact('pr-target', base ? [root, pr, worktree, base] : [root, pr]);
  const target = words(facts.target);
  const keep = async (key: string, vars: Record<string, string>, code: number) => (fs.writeFileSync(why, `${await textOf(key, vars)}\n`), code);
  if (!target || !base) return keep('loop.why.unread', { pr }, 1);
  if (target !== base) return keep('loop.why.base', { target, base }, 4);
  const hit = sensitiveFiles(list(facts.files), holdGlobs(project)).slice(0, 10).join(', ');
  return hit ? keep('loop.why.sensitive', { files: hit }, 5) : 0;
}

const readReport = (state: string, worktree: string): Record<string, unknown> | null => {
  try {
    const report = JSON.parse(fs.readFileSync(path.join(proofFolder(state, worktree), 'report.json'), 'utf-8'));
    return report && typeof report === 'object' ? report : null;
  } catch {
    return null;
  }
};

// A prompt's {NAME} and {{NAME}} filled in the order given (prompt_fill, lib/prompts.sh).
const fill = (text: string, vars: [string, string][]) => vars.reduce((done, [name, value]) => done.replaceAll(`{{${name}}}`, value).replaceAll(`{${name}}`, value), text);

// What the next task of a dependent loop starts from, written from the merged task's own report and commit; what is not
// there says "not reported". No agent summarizes anything.
async function handoff(context: Context, [root, number, worktree, pr]: string[]): Promise<number> {
  const { state } = context;
  const report = worktree !== '-' ? readReport(state, worktree) : null;
  const tests = report?.tests && typeof report.tests === 'object' ? (report.tests as Record<string, unknown>) : null;
  const ok = tests?.ok === true ? 'passed' : tests?.ok === false ? 'failed' : 'result not reported';
  const merged = await fact('pr-merged', [root, worktree, pr]);
  const missing = (value: string) => value || 'not reported';
  const body = (report?.pr && typeof report.pr === 'object' ? words((report.pr as Record<string, unknown>).body) : '').slice(0, 1500);
  const text = fill(await promptText('loop-handoff'), [
    ['number', number], ['title', field(state, context, 'title')], ['pr', pr === '-' ? 'not reported' : `#${pr}`],
    ['commit', missing(words(merged.commit))], ['summary', missing(words(report?.summary))],
    ['tests', tests ? `${words(tests.command) || 'tests'} ${ok}` : 'not reported'], ['files', missing(words(merged.stat))], ['notes', missing(body)],
  ]);
  fs.writeFileSync(checksFile(state, root, number, 'handoff.md'), text);
  return 0;
}

// The recap of a task the autopilot merged (#960), written from its own artifacts (packages/code/core/recap.ts) before the pull and the
// clean up remove its proof folder, posted on the merged PR, then the one notice of the merge. Never stops the row: a recap
// that could not be written or posted is said "not reported" or left unposted. Detached from the pass (#984): 2 while it runs.
function recap(context: Context, [root, number, worktree, pr]: string[]): Promise<number> {
  const { state, project } = context;
  return persisted(checksFile(state, root, number, 'recap.rc'), `${root}#${number}#recap`, async () => {
    const label = field(state, context, 'project');
    let base = '';
    try {
      const merged = await fact('pr-merged', [root, worktree, pr]);
      base = (pr !== '-' && words((await fact('pr-target', [root, pr])).target)) || project?.base || '';
      const markdown = writeRecap(state, {
        root, number: Number(number), project: label, worktree, proofDir: proofFolder(state, worktree), pr, base,
        branch: words(merged.branch), commit: words(merged.commit), fixes: field(state, context, 'fixes'), notified: field(state, context, 'notified'),
      }, Date.now() / 1000);
      if (pr !== '-') {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-recap-'));
        try {
          fs.writeFileSync(path.join(folder, 'comment.md'), `${markdown}\n`);
          if ((await action('pr-comment', [root, pr, path.join(folder, 'comment.md')])) === 0) markPosted(state, root, Number(number));
        } finally {
          fs.rmSync(folder, { recursive: true, force: true });
        }
      }
    } catch (error) {
      console.error(`omac loop: ${root} #${number}: recap: ${(error as Error).message}`);
    }
    const text = await textOf('loop.note.merged', { number, base: base || 'not reported' });
    await tell(label, text, `recap|${root}|${number}`);
    await tellPhone('done', label, text, `recap|${root}|${number}`);
    return 0;
  });
}

// Every issue of ROOT's loop is done or waiting on you: said once, on the desktop, the phone and in the inbox; the
// companion reads it in its digest.
async function summary(state: string, root: string, now: number) {
  const { header, rows } = readLoop(state);
  const at = (name: string) => header.indexOf(name);
  const ours = rows.filter((row) => row[at('root')] === root);
  if (!ours.length || ours.some((row) => !['done', 'needs'].includes(row[at('step')]))) return;
  if (ours.some((row) => (row[at('notified')] ?? '').split(',').includes('summary'))) return;
  const done = ours.filter((row) => row[at('step')] === 'done').length;
  for (const row of ours) say(state, { root, number: row[at('number')] }, 'summary', now);
  const label = ours[0][at('project')];
  const text = await textOf('loop.note.summary', { done: String(done), needs: String(ours.length - done) });
  const lines = await Promise.all(ours.map((row) => textOf(row[at('step')] === 'done' ? 'loop.note.summary_done' : 'loop.note.summary_needs', { number: row[at('number')], title: row[at('title')] })));
  await tell(label, text, '');
  await tellPhone('done', label, text, 'agents');
  try {
    postMessage(stateDb(), { authorKind: 'omac', author: 'omac', root, path: '', number: null, title: text, body: lines.join('\n'), important: false }, now);
  } catch (error) {
    console.error(`omac loop: ${root}: summary: ${(error as Error).message}`);
  }
}

// The loop's actions the Core carries out itself, by their name in decide's plan (packages/code/core/loop.ts), with the same exit codes.
const CLEANED = { cleaned: 0, kept: 0, wait: 2, none: 2, failed: 1 };
type CoreAction = (context: Context, args: string[], prompt?: string) => Promise<number>;
const CORE_ACTIONS: Record<string, CoreAction> = {
  start: startRow,
  // GitHub's merge of the commit validated, the cockpit's merge flow: 0 merged, 6 only requested (a queue, auto-merge),
  // 7 the head moved since, 1 refused.
  merge: ({ state }, [root, pr, head]) => reserved(prResources(state, root, pr), 'merge', async () => {
    const end = await runBare('merge', head && head !== '-' ? [root, pr, '', head] : [root, pr], `${root}#${pr}`, { follow: false, timeout: ACTION_SECONDS });
    if (end.code === 0) return end.notes.data.requested ? 6 : 0;
    return /head moved/.test(end.reason) ? 7 : 1;
  }),
  // The worktree removed as any merged task's (cleanMerged, #2046): 0 done, or kept with its reason on the task's page; 1 failed;
  // 2 still running, or waiting for its agent, a message or its worker.
  clean: ({ root, number }, [, , worktree]) => detached(`${root}#${number}#clean`, async () => CLEANED[await cleanMerged(worktree, { byLoop: true })]),
  // omac delivers the worktree's work now, what a stop asks too: the request the server turns into the cockpit's deliver job
  // (packages/cockpit/core/server.ts), the last message its agent got as the turn it ends. Only for a GitHub project (decide's `deliverable`).
  deliver: async ({ state, task }, [worktree]) => {
    const agent = [task?.agent, task?.pane].find((name) => name && name !== '-') ?? '';
    askDelivery(path.join(state, 'deliver'), worktree, String((agent && freshnessOf(state, agent).prompt) || 0));
    return 0;
  },
  // The reviewer started (loop-do review: its dossier read, git fetched for a worker's task): 0 started, 1 not, 2 still starting,
  // asked again by the next pass (#1418).
  review: ({ root, number }, args) => detached(`${root}#${number}#review`, () => action('review', args)),
  pull: ({ state }, [root, number]) => detached(`${root}#${number}#pull`, () => pull(state, root)),
  // The project's checks after its pull: 0 passed, 1 failed, 2 still running.
  checks: ({ state, project }, [root, number]) => persisted(checksFile(state, root, number, 'rc'), `${root}#${number}#checks`, () => runChecks(root, checksFile(state, root, number, 'log'), project?.checks ?? [])),
  gate,
  handoff,
  recap,
  // Whether the agent reports its tests passed: 1 only when it still reports them failed (the deprecated --tests-ok 0), and
  // the task then goes to the review flagged tests-failed (packages/code/core/loop.ts): neither a delivery nor the review is refused for them.
  tests_ok: async ({ state }, [worktree]) => {
    const tests = readReport(state, worktree)?.tests;
    return tests && typeof tests === 'object' && (tests as Record<string, unknown>).ok === false ? 1 : 0;
  },
  // The QA verdict's words for the "needs you" note.
  qa_why: async ({ state }, [root, number, why]) => (fs.writeFileSync(qaWhyFile(state, root, number), `${why}\n`), 0),
  // A review whose process died before it ended (OMAC or the machine restarted): its pid file is still there.
  review_lost: async ({ state }, [root, number]) => {
    const file = checksFile(state, root, number, 'review.pid');
    return fs.existsSync(file) && fs.statSync(file).size > 0 && !pidIs(file) ? 0 : 1;
  },
  is_omac: async ({ project }) => (project?.omac ? 0 : 1),
  feedback: async ({ state }, [worktree, note = ''], prompt) => sendBack(state, worktree, prompt ? await promptText(prompt) : note),
  // The reviewer's words, kept by `omac loop feedback` (or hold) of an autopilot row, sent to the agent.
  review_send: ({ state }, [root, number, worktree]) => {
    let note = '';
    try {
      note = fs.readFileSync(reviewWhyFile(state, root, number), 'utf-8').replace(/\n+$/, '');
    } catch {}
    return sendBack(state, worktree, note);
  },
};

// One of the loop's actions the bash runs (prim_loop_do, packages/code/lib/loop.sh): its exit code. An answer that is not the
// contract's stops the row's operations for this pass: nothing is decided on an action that did not say how it ended.
async function action(name: string, args: string[]): Promise<number> {
  const answer = await prim('loop-do', [name, ...args], {}, ACTION_SECONDS);
  if (answer.outcome !== 'done') throw new ActionBroken(`${name}: ${answer.error || answer.outcome}`);
  return Number(answer.result.rc ?? 1);
}

async function carryOut(context: Context, ops: Op[]) {
  const { state, now } = context;
  for (const op of ops) {
    if (op.op === 'go') go(context, op.step, op.need ?? '-');
    else if (op.op === 'needs') await needs(context, op.cause, op.step, op.need);
    else if (op.op === 'update') updateRow(state, context, op.set, now);
    else if (op.op === 'say') say(state, context, op.note, now);
    else if (op.op === 'forget') forget(state, context, op.note, now);
    else if (op.op === 'notify') await tell(op.title, await textOf(op.key, op.vars), op.target, 'ready');
    else if (op.op === 'phone') await tellPhone(op.kind, op.title, await textOf(op.key, op.vars), op.target);
    else if (op.op === 'refresh_prs') refreshPrs(state, now);
    else if (op.op === 'drop_review_pid') fs.rmSync(checksFile(state, context.root, context.number, 'review.pid'), { force: true });
    else if (op.op === 'call') {
      context.step(`${context.root} #${context.number}: ${op.fn}`);
      const code = Object.hasOwn(CORE_ACTIONS, op.fn) ? await CORE_ACTIONS[op.fn](context, op.args, op.prompt) : await action(op.fn, op.args);
      await carryOut(context, op.then?.[String(code)] ?? op.then?.['*'] ?? []);
    }
  }
}

// The machine of each queued row and the room of every machine (#1203), read once for the queued rows of a pass: a row
// started whose task is not seen yet takes its machine's place (its worker's lease once it has one, else this server). A row no
// machine is imposed on gets the rooms of the machines, for decideAll to place it (#1204).
async function placeRows(rows: string[][], tasks: Record<string, string>[], inputs: Input[], now: number, maxAgents: number) {
  const seen = (root: string, number: string) => tasks.some((task) => task.root === root && task.issue === number && task.main !== '1');
  const startedOn = async (root: string, number: string) => (await imposedMachine(root, number)) ?? leaseOf(stateDb(), `${root}#${number}`)?.worker ?? HERE;
  const starting = await Promise.all(rows.filter((row) => row[4] === 'working' && !seen(row[1] ?? '', row[2] ?? '')).map((row) => startedOn(row[1] ?? '', row[2] ?? '')));
  const { places, rooms } = await placesAndRooms(stateDb(), now, tasks, starting, maxAgents);
  for (const input of inputs) {
    const machine = await imposedMachine(input.root, input.number);
    Object.assign(input, machine === null && rooms ? { rooms, places } : { machine: machine ?? HERE, places });
  }
}

type Projects = { projects: Project[]; reviewTries: number; qaDryRun: boolean; maxAgents?: number };

// One pass: nothing when no issue is running. The rows neither done nor queued first, then the queued ones on loop.tsv
// as the first left it (a row done in the pass frees its slot for them), then each project's summary.
export async function loopPass(state: string, now = Math.trunc(Date.now() / 1000), step: (text: string) => void = () => {}): Promise<number> {
  const { rows } = readLoop(state);
  if (!rows.some((row) => row[4] !== 'done' || !/summary/.test(row[13] ?? ''))) return 0;
  const lock = path.join(state, 'loop.lock');
  if (!takeLock(lock, LOCK_AGE)) return 0;
  let code = 0;
  try {
    const roots = [...new Set(readLoop(state).rows.map((row) => row[1] ?? ''))].sort();
    step('projects');
    const projects = await prim('loop-do', ['projects', ...roots], {}, ACTION_SECONDS);
    if (projects.outcome !== 'done') throw new ActionBroken(`projects: ${projects.error || projects.outcome}`);
    addColumns(state, now);
    const known = projects.result as unknown as Projects;
    const byRoot = new Map(known.projects.map((project) => [project.root, project] as [string, Project]));
    const issues = new Map(known.projects.map((project) => [project.root, project.issues] as [string, string]));
    const ciOff = new Set(known.projects.filter((project) => project.ci === 'off').map((project) => project.root));
    for (const kind of ['moving', 'queued']) {
      const files = filesOf({ now, settle: SETTLE, stall: STALL, loopLines: domainLines(state, 'loop'), taskLines: domainLines(state, 'tasks'), githubFile: path.join(state, 'github.tsv'), databaseFile: path.join(state, 'omac.db'), issues, ciOff, reviewTries: known.reviewTries, qaDryRun: known.qaDryRun });
      const inputs = files.rows.filter((row) => row[4] !== 'done' && (row[4] === 'queued') === (kind === 'queued')).map((row) => inputOf(files, row));
      if (kind === 'queued' && inputs.length) await placeRows(files.rows, files.tasks, inputs, now, known.maxAgents ?? 0);
      for (const [i, { root, number, plan }] of decideAll(inputs).entries()) {
        try {
          await carryOut({ state, now, root, number, task: inputs[i].task, project: byRoot.get(root), step }, plan);
        } catch (error) {
          if (!(error instanceof ActionBroken)) throw error;
          console.error(`omac loop: ${root} #${number}: ${error.message}`);
          code = 1;
        }
      }
    }
    for (const root of roots) {
      step(`${root}: summary`);
      await summary(state, root, now);
    }
  } finally {
    dropLock(lock);
  }
  return code;
}

if (runAsCommand(import.meta)) {
  await import('./register.ts');
  const state = process.env.OMAC_SERVE_STATE!;
  const at = Number(process.argv[2]);
  loopPass(state, Number.isFinite(at) && at > 0 ? at : undefined).then((code) => {
    process.exitCode = code;
  }, (error) => {
    console.error(`omac loop: ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
