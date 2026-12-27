import type { Message } from './types.ts';

// What the server sends of a conversation that changed (chatDelta, core/conversation/delta.ts): the
// messages to drop from the head of those shown, how many of the rest to keep, the ones to append,
// and what the result must be (its count, its first and last ids).
export type Delta = { reset?: boolean; drop: number; keep: number; messages: Message[]; count: number; first?: unknown; last?: unknown; source?: string; starting?: boolean };

// The messages shown once the delta is applied; null when they are not the ones the server has
// (the chat showed another read than the one the delta was made from): the caller reads them all again.
export function applyDelta(shown: Message[], delta: Delta): Message[] | null {
  const merged = (delta.reset ? [] : shown.slice(delta.drop).slice(0, delta.keep)).concat(delta.messages);
  if (merged.length !== delta.count) return null;
  const edge = (message: Message | undefined) => message?.id ?? null;
  if ('first' in delta && edge(merged[0]) !== (delta.first ?? null)) return null;
  if ('last' in delta && edge(merged[merged.length - 1]) !== (delta.last ?? null)) return null;
  return merged;
}
