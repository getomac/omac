// omac — which thread a message of yours goes to, the one rule of the Core and of the cockpit (#2001). A reply names its
// thread (its id) when the companion's threads run apart; it also quotes the first line of the message that opened it,
// all that ties it to its thread in the companion's main conversation, in the replies written before #2001, and in one
// given back to that conversation (heldToMain).
// No import: the page bundles this file as the server runs it.

// `> its line` (cut with …), a blank line, then the reply.
const REPLY_QUOTE = /^> (.+)\n\n/;
const QUOTE_CHARS = 80;

// A text's first line, without the marks of a heading, a list or a quote: a reply to a root that was itself a reply
// quotes its words, not « > > ».
export const firstLine = (text: string) => text.split('\n').map((line) => line.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean)?.slice(0, 200) ?? '';

export const quotesThread = (text: string) => REPLY_QUOTE.test(text);
export const unquoted = (text: string) => text.replace(REPLY_QUOTE, '');

// TEXT written in the thread that ROOT (its first message, or the line of the request that opened it) opened.
export function replyText(root: string, text: string): string {
  const line = firstLine(root);
  const quote = line.length > QUOTE_CHARS ? `${line.slice(0, QUOTE_CHARS).trimEnd()}…` : line;
  return `> ${quote}\n\n${text.trim()}`;
}

// Whether MESSAGE answers the thread ROOT opened: by the thread it names, else by its quote.
export function answersThread(message: { text: string; thread?: string }, root: { text: string; thread?: string }): boolean {
  if (message.thread) return message.thread === root.thread;
  const quote = firstLine(REPLY_QUOTE.exec(message.text)?.[1]?.replace(/…$/, '') ?? '');
  return !!quote && firstLine(root.text).startsWith(quote);
}

// The thread a text that names none answers, among HEADS (each thread's id and first line): the latest one it quotes.
export const replyTo = (text: string, heads: Map<string, string>): string | null =>
  [...heads].reverse().find(([, line]) => answersThread({ text }, { text: line }))?.[0] ?? null;

// The message of MESSAGES that opened the last thread of EXCHANGES (by that message's id): the latest one not closed by hand.
export function latestThread<M extends { id?: string | number; time?: number }>(messages: M[], exchanges: Record<string, { archived?: boolean }>): M | null {
  const roots = messages.filter((message) => exchanges[String(message.id)] && !exchanges[String(message.id)].archived);
  return roots.reduce<M | null>((last, one) => (!last || (one.time ?? 0) >= (last.time ?? 0) ? one : last), null);
}
