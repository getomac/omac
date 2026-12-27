// The Dashboard's list (Dashboard.tsx): every task as one row, grouped by what it asks of you, its lane (waiting.ts)
// plus the tasks at rest: asleep (packages/code/core/asleep.ts), paused, set aside, or an orchestrator with nothing to do (the Dashboard
// itself shows no orchestrator: they are agents, of the side navigation).
// Within a group, the longest wait first in For you, the latest first elsewhere.

import type { BotState } from './BotAvatar.tsx';
import type { Task } from './types.ts';
import { type Shown, stateOn } from './waiting.ts';

export type ThreadGroupId = 'waiting' | 'running' | 'resting' | 'done';
export type ThreadGroup = { id: ThreadGroupId; tasks: Task[] };

export const THREAD_GROUPS: ThreadGroupId[] = ['waiting', 'running', 'resting', 'done'];

// The face a row's avatar makes: it asks you, it works, it sleeps, it is done.
export const THREAD_FACES: Record<ThreadGroupId, BotState> = { waiting: 'waiting', running: 'working', resting: 'paused', done: 'available' };

const since = (task: Task) => Number(task.since) || 0;

// A task's group is its lane (taskState: what needs you, what runs), or it rests: asleep, paused or set aside, as the Core says it.
export function threadGroupOf(task: Task, shown: Shown = {}): ThreadGroupId {
  const state = stateOn(task, shown);
  if (task.asleep_since || state.bot === 'paused' || state.lane === 'parked') return 'resting';
  if (state.lane === undefined) return state.bot === 'waiting' ? 'waiting' : state.bot === 'working' ? 'running' : 'resting';
  return state.lane === 'waiting' || state.lane === 'running' || state.lane === 'done' ? state.lane : 'resting';
}

export function threadGroups(tasks: Task[], shown: Shown = {}): ThreadGroup[] {
  return THREAD_GROUPS.map((id) => ({
    id,
    tasks: tasks
      .filter((task) => threadGroupOf(task, shown) === id)
      .sort((a, b) => (id === 'waiting' ? (since(a) || 9e12) - (since(b) || 9e12) : since(b) - since(a))),
  }));
}

// The orchestrator of a project, the one a text can be handed to instead of opening a task.
export const projectOrchestrator = (tasks: Task[], root: string): Task | null => tasks.find((task) => task.orchestrator === '1' && task.root === root) ?? null;
