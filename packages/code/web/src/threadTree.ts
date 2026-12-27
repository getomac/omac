// omac — which threads the project's panel lists (#2010) and which one its page shows (#2073), pure. The list is in your
// order (inboxRows, threadOrder.ts). TREE_SHOWN at most until you unfold the rest (ALL), but the one open, one at work, one
// that waits on you, one with a task under way (UNDER, #2029) and the one you just MOVED are never among the hidden. The
// closed ones apart.
import { pilotOf } from '@omac/code/pilotRule.ts';
import { firstLine } from '@omac/code/threadReplies.ts';

export type TreeInput = { id: string; group: 'you' | 'live' | 'done'; archived?: boolean };
export const TREE_SHOWN = 8;

export function threadTree<T extends TreeInput>(rows: T[], selected: string | null, all = false, under: Record<string, unknown> = {}, moved: string | null = null): { rows: T[]; more: number; closed: T[] } {
  const open = rows.filter((row) => !row.archived);
  const shown = open.filter((row, at) => all || at < TREE_SHOWN || row.group !== 'done' || row.id === selected || row.id === moved || !!under[row.id]);
  return { rows: shown, more: open.length - shown.length, closed: rows.filter((row) => row.archived) };
}

// The project's tasks under way, each in one place (#2029): UNDER the listed thread that drives it (pilotRule.ts); APART,
// those no listed thread does, FROM saying the closed thread one comes from. A launch is known by its issue before its
// worktree is, so a task just started goes straight to its thread.
type LaunchedTasks = Record<string, { items: { kind: string; open: { path?: string; root?: string; issue?: number } }[] }>;
type TreeTask = { task: { path: string; root: string; issue?: string } };
export type ApartTask<S> = { state: S; from?: string };

export function tasksByThread<S extends TreeTask, T extends { id: string; text: string; archived?: boolean }>(states: S[], rows: T[], exchanges: LaunchedTasks): { under: Record<string, S[]>; apart: ApartTask<S>[] } {
  const under: Record<string, S[]> = {};
  const apart: ApartTask<S>[] = [];
  for (const state of states) {
    const { thread, from } = pilotOf(rows, (row) => exchanges[row.id]?.items, state.task);
    if (thread) (under[thread.id] ??= []).push(state);
    else apart.push({ state, from: from?.text });
  }
  return { under, apart };
}

// The threads as the page reads them, by the message that opened each; one with a session of its own has an id (THREAD),
// which the address and what is kept name it by.
type Threads = Record<string, { thread?: string; archived?: boolean; asked?: unknown }>;
type Said = { id?: string | number; thread?: string; text?: string };
export const keyOf = (exchanges: Threads, id: string): string => exchanges[id]?.thread ?? id;

// The thread KEY names, by the message that opened it, null when it is not read: its id, that message (a link made before
// #2073) or any message still read in it.
export function threadAt(exchanges: Threads, messages: Said[], key: string): string | null {
  const byThread = (thread: string) => Object.keys(exchanges).find((id) => exchanges[id].thread === thread) ?? null;
  const said = () => messages.find((message) => String(message.id) === key)?.thread;
  return byThread(key) ?? (exchanges[key] ? key : said() ? byThread(said()!) : null);
}

// What the Core last answered, in ms: when it was ASKED, every thread it knows, read or not, and whether a conversation
// could not be read (PARTIAL). A read that failed leaves the answer before it.
export type ThreadsRead = { asked: number; threads: string[]; partial: boolean };
// A thread chosen (the address's, the one shown, the last one kept on this device): its key and when.
export type Chosen = { key: string; at: number };

// Whether the Core does not know the thread KEY any more (a gift taken back, an old link), rather than not having read it
// for now: a whole answer, asked once it was chosen, that has it nowhere.
export const threadGone = (chosen: Chosen, read: ThreadsRead | null): boolean =>
  !!read && !read.partial && read.asked > chosen.at && !read.threads.includes(chosen.key);

// The thread the page shows, by the message that opened it (#2073): the one ASKED (the address), else the one already SHOWN,
// closed or not, else the LAST one of this device while it is open, else the LATEST. Nothing but you changes it: one not
// read for now is waited for (WAITS, nothing else shown); one that is gone gives way.
export function shownThread(exchanges: Threads, messages: Said[], read: ThreadsRead | null, { asked, shown, last, latest }: { asked: Chosen | null; shown: Chosen | null; last: Chosen | null; latest: string | null }): { id: string | null; waits: boolean } {
  for (const chosen of [asked, shown, last]) {
    if (!chosen) continue;
    const id = threadAt(exchanges, messages, chosen.key);
    if (id && (chosen !== last || !exchanges[id].archived)) return { id, waits: false };
    if (!id && !threadGone(chosen, read)) return { id: null, waits: true };
  }
  return { id: latest, waits: false };
}

// The thread the message you just sent opened, null until the Core read it: the one the Core said it opened (THREAD), else
// (the threads have no session of their own, its answer was lost) the last there was not when you began to write (KNOWN)
// that starts as your TEXT, neither a request another companion handed nor one already closed.
export function openedThread(exchanges: Threads, messages: Said[], known: ReadonlySet<string>, sent: { thread?: string; text: string }): string | null {
  if (sent.thread) return threadAt(exchanges, [], sent.thread);
  const opened = messages.filter((message) => {
    const id = String(message.id);
    return exchanges[id] && !known.has(id) && !exchanges[id].asked && !exchanges[id].archived && firstLine(message.text ?? '') === firstLine(sent.text);
  });
  return opened.length ? String(opened[opened.length - 1].id) : null;
}

// The tasks a thread launched, for its Tasks view (#2033): OPEN those under way in the order you read them, what waits on
// you (a failure too), the work, then the PRs ready, each with its row, the point you decide on it and the merge the
// companion proposes; OVER those merged or ended, the last launched first. OPEN's length is the switch's count; without
// any task there is no switch. A PR ready is one the Core says so, one that waits for your merge or one with a merge card.
export type ThreadTaskPlace = 'you' | 'live' | 'ready';
type ThreadTaskItem = { kind: string; state: string; open: { path?: string } };
type ThreadTaskRow = { path: string; root: string; pr?: string; wait_kind?: string };
// BACK: its merge failed, its card is back (#2083).
type ThreadMerge = { kind: string; state: string; fields: Record<string, string>; back?: boolean };
export type ThreadTask<I, R, P, M> = { item: I; place: ThreadTaskPlace; task?: R; point?: P; merge?: M };
const PLACES: ThreadTaskPlace[] = ['you', 'live', 'ready'];
const OVER = ['merged', 'ended'];

export function threadTasks<I extends ThreadTaskItem, R extends ThreadTaskRow, P extends { path: string }, M extends ThreadMerge>(items: I[], tasks: R[], points: P[], proposals: M[]): { open: ThreadTask<I, R, P, M>[]; over: { item: I; task?: R }[] } {
  const launched = items.filter((item) => item.kind === 'task').map((item) => ({ item, task: tasks.find((row) => !!item.open.path && row.path === item.open.path) }));
  const open = launched.filter(({ item }) => !OVER.includes(item.state)).map(({ item, task }): ThreadTask<I, R, P, M> => {
    const point = points.find((one) => one.path === item.open.path);
    const merge = task?.pr ? proposals.find(({ kind, state, fields, back }) => kind === 'merge' && (state === 'pending' || (state === 'failed' && back)) && fields.pr === task.pr && (fields.checkout ?? fields.project) === task.root) : undefined;
    const ready = !!merge || item.state === 'ready' || (item.state === 'waiting' && task?.wait_kind === 'merge');
    const place = point ? 'you' : ready ? 'ready' : item.state === 'waiting' || item.state === 'failed' ? 'you' : 'live';
    return { item, place, task, point, merge };
  });
  return {
    open: PLACES.flatMap((place) => open.filter((one) => one.place === place)),
    over: launched.filter(({ item }) => OVER.includes(item.state)).reverse(),
  };
}
