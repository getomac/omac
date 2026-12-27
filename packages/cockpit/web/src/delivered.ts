import type { Message } from './types.ts';

const normalized = (text: string) =>
  text.split('\n').filter((line) => !/^(Image: \S+|\(image\))$/.test(line.trim())).join(' ').split(/\s+/).filter(Boolean).join(' ');

// Seconds of clock difference allowed between omac's queue and the transcript.
const SINCE_SLACK = 5;

// The transcript keeps the text sent, followed by the [omac] lines omac appends on delivery (packages/agents/core/shell.ts, packages/code/core/digest.ts).
const sameText = (arrived: string, said: string) => arrived === said || arrived.startsWith(`${said} [omac] `);

// A message omac held for the agent starts with [omac]: the transcript shows it as omac's, one message per [omac] line
// (omacBlocks, packages/conversation/core/conversation/transcript.ts), its first one without the prefix.
const omacHead = (text: string) => (text.startsWith('[omac] ') ? normalized(text.slice(7).split('\n[omac] ')[0]) : null);

const arrivedAs = (known: Message, said: string, head: string | null) =>
  (known.role === 'user' && sameText(normalized(known.text), said)) || (head !== null && known.role === 'omac' && normalized(known.text) === head);

// The pending messages of yours the transcript does not show yet. Each one waits for a message
// of the same text written after the one that was last when it was sent (`after`, its id): a
// count of the same texts would be wrong once the oldest leave the messages the chat keeps.
// Two pending messages of the same text take a transcript message each, each its own thread's (#2001). The same array when
// nothing arrived.
export function undelivered(pending: Message[], messages: Message[]): Message[] {
  const taken = new Set<number>();
  const moved = new Map<string, string | number>();
  let changed = false;
  const left: Message[] = [];
  for (const message of pending) {
    const said = normalized(message.text);
    const sentTo = `${message.thread ?? ''} ${said}`;
    const elsewhere = (known: Message) => !!message.thread && !!known.thread && known.thread !== message.thread;
    const head = omacHead(message.text);
    const anchor = moved.get(sentTo) ?? message.after;
    let from = anchor === null || anchor === undefined ? 0 : messages.findIndex((known) => known.id === anchor) + 1;
    // A held message's anchor is the chat's last message when the cockpit first saw it in omac's queue, which can be after
    // its delivery (the transcript written before the queue let it go): it is looked for from when it left, too.
    if (message.since !== undefined) {
      const left = messages.findIndex((known) => known.time !== undefined && known.time >= message.since! - SINCE_SLACK);
      if (left >= 0 && left < from) from = left;
    }
    let found = -1;
    for (let at = from; at < messages.length && found < 0; at += 1) {
      if (!taken.has(at) && !elsewhere(messages[at]) && arrivedAs(messages[at], said, head)) found = at;
    }
    if (found >= 0) {
      taken.add(found);
      changed = true;
      const id = messages[found].id;
      if (id !== undefined) moved.set(sentTo, id);
    } else if (anchor !== message.after) {
      changed = true;
      left.push({ ...message, after: anchor });
    } else left.push(message);
  }
  return changed ? left : pending;
}
