// The one reading queue of the cockpit (#1889): what is read now, what waits, and which conversation reads its new replies
// by itself. Pure: the player applies these steps and does the sound.

export type ListenItem = {
  /** The id of the row that ends the reply (replyEnds), unique across the cockpit with its conversation. */
  key: string;
  /** The conversation it is from, as the host names it. */
  chat: string;
  text: string;
  /** When the reply was written, shown as "Reply of HH:MM". */
  when: string;
};

export type ListenStatus = 'idle' | 'loading' | 'playing' | 'paused';

export type ListenQueue = {
  current: ListenItem | null;
  waiting: ListenItem[];
  status: ListenStatus;
  /** The sentence being read, from 0, and how many the reply has. */
  sentence: number;
  sentences: number;
  /** The conversation whose new replies are read as they end, and the reply ends it had already shown. */
  auto: { chat: string; seen: string[] } | null;
};

export const EMPTY_QUEUE: ListenQueue = { current: null, waiting: [], status: 'idle', sentence: 0, sentences: 0, auto: null };

const start = (queue: ListenQueue, item: ListenItem | null, waiting: ListenItem[]): ListenQueue =>
  item ? { ...queue, current: item, waiting, status: 'loading', sentence: 0, sentences: 0 } : { ...queue, current: null, waiting: [], status: 'idle', sentence: 0, sentences: 0 };

/** Listen to a reply now: it replaces the one being read, and what waited is dropped. The same one again pauses or resumes it. */
export function listen(queue: ListenQueue, item: ListenItem): ListenQueue {
  if (queue.current?.key === item.key && queue.status !== 'idle') return toggle(queue);
  return start(queue, item, []);
}

export function toggle(queue: ListenQueue): ListenQueue {
  if (queue.status === 'playing' || queue.status === 'loading') return { ...queue, status: 'paused' };
  if (queue.status === 'paused') return { ...queue, status: 'playing' };
  return queue;
}

/** The next reply waiting, or the end. A reply that finished reading goes the same way. */
export const next = (queue: ListenQueue): ListenQueue => start(queue, queue.waiting[0] ?? null, queue.waiting.slice(1));

export const stop = (queue: ListenQueue): ListenQueue => start(queue, null, []);

export const playing = (queue: ListenQueue, sentence: number, sentences: number): ListenQueue =>
  queue.current ? { ...queue, status: queue.status === 'paused' ? 'paused' : 'playing', sentence, sentences } : queue;

/** Read the new replies of CHAT as they end. ENDS are the reply ends it shows now: those are not read, only the ones after. */
export const autoOn = (queue: ListenQueue, chat: string, ends: string[]): ListenQueue => ({ ...queue, auto: { chat, seen: ends } });

export const autoOff = (queue: ListenQueue): ListenQueue => ({ ...queue, auto: null });

/**
 * A conversation shows its reply ends (replyEnds, which gives none to a reply still being written): those of the auto
 * conversation not seen yet are read, after the one being read, in order. Any other conversation changes nothing.
 */
export function heard(queue: ListenQueue, chat: string, ends: ListenItem[]): ListenQueue {
  if (queue.auto?.chat !== chat) return queue;
  const fresh = ends.filter((end) => !queue.auto!.seen.includes(end.key));
  if (!fresh.length) return queue;
  const auto = { chat, seen: [...queue.auto.seen, ...fresh.map((end) => end.key)] };
  const known = new Set([queue.current?.key, ...queue.waiting.map((item) => item.key)]);
  const added = fresh.filter((end) => !known.has(end.key));
  if (queue.status === 'idle') return start({ ...queue, auto }, added[0] ?? null, added.slice(1));
  return { ...queue, auto, waiting: [...queue.waiting, ...added] };
}
