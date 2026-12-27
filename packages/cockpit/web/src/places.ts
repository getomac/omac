// omac — where each thing lands since the Inbox left the navigation (#1560): To do what waits on a gesture (#1540), To
// read what is told and asks nothing, the Agents' History what is over. The Inbox's old folders open the place that took
// them in, so no old address or link is lost.
import { settledToday } from './todo.ts';

export type Room = 'todo' | 'read' | 'history';

// To read's folders: the messages, and the incoming triage's section (#1507) kept to know or ignored.
export type ReadFolder = 'messages' | 'informed' | 'ignored';
export const READ_FOLDERS: ReadFolder[] = ['messages', 'informed', 'ignored'];

// The History's filters: every row, the finished tasks, the cards settled in To do, what moved in the tasks, the messages archived.
export type HistoryFilter = 'all' | 'done' | 'cards' | 'events' | 'archived';
export const HISTORY_FILTERS: HistoryFilter[] = ['all', 'done', 'cards', 'events', 'archived'];

// A thing to place: a task's point (a question, a permission, a plan) or an agent's proposal, settled at some time or
// not; a message of an agent, a routine or omac, archived or not; an item the triage kept to know or ignored; a finished
// task; what moved in a task.
export type Thing =
  | { kind: 'point' | 'proposal'; settledAt?: number | null }
  | { kind: 'message'; archived: boolean }
  | { kind: 'triaged' | 'done' | 'event' };

// A card stays in To do until the evening of the day it was settled, struck through; then it is History.
export function roomOf(thing: Thing, now = Date.now() / 1000): Room {
  if (thing.kind === 'point' || thing.kind === 'proposal') return thing.settledAt == null || settledToday(thing.settledAt, now) ? 'todo' : 'history';
  if (thing.kind === 'message') return thing.archived ? 'history' : 'read';
  if (thing.kind === 'triaged') return 'read';
  return 'history';
}

export type Moved = { view: 'todo' } | { view: 'messages'; source: ReadFolder } | { view: 'agents'; tab: 'history'; source: HistoryFilter };

// Where an old folder of the Inbox (/messages?source=…, or the old /proposals and /done) opens now: what waited on the
// user in To do, the messages and the triage in To read, the finished tasks, what moved and the archived in the History.
export function movedFolder(source: string | undefined): Moved {
  if (source === 'asks' || source === 'proposals') return { view: 'todo' };
  if (source === 'done' || source === 'events' || source === 'archived') return { view: 'agents', tab: 'history', source };
  if (source === 'informed' || source === 'ignored') return { view: 'messages', source };
  return { view: 'messages', source: 'messages' };
}
