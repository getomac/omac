// omac — what the page asked of a companion's threads and shows before the Core says it (#2034, #2040), and the reads of
// the threads asked beside what moves them. useExchanges (Launched.tsx) applies the first and does the second.
import { createStore } from '@omac/cockpit/web/store.ts';
import type { ThreadsRead } from './threadTree.ts';

// The threads read again beside what moves them: a thread you close tells no task, no message.
export const rereads = createStore({ asked: 0 });
export const readThreadsAgain = () => rereads.set({ asked: rereads.get().asked + 1 });

// Whether the threads of each companion, by its path, have a session of their own, as the Core last said it.
export const threadsApart = createStore<{ by: Record<string, boolean> }>({ by: {} });

// What the Core last answered of each companion's threads (threadTree.ts tells by it a thread not read now from one gone).
export const threadsRead = createStore<{ by: Record<string, ThreadsRead> }>({ by: {} });

// The thread each companion opened last for a message sent out of every thread, as the Core answered the send (#2073).
export const threadsBorn = createStore<{ by: Record<string, string | undefined> }>({ by: {} });

// The thread shown last in each companion's chat, kept on this device: found again after a reload.
const SHOWN_KEY = 'omac.threads.shown';
const shownKept = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(SHOWN_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
};
export const lastShown = (path: string): string | null => shownKept()[path] ?? null;
export function keepShown(path: string, key: string | null) {
  const { [path]: before, ...others } = shownKept();
  if ((before ?? null) === key) return;
  try {
    localStorage.setItem(SHOWN_KEY, JSON.stringify(key ? { ...others, [path]: key } : others));
  } catch {}
}

// Values just asked, by their key, each until a read asked once it was SAVED (forget).
export type Ahead<T> = { value: T; saved: boolean };
export type AheadOf<T> = Record<string, Ahead<T>>;
export function aheadStore<T>() {
  const store = createStore<{ by: AheadOf<T> }>({ by: {} });
  return {
    store,
    put(key: string, value: T): Ahead<T> {
      const given = { value, saved: false };
      store.set({ by: { ...store.get().by, [key]: given } });
      return given;
    },
    saved: () => Object.values(store.get().by).filter((one) => one.saved),
    forget: (gone: Ahead<T>[]) => void (gone.length && store.set({ by: Object.fromEntries(Object.entries(store.get().by).filter(([, one]) => !gone.includes(one))) })),
  };
}
