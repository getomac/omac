// An answer read in the chat once its turn is over (#1596): the look is recorded at once, before the row says the task
// waits on you, and the card is kept out of Needs you until the state confirms it (the agent stopped, nobody to act on
// it) or a new turn begins; the rebuild that brings the diff a few seconds later reads the same look (looked >= turn).
import type { LiveStatus } from './Chat.tsx';
import { lookedView } from './model.ts';
import { createStore } from './store.ts';
import { present, type Task } from './types.ts';

export type ReadHold = { at: number; held: number };

const HOLD_MS = 60 * 1000;
const SAME_TURN_S = 2;

export const readHolds = createStore<{ holds: Record<string, ReadHold> }>({ holds: {} });

// The turn is over by the live status and nothing asks you anything: no question, no blocked agent, no hold of its start.
export const readAtTurnEnd = (task: Task, live: LiveStatus | null | undefined) =>
  !!live && (live.value === 'done' || live.value === 'idle') && !present(task.asks) && !present(task.held) &&
  task.agent_status !== 'blocked' && task.attention_ack !== 'answer';

// The hold ends when the state says the same (the agent stopped and nobody acts on it), when a question comes, when the
// agent entered a status after the read turn ended (a new turn), or after HOLD_MS.
export function readKept(hold: ReadHold, task: Task, now = Date.now()) {
  if (now - hold.held >= HOLD_MS) return false;
  if (task.attention_ack === 'answer' || present(task.asks) || task.agent_status === 'blocked') return false;
  if (present(task.since) && Number(task.since) > hold.at + SAME_TURN_S) return false;
  const confirmed = task.agent_status !== 'working' && task.attention_actor !== 'you';
  return !confirmed;
}

// The read is held from the end of the turn read: the live status's time, else the row's.
export function holdRead(task: Task, live: LiveStatus | null | undefined, now = Date.now()) {
  const at = live && live.value !== 'working' ? live.at : Number(task.since) || 0;
  readHolds.set({ holds: { ...readHolds.get().holds, [task.path]: { at, held: now } } });
}

// The rows as the page shows them: a card read at its turn's end stays looked at while its hold is kept.
export function heldReads(tasks: Task[], now = Date.now()): Task[] {
  const { holds } = readHolds.get();
  if (!Object.keys(holds).length) return tasks;
  let ended = false;
  const kept: Record<string, ReadHold> = {};
  const shown = tasks.map((task) => {
    const hold = holds[task.path];
    if (!hold) return task;
    if (!readKept(hold, task, now)) {
      ended = true;
      return task;
    }
    kept[task.path] = hold;
    return lookedView(task);
  });
  if (ended || Object.keys(kept).length !== Object.keys(holds).length) readHolds.set({ holds: kept });
  return shown;
}
