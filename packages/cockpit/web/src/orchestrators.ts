// An orchestrator's state, as its avatar and its pill show it.

import type { BotState } from './BotAvatar.tsx';
import type { Task } from './types.ts';
import { type Shown, stateOn } from './waiting.ts';

// A project's orchestrator: the agent of its main checkout, as the Core says it (companion, packages/code/core/taskLook.ts).
export const isOrchestrator = (task: Task) => task.companion === '1';

// Its face is the one taskState gives it: waiting when it waits on you, as every screen says it.
export const botState = (task: Task, shown: Shown = {}): BotState => stateOn(task, shown).bot;
