// An orchestrator's state, as its avatar and its pill show it, and the order of the strip that lists them.

import type { BotState } from './BotAvatar.tsx';
import type { Task } from './types.ts';
import type { Move } from './ui.ts';
import { type Shown, stateOn } from './waiting.ts';

// A project's orchestrator: the agent of its main checkout, as the Core says it (companion, packages/code/core/taskLook.ts).
export const isOrchestrator = (task: Task) => task.companion === '1';

// Its face is the one taskState gives it: waiting when it waits on you, as every screen says it.
export const botState = (task: Task, shown: Shown = {}): BotState => stateOn(task, shown).bot;

// Who waits on you, who works, who is available, who is paused; within a state, the last active first
// (since: when its agent last changed state, in seconds).
const ORDER: BotState[] = ['waiting', 'working', 'available', 'paused'];

export const orchestratorOrder = (tasks: Task[], moves: Record<string, Move> = {}) => tasks
  .map((task) => ({ task, rank: ORDER.indexOf(botState(task, { moves })), at: Number(task.since) || 0 }))
  .sort((left, right) => left.rank - right.rank || right.at - left.at)
  .map(({ task }) => task);
