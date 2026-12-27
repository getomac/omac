// omac — which thread of a companion drives a task (#2040, #2073), the one rule of the Core and of the cockpit: the thread
// you gave it to, else the one it was launched in, never one that only read or watched it. The Core applies it to what each
// thread holds (threadView.ts), so that the notices, the panel and a thread's Tasks view read the same; the cockpit applies
// it to a move it just asked for.
// No import: the page bundles this file as the server runs it.

// The tasks, by taskKey: the id of the thread that drives each (of the message that opened it for one of the main
// conversation), '' for one taken out of every thread.
export type Pilots = Record<string, string>;

const numbered = (issue: string | undefined) => !!issue && /^[1-9][0-9]*$/.test(issue);
// What a task is known by, the same once it is started again: its checkout and issue, or the folder of a free session.
export const taskKey = ({ root, path, issue }: { root: string; path: string; issue?: string }) => (numbered(issue) ? `${root}#${issue}` : path);

// What THREAD holds (undefined: one of the main conversation, for the cockpit) of the ITEMS it launched: without the tasks given to another
// or taken out, with those given to it that it never launched (ITEMOF). The same array when no choice changes it.
export function piloted<I extends { kind: string; task?: string }>(thread: string | undefined, items: I[], pilots: Pilots, itemOf: (task: string) => I | null): I[] {
  const elsewhere = (item: I) => item.kind === 'task' && item.task !== undefined && pilots[item.task] !== undefined && pilots[item.task] !== thread;
  const kept = items.filter((item) => !elsewhere(item));
  const given = Object.keys(pilots).filter((task) => pilots[task] === thread && !kept.some((item) => item.kind === 'task' && item.task === task))
    .map(itemOf).filter((item): item is I => !!item);
  return given.length || kept.length !== items.length ? [...kept, ...given] : items;
}

// The thread a task under way shows under, of THREADS: the one that holds it, or FROM when it is closed. One at most holds it
// (the Core's rule above).
type Held = { kind: string; open: { path?: string; root?: string; issue?: number } }[];
export function pilotOf<T extends { archived?: boolean }>(threads: T[], itemsOf: (thread: T) => Held | undefined, { root, path, issue }: { root: string; path: string; issue?: string }): { thread?: T; from?: T } {
  const holder = threads.find((one) => itemsOf(one)?.some(({ kind, open }) => kind === 'task' && (open.path === path || (open.root === root && String(open.issue) === issue))));
  return holder && !holder.archived ? { thread: holder } : { from: holder };
}
