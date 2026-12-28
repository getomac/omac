// omac — a task the agent proposes to start (#1597): the kind task of the agents' proposals (agentProposals.ts). The agent
// (the companion, a task's agent, the triage) names the project, an issue there or the title and body of one to create, the
// mode it suggests with its reason in a line, and where the request comes from; the user picks the mode and, for a project
// of several repos, the repo, then Launch creates the issue if need be, in that repo, and starts it as the start tool does
// (the project's worker, the backlog synced first). The agent is told « #N started in plan-code… », or why it failed.
// The project is kept as its root, its label beside it (the card's planet), and its repos (role, main) as the card lists them.

import type { DatabaseSync } from 'node:sqlite';
import { boardValue } from '@omac/base/actions.ts';
import { prim } from '@omac/base/prim.ts';
import { tableRows } from '@omac/base/store.ts';
import { projectOf, projectRepos, repoCheckout } from '@omac/base/projectResources.ts';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { DOMAINS, Refused, db, omac, type Row } from '@omac/base/state.ts';
import { registerProposalKind, type Interrupted, type InterruptedRun, type ProposalKind, type ProposalRun } from '@omac/conversation/agentProposals.ts';
import { registerCardView, type Choice } from '@omac/conversation/companionChannel.ts';
import { knownMachine, leaseOf, machineNames, startWaits } from '@omac/workers/workers.ts';
import { coreAct } from './coreActs.ts';
import { taskLaunching } from './taskPilots.ts';
import { issueCreate } from './verbs.ts';
import { failedStart } from './workerStarts.ts';

export const TASK_MODES = ['code', 'plan-code', 'plan'] as const;
export type TaskMode = (typeof TASK_MODES)[number];

// A verb of the cockpit, checked as the cockpit checks it, then run by its primitive (coreActs.ts) or through `omac dashboard --act board`.
export async function runVerb(name: string, args: (string | number)[]): Promise<string> {
  const value = await boardValue(name, args.map(String));
  const { code, out } = (await coreAct(name, value.split('\t').slice(1), (primitive, given) => prim(primitive, given)))
    ?? (await omac(['dashboard', '--act', 'board', value]));
  if (code !== 0) throw new Error(out || `${name} failed`);
  return out || 'done';
}

export type TaskHands = {
  db: () => DatabaseSync;
  create: (data: { root: string; repo: string; title: string; body: string }) => Promise<{ ok: boolean; number?: string; output?: string }>;
  start: (checkout: string, number: string, mode: TaskMode, machine?: string) => Promise<string>;
  // The open issue of CHECKOUT titled TITLE above number ABOVE, read again from GitHub; '' without one, an error unread.
  created: (checkout: string, title: string, above: number) => Promise<string>;
  // What omac shows of a start of the issue asked since AT.
  started: (checkout: string, number: string, at: number) => Promise<StartSeen>;
  // What a start asked left to its worker (#2119): the machine it still waits for, or why it failed meanwhile. Null for neither.
  left: (checkout: string, number: string) => { waits: string } | { failed: string } | null;
};
export type StartSeen = { seen: 'task' | 'nothing' } | { seen: 'failed'; why: string };

const inBacklog = async (checkout: string, number: string) => ((await DOMAINS.backlog?.read()) as Row[] | undefined ?? [])
  .some((row) => row.root === checkout && String(row.number) === number);

// The start tool's start (mcpTools.ts): the issue on the backlog first (a sync when it is not yet), then the verb start, the
// project's worker and its room decided there, unless the user chose the MACHINE (#1746).
export async function startIssue(checkout: string, number: string, mode: TaskMode, machine = ''): Promise<string> {
  if (!(await inBacklog(checkout, number))) await prim('backlog-sync', [checkout], {}, 120);
  return runVerb('start', [checkout, number, '-', '-', '-', mode, '-', 'off', '-', '-', '-', '-', '-', machine || '-']);
}

async function issueTitled(checkout: string, title: string, above: number): Promise<string> {
  const synced = await prim('backlog-sync', [checkout], {}, 120);
  if (synced.outcome !== 'done') throw new Error(synced.error || `the issues of ${checkout} could not be read`);
  const issues = ((await DOMAINS.backlog?.read()) as Row[] | undefined ?? []).filter((row) => row.root === checkout && row.title === title.trim() && Number(row.number) > above);
  return issues.length ? String(Math.min(...issues.map((row) => Number(row.number)))) : '';
}

// The task itself, else the start the Core journaled (a task since cleaned up, a start that failed). A start the stop cut
// (« interrupted ») tells nothing: what it had launched may still bring the task.
export async function startSeen(checkout: string, number: string, at: number): Promise<StartSeen> {
  if (tableRows(db(), 'tasks').some((task) => task.root === checkout && String(task.issue) === number)) return { seen: 'task' };
  const action = db().prepare("SELECT id, code FROM actions WHERE verb = 'start' AND key = ? AND started >= ? ORDER BY started DESC LIMIT 1").get(`${checkout}#${number}`, at) as { id: string; code: number | null } | undefined;
  if (action?.code === 0) return { seen: 'task' };
  const why = action?.code ? String((await import('@omac/base/jobs.ts')).JOBS.jobs.find((job) => job.id === action.id)?.reason ?? '') : '';
  return why && !why.startsWith('interrupted') ? { seen: 'failed', why } : { seen: 'nothing' };
}

const startLeft: TaskHands['left'] = (checkout, number) => {
  const task = `${checkout}#${number}`;
  if (startWaits(db(), task)) return { waits: leaseOf(db(), task)?.worker ?? '' };
  const failed = failedStart(db(), task);
  return failed && { failed: failed.reason };
};

const HANDS: TaskHands = { db, create: issueCreate, start: startIssue, created: issueTitled, started: startSeen, left: startLeft };

// The project named by its label or its root (a checkout of it names its project); refused when omac knows none.
export function projectNamed(database: DatabaseSync, given: string): { root: string; label: string } {
  const name = given.trim().replace(/\/+$/, '');
  const declared = declaredProjects(database);
  const found = declared.find((one) => one.label === name || one.root === name)
    ?? declared.find((one) => one.root === projectOf(database, name))
    ?? declared.find((one) => one.label.toLowerCase() === name.toLowerCase());
  if (!found) throw new Refused(`project: one of ${declared.map((one) => one.label).join(', ') || '(none declared)'}, not ${given}`);
  return { root: found.root, label: found.label };
}

const issueNumber = (given: string) => {
  const number = given.trim().replace(/^#/, '');
  if (!/^[0-9]+$/.test(number)) throw new Refused(`issue: the number of an existing issue, not ${given}`);
  return number;
};

// The fields as the card and the run read them: the project's root and label, its repos (JSON of role, main and checkout), the
// repo by its role when it has several (the main one when none is named), the issue's number, the mode among TASK_MODES.
export function checkTask(database: DatabaseSync, fields: Record<string, string>): Record<string, string> {
  const { root, label } = projectNamed(database, fields.project ?? '');
  const repos = projectRepos(database, root);
  if (!repos.length) throw new Refused(`project: ${label} has no repo, a task needs one`);
  const several = repos.length > 1;
  const role = (fields.repo ?? '').trim();
  if (role && repos.length && !repos.some((repo) => repo.role === role)) throw new Refused(`repo: one of ${repos.map((repo) => repo.role).join(', ')}, not ${role}`);
  const mode = (fields.mode ?? '').trim();
  if (!(TASK_MODES as readonly string[]).includes(mode)) throw new Refused(`mode: one of ${TASK_MODES.join(', ')}, not ${mode || '(none)'}`);
  const issue = fields.issue?.trim() ? issueNumber(fields.issue) : '';
  const title = (fields.title ?? '').trim();
  const machine = knownMachine(fields.machine ?? '', machineNames(database));
  if (!issue && !title) throw new Refused('task needs issue (an existing one) or title and body (one to create)');
  const checked: Record<string, string> = { ...fields, project: root, label, mode, title, machine, repo: several ? role || (repos.find((repo) => repo.main) ?? repos[0]).role : '', repos: repos.length ? JSON.stringify(repos.map((repo) => ({ role: repo.role, main: repo.main, checkout: repo.checkout }))) : '' };
  if (issue) checked.issue = issue;
  else delete checked.issue;
  return Object.fromEntries(Object.entries(checked).filter(([, value]) => value !== ''));
}

// The highest number omac knows on GitHub at CHECKOUT: an issue created after it has a higher one.
const highestNumber = (database: DatabaseSync, checkout: string) => Number((database.prepare('SELECT max(number) AS n FROM (SELECT number FROM issues WHERE root = ? UNION ALL SELECT number FROM prs WHERE root = ?)').get(checkout, checkout) as { n: number | null }).n ?? 0);
const launchedIn = (fields: Record<string, string>) => `in ${fields.mode}${fields.repo ? ` in ${fields.repo}` : ''} (${fields.label ?? fields.project})${fields.issue ? '' : ', issue created'}`;
export const taskStarted = (fields: Record<string, string>, number: string) => `#${number} started ${launchedIn(fields)}`;
export const taskNotStarted = (fields: Record<string, string>, number: string, why: string) => `#${number}${fields.issue ? '' : ' created but'} not started${fields.repo ? ` in ${fields.repo}` : ''}: ${why}`;
// Its worker has not made the start yet (#2119): the card keeps the task it waits for, startSettle.ts says what came of it.
const taskWaits = (fields: Record<string, string>, number: string, machine: string) => `#${number} waits for ${machine} to start ${launchedIn(fields)}`;

// Launch: the issue created in the chosen repo when it is a new one, then started in the chosen mode there. TRAIL keeps what
// was done and asked (#1988): highest, the last number before the creation; issue, the one created; asked, when its start was. The task is the card's thread's
// from before its start (#2073); of a card whose thread is not known, its conversation says it (launchesRead).
export async function runTask(fields: Record<string, string>, hands: TaskHands = HANDS, trail: Partial<ProposalRun> = {}): Promise<{ ok: boolean; result: string }> {
  const checkout = repoCheckout(hands.db(), fields.project, fields.repo ?? '');
  const where = fields.repo ? ` in ${fields.repo}` : '';
  let number = fields.issue || String(trail.progress?.issue ?? '');
  if (!number) {
    trail.note?.({ highest: highestNumber(hands.db(), checkout) });
    const created = await hands.create({ root: fields.project, repo: fields.repo ?? '', title: fields.title, body: fields.body ?? '' });
    if (!created.ok || !created.number) return { ok: false, result: `the issue was not created${where}: ${created.output || 'GitHub said nothing'}` };
    number = created.number;
    trail.note?.({ issue: number });
  }
  trail.note?.({ asked: Date.now() / 1000 });
  if (typeof trail.thread === 'string') taskLaunching(hands.db(), { root: trail.root ?? '', checkout, number, thread: trail.thread }, Date.now() / 1000);
  const mode = fields.mode as TaskMode;
  try {
    const out = await hands.start(checkout, number, mode, fields.machine ?? '');
    const said = launchSaid(fields, checkout, number, hands, trail);
    return said.ok ? { ok: true, result: `${said.result}: ${out}` } : said;
  } catch (error) {
    return { ok: false, result: taskNotStarted(fields, number, (error as Error).message) };
  }
}

// What a start asked says: started, or waiting for its worker, the card then keeping what it waits for (#2119).
function launchSaid(fields: Record<string, string>, checkout: string, number: string, hands: TaskHands, trail: Partial<ProposalRun>): { ok: boolean; result: string } {
  const left = hands.left(checkout, number);
  if (!left) return { ok: true, result: taskStarted(fields, number) };
  if ('failed' in left) return { ok: false, result: taskNotStarted(fields, number, left.failed) };
  trail.note?.({ waits: `${checkout}#${number}` });
  return { ok: true, result: taskWaits(fields, number, left.waits) };
}

// Cut by a stop of omac (#1988). What it had launched goes on without the server: an issue missing CREATING_SECONDS after the
// run began was never created, and a start asked STARTING_SECONDS ago without a trace is one nobody can tell of.
const CREATING_SECONDS = 150;
const STARTING_SECONDS = 600;
export async function interruptedTask(fields: Record<string, string>, run: InterruptedRun, hands: TaskHands = HANDS): Promise<Interrupted> {
  const checkout = repoCheckout(hands.db(), fields.project, fields.repo ?? '');
  const { began, before, issue, highest, asked } = run.progress;
  let number = fields.issue || String(issue ?? '');
  if (!number) {
    try {
      number = await hands.created(checkout, fields.title, Number(highest ?? 0));
    } catch (error) {
      if (run.at - run.answered < STARTING_SECONDS) return { how: 'wait' };
      return { how: 'unknown', result: `GitHub could not say whether the issue « ${fields.title} » was created: ${(error as Error).message}` };
    }
    if (!number && before) return { how: 'unknown', result: `no open issue is titled « ${fields.title} »: look on GitHub before you launch it again` };
    if (!number) return run.at - (began ?? run.answered) < CREATING_SECONDS ? { how: 'wait' } : { how: 'again' };
    run.note({ issue: number });
  }
  const start = await hands.started(checkout, number, run.answered);
  if (start.seen === 'task') {
    const { ok, result } = launchSaid(fields, checkout, number, hands, run);
    return { how: ok ? 'done' : 'failed', result };
  }
  if (start.seen === 'failed') return { how: 'failed', result: taskNotStarted(fields, number, start.why) };
  if (!before && asked === undefined) return { how: 'again' };
  if (run.at - Number(asked ?? run.answered) < STARTING_SECONDS) return { how: 'wait' };
  return { how: 'unknown', result: `the start of #${number} left no trace: look whether its task is there before you launch it again` };
}

export function taskKind(hands: TaskHands = HANDS): ProposalKind {
  return {
    title: 'omac task',
    key: 'proposal.kind.task',
    fields: {
      project: { label: 'project', key: 'proposal.field.task.project', required: true },
      label: { label: 'project name', key: 'proposal.field.task.label' },
      repo: { label: 'repo', key: 'proposal.field.task.repo', editable: true },
      repos: { label: 'repos', key: 'proposal.field.task.repos' },
      issue: { label: 'issue', key: 'proposal.field.task.issue' },
      title: { label: 'title', key: 'proposal.field.task.title', editable: true },
      body: { label: 'description', key: 'proposal.field.task.body', editable: true, multiline: true },
      mode: { label: 'mode', key: 'proposal.field.task.mode', editable: true, required: true },
      mode_why: { label: 'why this mode', key: 'proposal.field.task.mode_why' },
      machine: { label: 'machine', key: 'proposal.field.task.machine', editable: true },
      source: { label: 'source', key: 'proposal.field.task.source' },
    },
    check: (fields) => checkTask(hands.db(), fields),
    run: (fields, trail) => runTask(fields, hands, trail),
    // Its start failed: tried again from the card, on the issue already created (its number is in the run's trail).
    retry: true,
    interrupted: (fields, run) => interruptedTask(fields, run, hands),
  };
}

registerProposalKind('task', taskKind());

const reposOf = (fields: Record<string, string>): { role: string; main?: boolean }[] => {
  try {
    const repos = JSON.parse(fields.repos || '[]');
    return Array.isArray(repos) ? repos : [];
  } catch {
    return [];
  }
};

// The card in a messaging channel (#1601, companionChannel.ts): the project by its name, the mode and, for a project of several repos, the repo picked in a list.
registerCardView('task', {
  emoji: '🛠️',
  hidden: (fields) => ['project', 'repos', ...(reposOf(fields).length > 1 ? [] : ['repo']), ...(fields.issue ? ['title', 'body'] : []), ...(fields.machine ? [] : ['machine'])],
  choices: (fields, say) => {
    const repos = reposOf(fields);
    const choices: Record<string, Choice[]> = { mode: TASK_MODES.map((mode) => ({ value: mode, label: say(`proposal.task.mode.${mode.replace('-', '_')}`, mode) })) };
    if (repos.length > 1) choices.repo = repos.map((repo) => ({ value: repo.role, label: repo.main ? `${repo.role} ★` : repo.role }));
    return choices;
  },
});
