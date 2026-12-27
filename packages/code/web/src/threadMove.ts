// omac — a thread moved in the list by hand (#2073), from a drag in the panel (TaskDrag.tsx) or its menu (ThreadBar.tsx): it
// takes its place at once, back with the reason when the Core refuses it. The order is threadOrder.ts's, the Core's own.
import { createContext } from 'react';
import { inOrder, movedOrder } from '@omac/code/threadOrder.ts';
import { api, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { createStore } from '@omac/cockpit/web/store.ts';
import type { Exchanges } from './Launched.tsx';
import { aheadStore, readThreadsAgain, type AheadOf } from './threadReads.ts';
import { keyOf } from './threadTree.ts';

// The moves just asked, in their order: THREAD put above BEFORE, last when it is ''.
type Move = { thread: string; before: string };
export const places = aheadStore<Move>();
let asked = 0;

// The key of the thread moved last, for this page's life: its line stays in sight.
export const movedLast = createStore<{ key: string | null }>({ key: null });

// Every thread's key in your order, those the list leaves out too.
export const orderOf = (exchanges: Exchanges): string[] =>
  inOrder(Object.entries(exchanges).map(([id, exchange]) => ({ key: keyOf(exchanges, id), born: exchange.born ?? exchange.last ?? 0, place: exchange.place })));

export function withPlaces(exchanges: Exchanges, moves: AheadOf<Move> = places.store.get().by): Exchanges {
  const asks = Object.entries(moves).sort(([a], [b]) => Number(a) - Number(b)).map(([, one]) => one.value);
  if (!asks.length) return exchanges;
  const order = asks.reduce((now, { thread, before }) => movedOrder(now, thread, before) ?? now, orderOf(exchanges));
  return Object.fromEntries(Object.entries(exchanges).map(([id, exchange]) => [id, { ...exchange, place: order.indexOf(keyOf(exchanges, id)) }]));
}

// The moves go to the Core one after the other: two at once could land in the other order.
let sending: Promise<unknown> = Promise.resolve();
export function moveThread(path: string, thread: string, before: string): Promise<void> {
  if (thread === before) return Promise.resolve();
  const ahead = places.put(String((asked += 1)), { thread, before });
  movedLast.set({ key: thread });
  const sent = sending.then(() => api<{ ok: boolean; output?: string }>('/api/thread/move', { path, thread, before }).catch((error: unknown) => ({ ok: false, output: noAnswer(error) })));
  sending = sent;
  return sent.then((answer) => {
    if (answer.ok) ahead.saved = true;
    else {
      places.forget([ahead]);
      toast(answer.output ? t('thread.move_failed_why', { reason: answer.output }) : t('thread.move_failed'), true);
    }
    readThreadsAgain();
  });
}

// How the threads of the project's page are moved in the list: MOVE one above another, AFTER what goes just under one goes
// above ('' the last); null where nothing can be.
export type MoveThread = { move: (thread: string, before: string) => void; after: (thread: string) => string };
export const MoveThreads = createContext<MoveThread | null>(null);
