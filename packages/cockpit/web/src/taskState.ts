// A task's state as every screen of the cockpit shows it (#1358): its card's and its title's pill, its lane,
// the Agents and the Dashboard, its avatar's face, whether it waits on you and on what. The Core decides it for each task
// (its look: waits_on_you, wait_kind, lane, bot…, packages/code/core/taskLook.ts, #1708); this only composes it with
// what the browser alone knows: the page's optimistic moves (shownStage) and, for the task open, its agent's live
// status pushed by the chat's stream.

import type { BotState } from './BotAvatar.tsx';
import type { LiveStatus } from './Chat.tsx';
import { createStore } from './store.ts';
import { t } from './i18n.ts';
import { STAGE_PILLS, agentStatus, ciStatus, duration, shownStage } from './model.ts';
import { present, type Row, type Task } from './types.ts';
import type { Move } from './ui.ts';

// The live status of the conversation open (Detail.tsx writes it while it shows the task), ahead of the next pass, for
// what else shows that task's state: its row among the agents.
export const liveStatuses = createStore<Record<string, LiveStatus>>({});
// A companion is at work as soon as one of its threads is (#1992), its main conversation at rest or not.
export const agentWorking = (task: Task, lives: Record<string, LiveStatus>) => task.threads_working === '1' || (lives[task.path] ? lives[task.path].value === 'working' : task.working === '1');

// Whether an open chat shows its agent at work (« Working » under the thread): its live status, pushed by the chat's stream, says
// its turn ended before the next pass does (the Core's working). A streamed agent works as soon as its status says so.
export const chatWorking = (task: Task, live: LiveStatus | null) =>
  (!!task.stream && task.stream !== '-' && live?.value === 'working') || (!(live && live.value !== 'working') && task.working === '1');

export type StateInput = { live?: LiveStatus | null; moves?: Record<string, Move> };

export type TaskState = {
  task: Task;
  stage: string;
  lane: string | undefined;
  waitsOnYou: boolean;
  kind: string;
  bot: BotState;
  text: string;
  tone: string;
  live: boolean;
};

export const LANES: { id: string; stages: string[] }[] = [
  { id: 'waiting', stages: ['toi', 'merge', 'ship', 'review', 'idle'] },
  { id: 'running', stages: ['working', 'shipping', 'ci', 'review', 'merging', 'cleaning', 'discarding'] },
  { id: 'done', stages: ['cleanup'] },
  { id: 'parked', stages: ['parked'] },
];

// What a task waits on you for (attention, #1357), and the colour its pill takes: red when something failed, green when it
// is good to go, amber otherwise.
export const WAIT_KINDS = ['setup', 'plan', 'permission', 'question', 'report', 'blocked', 'merge', 'ship', 'conflict', 'ci', 'changes', 'review', 'toi', 'idle', 'finished'];
const WAIT_TONES: Record<string, string> = { conflict: 'bad', ci: 'bad', changes: 'bad', merge: 'good', ship: 'good' };

export const waitName = (kind: string) =>
  ({
    setup: t('wait.setup'), plan: t('wait.plan'), permission: t('wait.permission'), question: t('wait.question'), report: t('wait.report'),
    blocked: t('wait.blocked'), merge: t('wait.merge'), ship: t('wait.ship'), conflict: t('wait.conflict'), ci: t('wait.ci'),
    changes: t('wait.changes'), review: t('wait.review'), toi: t('wait.toi'), idle: t('wait.idle'), finished: t('wait.finished'),
  })[kind] ?? t('wait.toi');


export const loopRowOf = (task: Task, loop: Row[]): Row | null =>
  loop.find((row) => row.path && row.path !== '-' ? row.path === task.path : row.root === task.root && !!task.issue && row.number === task.issue) ?? null;

// The look the Core gave the row (packages/code/core/taskLook.ts, #1708): whether it waits on you and on what, its
// lane, its face. Nothing here decides it again.
type Look = { waits: boolean; kind: string; lane: string | undefined; bot: BotState };
const lookOf = (task: Task): Look =>
  ({ waits: task.waits_on_you === '1', kind: task.wait_kind || '', lane: task.lane || undefined, bot: (task.bot || 'available') as BotState });

// What the browser knows ahead of the next pass, over the Core's look. The live status of the agent: blocked waits on
// you at once (on what the Core already says, else blocked); working takes back what its screen asked, as the fast lane
// does (packages/agents/core/lane.ts), unless a blocked the pass read on its screen; an ended turn leaves work.
function withLive(task: Task, look: Look, live: LiveStatus | null | undefined): [Task, Look] {
  if (!live || live.value === task.agent_status || (live.value === 'working' && task.agent_status === 'blocked')) return [task, look];
  const moved = { ...task, agent_status: live.value, since: String(live.at) };
  const companion = task.companion === '1';
  const face = (bot: BotState): BotState => (task.paused === '1' ? 'paused' : bot);
  if (live.value === 'blocked') {
    return [{ ...moved, stage: 'toi' }, { waits: true, kind: look.waits ? look.kind : 'blocked', lane: companion ? undefined : 'waiting', bot: face('waiting') }];
  }
  if (live.value === 'working' && task.source !== 'report') {
    const stage = task.stage === 'toi' ? 'working' : task.stage;
    return [{ ...moved, stage, asks: task.source === 'screen' ? '-' : task.asks }, { waits: false, kind: '', lane: companion ? undefined : 'running', bot: face('working') }];
  }
  return [moved, look.bot === 'working' ? { ...look, bot: 'available' } : look];
}

// A move the page made ahead of the state (a merge, a ship… under way, or a card looked at): nothing waits on you for
// it any more; its lane is the one of the stage it moved to.
function withMove(look: Look, stage: string, moved: boolean, companion: boolean): Look {
  if (!moved) return look;
  const lane = companion ? undefined : LANES.find((one) => one.stages.includes(stage))?.id;
  return { waits: false, kind: '', lane, bot: look.bot === 'waiting' ? 'available' : look.bot };
}

export function taskState(row: Task, { live, moves = {} }: StateInput = {}): TaskState {
  const [task, live_] = withLive(row, lookOf(row), live);
  const stage = shownStage(task, moves);
  const moved = !!moves[task.path] && stage !== task.stage && !(task.stage === 'review' && stage === 'ci');
  const { waits: waitsOnYou, kind: waitKind, lane, bot } = withMove(live_, stage, moved, task.companion === '1');
  const kind = waitsOnYou ? waitKind || 'toi' : '';
  const working = bot === 'working';
  const age = duration(task.since);
  const aged = (text: string) => [text, age].filter(Boolean).join(' · ');
  const base = { task, stage, lane, waitsOnYou, kind, bot };
  if (waitsOnYou) return { ...base, text: aged(waitName(kind)), tone: WAIT_TONES[kind] ?? 'warn', live: false };
  const ci = ciStatus(task);
  const ciRuns = task.ci === 'pending' && stage !== 'toi' && !working;
  if (ci && (task.ci === 'fail' || ciRuns || (task.ci === 'pass' && (stage === 'merge' || stage === 'review')))) return { ...base, ...ci };
  const tone = working && stage === 'toi' ? 'accent' : stage === 'toi' ? 'dim' : STAGE_PILLS[stage] ?? 'dim';
  return { ...base, text: aged(agentStatus(task.agent_status)), tone, live: tone === 'accent' && (stage !== 'working' || present(task.agent_status)) };
}
