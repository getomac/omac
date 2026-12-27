import type { Entry } from './entries.ts';
import type { Message } from './types.ts';

// A conversation drawn in threads (#1767): the host says which runs of messages each thread holds (its SPANS, first and
// last id in the transcript's order, its first message the thread's own); this lays the entries out. A thread stands where
// its first message is, with every entry of its spans, a later one too (a return that came back to it); an entry in no
// thread stays where it is, loose. A reply in a thread the host has not placed yet (#1788: sent from the thread, the Core
// not read again) goes to the thread it answers (REPLIES_TO, the host's rule), with what follows it until your next
// message or a notice: its AHEAD, never shown loose even for a moment. Likewise what the agent said or did under a thread
// and that no thread holds yet (its tools of the turn under way, the Core not read again) goes to that thread as AHEAD,
// until your next message or a notice; not what it says on its own long after (QUIET_SECONDS: the morning's).
// THREAD: the session of its own it runs in, if any: its messages say it themselves (mergeThreads), whatever the spans, read a
// moment before, say of where they stand among the others'.
export type ThreadSpans = { root: string; spans: [string, string][]; thread?: string };
export type RepliesTo = (message: Message, root: Message) => boolean;
export type Block = { kind: 'loose'; entry: number } | { kind: 'thread'; root: string; head: number; replies: number[]; ahead: number[] };
type ThreadBlock = Extract<Block, { kind: 'thread' }>;

export const QUIET_SECONDS = 30 * 60;

export function threadBlocks(entries: Entry[], messages: Message[], threads: ThreadSpans[], repliesTo?: RepliesTo): Block[] {
  const order = new Map<string, number>();
  messages.forEach((message, index) => order.set(String(message.id), index));
  const placed = threads.flatMap((thread) => thread.spans.flatMap(([first, last]) => {
    const from = order.get(first);
    return from === undefined ? [] : [{ root: thread.root, apart: !!thread.thread, from, to: order.get(last) }];
  }));
  // The threads are read again as the chat moves, often a little later than it (a turn under way): a span then ends on a
  // message the chat has not shown yet. It holds everything shown from its first message on, up to the next span; dropped,
  // the turn's replies fell out of the open thread until the turn ended (#1831).
  const ranges = placed.map(({ root, apart, from, to }) => ({
    root, apart, from,
    to: to ?? Math.min(messages.length, ...placed.filter((other) => other.from > from).map((other) => other.from)) - 1,
  }));
  // An entry is placed by its head message, or its first tool when it has no message of its own.
  const at = (entry: Entry) => order.get(String(entry.message.id)) ?? order.get(String(entry.tools[0]?.id)) ?? -1;
  const threadOf = (index: number, own: string | undefined) => (own && threads.find((thread) => thread.thread === own)?.root)
    || (index < 0 ? undefined : ranges.find((range) => !range.apart && index >= range.from && index <= range.to)?.root);
  const blocks: Block[] = [];
  const byRoot = new Map<string, ThreadBlock>();
  let following: ThreadBlock | null = null;
  let under: ThreadBlock | null = null;
  let last = 0;
  let yours = '';
  let before = -1;
  const joinedTo = (id: string) => !!yours && (id === yours || id.startsWith(`${yours}.omac`));
  entries.forEach((entry, index) => {
    const where = at(entry);
    const root = threadOf(where, entry.message.thread ?? entry.tools[0]?.thread);
    const time = entry.message.time ?? entry.tools[0]?.time ?? 0;
    const quiet = !!time && !!last && time - last > QUIET_SECONDS;
    if (time) last = time;
    if (entry.kind === 'you') yours = String(entry.message.id);
    // What omac joined to your message (its id, e.g. the shell rules) is part of it, not a notice: it ends nothing.
    const joined = entry.kind === 'omac' && joinedTo(String(entry.message.id));
    // A notice the chat hides (omac's messages off) ends the thread above it as one it shows does.
    if (messages.slice(before + 1, Math.max(where, 0)).some((one) => one.role === 'omac' && !joinedTo(String(one.id)))) {
      following = null;
      under = null;
    }
    if (where >= 0) before = where;
    if (root === undefined && joined && (following || under)) {
      const holder = (following ?? under)!;
      holder.replies.push(index);
      holder.ahead.push(index);
      return;
    }
    if (root === undefined) {
      if (entry.kind === 'you' || entry.kind === 'omac' || quiet) under = null;
      else if (under && !following) {
        under.replies.push(index);
        under.ahead.push(index);
        return;
      }
      if (entry.kind === 'you') following = repliesTo ? answered(entry.message, [...byRoot.values()].map((block) => entries[block.head].message), repliesTo, (one) => byRoot.get(String(one.id)) ?? null) : null;
      else if (entry.kind === 'omac') following = null;
      if (following) {
        following.replies.push(index);
        following.ahead.push(index);
        under = following;
        return;
      }
      return void blocks.push({ kind: 'loose', entry: index });
    }
    following = null;
    const known = byRoot.get(root);
    if (known) {
      under = known;
      known.replies.push(index);
      if (!ranges.some((range) => range.root === root && where >= range.from && where <= range.to)) known.ahead.push(index);
      return;
    }
    if (String(entry.message.id) !== root) {
      under = null;
      return void blocks.push({ kind: 'loose', entry: index });
    }
    const block: Block = { kind: 'thread', root, head: index, replies: [], ahead: [] };
    byRoot.set(root, block);
    blocks.push(block);
    under = block;
  });
  return blocks;
}

// The thread MESSAGE answers among ROOTS, the latest one first, as PICK has it.
function answered<T>(message: Message, roots: Message[], repliesTo: RepliesTo, pick: (root: Message) => T | null): T | null {
  const root = [...roots].reverse().find((one) => repliesTo(message, one));
  return root ? pick(root) : null;
}

// What you sent and the transcript does not show yet (#1788): a reply in a thread waits in that thread (BY_ROOT, the
// first message's id), the rest loose under the conversation.
export function placePending(pending: Message[], roots: Message[], repliesTo: RepliesTo | undefined): { loose: Message[]; byRoot: Map<string, Message[]> } {
  const loose: Message[] = [];
  const byRoot = new Map<string, Message[]>();
  for (const message of pending) {
    const root = repliesTo ? answered(message, roots, repliesTo, (one) => String(one.id)) : null;
    if (root === null) loose.push(message);
    else byRoot.set(root, [...(byRoot.get(root) ?? []), message]);
  }
  return { loose, byRoot };
}

// What the THREAD whose session is its own wrote ('' : the main conversation, #1992); all of MESSAGES when none runs apart.
export const threadMessages = (messages: Message[], thread: string): Message[] =>
  messages.some((message) => message.thread) || thread ? messages.filter((message) => (message.thread ?? '') === thread) : messages;

// What a thread says ahead of the Core's count (#1788): its entries placed ahead (AHEAD, indexes of ENTRIES) that say
// something, yours or the agent's, then what you sent to it still WAITING; LAST, the latest of them, for its line.
export function repliesAhead(entries: Entry[], ahead: number[], waiting: Message[]): { count: number; last: Message | null } {
  const said = [...ahead.map((index) => entries[index]).filter((entry) => (entry.kind === 'you' || entry.kind === 'agent') && entry.message.text.trim()).map((entry) => entry.message), ...waiting];
  return { count: said.length, last: said[said.length - 1] ?? null };
}
