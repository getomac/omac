import { useRef, useState, type ReactNode } from 'react';
import { toast } from './api.ts';
import { Button } from './Button.tsx';
import { DecisionCard } from './DecisionCard.tsx';
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { changedLines } from './changeValue.ts';
import { ChangeValue } from './ProposalForm.tsx';
import './ProactiveFeed.css';

export type FeedSource = 'gmail' | 'asana' | 'slack' | 'calendar' | 'omac';
type FeedBase = { id: string; source: FeedSource; title: string; from: string; sentence: string; why?: string };
export type FeedCard = FeedBase & (
  | { kind: 'mail'; to: string; subject: string; body: string; original: string }
  | { kind: 'asana'; changes: { field: string; before: string; after: string }[]; comment: string }
  | { kind: 'slack'; channel: string; summary: string[]; reply: string }
  | { kind: 'prep'; points: string[] }
  | { kind: 'event'; when: string; people: string[]; note: string }
  | { kind: 'routine'; name: string; cadence: string; cadences: string[]; prompt: string }
  | { kind: 'task'; project: string; number: number; body: string }
);
type FeedKind = FeedCard['kind'];

type CardState = { done: string; later: string; vote: 'up' | 'down' | ''; comment: string };
const FRESH: CardState = { done: '', later: '', vote: '', comment: '' };

// Each kind's ready action: the button that does it and the word the card says once it is done.
const ACTION: Record<FeedKind, { act: () => string; acted: () => string }> = {
  mail: { act: () => t('feed.mail.send'), acted: () => t('feed.mail.sent') },
  asana: { act: () => t('feed.asana.apply'), acted: () => t('feed.asana.applied') },
  slack: { act: () => t('feed.slack.publish'), acted: () => t('feed.slack.published') },
  prep: { act: () => t('feed.prep.save'), acted: () => t('feed.prep.saved') },
  event: { act: () => t('feed.event.work'), acted: () => t('feed.event.working') },
  routine: { act: () => t('feed.routine.create'), acted: () => t('feed.routine.created') },
  task: { act: () => t('feed.task.start'), acted: () => t('feed.task.started') },
};

const SOURCE_GLYPH: Record<FeedSource, ReactNode> = {
  gmail: <path d="M3 6h18v12H3zM3 7l9 7 9-7" />,
  asana: (
    <>
      <circle cx="12" cy="7.5" r="3.2" />
      <circle cx="6.8" cy="15.5" r="3.2" />
      <circle cx="17.2" cy="15.5" r="3.2" />
    </>
  ),
  slack: <path d="M9.5 4v16M14.5 4v16M4 9.5h16M4 14.5h16" />,
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="14" rx="2" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </>
  ),
  omac: (
    <>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 8.5v4M12 15.5h.01" />
    </>
  ),
};

// The app a card comes from, a tinted square with its mark in the app's colour (--source-*, ProactiveFeed.css).
export function SourceMark({ source }: { source: FeedSource }) {
  return (
    <span className={`feed-source ${source}`} title={SOURCE_NAME[source]()}>
      <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {SOURCE_GLYPH[source]}
      </svg>
    </span>
  );
}

const greeting = (hour: number, name: string) => (hour < 12 ? t('feed.greeting.morning', { name }) : hour < 18 ? t('feed.greeting.afternoon', { name }) : t('feed.greeting.evening', { name }));

export const SOURCE_NAME: Record<FeedSource, () => string> = {
  gmail: () => t('feed.source.gmail'),
  asana: () => t('feed.source.asana'),
  slack: () => t('feed.source.slack'),
  calendar: () => t('feed.source.calendar'),
  omac: () => t('feed.source.omac'),
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="feed-field"><span>{label}</span>{children}</label>;
}

function MailBody({ card }: { card: Extract<FeedCard, { kind: 'mail' }> }) {
  const [to, setTo] = useState(card.to);
  const [subject, setSubject] = useState(card.subject);
  const [body, setBody] = useState(card.body);
  return (
    <div className="feed-form">
      <Field label={t('feed.mail.to')}><input value={to} onChange={(event) => setTo(event.target.value)} /></Field>
      <Field label={t('feed.mail.subject')}><input value={subject} onChange={(event) => setSubject(event.target.value)} /></Field>
      <Field label={t('feed.mail.body')}><textarea rows={7} value={body} onChange={(event) => setBody(event.target.value)} /></Field>
    </div>
  );
}

function AsanaBody({ card }: { card: Extract<FeedCard, { kind: 'asana' }> }) {
  const [after, setAfter] = useState(card.changes.map((change) => change.after));
  const [comment, setComment] = useState(card.comment);
  return (
    <div className="feed-form">
      <div className="feed-changes" role="table">
        <div className="feed-change head" role="row"><span>{t('feed.asana.field')}</span><span>{t('feed.asana.before')}</span><span aria-hidden="true" /><span>{t('feed.asana.after')}</span></div>
        {card.changes.map((change, index) => (
          <div key={change.field} className="feed-change" role="row">
            <span className="feed-change-field">{change.field}</span>
            <ChangeValue lines={changedLines(change.before, '').before} before />
            <span className="feed-change-arrow" aria-hidden="true">→</span>
            <input aria-label={change.field} value={after[index]} onChange={(event) => setAfter((now) => now.map((value, at) => (at === index ? event.target.value : value)))} />
          </div>
        ))}
      </div>
      <Field label={t('feed.asana.comment')}><textarea rows={3} value={comment} onChange={(event) => setComment(event.target.value)} /></Field>
    </div>
  );
}

function SlackBody({ card }: { card: Extract<FeedCard, { kind: 'slack' }> }) {
  const [reply, setReply] = useState(card.reply);
  return (
    <div className="feed-form">
      <div className="feed-block">
        <span className="feed-block-label">{t('feed.slack.summary')}</span>
        <ul className="feed-points">{card.summary.map((line) => <li key={line}>{line}</li>)}</ul>
      </div>
      <Field label={t('feed.slack.reply', { channel: card.channel })}><textarea rows={4} value={reply} onChange={(event) => setReply(event.target.value)} /></Field>
    </div>
  );
}

function PrepBody({ card }: { card: Extract<FeedCard, { kind: 'prep' }> }) {
  const [kept, setKept] = useState(card.points.map(() => true));
  return (
    <div className="feed-block">
      <span className="feed-block-label">{t('feed.prep.points')}</span>
      <ul className="feed-checks">
        {card.points.map((point, index) => (
          <li key={point}>
            <label className={kept[index] ? '' : 'dropped'}>
              <input type="checkbox" checked={kept[index]} onChange={() => setKept((now) => now.map((value, at) => (at === index ? !value : value)))} />
              <span>{point}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EventBody({ card }: { card: Extract<FeedCard, { kind: 'event' }> }) {
  const [note, setNote] = useState(card.note);
  return (
    <div className="feed-form">
      <dl className="feed-facts">
        <dt>{t('feed.event.when')}</dt><dd>{card.when}</dd>
        <dt>{t('feed.event.people')}</dt>
        <dd className="feed-people">{card.people.map((person) => <span key={person} className="feed-person">{person}</span>)}</dd>
      </dl>
      <Field label={t('feed.event.note')}><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
    </div>
  );
}

function RoutineBody({ card }: { card: Extract<FeedCard, { kind: 'routine' }> }) {
  const [name, setName] = useState(card.name);
  const [cadence, setCadence] = useState(card.cadence);
  const [prompt, setPrompt] = useState(card.prompt);
  return (
    <div className="feed-form">
      <div className="feed-pair">
        <Field label={t('feed.routine.name')}><input value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label={t('feed.routine.cadence')}>
          <select value={cadence} onChange={(event) => setCadence(event.target.value)}>
            {card.cadences.map((one) => <option key={one} value={one}>{one}</option>)}
          </select>
        </Field>
      </div>
      <Field label={t('feed.routine.prompt')}><textarea rows={4} value={prompt} onChange={(event) => setPrompt(event.target.value)} /></Field>
    </div>
  );
}

function TaskBody({ card }: { card: Extract<FeedCard, { kind: 'task' }> }) {
  return (
    <div className="feed-block">
      <span className="feed-block-label">{card.project} · #{card.number}</span>
      <p className="feed-text">{card.body}</p>
    </div>
  );
}

function CardBody({ card }: { card: FeedCard }) {
  switch (card.kind) {
    case 'mail': return <MailBody card={card} />;
    case 'asana': return <AsanaBody card={card} />;
    case 'slack': return <SlackBody card={card} />;
    case 'prep': return <PrepBody card={card} />;
    case 'event': return <EventBody card={card} />;
    case 'routine': return <RoutineBody card={card} />;
    case 'task': return <TaskBody card={card} />;
  }
}

// The choices for later: tonight 6 pm, tomorrow 9 am, or an hour the user types.
function LaterPicker({ onPick, onCancel }: { onPick: (when: string) => void; onCancel: () => void }) {
  const [time, setTime] = useState('');
  return (
    <div className="feed-later-pick" role="group" aria-label={t('feed.later')}>
      <Button onClick={() => onPick(t('feed.later.when.tonight'))}>{t('feed.later.tonight')}</Button>
      <Button onClick={() => onPick(t('feed.later.when.tomorrow'))}>{t('feed.later.tomorrow')}</Button>
      <span className="feed-later-at">
        <input type="time" aria-label={t('feed.later.at')} value={time} onChange={(event) => setTime(event.target.value)} />
        <Button disabled={!time} onClick={() => onPick(t('feed.later.when.at', { time }))}>{t('feed.later.ok')}</Button>
      </span>
      <Button tone="ghost" onClick={onCancel}>{t('feed.comment.cancel')}</Button>
    </div>
  );
}

function CardView({ card, state, onChange, onLater }: { card: FeedCard; state: CardState; onChange: (next: Partial<CardState>) => void; onLater: (when: string) => void }) {
  const [open, setOpen] = useState<'' | 'comment' | 'later'>('');
  const [comment, setComment] = useState('');
  const action = ACTION[card.kind];
  const finish = (word: string) => {
    onChange({ done: word });
    setOpen('');
    toast(t('feed.toast.done', { state: word, title: card.title }));
  };
  const vote = (side: 'up' | 'down') => onChange({ vote: state.vote === side ? '' : side });
  const thumbs = (
    <span className="feed-thumbs decision-aside">
      <Button tone="ghost" aria-label={t('feed.useful')} aria-pressed={state.vote === 'up'} className={state.vote === 'up' ? 'on' : ''} onClick={() => vote('up')}><Glyph name="thumbUp" /></Button>
      <Button tone="ghost" aria-label={t('feed.not_useful')} aria-pressed={state.vote === 'down'} className={state.vote === 'down' ? 'on' : ''} onClick={() => vote('down')}><Glyph name="thumbDown" /></Button>
    </span>
  );
  const buttons = state.done ? thumbs : (
    <>
      <Button tone="primary" onClick={() => finish(action.acted())}>{action.act()}</Button>
      <Button aria-expanded={open === 'comment'} onClick={() => setOpen(open === 'comment' ? '' : 'comment')}>{t('feed.comment')}</Button>
      <Button aria-expanded={open === 'later'} onClick={() => setOpen(open === 'later' ? '' : 'later')}><Glyph name="later" />{t('feed.later')}</Button>
      <Button tone="ghost" onClick={() => finish(t('feed.state.done'))}><Glyph name="check" />{t('feed.done')}</Button>
      {thumbs}
    </>
  );
  return (
    <DecisionCard
      tone={state.done ? 'done' : 'pending'}
      label={`${SOURCE_NAME[card.source]()} · ${card.from}`}
      state={state.done || undefined}
      sentence={<span className="feed-card-title"><SourceMark source={card.source} /><span><strong>{card.title}</strong><span className="feed-card-sentence">{card.sentence}</span></span></span>}
      opinion={card.why}
      details={card.kind === 'mail' ? <pre>{card.original}</pre> : undefined}
      detailsLabel={t('feed.mail.original')}
      buttons={buttons}
      note={state.comment ? t('feed.comment.yours', { text: state.comment }) : undefined}
    >
      {state.done ? null : <CardBody card={card} />}
      {open === 'comment' && !state.done ? (
        <div className="feed-comment">
          <textarea rows={2} autoFocus value={comment} placeholder={t('feed.comment.placeholder')} aria-label={t('feed.comment')} onChange={(event) => setComment(event.target.value)} />
          <div className="feed-row">
            <Button tone="primary" disabled={!comment.trim()} onClick={() => { onChange({ comment: comment.trim() }); setComment(''); setOpen(''); toast(t('feed.comment.sent')); }}>{t('feed.comment.send')}</Button>
            <Button tone="ghost" onClick={() => setOpen('')}>{t('feed.comment.cancel')}</Button>
          </div>
        </div>
      ) : null}
      {open === 'later' && !state.done ? <LaterPicker onPick={onLater} onCancel={() => setOpen('')} /> : null}
    </DecisionCard>
  );
}

// The proactive feed (#1540), a clickable mockup (#1552): a greeting and how many things are ready; on the left the list
// of the cards, each with its app's mark, the one in view picked, a done one struck through, « See all » and « N for later »;
// on the right the cards, each with its action ready (a draft reply, Asana changes, a Slack reply, a meeting's points, a
// routine, a task), Comment / Later / Done and thumbs up or down. Later takes it out of the feed and says when it comes
// back. On a phone, one column. Everything stays in this component's state: nothing is sent.
export function ProactiveFeed({ name, hour, cards }: { name: string; hour: number; cards: FeedCard[] }) {
  const [states, setStates] = useState<Record<string, CardState>>({});
  const [view, setView] = useState<'feed' | 'later'>('feed');
  const [picked, setPicked] = useState(cards[0]?.id ?? '');
  const scroller = useRef<HTMLDivElement>(null);
  const stateOf = (id: string) => states[id] ?? FRESH;
  const change = (id: string, next: Partial<CardState>) => setStates((now) => ({ ...now, [id]: { ...(now[id] ?? FRESH), ...next } }));
  const inFeed = cards.filter((card) => !stateOf(card.id).later);
  const later = cards.filter((card) => stateOf(card.id).later);
  const ready = inFeed.filter((card) => !stateOf(card.id).done).length;
  const goTo = (id: string) => {
    setPicked(id);
    const box = scroller.current;
    const target = box?.querySelector<HTMLElement>(`[data-card="${id}"]`);
    if (box && target) box.scrollTo({ top: target.offsetTop, behavior: 'smooth' });
  };
  const followScroll = () => {
    const box = scroller.current;
    if (!box) return;
    const shown = [...box.querySelectorAll<HTMLElement>('[data-card]')];
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    const line = box.getBoundingClientRect().top + 48;
    const current = atEnd ? shown[shown.length - 1] : shown.filter((card) => card.getBoundingClientRect().top <= line).pop() ?? shown[0];
    if (current?.dataset.card) setPicked(current.dataset.card);
  };
  const putOff = (card: FeedCard, when: string) => {
    change(card.id, { later: when });
    const next = inFeed[inFeed.findIndex((one) => one.id === card.id) + 1] ?? inFeed[0];
    if (next && next.id !== card.id) setPicked(next.id);
    toast(t('feed.later.toast', { when }));
  };
  const rows = view === 'feed' ? inFeed : later;
  return (
    <div className={`feed view-${view}`}>
      <header className="feed-head">
        <h2>{greeting(hour, name)}</h2>
        <p>{ready ? tn('feed.ready', ready) : t('feed.ready.none')}</p>
      </header>
      <div className="feed-body">
        <aside className="feed-list" aria-label={view === 'feed' ? t('feed.list') : t('feed.later_list')}>
          <ul className="feed-rows">
            {rows.map((card) => {
              const state = stateOf(card.id);
              return (
                <li key={card.id}>
                  {view === 'feed' ? (
                    <button className={`feed-row-item${picked === card.id ? ' on' : ''}${state.done ? ' done' : ''}`} aria-current={picked === card.id || undefined} onClick={() => goTo(card.id)}>
                      <SourceMark source={card.source} />
                      <span className="feed-row-text"><span className="feed-row-title" title={card.title}>{card.title}</span><span className="feed-row-from">{card.from}</span></span>
                      {state.done ? <Glyph name="check" className="feed-row-check" /> : null}
                    </button>
                  ) : (
                    <div className="feed-row-item later">
                      <SourceMark source={card.source} />
                      <span className="feed-row-text"><span className="feed-row-title" title={card.title}>{card.title}</span><span className="feed-row-from">{t('feed.later.row', { when: state.later })}</span></span>
                      <Button tone="ghost" onClick={() => change(card.id, { later: '' })}>{t('feed.bring_back')}</Button>
                    </div>
                  )}
                </li>
              );
            })}
            {!rows.length ? <li className="feed-empty">{view === 'feed' ? t('feed.ready.none') : t('feed.later_empty')}</li> : null}
          </ul>
          <div className="feed-counts">
            <Button tone="ghost" className={view === 'feed' ? 'on' : ''} aria-pressed={view === 'feed'} onClick={() => setView('feed')}>{t('feed.all', { n: inFeed.length })}</Button>
            <Button tone="ghost" className={view === 'later' ? 'on' : ''} aria-pressed={view === 'later'} onClick={() => setView('later')}><Glyph name="later" />{tn('feed.later_count', later.length)}</Button>
          </div>
        </aside>
        <div className="feed-cards" ref={scroller} onScroll={followScroll}>
          {inFeed.map((card) => (
            <section key={card.id} data-card={card.id} className="feed-card">
              <CardView card={card} state={stateOf(card.id)} onChange={(next) => change(card.id, next)} onLater={(when) => putOff(card, when)} />
            </section>
          ))}
          {!inFeed.length ? <p className="feed-empty">{t('feed.ready.none')}</p> : null}
        </div>
      </div>
    </div>
  );
}
