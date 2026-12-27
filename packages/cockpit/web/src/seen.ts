// A card looked at, before the state says so (#621): its move settled where the page shows it, and a card a look closes
// (attention_ack look) taken out of Needs you at once, the Core told it was seen.
import { act } from './api.ts';
import type { LiveStatus } from './Chat.tsx';
import { domains } from './data.ts';
import { lookMove, lookedView } from './model.ts';
import { holdRead, readAtTurnEnd } from './readHold.ts';
import type { Task } from './types.ts';
import { ui } from './ui.ts';

export function settle(task: Task) {
  const move = lookMove(task);
  if (move) ui.set({ moves: { ...ui.get().moves, [task.path]: move } });
}

// Opening a card a look closes (attention_ack look) takes it out of Needs you at once, before the state says so: an
// orchestrator moves to its seen stage, any other card is shown as nobody's to act on. A question stays (ack answer).
export const closesByLook = (task: Task) =>
  task.attention_ack ? task.attention_actor === 'you' && task.attention_ack === 'look' : task.stage === 'toi' && !!task.seen_stage && task.seen_stage !== '-';

// An answer read in the chat once the live status says its turn is over closes by look too (#1596), before the row says
// so; the look is kept on the page until the state confirms it (readHold.ts). A read during a turn records nothing.
export function look(task: Task, live?: LiveStatus | null) {
  const target = task.agent || task.pane;
  const readEnded = readAtTurnEnd(task, live);
  if (!target || !(closesByLook(task) || readEnded)) return;
  settle(task);
  if (live?.value !== 'working') holdRead(task, live);
  domains.set({ tasks: domains.get().tasks.map((known) => (known.path === task.path ? lookedView(known) : known)) });
  void act('seen', [target]);
}

