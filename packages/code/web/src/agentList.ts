// omac — what the Agents view reads (#1455), pure: every agent as a messaging app lists its conversations. First what
// waits on you (a question, a plan), the oldest wait first; then every other one, of every project, what runs first,
// then the most recent: companions, tasks, free sessions and routines, each row carrying its project; last the idle ones, as
// the Core says them (idle, packages/code/core/taskLook.ts). The view (Agents.tsx) words each row; this file only picks and orders.
import type { BotState } from '@omac/cockpit/web/BotAvatar.tsx';
import { type Routine, scheduleOf, spokenSchedule } from '@omac/cockpit/web/routines.ts';
import { language } from '@omac/cockpit/web/i18n.ts';
import { present, type Message, type Row, type Task } from '@omac/cockpit/web/types.ts';

export type AgentKind = 'companion' | 'task' | 'free' | 'routine';

// How the cockpit sees a task's agent (taskState over the Core's look): its face, whether it waits on you and on what, its state in a few words.
export type AgentLook = { bot: BotState; waits: boolean; kind: string; status: string };

// line: the agent's question when it asks one (asks), else the last thing it says it does; role: a routine's schedule;
// wait: what it waits on you for (taskState's kind: question, plan, merge…), '' when it does not.
export type AgentRow = {
  key: string; kind: AgentKind; root: string; project: string; title: string; role: string;
  state: BotState; waits: boolean; asks: boolean; at: number; line: string; path: string; wait: string;
  task?: Task; routine?: Routine;
};
export type AgentList = { mine: AgentRow[]; recent: AgentRow[]; idle: AgentRow[] };

// said: what each project's companion said last (lastSaid of its transcript), by its path: its line unless it asks.
// owners: the folder of the project of each repo whose root is elsewhere (#1526), by the repo's root.
export type AgentInput = {
  tasks: Task[]; routines: Routine[]; projects: { root: string; project: string }[]; owners?: Record<string, string>;
  look: (task: Task) => AgentLook; said?: Record<string, string>; now?: number;
};

// A routine is not a task: it is at rest once paused or a day after its last run.
const ROUTINE_REST_SECONDS = 24 * 3600;

// At rest: a task as the Core says it (idle), unless its live status shows it at work; a routine by its runs.
function isIdle(row: AgentRow, now: number): boolean {
  if (row.state === 'paused') return true;
  if (row.state === 'working') return false;
  if (row.task) return row.task.idle === '1';
  return now - row.at > ROUTINE_REST_SECONDS;
}

const firstLine = (text: string) => text.split('\n').find((line) => line.trim())?.trim() ?? '';
// A report's line as plain words: its Markdown marks (bold, code, a heading's hashes) dropped.
const plainLine = (text: string) => firstLine(text).replace(/^#+\s*/, '').replace(/\*\*|__|`/g, '');
const isCompanion = (task: Task) => task.companion === '1';
const lastPart = (path: string) => path.replace(/\/+$/, '').split('/').pop() ?? path;

// What an agent said last: the first line of its last message, as plain words; '' before it says anything.
export function lastSaid(messages: Message[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === 'agent' && !message.shell && message.text?.trim()) return plainLine(message.text);
  }
  return '';
}

function taskRow(task: Task, look: AgentLook, kind: AgentKind, role = '', said = ''): AgentRow {
  const asks = present(task.asks);
  const title = present(task.title) ? task.title : lastPart(task.path);
  return {
    key: task.path, kind, root: task.root, project: task.project, title, role, task,
    state: look.bot, waits: look.waits, asks: asks && look.waits, at: Number(task.since) || 0,
    line: asks ? task.asks : said || look.status, path: task.path, wait: look.waits ? look.kind || 'toi' : '',
  };
}

function routineRow(routine: Routine, project: string): AgentRow {
  const last = routine.runs[0];
  const state: BotState = last?.status === 'running' ? 'working' : !routine.active ? 'paused' : 'available';
  return {
    key: `routine-${routine.id}`, kind: 'routine', root: routine.root, project, title: routine.name, role: spokenSchedule(routine.cron, language()), routine,
    state, waits: false, asks: false, at: last ? last.endedAt ?? last.startedAt : 0, line: last?.reason ?? '', path: '', wait: '',
  };
}

// What runs first, then the most recent.
const runningThenRecent = (a: AgentRow, b: AgentRow) => Number(b.state === 'working') - Number(a.state === 'working') || b.at - a.at || a.key.localeCompare(b.key);

export function agentList({ tasks, routines, projects, owners = {}, look, said = {}, now = Date.now() / 1000 }: AgentInput): AgentList {
  const names = new Map(projects.map((one) => [one.root, one.project]));
  for (const task of tasks) if (task.root && !names.has(task.root)) names.set(task.root, task.project);
  const projectOf = (root: string) => names.get(root) || lastPart(root);
  const live = tasks.filter((task) => task.stage !== 'cleanup');
  const rows: AgentRow[] = [];
  for (const task of live) {
    if (!task.root) continue;
    rows.push(isCompanion(task) ? taskRow(task, look(task), 'companion', '', said[task.path] ?? '') : taskRow(task, look(task), task.mode === 'free' ? 'free' : 'task'));
  }
  for (const routine of routines) rows.push(routineRow(routine, projectOf(routine.root)));
  const named = rows.map((row) => ({ ...row, root: owners[row.root] || row.root, project: row.project || projectOf(row.root) }));
  const mine = named.filter((row) => row.waits).sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
  const others = named.filter((row) => !row.waits).sort(runningThenRecent);
  return { mine, recent: others.filter((row) => !isIdle(row, now)), idle: others.filter((row) => isIdle(row, now)) };
}

// A project in the Agents view (artefact sidebar-projets.html): its companion, then every other
// agent of it, what waits on you first, then what runs and the most recent, then the idle ones. waiting: how many wait on
// you; active: something of it is not idle (it is listed under Projects, else under Other projects).
export type ProjectGroup = { root: string; project: string; companion?: AgentRow; rows: AgentRow[]; waiting: number; working: boolean; active: boolean; at: number };

// projects: the projects of the workspace shown (launchProjects), each listed even without an agent at work (#1683), at
// rest, so that a new workspace shows its projects.
export function projectGroups({ mine, recent, idle }: AgentList, projects: { root: string; project: string }[] = []): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>();
  const groupOf = (row: AgentRow) => {
    let group = groups.get(row.root);
    if (!group) {
      group = { root: row.root, project: row.project, rows: [], waiting: 0, working: false, active: false, at: 0 };
      groups.set(row.root, group);
    }
    return group;
  };
  for (const [rows, isActive] of [[mine, true], [recent, true], [idle, false]] as const) {
    for (const row of rows) {
      const group = groupOf(row);
      if (row.kind === 'companion') group.companion = row;
      else group.rows.push(row);
      if (row.waits) group.waiting += 1;
      if (row.state === 'working') group.working = true;
      group.active ||= isActive;
      group.at = Math.max(group.at, row.at);
    }
  }
  for (const one of projects) {
    if (one.root && !groups.has(one.root)) groups.set(one.root, { root: one.root, project: one.project, rows: [], waiting: 0, working: false, active: false, at: 0 });
  }
  return [...groups.values()].sort((a, b) => b.waiting - a.waiting || Number(b.working) - Number(a.working) || b.at - a.at || a.project.localeCompare(b.project));
}

// The Agents view's own list: a routine at rest is read in its project's companion context (ProjectContext.tsx), not
// here; one that runs stays, and so do the routines of a project without a companion to show them.
export function withoutRestingRoutines(list: AgentList): AgentList {
  const companions = new Set([...list.mine, ...list.recent, ...list.idle].filter((row) => row.kind === 'companion').map((row) => row.root));
  const kept = (row: AgentRow) => row.kind !== 'routine' || row.state === 'working' || !companions.has(row.root);
  return { mine: list.mine.filter(kept), recent: list.recent.filter(kept), idle: list.idle.filter(kept) };
}

// What a companion's context lists of its project: its routines, by their hour, and its other agents as the view orders them.
export function projectRows(list: AgentList, companion: string): { routines: AgentRow[]; sessions: AgentRow[] } {
  const rows = projectGroups(list).find((group) => group.companion?.path === companion)?.rows ?? [];
  const minutes = (row: AgentRow) => { const schedule = row.routine ? scheduleOf(row.routine.cron) : null; return schedule ? schedule.hour * 60 + schedule.minute : 24 * 60; };
  return {
    routines: rows.filter((row) => row.kind === 'routine').sort((a, b) => minutes(a) - minutes(b) || a.title.localeCompare(b.title)),
    sessions: rows.filter((row) => row.kind !== 'routine'),
  };
}

// The Agents view as the control tower of the agents alive (#1759, docs/mockups/cockpit-iso.html): one row
// per agent alive, every project, its companions aside (they live on their project's home page): the tasks, free
// sessions not at rest, the routines while they run; a task whose PR is merged is finished, not alive, one set aside is apart (towerParked).
// PROJECT: a project's root, '' for all.
export type TowerBy = 'state' | 'machine';
export type TowerGroup = { id: string; rows: AgentRow[] };

const finished = (row: AgentRow) => !!row.task && present(row.task.merged_at);
const parked = (row: AgentRow) => row.task?.stage === 'parked';
const alive = (row: AgentRow) => row.kind !== 'companion' && (row.kind !== 'routine' || row.state === 'working') && !finished(row) && !parked(row);

export function towerAlive({ mine, recent }: AgentList, project = ''): AgentRow[] {
  return [...mine, ...recent].filter((row) => alive(row) && (!project || row.root === project));
}

// The tasks set aside (park), the last one first.
export function towerParked({ mine, recent, idle }: AgentList, project = ''): AgentRow[] {
  return [...mine, ...recent, ...idle].filter((row) => parked(row) && (!project || row.root === project)).sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

// By state: what waits on you (`wait`, the oldest wait first), then what works (`work`, what runs first, then the most
// recent). By machine: one group per machine (`machine:NAME`), in the order its first agent comes by state, each keeping
// that order. A group without a row is not listed.
export function towerGroups(rows: AgentRow[], by: TowerBy, machineOf: (row: AgentRow) => string): TowerGroup[] {
  if (by === 'state') return [{ id: 'wait', rows: rows.filter((row) => row.waits) }, { id: 'work', rows: rows.filter((row) => !row.waits) }].filter((group) => group.rows.length);
  const ordered = [...rows.filter((row) => row.waits), ...rows.filter((row) => !row.waits)];
  const groups = new Map<string, AgentRow[]>();
  for (const row of ordered) {
    const machine = machineOf(row);
    groups.set(machine, [...(groups.get(machine) ?? []), row]);
  }
  return [...groups].map(([machine, kept]) => ({ id: `machine:${machine}`, rows: kept }));
}

// What the panel filters the agents alive by, each with how many: how many wait and work; the machines, those with an agent
// first as KNOWN (the machines omac has) gives the others; the projects, the one with the most first.
export type TowerCounts = { wait: number; work: number; machines: { name: string; online: boolean; count: number }[]; projects: { root: string; project: string; count: number }[] };
export function towerCounts(rows: AgentRow[], machineOf: (row: AgentRow) => string, known: { name: string; online: boolean }[] = []): TowerCounts {
  const machines = new Map(known.map((one) => [one.name, { ...one, count: 0 }]));
  const projects = new Map<string, { root: string; project: string; count: number }>();
  for (const row of rows) {
    const name = machineOf(row);
    const machine = machines.get(name) ?? { name, online: true, count: 0 };
    machines.set(name, { ...machine, count: machine.count + 1 });
    projects.set(row.root, { root: row.root, project: row.project, count: (projects.get(row.root)?.count ?? 0) + 1 });
  }
  const wait = rows.filter((row) => row.waits).length;
  return {
    wait, work: rows.length - wait,
    machines: [...machines.values()].sort((a, b) => b.count - a.count || Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)),
    projects: [...projects.values()].sort((a, b) => b.count - a.count || a.project.localeCompare(b.project)),
  };
}

// Since when an agent is alive (seconds): a task since its agent first started (started_at, kept across restarts), else
// its status; a routine since its run started.
export function aliveSince(row: AgentRow): number {
  if (row.kind === 'routine') return row.routine?.runs[0]?.startedAt ?? row.at;
  const started = present(row.task?.started_at) ? Date.parse(row.task!.started_at) / 1000 : NaN;
  return Number.isFinite(started) ? started : row.at;
}

// How long, as the mockup says it: 3 s, 48 min, 1 h 05, 2 j.
export type Span = { unit: 's' | 'min' | 'h' | 'd'; n: number; m: string };
export function aliveSpan(seconds: number): Span {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return { unit: 's', n: s, m: '' };
  if (s < 3600) return { unit: 'min', n: Math.floor(s / 60), m: '' };
  if (s < 86400) return { unit: 'h', n: Math.floor(s / 3600), m: String(Math.floor((s % 3600) / 60)).padStart(2, '0') };
  return { unit: 'd', n: Math.floor(s / 86400), m: '' };
}

// What finished in the last 24 hours, the most recent first: a task's PR merged, read from the tasks still listed
// (merged_at) and from the recaps the clean up kept (outcome merged), each issue once. PATH: its worktree, '' once cleaned up.
export type TowerDone = { key: string; root: string; project: string; number: string; title: string; pr: string; at: number; path: string };
export type RecapLine = { root: string; number: number; project: string; pr: string; ts: number; recap: { outcome?: string; mergedAt?: number | null; issue?: { title: string } | null } };
const DAY_SECONDS = 24 * 3600;

function finishedLine(task: Task, at: number): TowerDone {
  const number = present(task.issue) ? task.issue : '';
  const pr = present(task.pr) ? task.pr : (task.pr_url?.match(/\/pull\/(\d+)/)?.[1] ?? '');
  return { key: number ? `${task.root}#${number}` : task.path, root: task.root, project: task.project, number, title: present(task.title) ? task.title : lastPart(task.path), pr, at, path: task.path };
}

export function towerDone({ tasks, recaps, now, project = '' }: { tasks: Task[]; recaps: RecapLine[]; now: number; project?: string }): TowerDone[] {
  const done = new Map<string, TowerDone>();
  for (const task of tasks) {
    const at = present(task.merged_at) ? Date.parse(task.merged_at) / 1000 : NaN;
    if (!Number.isFinite(at) || task.companion === '1') continue;
    const line = finishedLine(task, at);
    done.set(line.key, line);
  }
  for (const row of recaps) {
    const key = `${row.root}#${row.number}`;
    if (row.recap.outcome !== 'merged' || done.has(key)) continue;
    done.set(key, { key, root: row.root, project: row.project, number: String(row.number), title: row.recap.issue?.title ?? '', pr: present(row.pr) ? row.pr : '', at: row.recap.mergedAt ?? row.ts, path: '' });
  }
  return [...done.values()].filter((one) => now - one.at <= DAY_SECONDS && (!project || one.root === project)).sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

// The finished tasks whose worktree is still there though they left the last 24 hours, or whose PR was closed without a
// merge (MERGED false): what the clean up kept, or waits for you to clean up. The last to move first.
export function towerLeft({ tasks, now, project = '' }: { tasks: Task[]; now: number; project?: string }): (TowerDone & { merged: boolean })[] {
  return tasks
    .filter((task) => task.stage === 'cleanup' && task.companion !== '1' && (!project || task.root === project))
    .map((task) => {
      const mergedAt = present(task.merged_at) ? Date.parse(task.merged_at) / 1000 : NaN;
      const merged = Number.isFinite(mergedAt);
      return { ...finishedLine(task, merged ? mergedAt : Number(task.since) || 0), merged };
    })
    .filter((one) => !one.merged || now - one.at > DAY_SECONDS)
    .sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

// The loops, one per project (its rows in the state's order): how many of its issues are done, whether it still starts some
// (ACTIVE, as loop_live, packages/code/lib/loop.sh), whether one needs you. What needs you first, then what runs.
export type TowerLoop = { root: string; project: string; name: string; rows: Row[]; done: number; active: boolean; waits: boolean };
export function towerLoops(rows: Row[], project = ''): TowerLoop[] {
  const byRoot = new Map<string, Row[]>();
  for (const row of rows) if (!project || row.root === project) byRoot.set(row.root, [...(byRoot.get(row.root) ?? []), row]);
  const loops = [...byRoot].map(([root, kept]) => ({
    root, project: kept[0].project, name: present(kept[0].name) ? kept[0].name : kept[0].project, rows: kept,
    done: kept.filter((row) => row.step === 'done').length,
    active: kept.some((row) => row.step !== 'done' && row.stopped !== '1'), waits: kept.some((row) => row.step === 'needs'),
  }));
  return loops.sort((a, b) => Number(b.waits) - Number(a.waits) || Number(b.active) - Number(a.active));
}

// What an agent did last, from its transcript: its tools (the tool, its target, ✓ or ✕ once ended) and what it said,
// the LIMIT last ones in order.
export type TowerStep = { key: string; kind: 'tool'; tool: string; target: string; result: '' | 'ok' | 'failed' } | { key: string; kind: 'say'; text: string };

export function lastSteps(messages: Message[], limit = 5): TowerStep[] {
  const steps: TowerStep[] = [];
  messages.forEach((message, index) => {
    const key = String(message.id ?? index);
    if (message.role === 'tool' && !message.plan) {
      const result = message.status === 'failed' || message.failed ? 'failed' : message.status === 'ok' ? 'ok' : '';
      steps.push({ key, kind: 'tool', tool: message.text, target: message.detail ?? '', result });
    } else if (message.role === 'agent' && !message.shell && message.text?.trim()) {
      steps.push({ key, kind: 'say', text: message.text.trim().replace(/^#+\s*/gm, '').replace(/\*\*|__|`/g, '') });
    }
  });
  return steps.slice(-limit);
}
