import type { Message } from './types.ts';

export type Entry = { kind: 'agent' | 'you' | 'note' | 'omac' | 'plan'; message: Message; tools: Message[] };

// The entries of the messages already shown, by the message that heads each one (the first
// tool of an agent's run of tools without a text). A message object that comes back from a
// delta of the chat with the same tools gets the same Entry object, so the memoized Row or
// Plan showing it keeps its nodes: a line appended redraws only itself.
const known = new WeakMap<Message, Entry[]>();

const headOf = (entry: Entry) => (entry.kind === 'agent' && !entry.message.text && entry.tools.length ? entry.tools[0] : entry.message);

// A sub-agent's report and a ! command's output are cards of their own: the tools run after them head a new entry.
const takesTools = (entry: Entry | undefined) => !!entry && entry.kind === 'agent' && entry.message.role !== 'handback' && !entry.message.shell;

const sameTools = (a: Message[], b: Message[]) => a.length === b.length && a.every((tool, index) => tool === b[index]);

function remembered(entry: Entry): Entry {
  const head = headOf(entry);
  const entries = known.get(head) ?? [];
  const same = entries.find((other) => other.kind === entry.kind && other.message === entry.message && sameTools(other.tools, entry.tools))
    ?? entries.find((other) => other.kind === entry.kind && other.kind === 'agent' && !entry.message.text && other.message.id === entry.message.id
      && other.message.time === entry.message.time && sameTools(other.tools, entry.tools));
  if (same) return same;
  known.set(head, [...entries.filter((other) => other.kind !== entry.kind), entry]);
  return entry;
}

export function entriesOf(messages: Message[]): Entry[] {
  const entries: Entry[] = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      let last = entries[entries.length - 1];
      if (!takesTools(last)) {
        last = { kind: 'agent', message: { id: message.id, role: 'assistant', text: '', time: message.time }, tools: [] };
        entries.push(last);
      }
      last!.tools.push(message);
      if (message.plan) entries.push({ kind: 'plan', message, tools: [] });
      continue;
    }
    const kind = message.role === 'user' ? 'you' : message.role === 'note' || message.role === 'omac' ? message.role : 'agent';
    entries.push({ kind, message, tools: [] });
  }
  return entries.map(remembered);
}

// An answer of the agent reads as one: it ends at its last row with words before your next message (or an omac line), or at
// the conversation's end once the agent stopped. That row alone carries Copy, for the whole answer, and its time.
export function replyEnds(entries: Entry[], open: boolean): (string | undefined)[] {
  const ends: (string | undefined)[] = [];
  let said: string[] = [];
  let last = -1;
  const close = () => {
    if (last >= 0) ends[last] = said.join('\n\n');
    said = [];
    last = -1;
  };
  entries.forEach((entry, index) => {
    if (entry.kind === 'you' || entry.kind === 'omac') return close();
    if (entry.kind !== 'agent' || !entry.message.text || entry.message.shell || entry.message.role === 'handback') return;
    said.push(entry.message.text);
    last = index;
  });
  if (!open) close();
  return ends;
}

// The exchange each entry belongs to (#1745): the index of the message of yours that opened it, which runs until your next
// one; -1 before your first. A ! command of yours stays in the exchange it was typed in.
export function exchangeHeads(entries: Entry[]): number[] {
  let head = -1;
  return entries.map((entry, index) => {
    if (entry.kind === 'you' && !String(entry.message.text ?? '').startsWith('!')) head = index;
    return head;
  });
}
