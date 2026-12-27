import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from './Button.tsx';
import { DOCK_ROOM, askFits } from './conversation/dock.ts';
import { type CardWords, answerAsked, pointKey, slid, useAnswered, useCardStore, useSlideOff } from './cardStore.tsx';
import { DecisionCard, useMore } from './DecisionCard.tsx';
import { DecisionLarge } from './DecisionLarge.tsx';
import { askAway } from './decisionDeck.ts';
import type { CardPoint } from './decisionPoints.ts';
import { t } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import { projectOfRoot } from './cardWords.ts';
import './AskCard.css';

// What an agent asks in its task's chat (#2083): its question, a plan, a permission, an answer or a delivery that did not
// go. Over the field, in the dock (ChatDock.tsx), the conversation read and scrolled above it; as high as --ask-height at
// most and never past the room between the header and the field, its words scrolling before its answers do; with little
// room, SHORT alone: what it is and its main answer. « Show in large » opens the whole of it as any decision
// (DecisionLarge.tsx). Answered, it leaves at once until the Core withdraws it, and is back with the reason if the answer did not go: the state of
// the decision cards (cardStore.tsx), which its row elsewhere (POINT) follows and tells.

// ANSWER sends what the user answers by the chat's own way: it throws what went wrong. LARGE: drawn in large.
export type AskParts = { large: boolean; answer: (send: () => Promise<unknown>) => Promise<boolean> };

// The question in little room (a phone's keyboard open): SHORT names it (WHOLE: never cut), its main answer sent as it is, or « Answer » in large.
export type AskShort = { title: string; label: string; icon: IconName; whole?: boolean; send?: () => Promise<unknown> };

// Whether CARD has little room: what the dock leaves it between the header and the field (dock.ts), its own height aside. As
// the keyboard moves, it is drawn again at once: the dock's parts are then placed from where they end (viewport.ts). The
// keyboard opened for a field of the card itself takes its room too: what is being written goes on in large (ON_WRITING).
function useLittleRoom(card: RefObject<HTMLElement | null>, onWriting: () => void): boolean {
  const [little, setLittle] = useState(false);
  const natural = useRef(0);
  const writing = useRef(onWriting);
  writing.current = onWriting;
  useLayoutEffect(() => {
    const element = card.current;
    const dock = element?.closest<HTMLElement>('.chat-dock');
    if (!element || !dock) return undefined;
    const measure = () => {
      const room = parseFloat(dock.parentElement?.style.getPropertyValue('--dock-room') ?? '') || Infinity;
      const others = ([...dock.children] as HTMLElement[]).filter((one) => one !== element && getComputedStyle(one).position !== 'absolute').reduce((sum, one) => sum + one.offsetHeight, 0);
      if (!element.classList.contains('short')) {
        const hidden = [...element.querySelectorAll<HTMLElement>('.ask-words, .plan-scroll')].reduce((sum, one) => sum + one.scrollHeight - one.clientHeight, 0);
        natural.current = element.scrollHeight + hidden;
      }
      element.style.setProperty('--ask-room', Number.isFinite(room) ? `${Math.max(0, room - others)}px` : '100%');
      return !askFits(room - others, natural.current);
    };
    const draw = () => {
      const next = measure();
      if (next && document.activeElement?.matches('textarea, input') && element.contains(document.activeElement)) writing.current();
      setLittle(next);
    };
    const now = () => flushSync(draw);
    const later = new ResizeObserver(draw);
    for (const one of dock.children) later.observe(one);
    dock.addEventListener(DOCK_ROOM, now);
    setLittle(measure());
    return () => {
      later.disconnect();
      dock.removeEventListener(DOCK_ROOM, now);
    };
  }, [card]);
  return little;
}

const WORDS = (): CardWords => ({ doing: t('card.doing.agent'), done: t('card.done.answer') });

export function AskCard({ chatKey, root, title, point, tone = 'accent', kind, hint, question, mono = false, note, short, after, whole, children }: {
  // The question's own key in this chat, its project and its task's TITLE; the POINT it is in the lists, once the Core has it.
  chatKey: string; root: string; title: string; point?: CardPoint; tone?: 'accent' | 'bad'; kind: string; hint?: ReactNode; question?: ReactNode; mono?: boolean; note?: ReactNode; short: AskShort;
  // What follows an answer taken; the answers alone, or the whole of it in large.
  after?: () => Promise<unknown>; whole?: (parts: AskParts) => ReactNode; children: (parts: AskParts) => ReactNode;
}) {
  const store = useCardStore();
  const card = useRef<HTMLElement>(null);
  const [large, setLarge] = useState(false);
  const [onField, setOnField] = useState(false);
  const open = (field = false) => {
    setOnField(field);
    setLarge(true);
  };
  const elsewhere = useAnswered(point ? pointKey(point.id) : '');
  const state = useAnswered(chatKey);
  const words = useRef<HTMLDivElement>(null);
  const more = useMore(words);
  const little = useLittleRoom(card, () => open(true));
  const side = useSlideOff(card, chatKey, () => slid(store, chatKey));
  const away = askAway(state, elsewhere);
  const error = state?.error || elsewhere?.error;
  // Answered from a list, it is answered here too: the lists forget it before this chat has read that it is.
  useEffect(() => {
    if (elsewhere?.taken && !state) store.set({ answered: { ...store.get().answered, [chatKey]: { ...elsewhere, gone: true, doing: '' } } });
  }, [elsewhere, state, store, chatKey]);
  useEffect(() => {
    if (away) setLarge(false);
  }, [away]);
  const answer = async (send: () => Promise<unknown>) => {
    try {
      await answerAsked(store, { chatKey, point, words: WORDS(), gone: large }, send);
      await after?.();
      return true;
    } catch {
      return false;
    }
  };
  if (away) return null;
  const opinion = point?.opinion ? <><b>{t('decision.opinion')}</b> {point.opinion}</> : undefined;
  return (
    <>
      <section ref={card} className={`ask-card ${tone}${little ? ' short' : ''}${side ? ` leave-${side}` : ''}`} id="said" aria-label={kind} inert={!!side}>
        {little ? (
          <div className="ask-short">
            <span className={`dot ${tone}`} aria-hidden="true" />
            <strong className={[error ? 'bad' : '', short.whole && !error ? 'whole' : ''].filter(Boolean).join(' ') || undefined} title={error || short.title}>{error || short.title}</strong>
            <Button tone="primary" onClick={() => (short.send ? void answer(short.send) : open())}><Glyph name={short.icon} />{short.label}</Button>
            <button type="button" className="ask-enlarge" aria-haspopup="dialog" aria-label={t('card.enlarge')} title={t('card.enlarge')} onClick={() => open()}><Glyph name="expand" /></button>
          </div>
        ) : <>
        <header className="ask-head">
          <span className={`dot ${tone}${tone === 'accent' ? ' breathe' : ''}`} aria-hidden="true" />
          <span>{kind}</span>
          <span className="ask-hint">{hint}</span>
          <button type="button" className="ask-enlarge" aria-haspopup="dialog" aria-label={t('card.enlarge')} title={t('card.enlarge')} onClick={() => open()}><Glyph name="expand" /></button>
        </header>
        {question || opinion || note ? (
          <div ref={words} className={`ask-words${more ? ' more' : ''}`} tabIndex={0}>
            {question ? <div className={`ask-question${mono ? ' mono' : ''}`}>{question}</div> : null}
            {opinion ? <p>{opinion}</p> : null}
            {note}
          </div>
        ) : null}
        {error ? <p className="ask-error" role="alert">{error}</p> : null}
        {children({ large: false, answer })}
        </>}
      </section>
      {large ? (
        <DecisionLarge id={chatKey} onField={onField} title={title} kind={kind} tone={tone} onClose={() => { setLarge(false); requestAnimationFrame(() => card.current?.querySelector<HTMLElement>('.ask-enlarge')?.focus()); }}>
          {whole?.({ large: true, answer }) ?? (
            <DecisionCard tone="pending" label={kind} title={title} sentence={question && !mono ? question : mono ? kind : t('card.plan_waits')} opinion={opinion} error={error} large={{ gestures: [] }} facts={[[t('card.fact.project'), projectOfRoot(root)]]}>
              {question && mono ? <pre className="decision-pre">{question}</pre> : null}
              {note}
              {children({ large: true, answer })}
            </DecisionCard>
          )}
        </DecisionLarge>
      ) : null}
    </>
  );
}
