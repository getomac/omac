// omac — the companion on its project's home page (#1696, #1736), without React: what its head says, where opening a
// companion leads (its home page, its only place) and the decisions its Project tab counts.
import type { CardPoint } from '@omac/cockpit/web/decisionPoints.ts';
import { isOrchestrator } from '@omac/cockpit/web/orchestrators.ts';
import type { Item, Shown } from '@omac/cockpit/web/route.ts';
import type { Task, WatchInfo } from '@omac/cockpit/web/types.ts';

export type BubbleStatus = 'thinking' | 'writing' | 'waiting' | 'asleep' | 'ready';

// A companion whose turn ended on work in the background only (its agent at work, its activity `waiting`): available to
// you meanwhile, as the Core gives it your messages (turnOver, packages/agents/core/held.ts, #1863).
export const inBackground = (bot: string, nowKind: string | undefined) => bot === 'working' && nowKind === 'waiting';

// Asleep (#1689) first, then waiting on you, then at work: writing while its text streams, else thinking.
export function bubbleStatus({ asleep, bot, streaming }: { asleep: boolean; bot: string; streaming: boolean }): BubbleStatus {
  if (asleep) return 'asleep';
  if (bot === 'waiting') return 'waiting';
  if (bot === 'working') return streaming ? 'writing' : 'thinking';
  return 'ready';
}

// The home page's item in the Agents view: /agents?item=home:LABEL.
export const homeItem = (label: string): Item => ({ kind: 'home', id: label });

// Where the task at PATH opens when it is a project's companion: its project's home page (#1736), by the project's name
// (its folder's when the task has none; the home page then says its label); null for any other task, which keeps its
// own chat. Every way in (the Agents, To do, a notification, an address) ends there.
export function companionHome(path: string, tasks: Task[]): Pick<Shown, 'view' | 'task' | 'item' | 'project' | 'tab'> | null {
  const task = path ? tasks.find((one) => one.path === path) : undefined;
  if (!task || !isOrchestrator(task)) return null;
  const label = task.project || task.root.replace(/\/+$/, '').split('/').pop() || '';
  return label ? { view: 'agents', task: '', item: homeItem(label), project: '', tab: '' } : null;
}

type PendingProposal = { id: number; state: string; root: string };

// What waits on a decision in the project and its repos (ROOTS): its pending proposals and its tasks' points, without
// what To do put off or set aside (OFF). The Project tab's badge counts them.
export function homeDecisions<P extends PendingProposal>({ proposals, points, roots, off, back = () => false }: { proposals: P[]; points: CardPoint[]; roots: string[]; off: Set<string>; back?: (key: string) => boolean }) {
  return {
    proposals: proposals.filter((one) => (one.state === 'pending' || (one.state === 'failed' && back(`proposal:${one.id}`))) && roots.includes(one.root) && !off.has(`proposal:${one.id}`)).map((one) => one.id),
    points: points.filter((point) => roots.includes(point.root) && !off.has(`point:${point.id}`)),
  };
}

// The watches of the project and its repos (ROOTS) still active, set in the chat or the cockpit: its « Alerts under way »
// box. The reminders first by their date, then the event watches, the latest set first.
export function homeWatches(watches: WatchInfo[], roots: string[]): WatchInfo[] {
  const mine = watches.filter((watch) => watch.state === 'active' && roots.includes(watch.root));
  const reminders = mine.filter((watch) => watch.event === 'time').sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  return [...reminders, ...mine.filter((watch) => watch.event !== 'time').sort((a, b) => b.id - a.id)];
}
