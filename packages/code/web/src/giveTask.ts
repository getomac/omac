// omac — a task given to a thread by hand (#2040), from a drag in the panel (TaskDrag.tsx) or a menu (GiveMenu.tsx): it shows
// under its thread at once, back with the reason when the Core refuses it, and a message offers to see it or take it back.
// Which thread holds a task is pilotRule.ts's, the Core's own.
import { piloted, pilotOf, taskKey } from '@omac/code/pilotRule.ts';
import { byPlace } from '@omac/code/threadOrder.ts';
import { api, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import type { Give } from './GiveMenu.tsx';
import type { Exchange, Exchanges, Launched } from './Launched.tsx';
import { aheadStore, readThreadsAgain, type AheadOf } from './threadReads.ts';

// The tasks just moved, by their key: the thread's id ('' out of every thread) and what it holds.
type Move = { thread: string; item: Launched };
export const moves = aheadStore<Move>();

export function withMoves(exchanges: Exchanges, moved: AheadOf<Move> = moves.store.get().by): Exchanges {
  if (!Object.keys(moved).length) return exchanges;
  const pilots = Object.fromEntries(Object.entries(moved).map(([key, one]) => [key, one.value.thread]));
  return Object.fromEntries(Object.entries(exchanges).map(([id, exchange]) => {
    const items = piloted(exchange.thread, exchange.items, pilots, (key) => moved[key].value.item);
    return [id, items === exchange.items ? exchange : { ...exchange, items }];
  }));
}

// The threads a task can be given to: open, with a session of their own, in your order. ID its exchange.
export type GiveTarget = { id: string; thread: string; name: string };
const listed = (exchanges: Exchanges) => Object.entries(exchanges).map(([id, exchange]) => ({ id, exchange, archived: exchange.archived, born: exchange.born ?? exchange.last ?? 0, place: exchange.place })).sort(byPlace);
export const giveTargets = (exchanges: Exchanges): GiveTarget[] =>
  listed(exchanges).filter(({ exchange }) => exchange.thread && !exchange.archived).map(({ id, exchange }) => ({ id, thread: exchange.thread!, name: exchange.name || exchange.title || exchange.line }));

// The thread TASK shows under now: its exchange, null in none.
export function seatOf(exchanges: Exchanges, task: Task): { id: string; exchange: Exchange } | null {
  return pilotOf(listed(exchanges), ({ exchange }) => exchange.items, task).thread ?? null;
}

// What the menus and the drag give with, for the threads EXCHANGES of the companion at PATH (GiveMenu.tsx, TaskDrag.tsx).
export function giveOf(place: GivePlace): Give {
  const targets = giveTargets(place.exchanges);
  return {
    targets,
    seat: (task) => seatOf(place.exchanges, task)?.id ?? '',
    to: (task, thread) => {
      const target = targets.find((one) => one.thread === thread);
      if (target || thread === 'new' || thread === 'none') void giveTask(place, task, target ?? (thread as 'new' | 'none'));
    },
  };
}

const present = (value: string | undefined) => (value && value !== '-' ? value : '');
export const taskNumber = (task: Task) => (present(task.issue) ? `#${task.issue}` : '');
export const taskTitle = (task: Task) => present(task.title) || task.branch || task.path;
export const taskShort = (task: Task) => taskNumber(task) || taskTitle(task);

// A thread's name in the message: its first message may be long.
const NAME_CHARS = 60;
const shortName = (name: string) => (name.length > NAME_CHARS ? `${name.slice(0, NAME_CHARS).trimEnd()}…` : name);

const chipOf = (task: Task): Launched => ({
  kind: 'task', key: `task:${taskKey(task)}`, task: taskKey(task), label: taskTitle(task), service: 'project', state: task.waits_on_you === '1' ? 'waiting' : 'working', tone: 'accent',
  waits: task.waits_on_you === '1', at: null, open: { path: task.path },
});

const post = <T>(route: string, body: Record<string, unknown>) =>
  api<{ ok: boolean; output?: string } & T>(route, body).catch((error: unknown) => ({ ok: false, output: noAnswer(error) }) as { ok: boolean; output?: string } & T);

// Where a task goes: a thread, one born of it, or none. SHOWN: the thread the page shows, OPEN shows another.
export type GiveTo = GiveTarget | 'new' | 'none';
export type GivePlace = { path: string; exchanges: Exchanges; shown: string | null; open: (id: string | null) => void };

export async function giveTask({ path, exchanges, shown, open }: GivePlace, task: Task, to: GiveTo): Promise<boolean> {
  const key = taskKey(task);
  const thread = to === 'new' ? 'new' : to === 'none' ? '' : to.thread;
  const item = Object.values(exchanges).flatMap((one) => one.items).find((one) => one.kind === 'task' && one.open.path === task.path) ?? chipOf(task);
  const ahead = to === 'new' ? null : moves.put(key, { thread, item: { ...item, task: key } });
  const answer = await post<{ given: number; thread: string; head?: string }>('/api/thread/give', { path, task: task.path, thread });
  const said = taskShort(task);
  if (!answer.ok) {
    if (ahead) moves.forget([ahead]);
    readThreadsAgain();
    toast(answer.output ? t('give.failed_why', { task: said, reason: answer.output }) : t('give.failed', { task: said }), true);
    return false;
  }
  if (ahead) ahead.saved = true;
  readThreadsAgain();
  if (answer.head) open(answer.thread);
  const undo = async () => {
    const undone = await post('/api/thread/give/undo', { path, given: answer.given });
    readThreadsAgain();
    if (!undone.ok) return toast(undone.output ? t('give.undo_failed_why', { reason: undone.output }) : t('give.undo_failed'), true);
    if (answer.head) open(shown);
    toast(t('give.undone', { task: said }));
  };
  const see = typeof to === 'object' && to.id !== shown ? { label: t('give.see'), run: () => open(to.id) } : null;
  toast(to === 'none' ? t('give.out', { task: said }) : t('give.done', { task: said, thread: shortName(to === 'new' ? taskTitle(task) : to.name) }), false, { label: t('give.undo'), run: () => void undo() }, see);
  return true;
}
