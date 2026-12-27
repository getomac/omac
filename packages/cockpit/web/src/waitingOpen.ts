// Opening what waits on you: a task among the agents, an orchestrator's chat, a review's card in To do. The key and the detail's Next share it.

import { domains } from './data.ts';
import { look } from './seen.ts';
import { shown, useShown } from './address.ts';
import { openTodoCard } from './Todo.tsx';
import { leaveFor, select, ui } from './ui.ts';
import { useSelector } from './store.ts';
import { type Waiting, nextWaiting, waitingId, waitingItems } from './waiting.ts';

export function openWaiting(item: Waiting) {
  if (item.kind === 'review') return openTodoCard(`review:${waitingId(item)}`);
  if (shown().view !== 'agents') leaveFor('agents');
  look(item.task);
  select(item.task.path);
}

export const useOpenId = () => {
  const { task, item } = useShown();
  return task || item?.id || '';
};

const shownItems = () => {
  const { tasks, reviews } = domains.get();
  const { moves } = ui.get();
  return waitingItems(tasks, reviews, { moves });
};

// The next thing that waits on you, other than the one open: ⌘] and ⌥H.
export function openNext() {
  const { task, item } = shown();
  const next = nextWaiting(shownItems(), task || item?.id || '');
  if (next) openWaiting(next);
}

// What waits on you as shown (moves), and the next of it other than the one open.
export function useWaiting() {
  const tasks = useSelector(domains, (state) => state.tasks);
  const reviews = useSelector(domains, (state) => state.reviews);
  const moves = useSelector(ui, (state) => state.moves);
  const open = useOpenId();
  const items = waitingItems(tasks, reviews, { moves });
  return { count: items.length, next: nextWaiting(items, open) };
}

export function useNextWaiting() {
  return useWaiting().next;
}
