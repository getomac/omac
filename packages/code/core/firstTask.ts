// omac — her first task (#2102, docs/COCKPIT.md § Premiers pas): the open issues of the repositories she chose, read once by
// gh; simple rules leave out those taken, blocked or without a description, Claude keeps three with a reason each, and
// the rules' own first three stand when it does not answer. She hands one to an agent, or what she writes when there is
// none: a real task, launched as an accepted task card is (taskProposal.ts, runTask), kept before its launch so that it
// leaves once. taskStep decides alone from the state; what fails to be read is kept for this server's life only.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { prim } from '@omac/base/prim.ts';
import { db, now, omac } from '@omac/base/state.ts';
import { z } from 'zod';
import { Refused, firstStartOf, keepPicks, keepTask, type FirstStart, type FirstTask, type Pick, type Picks } from './firstStart.ts';
import { interruptedTask, runTask, startSeen } from './taskProposal.ts';

const SHOWN = 3;
const ASKED = 40;
const BODY = 600;
const WHY = 140;
const DESCRIBED = 20;

const Item = z.object({
  number: z.number(), title: z.string(), body: z.string(), labels: z.array(z.string()), assignees: z.array(z.string()), created: z.string(), pr: z.boolean(), blocked: z.boolean(),
});
const Read = z.object({ on: z.boolean(), me: z.string(), items: z.array(Item) });
export type RepoRead = z.infer<typeof Read>;
export type Source = { root: string; repo: string };
export type Candidate = Source & { number: string; title: string; body: string; labels: string[]; opened: number };

// ---- The rules

const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/gi;
const STUCK = /block|bloqu|won'?t ?fix|invalid|duplicate|doublon|question|discussion|on[ -]hold|needs[ -]/i;
const ENTRY = /good[ -]first[ -]issue|beginner|d[ée]butant|\beasy\b|facile/i;
const BUG = /\bbug\b/i;
const described = (body: string) => body.replace(/<!--[\s\S]*?-->/g, '').trim();
const rank = ({ labels }: Candidate) => (labels.some((label) => ENTRY.test(label)) ? 0 : labels.some((label) => BUG.test(label)) ? 1 : 2);

// The issues of READS fit for a first task, the best first: hers or nobody's, no open PR closes it, nothing blocks it, and
// it says what it wants.
export function candidates(reads: (Source & { read: RepoRead })[]): Candidate[] {
  const kept = reads.flatMap(({ root, repo, read: { me, items } }) => {
    const underWay = new Set(items.filter((item) => item.pr).flatMap((item) => [...item.body.matchAll(CLOSES)].map((found) => Number(found[1]))));
    return items
      .filter((item) => !item.pr && !item.blocked && !underWay.has(item.number) && item.assignees.every((who) => who === me)
        && !item.labels.some((label) => STUCK.test(label)) && described(item.body).length >= DESCRIBED)
      .map((item): Candidate => ({ root, repo, number: String(item.number), title: item.title, body: described(item.body), labels: item.labels, opened: Date.parse(item.created) / 1000 || 0 }));
  });
  return kept.sort((a, b) => rank(a) - rank(b) || b.opened - a.opened);
}

function factOf(one: Candidate): Pick['why'] {
  const label = one.labels.find((name) => ENTRY.test(name)) ?? one.labels.find((name) => BUG.test(name));
  return label ? { label } : { opened: one.opened };
}
const pickOf = (one: Candidate, why: Pick['why']): Pick => ({ root: one.root, repo: one.repo, number: one.number, title: one.title, why });

// The issues as Claude reads them, each under the number it answers with.
export const asked = (list: Candidate[]): string =>
  list.map((one, at) => `<issue id="${at + 1}" repo="${one.repo}" labels="${one.labels.join(', ')}">\n${one.title}\n\n${one.body.slice(0, BODY)}\n</issue>`).join('\n\n');

const Chosen = z.array(z.object({ id: z.number(), why: z.string() }));

// Claude's ANSWER over LIST, completed by the rules: an issue it was not given, or given twice, does not count.
export function chosen(list: Candidate[], answer: string): { by: Picks['by']; issues: Pick[] } {
  let said: z.infer<typeof Chosen> = [];
  try {
    said = Chosen.parse(JSON.parse(answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1)));
  } catch {}
  const picked = new Map<Candidate, Pick>();
  for (const { id, why } of said) {
    const one = list[id - 1];
    const text = why.replace(/\s+/g, ' ').trim().slice(0, WHY);
    if (one && text && !picked.has(one) && picked.size < SHOWN) picked.set(one, pickOf(one, { text }));
  }
  const by = picked.size ? 'claude' : 'rules';
  for (const one of list) if (picked.size < SHOWN && !picked.has(one)) picked.set(one, pickOf(one, factOf(one)));
  return { by, issues: [...picked.values()] };
}

// ---- Where she stands

// none: no repository chosen; clones: none of them could be cloned; unread: GitHub did not answer; write: no issue to
// propose, she says what she wants.
export type Phase = 'none' | 'cloning' | 'clones' | 'reading' | 'unread' | 'pick' | 'write' | 'task';

// Its short name, or owner/name when another of hers has the same.
export function sourcesOf(state: FirstStart): Source[] {
  const shortOf = (repo: string) => repo.split('/')[1];
  const alike = (repo: string) => state.repos.filter((one) => shortOf(one.repo).toLowerCase() === shortOf(repo).toLowerCase()).length > 1;
  return state.repos.filter((one) => one.state === 'done').map(({ root, repo }) => ({ root, repo: alike(repo) ? repo : shortOf(repo) }));
}
const keyOf = (sources: Source[]) => sources.map(({ root }) => root).sort().join('\n');

export function taskStep(state: FirstStart, unread: boolean): Phase {
  if (state.task) return 'task';
  if (!state.repos.length) return 'none';
  if (state.repos.some((one) => one.state === 'cloning')) return 'cloning';
  const sources = sourcesOf(state);
  if (!sources.length) return 'clones';
  if (state.picks && state.picks.roots.join('\n') === keyOf(sources)) return state.picks.issues.length ? 'pick' : 'write';
  return unread ? 'unread' : 'reading';
}

export type TaskHands = {
  db: () => DatabaseSync;
  issues: (root: string) => Promise<RepoRead>;
  // Claude's answer over the issues as text; throws when it gives none in time.
  choose: (root: string, issues: string) => Promise<string>;
  run: typeof runTask;
  interrupted: typeof interruptedTask;
  seen: typeof startSeen;
  free: (root: string, prompt: string) => Promise<{ ok: boolean; path: string; error: string }>;
  now: () => number;
};

async function chooseWithClaude(root: string, issues: string): Promise<string> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-first-task-'));
  try {
    const file = path.join(folder, 'issues');
    fs.writeFileSync(file, issues, { mode: 0o600 });
    const { code, out } = await omac(['github', 'first-task', root, file], { timeout: 75, data: true });
    if (code !== 0) throw new Error(out);
    return out;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

const HANDS: TaskHands = {
  db,
  issues: async (root) => {
    const { code, out } = await omac(['github', 'issues', root], { timeout: 60, data: true });
    if (code !== 0) throw new Error(out);
    return Read.parse(JSON.parse(out));
  },
  choose: chooseWithClaude,
  run: runTask,
  interrupted: interruptedTask,
  seen: startSeen,
  free: async (root, prompt) => {
    const { outcome, result, error } = await prim('free-start', [root, prompt], {}, 600);
    return { ok: outcome === 'done', path: String(result.path ?? ''), error };
  },
  now,
};

// ---- The read, one at a time for a same choice of repositories

let reading: { key: string; done: Promise<void> } | null = null;
let failed = '';

async function readIssues(hands: TaskHands, root: string, sources: Source[]): Promise<Picks> {
  const answers = await Promise.allSettled(sources.map(async (source) => ({ ...source, read: await hands.issues(source.root) })));
  const reads = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []));
  for (const answer of answers) if (answer.status === 'rejected') console.error(`omac serve: first task: the issues: ${answer.reason}`);
  if (!reads.length) throw new Error('no repository could be read');
  const fit = candidates(reads);
  const list = fit.slice(0, ASKED);
  const answer = list.length ? await hands.choose(root, asked(list)).catch((error) => {
    console.error(`omac serve: first task: Claude's choice: ${error}`);
    return '';
  }) : '';
  return {
    roots: sources.map((source) => source.root).sort(), off: reads.filter(({ read }) => !read.on).map((one) => one.root),
    left: fit.length ? 0 : reads.reduce((sum, { read }) => sum + read.items.filter((item) => !item.pr).length, 0), ...chosen(list, answer),
  };
}

function readOnce(hands: TaskHands, state: FirstStart): Promise<void> {
  const sources = sourcesOf(state);
  const key = keyOf(sources);
  if (reading?.key === key) return reading.done;
  const done = readIssues(hands, state.root, sources)
    .then((picks) => keepPicks(hands.db(), picks), (error) => {
      console.error(`omac serve: first task: ${error}`);
      failed = key;
    })
    .finally(() => {
      if (reading?.key === key) reading = null;
    });
  reading = { key, done };
  return done;
}

// ---- The launch

// The task this server is launching, by when it was handed: one kept as starting that is not is one a stop cut.
const launching = new Set<number>();
let looked = 0;
const LOOK_EVERY = 10;

const patchTask = (hands: TaskHands, at: number, change: Partial<FirstTask>) => {
  const task = firstStartOf(hands.db())?.task;
  if (task?.at === at) keepTask(hands.db(), { ...task, ...change });
};
const fieldsOf = (task: FirstTask) => ({ project: task.root, mode: 'code', title: task.title, body: task.body, ...(task.number ? { issue: task.number } : {}) });

async function launch(hands: TaskHands, task: FirstTask): Promise<void> {
  const { at } = task;
  if (launching.has(at)) return;
  launching.add(at);
  const progress = { ...task.progress };
  const note = (marks: Record<string, string | number>) => patchTask(hands, at, { progress: Object.assign(progress, marks) });
  try {
    if (task.free) {
      const { ok, path: folder, error } = await hands.free(task.root, task.body || task.title);
      return patchTask(hands, at, ok ? { state: 'started', path: folder, error: '' } : { state: 'failed', error });
    }
    // Asked again on an issue whose creation nobody confirmed: looked for first, so that it is not created twice.
    if (!task.number && progress.highest !== undefined && progress.issue === undefined) await hands.interrupted(fieldsOf(task), { root: '', path: '', progress, note, answered: at, at });
    const { ok, result } = await hands.run(fieldsOf(task), undefined, { progress, note });
    const number = task.number || String(progress.issue ?? '');
    // A start whose answer was lost may have left all the same.
    const left = ok || (!!number && (await hands.seen(task.root, number, at)).seen === 'task');
    patchTask(hands, at, left ? { state: 'started', number, error: '' } : { state: 'failed', number, error: result });
  } catch (error) {
    patchTask(hands, at, { state: 'failed', error: (error as Error).message });
  } finally {
    launching.delete(at);
  }
}

// A launch a stop of omac cut: what it left tells how it ended; nothing is launched again unless it surely did not leave.
async function resume(hands: TaskHands, task: FirstTask): Promise<void> {
  if (launching.has(task.at) || hands.now() - looked < LOOK_EVERY) return;
  looked = hands.now();
  if (task.free) return patchTask(hands, task.at, { state: 'unknown' });
  const progress = { ...task.progress };
  const note = (marks: Record<string, string | number>) => patchTask(hands, task.at, { progress: Object.assign(progress, marks) });
  const end = await hands.interrupted(fieldsOf(task), { root: '', path: '', progress, note, answered: task.at, at: hands.now() });
  const number = task.number || String(progress.issue ?? '');
  if (end.how === 'again') return launch(hands, { ...task, progress });
  if (end.how === 'done') patchTask(hands, task.at, { state: 'started', number });
  else if (end.how !== 'wait') patchTask(hands, task.at, { state: end.how, number, error: end.result });
}

export type Handed = { root: string; number: string } | { root: string; title: string; body: string };

function handedTask(state: FirstStart, given: Handed, at: number): FirstTask {
  const source = sourcesOf(state).find(({ root }) => root === given.root);
  if (!source || !state.picks) throw new Refused('root: one of the repositories chosen, once its issues are read');
  const task: FirstTask = { ...source, number: '', title: '', body: '', free: false, state: 'starting', error: '', path: '', at, progress: {} };
  if ('number' in given) {
    const pick = state.picks.issues.find((one) => one.root === given.root && one.number === given.number);
    if (!pick) throw new Refused(`number: one of the issues proposed, not ${given.number}`);
    return { ...task, number: pick.number, title: pick.title };
  }
  const title = given.title.replace(/\s+/g, ' ').trim();
  if (!title || title.length > 200) throw new Refused('title: one line of 1 to 200 characters');
  const free = state.picks.off.includes(given.root);
  if (free && state.picks.off.length < state.picks.roots.length) throw new Refused(`root: ${source.repo} has no issues, choose another repository`);
  return { ...task, title, body: given.body.trim(), free };
}

// She hands her first task to an agent: kept, then launched. One already handed is given back, whatever she asks.
export function handTask(given: Handed, hands: TaskHands = HANDS): FirstTask {
  const state = firstStartOf(hands.db());
  if (!state?.root) throw new Refused('her assistant is not there yet: connect Claude first');
  if (state.task) return state.task;
  const task = handedTask(state, given, hands.now());
  keepTask(hands.db(), task);
  void launch(hands, task);
  return task;
}

const over = (task: FirstTask | null | undefined): task is FirstTask => task?.state === 'failed' || task?.state === 'unknown';

// The same task again, on the issue already created if it was.
export function retryTask(hands: TaskHands = HANDS): void {
  const task = firstStartOf(hands.db())?.task;
  if (!over(task)) return;
  const again: FirstTask = { ...task, state: 'starting', error: '', at: Math.max(hands.now(), task.at + 1) };
  keepTask(hands.db(), again);
  void launch(hands, again);
}

// Another task than the one that did not leave, or the issues read again.
export function readAgain(hands: TaskHands = HANDS): void {
  const task = firstStartOf(hands.db())?.task;
  if (task && !over(task)) return;
  failed = '';
  if (task) keepTask(hands.db(), null);
  keepPicks(hands.db(), null);
}

// One step of it, when it has one to make. LAUNCH_ONLY: the pass of a minute, which finishes a launch a stop cut and reads nothing.
export async function advanceTask({ launchOnly = false }: { launchOnly?: boolean } = {}, hands: TaskHands = HANDS): Promise<void> {
  const state = firstStartOf(hands.db());
  if (state?.task?.state === 'starting') return resume(hands, state.task);
  if (!launchOnly && state?.root && taskStep(state, unread(state)) === 'reading') await readOnce(hands, state);
}
const unread = (state: FirstStart) => failed === keyOf(sourcesOf(state));

// What her screen draws.
export type TaskScreen = { phase: Phase; picks: Picks | null; repos: Source[]; task: FirstTask | null };
export function taskScreen(database: DatabaseSync): TaskScreen {
  const state = firstStartOf(database);
  if (!state) return { phase: 'none', picks: null, repos: [], task: null };
  const phase = taskStep(state, unread(state));
  const off = new Set(state.picks?.off);
  const open = sourcesOf(state).filter(({ root }) => !off.has(root));
  return { phase, picks: phase === 'pick' || phase === 'write' ? state.picks : null, repos: open.length ? open : sourcesOf(state), task: state.task };
}
