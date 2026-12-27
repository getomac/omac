import type { Message, Now, Todo } from './types.ts';

export type ChatHiding = { tools: boolean; omac: boolean };

const withoutOmacLines = (text: string) =>
  text.split('\n').filter((line) => !line.startsWith('[omac] ')).join('\n').trim();

export function agentAnswered(visible: Message[]): boolean {
  for (let index = visible.length - 1; index >= 0; index--) {
    if (!visible[index].shell) return visible[index].role !== 'user';
  }
  return false;
}

// A message of yours shown without its [omac] lines, the same object each time the same message
// is filtered: the row showing it keeps its nodes across the chat's deltas.
const stripped = new WeakMap<Message, Message>();

// ROOTS: the messages that opened a thread (a request omac handed opens one too, #1877), never hidden: its panel is drawn
// from its root.
export function visibleMessages(messages: Message[], hiding: ChatHiding, roots?: Set<string>): Message[] {
  if (!hiding.tools && !hiding.omac) return messages;
  const visible: Message[] = [];
  for (const message of messages) {
    if (hiding.tools && message.role === 'tool' && !message.plan) continue;
    if (hiding.omac && message.role === 'omac' && !roots?.has(String(message.id))) continue;
    if (hiding.omac && message.role === 'user') {
      const text = withoutOmacLines(message.text);
      if (!text && message.text) continue;
      if (text === message.text) visible.push(message);
      else {
        const shown = stripped.get(message) ?? { ...message, text };
        stripped.set(message, shown);
        visible.push(shown);
      }
      continue;
    }
    visible.push(message);
  }
  return visible;
}

type Timed = Pick<Message, 'time' | 'role' | 'shell'> & { text?: string };

const NOT_THE_AGENT = ['user', 'omac', 'note', 'handback'];

// The last message the agent itself wrote: not one of yours, of omac, a note, a sub-agent's report or a ! command.
function lastOfAgent(messages: Timed[]): Timed | undefined {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    if (!messages[at].shell && !NOT_THE_AGENT.includes(messages[at].role)) return messages[at];
  }
  return undefined;
}

// The agent's turn ended while its text streamed (now.kind text, packages/agents/lib/stream.ts): the transcript
// has caught up once a message the agent wrote after the text began is shown, as NowLine's live
// rule reads it. A message of yours, a note or a ! command arriving meanwhile says nothing of it.
export function streamSettled(messages: Timed[], since: number): boolean {
  const last = lastOfAgent(messages);
  return !!last?.time && last.time > since;
}

type Streamed = Pick<Now, 'kind' | 'text' | 'since' | 'textSince' | 'settling'>;

// When the text an agent streamed began: the text being written, or the one written before the
// tool or the thinking under way (textSince, packages/agents/lib/stream.ts).
export function streamedSince(now: Streamed | null): number | null {
  if (!now?.text) return null;
  const since = now.kind === 'text' ? now.since : now.textSince;
  return typeof since === 'number' ? since : null;
}

// The text an agent streamed that the transcript does not show yet, '' once it does: a message written after the text
// began, or, the text whole (settling, or a tool after it), the agent's last words since your message being that text
// (cameStreamed), whatever time the transcript gives them (#1839: else it was drawn twice, in the bubble and read).
export function streamedText(now: Streamed | null, messages: Timed[]): string {
  const since = streamedSince(now);
  if (since === null || streamSettled(messages, since)) return '';
  const text = now?.text ?? '';
  const whole = now?.kind !== 'text' || !!now.settling;
  return whole && cameStreamed(lastWords(messages), text) ? '' : text;
}

// The text of the last message the agent wrote in words (not a tool) since your last message, '' when none.
function lastWords(messages: Timed[]): string {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message.role === 'user') return '';
    if (!message.shell && message.role !== 'tool' && !NOT_THE_AGENT.includes(message.role)) return message.text ?? '';
  }
  return '';
}

const finished = (todos: Todo[]) => todos.length > 0 && todos.every((todo) => todo.status === 'completed');

export function bottomWorkList(messages: Message[], busy: boolean): Todo[] {
  let lastUserAt = -1;
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    if (messages[at].role === 'user' && lastUserAt < 0) lastUserAt = at;
    const todos = messages[at].todos;
    if (!todos) continue;
    if (!finished(todos)) return todos;
    return busy && lastUserAt < 0 ? todos : [];
  }
  return [];
}

const spaced = (text: string) => text.replace(/\s+/g, ' ').trim();

// Whether TEXT, a message the transcript shows, is the one STREAMED was writing out: STREAMED is the start of
// it, or a part of it when its head was cut (streamedTail, packages/agents/lib/stream.ts).
export function cameStreamed(text: string, streamed: string): boolean {
  const start = spaced(streamed).slice(0, 80);
  return !!start && spaced(text).includes(start);
}

/**
 * The message to write out word by word (#2053), of those the stream just added to BEFORE to make AFTER: the last text of
 * the agent among them. None (null) when nobody looks (VISIBLE), or when the chat only catches up with what was said
 * meanwhile (not LIVE: it opens, or its stream does again).
 */
export function arrivedText(before: Message[], after: Message[], { visible, live }: { visible: boolean; live: boolean }): string | null {
  if (!visible || !live || !before.length) return null;
  const known = new Set(before.map((message) => String(message.id)));
  const added = after.filter((message) => message.id !== undefined && !known.has(String(message.id)));
  const last = added.reverse().find((message) => !message.shell && message.role !== 'tool' && !NOT_THE_AGENT.includes(message.role) && message.text.trim());
  return last ? String(last.id) : null;
}

/**
 * From which character TEXT, a message of the agent just read, goes on being written: where the bubble that STREAMED it had
 * got to (SHOWN), the start when it came in one block (ARRIVED); null when it shows whole at once.
 */
export function writesFrom(text: string, { streamed, shown, arrived }: { streamed: string; shown: string; arrived: boolean }): number | null {
  if (cameStreamed(text, streamed)) return shown.length < streamed.length && text.startsWith(shown) ? shown.length : null;
  return arrived ? 0 : null;
}
