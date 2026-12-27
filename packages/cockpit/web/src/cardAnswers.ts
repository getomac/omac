import { CHAT_CARD, type AnsweredCards, answeredCard, failedCard, slidCard, takenCard } from './decisionDeck.ts';
import { type Store, createStore } from './store.ts';

// What the cockpit keeps of the decision cards in memory, wherever one shows (#2083: a project's home, To do, a thread's
// tasks, the Agents view, a task's chat): those answered (decisionDeck.ts), by `proposal:ID` or `point:ID`, the texts begun
// on each, and the last thing done, said for a moment. A demo gives its own (CardStore).
export type CardState = { answered: AnsweredCards; drafts: Record<string, Record<string, unknown>>; said: { text: string; root: string } | null };
export const newCardStore = () => createStore<CardState>({ answered: {}, drafts: {}, said: null });
// A point's key; a question drawn from its chat keeps the chat's own.
export const pointKey = (id: string) => (id.startsWith(CHAT_CARD) ? id : `point:${id}`);

const SAID_MS = 2600;
let saidOnce: ReturnType<typeof setTimeout> | undefined;
export function sayDone(store: Store<CardState>, text: string, root: string) {
  if (!text) return;
  clearTimeout(saidOnce);
  store.set({ said: { text, root } });
  saidOnce = setTimeout(() => store.set({ said: null }), SAID_MS);
}

export const slid = (store: Store<CardState>, key: string) => store.set({ answered: slidCard(store.get().answered, key) });
export const clearDrafts = (store: Store<CardState>, key: string) => {
  const { [key]: _sent, ...drafts } = store.get().drafts;
  store.set({ drafts });
};

// An answer sent from the card KEY: it leaves at once (GONE: with no slide to wait for) and comes back if it is not taken
// (ACTION throws, or says false). AGAIN: how it is sent again, and the card OF whose text it was, when they are not its own. DONE is said once it is; a proposal's, whose run goes on, once that run ends (useFollowCards).
export type CardWords = { doing: string; done?: string };
export async function answerCard<T>(store: Store<CardState>, key: string, { answer, root, words, gone, again }: { answer: string; root: string; words?: CardWords; gone?: boolean; again?: { of: string; run: () => Promise<unknown> } }, action: () => Promise<T>): Promise<T> {
  const change = (next: AnsweredCards) => store.set({ answered: next });
  change(answeredCard(store.get().answered, key, { answer, root, doing: words?.doing ?? '', gone }));
  try {
    const result = await action();
    if (result === false) change(failedCard(store.get().answered, key, ''));
    else {
      change(takenCard(store.get().answered, key));
      clearDrafts(store, key);
      if (words?.done) sayDone(store, words.done, root);
    }
    return result;
  } catch (error) {
    const of = again?.of ?? key;
    AGAIN.set(key, { of, drafts: store.get().drafts[of], run: again?.run ?? (() => answerCard(store, key, { answer, root, words, gone: false }, action)) });
    change(failedCard(store.get().answered, key, (error as Error).message));
    throw error;
  }
}

const AGAIN = new Map<string, { of: string; drafts: Record<string, unknown> | undefined; run: () => Promise<unknown> }>();
// The answer of the card KEY that did not go, to send again as it was, once; undefined when what is written on the card is
// no longer what it sent.
export function answerAgain(store: Store<CardState>, key: string): (() => Promise<unknown>) | undefined {
  const last = AGAIN.get(key);
  if (!last || last.drafts !== store.get().drafts[last.of]) return undefined;
  return () => {
    AGAIN.delete(key);
    return last.run();
  };
}

// A question answered from its chat (CHAT_KEY) and the same as the lists have it (POINT): one send, one outcome for both,
// from wherever it is sent again.
export function answerAsked(store: Store<CardState>, asked: { chatKey: string; point?: { id: string; root: string }; words?: CardWords; gone?: boolean }, send: () => Promise<unknown>): Promise<unknown> {
  const { chatKey, point, words, gone } = asked;
  const again = { of: chatKey, run: () => answerAsked(store, { ...asked, gone: true }, send) };
  const sent = answerCard(store, chatKey, { answer: 'answer', root: '', gone, again }, send);
  if (point) void answerCard(store, pointKey(point.id), { answer: 'answer', root: point.root, words, gone: true, again }, () => sent).catch(() => undefined);
  return sent;
}

// A question of a chat answered, let go by its chat: nothing else follows it.
export const forgetCard = (store: Store<CardState>, key: string) => {
  const { [key]: _answered, ...answered } = store.get().answered;
  store.set({ answered });
};
