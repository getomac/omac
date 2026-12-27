// What waits on you, in the order ⌘] opens it: an orchestrator that asks, then the tasks that wait on you,
// then the reviews asked of you; within a group, the longest wait first (since: seconds, empty last). One list feeds the count and the target.

import { t } from './i18n.ts';
import { type ChipSpec, activeTasks, prChips } from './model.ts';
import { LANES, type StateInput, taskState } from './taskState.ts';
import type { Row, Task } from './types.ts';
import type { Move } from './ui.ts';

export { LANES, loopRowOf } from './taskState.ts';

export const reviewChips = (review: Row): ChipSpec[] => prChips(review).concat(review.worktree ? [{ text: t('pr.worktree'), tone: 'dim' }] : []);

export const reviewsToDo = (reviews: Row[]) => reviews.filter((review) => review.requested === '1');

export type Waiting = { kind: 'task'; task: Task } | { kind: 'review'; review: Row };

const waitedSince = (task: Task) => Number(task.since) || 9e12;

// How the cockpit shows each task: the page's moves over the Core's look (the loop and omac's jobs are in it).
export type Shown = { moves?: Record<string, Move> };

export const stateOn = (task: Task, { moves }: Shown = {}, live?: StateInput['live']) => taskState(task, { moves, live });

export function waitingItems(tasks: Task[], reviews: Row[], shown: Shown = {}): Waiting[] {
  const waiting = tasks.map((task) => stateOn(task, shown)).filter((state) => state.waitsOnYou);
  const orchestrators = waiting.filter((state) => state.lane === undefined).sort((a, b) => waitedSince(a.task) - waitedSince(b.task));
  const lane = LANES[0].stages;
  const work = waiting.filter((state) => state.lane !== undefined).sort((a, b) => lane.indexOf(a.stage) - lane.indexOf(b.stage) || waitedSince(a.task) - waitedSince(b.task));
  return [
    ...orchestrators.map((state): Waiting => ({ kind: 'task', task: state.task })),
    ...work.map((state): Waiting => ({ kind: 'task', task: state.task })),
    ...reviewsToDo(reviews).map((review): Waiting => ({ kind: 'review', review })),
  ];
}

// The one count of what waits on you (the rail, the workspaces): the tasks the Core says wait on you (taskState), and the reviews asked of you.
export const waitingCount = (tasks: Task[], reviews: Row[], shown: Shown = {}) => waitingItems(tasks, reviews, shown).length;

// The tasks that wait on you, in the order they open (the detail's Next).
export const waitingTasks = (tasks: Task[], shown: Shown = {}) =>
  waitingItems(tasks, [], shown).flatMap((item) => (item.kind === 'task' ? [item.task] : []));

export const waitingId = (item: Waiting) => (item.kind === 'task' ? item.task.path : `${item.review.root}#${item.review.number}`);

export const waitingName = (item: Waiting) => (item.kind === 'task' ? (item.task.orchestrator === '1' ? item.task.project : item.task.title || item.task.branch) : item.review.title);

// The first one that is not the one already open; when only that one waits, it stays where it is.
export function nextWaiting(items: Waiting[], openId: string): Waiting | null {
  return items.find((item) => waitingId(item) !== openId) ?? null;
}

// What the rail says of the Agents: how many wait on you (the reviews are To do's), how many are alive.
export const countsOf = (tasks: Task[], shown: Shown = {}) => ({ waiting: waitingCount(tasks, [], shown), alive: activeTasks(tasks).length });
