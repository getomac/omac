// omac — the places you gave a companion's threads (#2073, threadOrder.ts): the writer of thread_places (migration 140). A
// thread is known there by its id, one of the main conversation by the message that opened it. And the writer of
// main_threads_closed (migration 142), those of the main conversation you closed.

import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '@omac/base/db.ts';
import { inOrder } from './threadOrder.ts';

export function threadsPlaced(db: DatabaseSync, path: string, order: string[]) {
  const put = db.prepare('INSERT OR REPLACE INTO thread_places (path, thread, place) VALUES (?, ?, ?)');
  transaction(db, () => order.forEach((thread, place) => put.run(path, thread, place)));
}

// The threads SEEN of the companion of PATH in their order, those not seen now that have a place among them. The first ones
// ever seen take the order they were listed in before they had places: what WAITS on you, then the LAST to move.
export type SeenThread = { key: string; born: number; waits: boolean; last: number };
export function threadOrder(db: DatabaseSync, path: string, seen: SeenThread[]): string[] {
  const read = () => new Map((db.prepare('SELECT thread, place FROM thread_places WHERE path = ?').all(path) as { thread: string; place: number }[]).map((row) => [row.thread, row.place]));
  let places = read();
  if (!places.size && seen.length) {
    threadsPlaced(db, path, [...seen].sort((a, b) => Number(b.waits) - Number(a.waits) || b.last - a.last).map((one) => one.key));
    places = read();
  }
  const absent = [...places.keys()].filter((key) => !seen.some((one) => one.key === key)).map((key) => ({ key, born: 0 }));
  return inOrder([...seen, ...absent].map(({ key, born }) => ({ key, born, place: places.get(key) })));
}

// The threads of the main conversation of the companion of PATH closed by hand, by the message that opened each, and when.
export const mainClosed = (db: DatabaseSync, path: string): Map<string, number> =>
  new Map((db.prepare('SELECT thread, ended_at FROM main_threads_closed WHERE path = ?').all(path) as { thread: string; ended_at: number }[]).map((row) => [row.thread, row.ended_at]));
export const mainThreadClosed = (db: DatabaseSync, path: string, thread: string, at: number) =>
  db.prepare('INSERT OR REPLACE INTO main_threads_closed (path, thread, ended_at) VALUES (?, ?, ?)').run(path, thread, at);
export const mainThreadReopened = (db: DatabaseSync, path: string, thread: string): boolean =>
  Number(db.prepare('DELETE FROM main_threads_closed WHERE path = ? AND thread = ?').run(path, thread).changes) > 0;
