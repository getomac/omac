import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { type CardGesture, GestureButtons } from './cardGestures.tsx';
import './DecisionCard.css';

// Where a decision stands: waiting on the user, running once accepted, done, refused, failed, or settled elsewhere.
export type DecisionTone = 'pending' | 'running' | 'done' | 'refused' | 'failed' | 'settled';

const DOT: Record<DecisionTone, string> = { pending: 'warn', running: 'accent', done: 'good', refused: 'bad', failed: 'bad', settled: '' };

// Whether the element scrolls on past what shows: its foot fades while it does.
export function useMore(ref: RefObject<HTMLElement | null>) {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setMore(element.scrollHeight - element.scrollTop - element.clientHeight > 1);
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(element);
    for (const child of element.children) sized.observe(child);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      sized.disconnect();
      element.removeEventListener('scroll', measure);
    };
  });
  return more;
}

// A decision on a card (#1513): an agent's proposal, the companion's call to the cockpit, a task's question, plan or
// permission. On the surface, its state a 6 px dot before its label and a word on the right once decided (docs/DESIGN.md:
// no coloured edge); one sentence of what will happen, the companion's opinion, the detail folded, the buttons, and who decided.
// TITLE: what is decided on, when the sentence says something of it (a PR's verdict, a task's question); else the sentence leads.
// FOOTER holds what is not the decision itself (the To-do feed's Later, Dismiss and thumbs), under a hairline.
// In three bands (#1743): the label and the sentence at the top, the buttons and the footer at the bottom, what lies
// between scrolling in itself, its foot fading while more follows; the card's height is its place's (a deck's, a chat's).
// NUMBER: what names the card where agents quote it (a proposal's « No. 489 », #1858), beside its label.
// ERROR: why the last answer was not taken, the card back in its place.
// LARGE (#2083, DecisionLarge.tsx): the whole card scrolls under its gestures: at the foot, the refusal in full on the left,
// Later, then what moves things on on the right; on a phone the refusal ends the card. FACTS stand beside what is read.
const refuses = (gesture: CardGesture) => ['refuse', 'deny'].includes(gesture.key) || gesture.tone === 'danger';
export function DecisionCard({ tone, label, number, state, title, sentence, opinion, details, detailsLabel, detailsOpen, buttons, note, error, footer, large, facts, children }: {
  tone: DecisionTone;
  label: string;
  number?: ReactNode;
  state?: string;
  title?: string;
  sentence: ReactNode;
  opinion?: ReactNode;
  details?: ReactNode;
  detailsLabel?: string;
  detailsOpen?: boolean;
  buttons?: ReactNode;
  note?: ReactNode;
  error?: string;
  footer?: ReactNode;
  large?: { gestures: CardGesture[]; later?: CardGesture };
  facts?: [name: string, value: ReactNode][];
  children?: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const more = useMore(scroller);
  const middle = !!(opinion || children || details || note || error);
  const top = (
    <div className="decision-top">
      <div className="decision-head">
        <span className={`dot ${DOT[tone]}`} aria-hidden="true" />
        <span className="decision-label">{label}</span>
        {number}
        {state ? <span className="decision-state">{state}</span> : null}
      </div>
      {title ? <h3 className="decision-title">{title}</h3> : null}
      <div className={title ? 'decision-said' : 'decision-title'}>{sentence}</div>
    </div>
  );
  const inside = (
    <>
      {opinion ? <p className="decision-opinion">{opinion}</p> : null}
      {children}
      {details ? <details className="decision-details" open={detailsOpen}><summary>{detailsLabel}</summary>{details}</details> : null}
      {note ? <p className="decision-note">{note}</p> : null}
      {error && !large ? <p className="decision-note bad" role="alert">{error}</p> : null}
    </>
  );
  if (large) {
    const [main, ...rest] = large.gestures;
    const refusal = rest.filter(refuses).map((one): CardGesture => ({ ...one, tone: 'danger', aside: false }));
    const side = rest.filter((one) => !refuses(one)).reverse();
    return (
      <div className={`decision-card large ${tone}`} role="group" aria-label={label}>
        <div className="decision-large-scroll" tabIndex={-1}>
          {top}
          {error ? <p className="decision-large-error" role="alert">{error}</p> : null}
          <div className="decision-large-body">
            <div className="decision-large-main">{inside}</div>
            {facts?.length ? <dl className="decision-large-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl> : null}
          </div>
          <div className="decision-refusal end"><GestureButtons gestures={refusal} /></div>
        </div>
        {main || large.later ? <div className="decision-large-foot">
          <div className="decision-refusal"><GestureButtons gestures={refusal} /></div>
          <div className="decision-buttons">
            <GestureButtons gestures={[...(large.later ? [{ ...large.later, tone: undefined }] : []), ...side, ...(main ? [main] : [])]} />
          </div>
        </div> : null}
      </div>
    );
  }
  return (
    <div className={`decision-card ${tone}`} role="group" aria-label={label}>
      {top}
      {middle ? <div ref={scroller} className={`decision-scroll${more ? ' more' : ''}`}>{inside}</div> : null}
      {buttons || footer ? (
        <div className="decision-bottom" data-foot>
          {buttons ? <div className="decision-buttons">{buttons}</div> : null}
          {footer ? <div className="decision-foot">{footer}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
