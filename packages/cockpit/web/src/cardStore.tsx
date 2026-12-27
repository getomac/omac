import { type RefObject, createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { type CardState, type CardWords, newCardStore, sayDone, slid } from './cardAnswers.ts';
import { type CardRun, type ExitSide, awayCards, doingNow, followedCards } from './decisionDeck.ts';
import { type Store, useSelector } from './store.ts';

export * from './cardAnswers.ts';

// The cards' state (cardAnswers.ts) as the views read it.

const shared = newCardStore();
export const CardStore = createContext<Store<CardState>>(shared);
export const useCardStore = () => useContext(CardStore);

const sameKeys = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((key) => b.has(key));
// The cards that hold no place any more.
export const useAwayCards = () => useSelector(useCardStore(), (state) => awayCards(state.answered), sameKeys);
export const useAnswered = (key: string) => useSelector(useCardStore(), (state) => state.answered[key]);
export const useDoing = (roots: string[]) => useSelector(useCardStore(), (state) => doingNow(state.answered, roots));
export const useSaid = (roots: string[]) => useSelector(useCardStore(), (state) => (state.said && roots.includes(state.said.root) ? state.said.text : ''));

// The cards answered followed in the data that lists them: LISTED, the keys that wait; RUNS, where each proposal stands.
// ENDED names what a run that ended well did.
export function useFollowCards(listed: Set<string>, runs: Map<string, CardRun>, { failure, ended }: { failure: string; ended: (key: string) => string }) {
  const store = useCardStore();
  const answered = useSelector(store, (state) => state.answered);
  useEffect(() => {
    const next = followedCards(answered, listed, runs, failure);
    if (next === answered) return;
    const done = Object.keys(answered).find((key) => !next[key] && !answered[key].error && runs.get(key)?.state === 'done');
    store.set({ answered: next });
    if (done) sayDone(store, ended(done), answered[done].root);
  });
}

// A text begun on the card KEY, kept while the page lives: closed, answered in vain or opened elsewhere, it is still there.
export function useDraft<T>(key: string, name: string, initial: T): [T, (value: T | ((now: T) => T)) => void] {
  const store = useCardStore();
  const value = useSelector(store, (state) => (state.drafts[key] && name in state.drafts[key] ? (state.drafts[key][name] as T) : initial), Object.is);
  const set = (next: T | ((now: T) => T)) => {
    const { drafts } = store.get();
    const now = drafts[key] && name in drafts[key] ? (drafts[key][name] as T) : initial;
    store.set({ drafts: { ...drafts, [key]: { ...drafts[key], [name]: typeof next === 'function' ? (next as (now: T) => T)(now) : next } } });
  };
  return [value, set];
}

// How a card answers: ANSWER names the answer (accept, refuse, later…: decisionDeck.ts gives its side), ACTION sends it,
// WORDS say what goes on meanwhile. The action's value comes back; false means it was not taken.
export type Leave = <T>(answer: string, action: () => Promise<T>, words?: CardWords) => Promise<T>;
export const CardLeave = createContext<Leave | null>(null);
const asIs: Leave = (_answer, action) => action();
// The way a card's buttons answer: in a list, in large or in To do the card leaves at the click and comes back if the
// answer fails; elsewhere (a chat), the answer is only sent.
export const useLeave = (): Leave => useContext(CardLeave) ?? asIs;


// The end of a card's slide is the end of its animations, whatever ends them (run, cut short, or none at all: less motion,
// a hidden page), so a place is never held.
export const animated = async (element: HTMLElement) => {
  if (document.hidden) return;
  await Promise.allSettled(element.getAnimations().map((one) => one.finished));
};
// The side the card KEY, drawn alone in ELEMENT, slides off to, '' while it stands; ON_SLID as its place gets free.
export function useSlideOff(element: RefObject<HTMLElement | null>, key: string, onSlid: () => void): ExitSide | '' {
  const store = useCardStore();
  const card = useAnswered(key);
  const side = card && !card.gone && !card.error ? card.side : '';
  const end = useRef(onSlid);
  end.current = onSlid;
  useLayoutEffect(() => {
    if (!side || !element.current) return undefined;
    let current = true;
    void animated(element.current).then(() => current && end.current());
    return () => {
      current = false;
    };
  }, [side, key, element]);
  // Gone from the page in the middle of it: nothing slides any more.
  useEffect(() => () => slid(store, key), [store, key]);
  return side;
}
