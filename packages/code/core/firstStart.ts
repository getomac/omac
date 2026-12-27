// omac — the guided first start (#1887, docs/COCKPIT.md § Premiers pas): where a fresh install's user stands in it, the
// one writer of the table first_start (migration 118). A fresh install is one with no project and no row: the cockpit
// offers the screen; a row not done offers it again at its step, however she left; a done row, or an install that
// already has a project, never shows it. The repositories she adds there (#2096) are projects of hers: they keep it open.

import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { addResource, checkResource, removeResource, resourcesOf } from '@omac/base/projectResources.ts';
import { resembles, squash } from '@omac/base/projectSuggestions.ts';
import { PATH, USES, pathOf, stepAfter, type PathStep, type Use } from '../web/src/firstStartPath.ts';

// A move the screen may not make: the route answers it as a 400 with its reason.
export class Refused extends Error {}

// accounts: the one step of before the question (#2100), Google and the tools together; a page opened before the update
// may still ask for it.
export const STEPS = [...PATH, 'accounts'] as const;
export type Step = PathStep;
export const SERVICES = ['google', 'slack', 'asana'] as const;
export type Service = (typeof SERVICES)[number];
export type Client = { name: string; label: string };
// A GitHub repository she chose: its clone under way, done (root, its project) or failed (error, git's own reason; '' when
// omac stopped meanwhile).
export type Repo = { repo: string; state: 'cloning' | 'done' | 'failed'; root: string; error: string };
// An issue proposed to her (#2102), its reason: Claude's words, else a fact the screen says, a label or its date.
export type Pick = { root: string; repo: string; number: string; title: string; why: { text: string } | { label: string } | { opened: number } };
// Read in the repositories of ROOTS; OFF, those without issues; LEFT, how many open issues none of which was fit.
export type Picks = { roots: string[]; off: string[]; left: number; by: 'claude' | 'rules'; issues: Pick[] };
// The task she handed to an agent: an issue, or (number '') one to create from her words, or (free) a session on them.
// progress: how far its launch went (taskProposal.ts, Trail); path: the free session's folder; unknown: cut by a stop of
// omac, and nobody can tell whether it left.
export type FirstTask = {
  root: string; repo: string; number: string; title: string; body: string; free: boolean; state: 'starting' | 'started' | 'failed' | 'unknown';
  error: string; path: string; at: number; progress: Record<string, string | number>;
};
// usage: her answer, null while she gave none; uses: what her steps are drawn from, supposed for a row from before the question.
export type FirstStart = {
  step: Step; usage: Use[] | null; uses: Use[]; name: string; root: string; clients: Client[]; skipped: Service[]; repos: Repo[];
  startedAt: number; triageAt: number | null; triageReadAt: number | null; triageError: string; leftAt: number | null; doneAt: number | null; rested: number[];
  picks: Picks | null; task: FirstTask | null;
};

type Row = { step: string; usage: string | null; name: string; root: string; clients: string; skipped: string; repos: string; started_at: number; triage_at: number | null; triage_read_at: number | null; triage_error: string; left_at: number | null; done_at: number | null; rested: string; picks: string; task: string };

const parsed = <T>(text: string, fallback: T): T => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

// The project of a repository she chose here; its clone not done yet, a folder of its name (its project shows before its end).
const chosenHere = (state: FirstStart, root: string) =>
  state.repos.some((one) => (one.state === 'done' ? one.root === root : path.basename(root) === one.repo.split('/')[1]));

// The screen shows on an install with no project (ROOTS, its projects' folders), or for a row not done while its projects
// are her own and the repositories she chose here: one added otherwise (the settings) means omac is set up.
export function firstStartShown(state: FirstStart | null, roots: string[]): boolean {
  return state ? state.doneAt === null && roots.every((root) => root === state.root || chosenHere(state, root)) : roots.length === 0;
}

// A row from before the question: the accounts are asked again as the question then her own steps, what is connected
// kept; past them, she goes on where she was, on the steps she had: her messages, and her code when she chose repositories.
const LATE_STEPS: readonly string[] = ['clients', 'triage', 'phone'];
const supposedUses = (row: Row): Use[] => (LATE_STEPS.includes(row.step) ? [...(parsed<Repo[]>(row.repos, []).length ? ['code' as const] : []), 'projects'] : []);

function stepOf(row: Row): Step {
  if (row.step === 'accounts') return row.usage === null ? 'usage' : 'google';
  return (PATH as readonly string[]).includes(row.step) ? (row.step as Step) : 'welcome';
}

export function firstStartOf(db: DatabaseSync): FirstStart | null {
  const row = db.prepare('SELECT * FROM first_start WHERE id = 1').get() as Row | undefined;
  if (!row) return null;
  const usage = row.usage === null ? null : parsed<Use[]>(row.usage, []);
  return {
    step: stepOf(row), usage, uses: usage ?? supposedUses(row),
    name: row.name, root: row.root,
    clients: parsed<Client[]>(row.clients, []),
    skipped: parsed<Service[]>(row.skipped, []),
    repos: parsed<Repo[]>(row.repos, []),
    startedAt: row.started_at, triageAt: row.triage_at, triageReadAt: row.triage_read_at, triageError: row.triage_error, leftAt: row.left_at, doneAt: row.done_at, rested: parsed<number[]>(row.rested, []),
    picks: parsed<Picks | null>(row.picks, null), task: parsed<FirstTask | null>(row.task, null),
  };
}

// Why STATE cannot go to STEP, null when it can: every step after the welcome talks with her assistant, which needs
// her project (made once Claude is connected).
export function stepRefusal(state: FirstStart, step: string): string | null {
  if (!(STEPS as readonly string[]).includes(step)) return `no step ${step}: ${STEPS.join(', ')}`;
  if (step !== 'welcome' && !state.root) return 'her assistant is not there yet: connect Claude first';
  return null;
}

// Her first name: one line, 1 to 60 characters, kept as she typed it (trimmed).
export function checkName(name: unknown): string {
  const text = typeof name === 'string' ? name.trim() : '';
  if (!text || text.length > 60 || /[\u0000-\u001f]/.test(text)) throw new Refused('a first name is one line of 1 to 60 characters');
  return text;
}

// The folder name of the project made for her, from its label (« Mes clients » → mes-clients).
export const projectSlug = (label: string) =>
  label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'omac';

// The row, made the first time she acts on the screen.
export function begin(db: DatabaseSync, at: number): FirstStart {
  db.prepare('INSERT OR IGNORE INTO first_start (id, started_at) VALUES (1, ?)').run(at);
  return firstStartOf(db)!;
}

export function setName(db: DatabaseSync, name: unknown, at: number): FirstStart {
  const checked = checkName(name);
  begin(db, at);
  db.prepare('UPDATE first_start SET name = ? WHERE id = 1').run(checked);
  return firstStartOf(db)!;
}

// The project made for her: from now on, her assistant answers.
export function setRoot(db: DatabaseSync, root: string, at: number): FirstStart {
  begin(db, at);
  db.prepare('UPDATE first_start SET root = ? WHERE id = 1').run(root);
  return firstStartOf(db)!;
}

export function goTo(db: DatabaseSync, step: string, at: number): FirstStart {
  const state = begin(db, at);
  const refused = stepRefusal(state, step);
  if (refused) throw new Refused(refused);
  db.prepare('UPDATE first_start SET step = ? WHERE id = 1').run(step);
  return firstStartOf(db)!;
}

// What she hands to omac, one at least, kept in one order: her next step follows from it. What she connected, chose or
// named before is left as it is.
export function setUsage(db: DatabaseSync, given: string[], at: number): FirstStart {
  const state = begin(db, at);
  const refused = stepRefusal(state, 'usage');
  if (refused) throw new Refused(refused);
  if (!given.length || given.some((use) => !(USES as readonly string[]).includes(use))) throw new Refused(`usage: ${USES.join(', ')}, one at least`);
  const usage = USES.filter((use) => given.includes(use));
  db.prepare('UPDATE first_start SET usage = ?, step = ? WHERE id = 1').run(JSON.stringify(usage), stepAfter(pathOf(usage), 'usage'));
  return firstStartOf(db)!;
}

// A service she goes on without (Google refused, Slack or Asana later): kept so that her screen says so when she comes back.
export function skip(db: DatabaseSync, service: string, at: number): FirstStart {
  if (!(SERVICES as readonly string[]).includes(service)) throw new Refused(`no service ${service}: ${SERVICES.join(', ')}`);
  const state = begin(db, at);
  const skipped = state.skipped.includes(service as Service) ? state.skipped : [...state.skipped, service as Service];
  db.prepare('UPDATE first_start SET skipped = ? WHERE id = 1').run(JSON.stringify(skipped));
  return firstStartOf(db)!;
}

// She leaves it unfinished: the next opening of the cockpit takes her back to her step.
export function leave(db: DatabaseSync, at: number): FirstStart {
  begin(db, at);
  db.prepare('UPDATE first_start SET left_at = ? WHERE id = 1').run(at);
  return firstStartOf(db)!;
}

// She reached her home: the screen never shows again.
export function finish(db: DatabaseSync, at: number): FirstStart {
  begin(db, at);
  db.prepare('UPDATE first_start SET done_at = COALESCE(done_at, ?) WHERE id = 1').run(at);
  return firstStartOf(db)!;
}

// The routines omac paused itself (firstTriage.ts, restReports), by their ids.
export function keepRested(db: DatabaseSync, routines: number[]): void {
  db.prepare('UPDATE first_start SET rested = ? WHERE id = 1').run(JSON.stringify(routines));
}

// ---- Her GitHub repositories (#2096), cloned one after the other by firstStartRepos.ts.

export const REPOS_MAX = 50;
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

const keepRepos = (db: DatabaseSync, repos: Repo[]): FirstStart => {
  db.prepare('UPDATE first_start SET repos = ? WHERE id = 1').run(JSON.stringify(repos));
  return firstStartOf(db)!;
};

// The repositories she adds, each to clone; one already cloned or under way is left as it is, a failed one is tried again.
export function askRepos(db: DatabaseSync, names: string[], at: number): FirstStart {
  const state = begin(db, at);
  if (!state.root) throw new Refused('her assistant is not there yet: connect Claude first');
  if (!names.length || names.some((name) => !REPO.test(name))) throw new Refused('repos: owner/name, one at least');
  const repos = new Map(state.repos.map((one) => [one.repo, one]));
  for (const repo of names) if (!['cloning', 'done'].includes(repos.get(repo)?.state ?? '')) repos.set(repo, { repo, state: 'cloning', root: '', error: '' });
  if (repos.size > REPOS_MAX) throw new Refused(`${REPOS_MAX} repositories at most`);
  return keepRepos(db, [...repos.values()]);
}

export function repoEnded(db: DatabaseSync, repo: string, ended: { root: string } | { error: string }): void {
  const state = firstStartOf(db);
  if (!state) return;
  const end: Partial<Repo> = 'root' in ended ? { state: 'done', root: ended.root, error: '' } : { state: 'failed', root: '', error: ended.error };
  keepRepos(db, state.repos.map((one) => (one.repo === repo ? { ...one, ...end } : one)));
}

// ---- Her first task (#2102), chosen and launched by firstTask.ts.

export function keepPicks(db: DatabaseSync, picks: Picks | null): void {
  db.prepare('UPDATE first_start SET picks = ? WHERE id = 1').run(picks ? JSON.stringify(picks) : '');
}

export function keepTask(db: DatabaseSync, task: FirstTask | null): void {
  db.prepare('UPDATE first_start SET task = ? WHERE id = 1').run(task ? JSON.stringify(task) : '');
}

// ---- Her clients (#1896): named by her, a Gmail label proposed for each, kept only once she confirmed them.

export const CLIENTS_MAX = 50;
const CLIENT_NAME_MAX = 80;

const tidied = (text: string) => text.replace(/^[\s•*–-]+/, '').replace(/[\s.]+$/, '').replace(/^(?:et|and)\s+/i, '')
  .replace(/^(?:le|la|les|the)\s+(?=\p{Lu})/u, '').replace(/^l['’](?=\p{Lu})/u, '').trim();

// The clients a sentence of hers names, each once: apart by a comma, a semicolon or a line, and in a list written on one
// line by the « et » before the last. A name with an « et » of its own, alone or on its line, stays whole.
export function clientNames(text: string): string[] {
  const parts = text.split(/[\n;,]+/);
  if (parts.length > 1 && !text.trim().includes('\n')) parts.push(...parts.pop()!.split(/\s+(?:et|and|&)\s+/i));
  const names = new Map<string, string>();
  for (const name of parts.map(tidied)) if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  return [...names.values()];
}

const leafOf = (label: string) => label.split('/').pop() ?? label;

// The existing label proposed for each client, '' when none is named like it: the same name first, then the closest, the
// longest first; a label goes to one client only.
export function proposeLabels(names: string[], labels: string[]): Client[] {
  const free = new Set(labels);
  const byLength = [...labels].sort((a, b) => leafOf(b).length - leafOf(a).length);
  const found = new Map<string, string>();
  const rules = [
    (name: string, label: string) => !!squash(name) && [label, leafOf(label)].some((one) => squash(one) === squash(name)),
    (name: string, label: string) => resembles(name, leafOf(label)) || resembles(leafOf(label), name),
  ];
  for (const rule of rules) {
    for (const name of names) {
      const label = found.has(name) ? undefined : byLength.find((one) => free.has(one) && rule(name, one));
      if (label === undefined) continue;
      found.set(name, label);
      free.delete(label);
    }
  }
  return names.map((name) => ({ name, label: found.get(name) ?? '' }));
}

export function checkClients(given: Client[]): Client[] {
  const clients = given.map(({ name, label }) => ({ name: name.trim(), label: label.trim() }));
  if (clients.length > CLIENTS_MAX) throw new Refused(`${CLIENTS_MAX} clients at most`);
  if (clients.some(({ name }) => !name || name.length > CLIENT_NAME_MAX || /[\u0000-\u001f]/.test(name))) throw new Refused(`a client's name is one line of 1 to ${CLIENT_NAME_MAX} characters`);
  if (new Set(clients.map(({ name }) => name.toLowerCase())).size < clients.length) throw new Refused('each client once');
  return clients;
}

// Her clients as she confirmed them, and their labels as resources of her project (gmail, labelled with the client's name;
// one label of several clients, with them all): what tells the triage whose a mail is (triage.ts itemClient). A label
// this step added before and she no longer names goes; one added another way stays.
export function saveClients(db: DatabaseSync, given: Client[]): FirstStart {
  const clients = checkClients(given);
  const state = firstStartOf(db);
  if (!state?.root) throw new Refused('her assistant is not there yet: connect Claude first');
  const { root } = state;
  const wanted = new Map<string, string>();
  for (const { name, label } of clients) if (label) wanted.set(label, wanted.has(label) ? `${wanted.get(label)}, ${name}`.slice(0, 200) : name);
  for (const [ref, label] of wanted) checkResource({ kind: 'gmail', ref, label });
  const ours = new Set(state.clients.map(({ label }) => label));
  for (const { id, kind, ref, label } of resourcesOf(db, root)) {
    if (kind !== 'gmail') continue;
    if (ours.has(ref) && wanted.get(ref) !== label) removeResource(db, { root, id });
    else wanted.delete(ref);
  }
  for (const [ref, label] of wanted) addResource(db, { root, kind: 'gmail', ref, label });
  db.prepare('UPDATE first_start SET clients = ? WHERE id = 1').run(JSON.stringify(clients));
  return firstStartOf(db)!;
}

// What she follows as the agents of her project read it (metiers.ts show, the metier's block): what has no label is known
// by its messages alone. '' for any other project.
export function clientsBlock(db: DatabaseSync, root: string): string {
  const state = firstStartOf(db);
  if (!state || state.root !== root || !state.clients.length) return '';
  const title = state.usage?.includes('daily') ? '## What the user follows' : "## The user's clients";
  return [title, '', ...state.clients.map(({ name, label }) => `- ${name}: ${label ? `mails under the Gmail label \`${label}\`` : 'no Gmail label, known by its messages'}`)].join('\n');
}

const HANDED: Record<Use, string> = {
  code: 'their code: agents develop, each on its own copy of a repository, and the user reads and merges. Technical words are fine about it; work on the code is a task you propose on its project.',
  projects: 'their clients and projects: mails, meetings, due dates. You prepare, they decide.',
  daily: 'their everyday life: paperwork, school, trips, appointments. You keep the thread and watch the due dates.',
};

// What she hands to omac, as her assistant reads it: its metier speaks of a project manager's week, this says whose. ''
// for any other project, or a first start of before the question.
export function usageBlock(db: DatabaseSync, root: string): string {
  const state = firstStartOf(db);
  if (!state || state.root !== root || !state.usage?.length) return '';
  const { usage } = state;
  const words = [
    ...(usage.includes('code') ? [] : ['Never use words like repository, branch, terminal, command, GitHub or worktree with them.']),
    ...(usage.includes('projects') ? [] : ['Do not speak of clients, nor of a project manager\'s week: they have none here.']),
  ];
  return ['## What the user hands you', '', 'Their answer in the first steps, which goes before what your metier supposes. They may ask you anything else.', '', ...usage.map((use) => `- ${HANDED[use]}`), ...(words.length ? ['', ...words] : [])].join('\n');
}

// ---- Her first triage (#1896, firstTriage.ts): asked, then its mails read once.

export function askTriage(db: DatabaseSync, at: number): FirstStart {
  const state = begin(db, at);
  const refused = stepRefusal(state, 'triage');
  if (refused) throw new Refused(refused);
  db.prepare("UPDATE first_start SET step = 'triage', triage_at = ?, triage_read_at = NULL, triage_error = '' WHERE id = 1").run(at);
  return firstStartOf(db)!;
}

// ASKED_AT: the triage this read was for, so that a read a new try outran says nothing of it.
export function triageRead(db: DatabaseSync, askedAt: number, error: string, at: number): void {
  db.prepare('UPDATE first_start SET triage_read_at = ?, triage_error = ? WHERE id = 1 AND triage_at = ?').run(at, error, askedAt);
}
