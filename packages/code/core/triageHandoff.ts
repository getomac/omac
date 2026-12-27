// omac — the delivery of the items the incoming triage handed to a project's companion (#1885, docs/TRIAGE.md § 8). The
// triage (packages/conversation/core/triage.ts) decides which items go where; this pass, run by the server every minute
// (register.ts, worker handoffs), sends them: first the items left without an answer past OMAC_TRIAGE_HANDOFF_HOURS go
// back to their triage (handBack), then each project gets ONE message for its items of the pass, the way companion_tell
// sends (sendFeedback: queued until the companion's turn ends, never interrupting it, the companion started if it
// sleeps). A project whose companion is gone keeps its items: handBack gives them back to the triage in time.

import type { DatabaseSync } from 'node:sqlite';
import { db, omac } from '@omac/base/state.ts';
import { tableRows } from '@omac/base/store.ts';
import { handBack, handoffMessage, handoffsDue, markDelivered } from '@omac/conversation/triage.ts';

export type HandoffHands = {
  db: () => DatabaseSync;
  tasks: () => Promise<Record<string, unknown>[]>;
  template: () => Promise<string>;
  tell: (path: string, text: string) => Promise<unknown>;
  now: () => number;
};

const HANDS: HandoffHands = {
  db,
  tasks: async () => tableRows(db(), 'tasks'),
  template: async () => {
    const answer = await omac(['prompts', '--text', 'triage-handoff'], { timeout: 30 });
    if (answer.code !== 0) throw new Error(`prompt triage-handoff: ${answer.out || `exit ${answer.code}`}`);
    return String(answer.stdout ?? answer.out).replace(/\n+$/, '');
  },
  tell: async (path, text) => (await import('./mcpTools.ts')).sendFeedback(path, text),
  now: () => Date.now() / 1000,
};

// One pass: the items given back, then one message per project delivered. The number of messages sent. A project whose
// companion cannot be told is logged and skipped, its items left undelivered (signalled « never delivered » in time);
// the others still get theirs.
export async function handoffPass(hands: HandoffHands = HANDS): Promise<number> {
  const database = hands.db();
  handBack(database, hands.now());
  const due = handoffsDue(database);
  if (!due.length) return 0;
  const companions = new Map((await hands.tasks()).filter((task) => task.orchestrator === '1' && task.path).map((task) => [String(task.root), String(task.path)]));
  const template = await hands.template();
  let sent = 0;
  for (const handoff of due) {
    const path = companions.get(handoff.project);
    if (!path) continue;
    try {
      await hands.tell(path, handoffMessage(handoff, template));
    } catch (error) {
      console.error(`handoffs: ${handoff.label} not told: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    markDelivered(database, handoff.items.map((item) => item.id), hands.now());
    sent++;
  }
  return sent;
}
