import { PROJECT_ICONS, isProjectIcon, type ProjectIconName } from '@omac/base/projectIcons.ts';
import { t, tn } from './i18n.ts';
import type { IconName } from './icons.tsx';
import type { Job, Row, Task } from './types.ts';
import type { Move } from './ui.ts';

const PROJECT_COLORS = 15;
// The colour of a stage's dot and status pill: amber when it waits on you, blue while it runs, green when it is good to go.
export const STAGE_PILLS: Record<string, string> = {
  toi: 'warn', working: 'accent', ship: 'good', shipping: 'accent', ci: 'accent', review: 'dim', merge: 'good',
  merging: 'accent', cleanup: 'dim', cleaning: 'accent', discarding: 'accent', main: 'dim', idle: 'dim', parked: 'dim',
};
export const TONES: Record<string, string> = {
  accent: 'rgba(var(--accent-rgb), .9)', ink: 'rgba(var(--ink-rgb), .45)', good: 'rgba(var(--good-rgb), .45)',
  warn: 'rgba(var(--warn-rgb), .45)', secondary: 'rgba(var(--secondary-rgb), .45)', dim: 'rgba(var(--dim-rgb), .45)',
};
const RESTING = ['cleanup', 'main', 'idle', 'parked'];

export const stageName = (stage: string) =>
  ({
    toi: t('stage.toi'), working: t('stage.working'), ship: t('stage.ship'), shipping: t('stage.shipping'), ci: t('stage.ci'),
    review: t('stage.review'), merge: t('stage.merge'), merging: t('stage.merging'), cleanup: t('stage.cleanup'),
    cleaning: t('stage.cleaning'), discarding: t('stage.discarding'), main: t('stage.main'), idle: t('stage.idle'), parked: t('stage.parked'),
  })[stage] ?? stage;

// Each project's slot, given once by the Core (packages/base/core/projectColors.ts); a name it has not coloured yet hashes to one.
let projectSlots: Record<string, number> = {};
export function setProjectSlots(slots: Record<string, number>) {
  projectSlots = slots ?? {};
}

// A project's shown name ("Agence", "OMA suite") to the names its slot may be kept under: its root's folder ("agence").
let projectFolders: Record<string, string[]> = {};
export function setProjectFolders(rows: { root?: string; project?: string }[]) {
  const folders: Record<string, string[]> = {};
  for (const { root, project } of rows) {
    const folder = root?.split('/').pop();
    if (project && folder && folder !== project && !(folders[project] ??= []).includes(folder)) folders[project].push(folder);
  }
  projectFolders = folders;
}

const nameHash = (name: string) => {
  let hash = 5381;
  for (const ch of name) hash = (Math.imul(hash, 33) + ch.codePointAt(0)!) >>> 0;
  return hash;
};

export function projectColor(name: string) {
  const slot = projectSlots[name] ?? (projectFolders[name] ?? []).map((folder) => projectSlots[folder]).find((one) => one !== undefined);
  if (slot !== undefined) return `var(--project-${slot % PROJECT_COLORS})`;
  return `var(--project-${nameHash(name) % PROJECT_COLORS})`;
}

// Each project's icon, given and kept by the Core beside its colour (#2011); a name it has none for takes one of the set.
let projectIcons: Record<string, string> = {};
export function setProjectIcons(icons: Record<string, string>) {
  projectIcons = icons ?? {};
}

export function projectIcon(name: string): ProjectIconName {
  const icon = projectIcons[name] ?? (projectFolders[name] ?? []).map((folder) => projectIcons[folder]).find((one) => one !== undefined);
  return isProjectIcon(icon) ? icon : PROJECT_ICONS[nameHash(name) % PROJECT_ICONS.length];
}

export function duration(since: string | undefined) {
  if (!since) return '';
  const seconds = Math.max(0, Math.floor(Date.now() / 1000 - Number(since)));
  if (seconds < 60) return t('time.seconds', { n: seconds });
  if (seconds < 3600) return t('time.minutes', { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return t('time.hours', { n: Math.floor(seconds / 3600) });
  return t('time.days', { n: Math.floor(seconds / 86400) });
}

// How long a task has run: minutes, then hours and minutes (« 1 h 12 »), then days.
export function runningFor(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  if (minutes < 60) return t('home.task.minutes', { m: String(minutes) });
  if (minutes < 48 * 60) return t('home.task.hours', { h: String(Math.floor(minutes / 60)), m: String(minutes % 60).padStart(2, '0') });
  return t('home.task.days', { d: String(Math.floor(minutes / 1440)) });
}

export const agentStatus = (status: string | undefined) =>
  status
    ? ({
        working: t('status.working'), done: t('status.done'), blocked: t('status.blocked'),
        idle: t('status.idle'),
        needs_review: t('status.needs_review'),
      } as Record<string, string>)[status] ?? status
    : '';

export const taskKeys = (task: Task) =>
  [task.path, task.pr ? `${task.root}#${task.pr}` : null, task.issue ? `${task.root}#${task.issue}` : null].filter(Boolean) as string[];

export const runningJob = (jobs: Job[], keys: string[]) =>
  jobs.find((job) => job.kind !== 'ci' && job.state === 'running' && keys.includes(job.key)) ?? null;

// A task omac still works on (a job runs on it: the delivery, a ship…), for what needs you (taskState).
export const busyWith = (jobs: Job[]) => (task: Task) => !!runningJob(jobs, taskKeys(task));

export function shownStage(task: Task, moves: Record<string, Move>) {
  const move = moves[task.path];
  if (move && (!move.look || task.stage === move.from)) return move.to;
  return task.stage === 'review' && task.ci === 'pending' ? 'ci' : task.stage;
}

const LOOK_MS = 30 * 1000;

// Looking at an orchestrator that waits on you takes it out of Needs you at once, for the stage the state
// gives it once seen (tasks.tsv seen_stage: main; empty while a question waits). The state forgets it by
// catching up, or after LOOK_MS when it still says toi. Any other card leaves by lookedView (optimistic.ts).
export function lookMove(task: Task, now = Date.now()): Move | null {
  const to = task.seen_stage;
  if (task.stage !== 'toi' || !to || to === '-' || to === 'toi') return null;
  return { to, from: 'toi', at: now, done: true, look: true };
}

// A card once looked at, as the state will write it: nobody is expected to act on it any more, its look (the Core's
// waits_on_you…) included until the next pass says it.
export const lookedView = (task: Task): Task => ({
  ...task, attention: '-', attention_actor: '-', attention_ack: '-', waits_on_you: '', wait_kind: '',
  lane: task.lane === 'waiting' ? 'running' : task.lane, bot: task.bot === 'waiting' ? 'available' : task.bot,
});

export const lookKept = (move: Move, task: Task | undefined, now: number) => !!task && task.stage === move.from && now - move.at < LOOK_MS;

// A move is under way until the state confirms it, its job done or not (#1622): until then the card offers nothing of its old state.
export const isMoving = (task: Task, moves: Record<string, Move>) => {
  const move = moves[task.path];
  return !!move && !move.look;
};

export type Filter = { projects: string[]; excluded: string[]; query: string };

export const fuzzy = (query: string, text: string) => {
  const wanted = query.toLowerCase();
  const haystack = text.toLowerCase();
  let found = 0;
  for (let at = 0; at < haystack.length && found < wanted.length; at++) if (haystack[at] === wanted[found]) found++;
  return found === wanted.length;
};

export const searchWords = (query: string) =>
  query.split(' ').filter((word) => word && !word.startsWith('@')).join(' ');

export type Searchable = { project: string; number?: string; title?: string; status?: string; chips?: ChipSpec[]; search?: string; always?: boolean };

export function kept(spec: Searchable, filter: Filter) {
  if (spec.always) return true;
  if (filter.projects.length && !filter.projects.includes(spec.project)) return false;
  if (filter.excluded.includes(spec.project)) return false;
  const words = searchWords(filter.query);
  if (!words) return true;
  const text = [spec.project, spec.number ? `#${spec.number}` : '', spec.title, spec.status, spec.search ?? '', (spec.chips ?? []).map((chip) => chip.text).join(' ')].join(' ');
  return fuzzy(words, text);
}


export const activeTasks = (tasks: Task[]) => tasks.filter((task) => !RESTING.includes(task.stage));

// A branch never pushed (upstream empty, or `-` as the state writes it) has all its own commits to push.
export const unpushedCommits = (task: Task) => {
  if (!pendingPush(task)) return 0;
  return task.upstream === '' || task.upstream === '-' ? Number(task.ahead) || 0 : Number(task.upstream) || 0;
};

export const openableHere = (url: string | undefined, here: boolean) =>
  !!url && (here || !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url));

export type ChipSpec = { text: string; tone?: string; title?: string; url?: string; icon?: IconName };

function commitsChip(task: Task): ChipSpec {
  const ahead = Number(task.ahead) || 0;
  if (!ahead) return { text: t('card.no_commit'), tone: 'dim' };
  const label = tn('card.commits', ahead);
  if (task.upstream === undefined) return { text: label };
  const missing = task.upstream === '' || task.upstream === '-' ? ahead : Math.min(ahead, Number(task.upstream) || 0);
  if (!missing) return { text: label, tone: 'good' };
  return {
    text: missing === ahead ? t('card.not_pushed', { commits: label }) : t('card.some_not_pushed', { commits: label, missing }),
    tone: 'warn',
  };
}

export function prChips(row: Row): ChipSpec[] {
  const chips: ChipSpec[] = [];
  if (row.pr) chips.push({ text: `PR #${row.pr}` });
  if (row.draft === 'true') chips.push({ text: t('pr.draft'), tone: 'dim' });
  const [done, total] = (row.checks || '').split('/');
  const running = /^\d+\/\d+$/.test(row.checks || '') && done !== total ? ` ${row.checks}` : '';
  if (row.ci === 'fail') chips.push({ text: `CI${running}`, icon: 'close', tone: 'bad' });
  else if (row.ci === 'pending') chips.push({ text: running ? `CI${running}` : 'CI …', tone: 'warn' });
  else if (row.ci === 'pass') chips.push({ text: 'CI', icon: 'done', tone: 'good' });
  else if (row.ci === 'unknown') chips.push({ text: 'CI ?', tone: 'warn' });
  if (row.review === 'approved') chips.push({ text: t('pr.approved'), tone: 'good' });
  if (row.review === 'changes_requested') chips.push({ text: t('pr.changes'), tone: 'bad' });
  if (row.mergeable === 'conflicting') chips.push({ text: t('pr.conflicts'), tone: 'bad' });
  return chips;
}

// The agent as the card says it: on its account when the subscription pool gave it one (`claude-perso`).
const accountName = (task: Task) => (task.account && task.account !== '-' && task.account.startsWith(task.agent) ? task.account : task.agent);

export type TaskSpec = {
  task: Task;
  title: string;
  agent: string;
  chips: ChipSpec[];
  note: string;
};

// How long a task has been asleep (packages/code/core/asleep.ts, #924): its `held` is asleep:SINCE, in epoch seconds.
export function asleepAge(since: string, now = Date.now() / 1000): string {
  const hours = Math.max(1, Math.floor((now - Number(since)) / 3600));
  return hours >= 48 ? `${Math.floor(hours / 24)} d` : `${hours} h`;
}

// Since when a companion sleeps for being idle (orchestrator_idle_sleep, #1689), as the Core says it (asleep_since,
// packages/code/core/taskLook.ts); '' for one paused by hand, awake, or a task.
export const companionAsleepSince = (task: Task) => (task.companion === '1' && task.asleep_since) || '';

export function taskSpec(task: Task, here: boolean): TaskSpec {
  const chips: ChipSpec[] = [];
  const free = task.mode === 'free';
  const freeChip = free ? freeProposals(task).chip : null;
  if (free) chips.push({ text: t('free.chip'), tone: 'accent', title: t('free.chip_title') });
  if (task.orchestrator === '1') chips.push({ text: t('card.orchestrator'), tone: 'accent' });
  else if (task.main === '1') chips.push({ text: t('card.main_checkout'), tone: 'dim' });
  const asleep = companionAsleepSince(task);
  if (task.paused === '1' && !asleep) chips.push({ text: t('card.paused'), tone: 'warn' });
  if (task.starting === '1') chips.push({ text: t('card.agent_starting'), tone: 'dim' });
  else if (task.asleep_since) chips.push({ text: t('card.asleep', { age: asleepAge(task.asleep_since) }), tone: 'dim' });
  else if (task.held === 'waking') chips.push({ text: t('card.environment_waking'), tone: 'dim' });
  else if (task.held?.startsWith('start-stalled')) chips.push({ text: t('card.start_stalled', { reason: task.held.slice(14) }), tone: 'warn' });
  else if (task.held === 'agent-gone') chips.push({ text: t('card.agent_gone'), tone: 'warn' });
  else if (task.held === 'stack:memory') chips.push({ text: t('card.waits_memory'), tone: 'warn' });
  else if (task.held === 'stack:max') chips.push({ text: t('card.waits_max_stacks'), tone: 'warn' });
  else if (task.held === 'stack:memory') chips.push({ text: t('card.waits_memory'), tone: 'warn' });
  else if (task.held === 'stack:max') chips.push({ text: t('card.waits_max_stacks'), tone: 'warn' });
  else if (task.held?.startsWith('stack')) chips.push({ text: t('card.waits_stack', { reason: task.held.slice(6) }), tone: 'warn' });
  chips.push(commitsChip(task));
  if (freeChip === 'no-branch') chips.push({ text: t('free.no_branch'), tone: 'warn', title: t('free.no_branch_title') });
  if (task.base) chips.push({ text: task.base, icon: 'send' });
  if (Number(task.added) || Number(task.removed)) chips.push({ text: `+${task.added} −${task.removed}` });
  if (freeChip === 'dirty') chips.push({ text: t('free.uncommitted'), tone: 'warn', title: t('free.uncommitted_title') });
  else if (task.dirty === '1') chips.push({ text: t('card.modified'), tone: 'warn' });
  if (task.port) {
    const url = openableHere(task.front, here) ? task.front : '';
    chips.push(url ? { text: `:${task.port}`, icon: 'external', tone: 'dim link', url, title: t('card.open_url', { url }) } : { text: `:${task.port}`, tone: 'dim' });
  }
  if (task.dev === 'down') chips.push({ text: t('card.front_stopped'), tone: 'bad' });
  if (task.agent_status === 'blocked') chips.unshift({ text: t('card.awaits_choice'), tone: 'accent' });
  if (task.signin === '1') chips.unshift({ text: t('card.signin_expired'), tone: 'bad' });
  if (task.stage === 'toi') {
    if (task.source === 'report') chips.push({ text: t('card.from_report'), tone: 'dim' });
    else if (task.source === 'screen') chips.push({ text: t('card.read_on_screen'), tone: 'dim' });
  }
  const note = task.asks
    ? `“${task.asks}”`
    : asleep ? t('card.asleep_note')
    : task.paused === '1' ? t('card.paused_note')
    : task.fresh === '1' ? t('card.fresh_note')
    : '';
  return {
    task,
    title: task.title || task.branch,
    agent: task.agent ? (task.mode && task.mode !== '-' && !free ? `${accountName(task)} · ${task.mode}` : accountName(task)) : '',
    chips: chips.concat(prChips(task)),
    note,
  };
}

// Who asks, for the question's card: "Claude asks you", or "Asks you" without an agent.
export const asksLabel = (task: Task) =>
  task.agent ? t('report.agent_asks', { agent: task.agent.charAt(0).toUpperCase() + task.agent.slice(1) }) : t('report.asks_you');

export type CardStatus = { text: string; tone: string; live: boolean };

// The CI of a task's PR as the card says it: failed (and, while checks are still active, failed with its checks
// done/total: the verdict and the progress are two facts, F15), running with its checks done/total (tasks.tsv
// `checks`), passed; null without a PR or a verdict. The loop's row shows the same (Loop.tsx).
// The repository's page on GitHub, from github.tsv's line for the project (owner/name); '' without a GitHub remote.
export function repoUrl(github: Row[], root: string): string {
  const repo = github.find((row) => row.root === root)?.repo ?? '';
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}` : '';
}

export function ciStatus(task: Task): CardStatus | null {
  if (!task.pr) return null;
  if (task.ci === 'fail') {
    const [done, total] = /^\d+\/\d+$/.test(task.checks || '') ? task.checks.split('/').map(Number) : [0, 0];
    return done < total ? { text: t('card.ci_failed_partial', { checks: task.checks }), tone: 'bad', live: true } : { text: t('card.ci_failed'), tone: 'bad', live: false };
  }
  if (task.ci === 'pending') return { text: /^\d+\/\d+$/.test(task.checks || '') ? `CI ${task.checks}` : t('card.ci_running'), tone: 'accent', live: true };
  if (task.ci === 'pass') return { text: t('card.ci_passed'), tone: 'good', live: false };
  return null;
}

// The task a loop row shows its CI for: the state's own object, so a selector keeps it from one read to the next (#913).
export const loopRowTask = (tasks: Task[], row: Row): Task | null =>
  row.path && row.step !== 'done' && row.step !== 'queued' ? (tasks.find((task) => task.path === row.path) ?? null) : null;

export const queueFor = (queue: Row[], root: string) => queue.find((row) => row.root === root) ?? queue.find((row) => !row.root) ?? null;

export const atLimit = (queue: Row[]) => {
  const row = queueFor(queue, '');
  return !!row && Number(row.limit) > 0 && Number(row.running) >= Number(row.limit);
};

export function agentsChip(queue: Row[]): ChipSpec | null {
  const row = queueFor(queue, '');
  if (!row || !(Number(row.limit) > 0)) return null;
  return { text: tn('queue.agents', Number(row.limit), { running: row.running }), tone: atLimit(queue) ? 'warn' : 'dim' };
}

export const issueColumn = (issue: Row) => (issue.started === '1' ? 'progress' : issue.next ? 'next' : issue.mine === '1' ? 'mine' : 'rest');

export const resetsIn = (at: string) => {
  const ms = Date.parse(at) - Date.now();
  if (!(ms > 0)) return '';
  const minutes = Math.ceil(ms / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return t('usage.resets_in', {
    time: days ? t('time.days_hours', { d: days, h: hours }) : hours ? t('time.hours_minutes', { h: hours, m: rest }) : t('time.minutes', { n: rest }),
  });
};

const knownField = (value: string | undefined) => (value && value !== '-' ? value : '');

// Commits not on the branch's copy on GitHub: a branch never pushed (upstream empty, or `-`) has all its own.
export function pendingPush(task: Task): boolean {
  const upstream = task.upstream;
  if (upstream === undefined) return false;
  if (upstream === '' || upstream === '-') return (Number(task.ahead) || 0) > 0;
  return (Number(upstream) || 0) > 0;
}

export type FreeProposals = { primary: 'ship' | 'push' | null; secondary: 'push'[]; chip: 'no-branch' | 'dirty' | null };

// What the card of a free session (mode=free, #1236) proposes, as a rule of its git state: open the PR (ship pushes then
// opens it) on a clean branch with commits and no PR, else push what GitHub lacks. A detached worktree has no branch to
// push; a dirty tree waits for its commit before ship, which refuses it.
export function freeProposals(task: Task): FreeProposals {
  const ahead = Number(task.ahead) || 0;
  const dirty = task.dirty === '1';
  const hasPr = !!knownField(task.pr);
  const unpushed = pendingPush(task);
  if (!knownField(task.branch)) return { primary: null, secondary: [], chip: ahead > 0 ? 'no-branch' : null };
  if (!hasPr && ahead > 0 && !dirty) return { primary: 'ship', secondary: unpushed ? ['push'] : [], chip: null };
  if (hasPr && unpushed) return { primary: 'push', secondary: [], chip: null };
  if (!hasPr && unpushed && dirty) return { primary: 'push', secondary: [], chip: 'dirty' };
  return { primary: null, secondary: [], chip: null };
}
