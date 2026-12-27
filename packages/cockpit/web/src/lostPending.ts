import type { Message } from './types.ts';

export const LOST_MS = 60000;

// A message whose thread's fork starts (#1862), or waits for a place among those running: omac keeps it, given once it runs.
export const threadOpening = (message: Message) => message.state === 'opening' || message.state === 'full';

export const lostPending = (pending: Message[], now: number, idleSince: number) => {
  const late = (message: Message) =>
    !['lost', 'sending', 'held', 'waiting'].includes(message.state ?? '') && !threadOpening(message) && now - Math.max((message.time ?? 0) * 1000, idleSince) >= LOST_MS;
  return pending.some(late) ? pending.map((message) => (late(message) ? { ...message, state: 'lost' } : message)) : pending;
};

// A text whose feedback job failed (started after it was sent) is lost at once (#614).
export const failedPending = (pending: Message[], failedStarted: number) => {
  const failed = (message: Message) => message.state !== 'lost' && message.state !== 'held' && failedStarted > 0 && (message.time ?? 0) <= failedStarted;
  return pending.some(failed) ? pending.map((message) => (failed(message) ? { ...message, state: 'lost' } : message)) : pending;
};

// A text the server refused stays in the chat, not delivered, with its reason (#1152); a send that never left (a double
// tap, the demo) goes, the first one is still there.
export const refusedPending = (pending: Message[], id: Message['id'], reason: string) =>
  reason ? pending.map((message) => (message.id === id ? { ...message, state: 'lost', detail: reason } : message)) : pending.filter((message) => message.id !== id);

// The texts that went to the agent and await its answer: what shows it at work before its hook says so (Conversation's
// `hoping`). A message held until the turn ends (omac's notices queued for days among them), a lost one one waiting for a
// card action or for its thread to start has not gone: it never says the agent works.
const gone = (message: Message) => !['lost', 'held', 'waiting'].includes(message.state ?? '') && !threadOpening(message);
export const awaitingAnswer = (pending: Message[] | undefined) => (pending ?? []).filter(gone).length;

// Whether one of them, or one its thread starts for, awaits an answer in its thread apart (#1992): the thread shows its
// companion at work from the send on.
export const threadAsked = (pending: Message[]) => pending.some((message) => gone(message) || threadOpening(message));

// How long a text of yours is taken as read by an agent that says nothing yet.
export const HOPE_MS = 30000;

// Whether the thread apart whose LAST entry this is was just given your message, read in its transcript a second or two before
// the Core says it works: its live line stays meanwhile. SEEN: the message it was last seen at work on.
export const threadTaken = (last: { kind: string; message: Message } | undefined, seen: Message['id'] | undefined, now: number) =>
  last?.kind === 'you' && last.message.id !== seen && now - (last.message.time ?? 0) * 1000 < HOPE_MS;

// The last of them: the thread it went to is the one being answered. An old lost text, kept on this device only, hid the
// live line of every thread.
export const lastGone = (pending: Message[] | undefined) => (pending ?? []).filter(gone).pop();
