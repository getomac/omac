import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { toast } from './api.ts';
import { Button } from './Button.tsx';
import type { CardGesture } from './cardGestures.tsx';
import { CardLeave, type Leave, animated, answerAgain, answerCard, pointKey, slid, useAnswered, useCardStore, useDoing, useLeave, useSaid } from './cardStore.tsx';
import { type CardWording, agoText, pointWords, projectOfRoot, proposalWords } from './cardWords.ts';
import { agoOf, compactRow } from './deckCard.ts';
import { DecisionLarge, type DecisionPlace } from './DecisionLarge.tsx';
import { type DecisionBody, Waiting, usePointAnswers } from './DecisionPoints.tsx';
import { type Answered, type ExitSide, awayCards, keptPlaces } from './decisionDeck.ts';
import type { CardPoint } from './decisionPoints.ts';
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { ListLoading } from './ListDetail.tsx';
import { ProposalCard, type ProposalSource, cardKey, useProposalAnswers } from './ProposalCard.tsx';
import { useSelector } from './store.ts';
import { nextWaiting } from './todo.ts';
import './DecisionList.css';

// The decisions that wait, a row each (#2083): what it is and its opinion in a few words, the gesture that moves it on in
// words, two others as icons; a click on it, or « Show in large », opens the card whole (DecisionLarge.tsx). The first
// row's button is the only one filled. A row answered slides off, then its place closes and the rest moves up without
// waiting for the Core: what goes on is said beside (CardRun); not done, it is back with the reason.

// One decision: a proposal of an agent, or a task's point with how it is SENT. ON_TASK opens the task that asks; LATER
// puts the card off; its place adds them.
export type DecisionItem = { key: string; root: string; at: number; onTask?: () => void; onLater?: () => Promise<boolean> }
  & ({ id: number; source?: ProposalSource } | { point: CardPoint; send: (body: Omit<DecisionBody, 'id'>) => Promise<unknown> });
export const proposalItem = (id: number, rest: { root: string; at: number; source?: ProposalSource; onLater?: () => Promise<boolean>; onTask?: () => void }): DecisionItem => ({ key: cardKey(id), id, ...rest });
export const pointItem = (point: CardPoint, rest: { send: (body: Omit<DecisionBody, 'id'>) => Promise<unknown>; onTask?: () => void; onLater?: () => Promise<boolean> }): DecisionItem => ({ key: pointKey(point.id), root: point.root, at: point.since, point, ...rest });

type Opened = { key: string; onField: boolean };
type Open = (onField?: boolean) => void;

const laterGesture = (item: DecisionItem, leave: Leave): CardGesture[] => (item.onLater
  ? [{ key: 'later', label: t('feed.later'), icon: 'later', title: t('card.later_title'), run: () => void leave('later', item.onLater!, { doing: '', done: t('card.done.later') }) }] : []);
const taskGesture = (item: DecisionItem): CardGesture[] => (item.onTask ? [{ key: 'chat', label: t('card.open_task'), icon: 'chat', run: item.onTask }] : []);

function useLeaveFor(item: DecisionItem, gone = false): Leave {
  const store = useCardStore();
  return (answer, action, words) => answerCard(store, item.key, { answer, root: item.root, words, gone }, action);
}

// The row itself, pure of what it decides.
function Row({ words, at, now, error, main, more, lead, onOpen }: { words: CardWording; at: number; now: number; error: string; main?: CardGesture; more: CardGesture[]; lead: boolean; onOpen: Open }) {
  const press = (gesture: CardGesture) => {
    gesture.run();
    if (gesture.opens) onOpen(gesture.opens === 'field');
  };
  const ago = at ? agoText(agoOf(at, now), at) : '';
  return (
    <article className={`dl-row${lead ? ' first' : ''}${error ? ' failed' : ''}`} aria-label={words.title}>
      <button type="button" className="dl-open" aria-haspopup="dialog" onClick={() => onOpen()}>
        <span className="dl-title" title={words.title}><span className={`dot ${error ? 'bad' : 'warn'}`} aria-hidden="true" /><strong>{words.title}</strong>{ago ? <time dateTime={new Date(at * 1000).toISOString()}>{ago}</time> : null}</span>
        <span className="dl-said" title={error || words.opinion || undefined} role={error ? 'alert' : undefined}>
          <span>{words.kind}</span>{error || words.opinion ? <b>{error || words.opinion}</b> : null}
        </span>
        {words.command ? <code className={`dl-command${words.command.whole ? '' : ' cut'}`}>{words.command.command}</code> : null}
      </button>
      <div className="dl-acts">
        {main ? <Button className="dl-main" title={main.title} disabled={main.disabled} onClick={() => press(main)}><Glyph name={main.icon} />{main.label}</Button> : null}
        {more.map((one) => <button key={one.key} type="button" className="dl-icon" aria-label={one.label} title={one.title ?? one.label} disabled={one.disabled} onClick={() => press(one)}><Glyph name={one.icon} /></button>)}
        <button type="button" className="dl-icon" aria-label={t('card.enlarge')} title={t('card.enlarge')} onClick={() => onOpen()}><Glyph name="expand" /></button>
      </div>
    </article>
  );
}

type RowProps = { item: DecisionItem; now: number; lead: boolean; leaving: boolean; onOpen: Open };

// An answer that did not go is sent again as it was; a text changed since is read first, in large.
function useAgain(item: DecisionItem, error: string, onOpen: Open): CardGesture | null {
  const store = useCardStore();
  if (!error) return null;
  return { key: 'retry', label: t('proposal.retry'), icon: 'refresh', tone: 'primary', run: () => {
    const again = answerAgain(store, item.key);
    if (again) void again().catch((failed: Error) => toast(failed.message, true));
    else onOpen();
  } };
}

function ProposalRow({ item, now, lead, leaving, onOpen }: RowProps & { item: Extract<DecisionItem, { id: number }> }) {
  const leave = useLeave();
  const answers = useProposalAnswers(item.id, { source: item.source, refuse: t('todo.dismiss'), acceptAll: false });
  // As it was until it is gone: the Core may have answered before the end of its slide.
  const last = useRef(answers);
  if (!leaving && answers) last.current = answers;
  const again = useAgain(item, answers?.proposal.state === 'pending' ? answers.error : '', onOpen);
  const card = last.current;
  if (!card) return null;
  const words = proposalWords(card.proposal, card.kind);
  const failed = card.proposal.state === 'failed';
  const link: CardGesture[] = words.link ? [{ key: 'link', label: t('card.open_in', { name: words.link.name }), icon: 'external', run: () => void window.open(words.link!.url, '_blank', 'noopener') }] : [];
  const edits: CardGesture[] = card.form && card.pending ? [{ key: 'edit', label: t('proposal.edit'), icon: 'compose', opens: 'field', run: () => undefined }] : [];
  const { main, more } = compactRow(card.gestures, [...edits, ...(card.drawn?.ownLater ? [] : laterGesture(item, leave)), ...link], failed);
  return <Row words={words} at={item.at} now={now} error={card.error} main={again ?? main} more={more} lead={lead} onOpen={onOpen} />;
}

function PointRow({ item, now, lead, onOpen }: RowProps & { item: Extract<DecisionItem, { point: CardPoint }> }) {
  const leave = useLeave();
  const { point } = item;
  const { gestures, error } = usePointAnswers(point, item.send);
  const again = useAgain(item, error, onOpen);
  const opens = (key: string, label: string): CardGesture[] => [{ key, label, icon: 'compose', opens: 'field', run: () => undefined }];
  const writes = point.kind === 'plan' ? (point.feedback?.trim() ? [] : opens('correct', t('card.correct_plan')))
    : point.kind !== 'permission' && point.choices.length ? opens('write', t('card.write_answer')) : [];
  // Never allowed from a row that does not show all of it.
  const words = pointWords(point);
  const read: CardGesture[] = words.command && !words.command.whole ? [{ key: 'read', label: t('card.read_command'), icon: 'eye', opens: 'card', run: () => undefined }, ...gestures.slice(1)] : gestures;
  const { main, more } = compactRow(read, [...writes, ...taskGesture(item), ...laterGesture(item, leave)]);
  return <Row words={words} at={item.at} now={now} error={error} main={again ?? main} more={more} lead={lead} onOpen={onOpen} />;
}

// The place of a row: LEAVING, it slides off to its SIDE, then closes.
function Slot({ side, closing, onLeave, onSlid, onClosed, onGone, children }: { side?: ExitSide; closing: boolean; onLeave: () => void; onSlid: () => void; onClosed: () => void; onGone: () => void; children: ReactNode }) {
  const place = useRef<HTMLLIElement>(null);
  const ends = useRef({ onLeave, onSlid, onClosed, onGone });
  ends.current = { onLeave, onSlid, onClosed, onGone };
  const stage = closing ? 'closing' : side ? 'leaving' : '';
  useLayoutEffect(() => {
    if (!stage || !place.current) return undefined;
    let current = true;
    if (stage === 'leaving' && place.current.contains(document.activeElement)) ends.current.onLeave();
    void animated(place.current).then(() => {
      if (!current) return;
      if (stage === 'leaving') ends.current.onSlid();
      else ends.current.onClosed();
    });
    return () => {
      current = false;
    };
  }, [stage]);
  // The list left in the middle of it: nothing slides any more.
  useEffect(() => () => ends.current.onGone(), []);
  return (
    <li ref={place} className={`dl-slot${closing ? ' closing' : side ? ` leave-${side}` : ''}`} inert={!!stage} aria-hidden={stage ? true : undefined}>
      <div>{children}</div>
    </li>
  );
}

// A card in large, by what it decides. The page is left as it is: what opens elsewhere (the task) closes it first.
function Large({ item, now, place, onField, onClose }: { item: DecisionItem; now: number; place: DecisionPlace; onField: boolean; onClose: () => void }) {
  const leave = useLeaveFor(item, true);
  const [later] = laterGesture(item, leave);
  const since = item.at ? agoText(agoOf(item.at, now), item.at) : '';
  const shell = { id: item.key, since, place, onField, onClose };
  return (
    <CardLeave.Provider value={leave}>
      {'point' in item ? <PointLarge item={item} shell={shell} later={later} /> : <ProposalLarge item={item} shell={shell} later={later} />}
    </CardLeave.Provider>
  );
}
type Shell = Omit<Parameters<typeof DecisionLarge>[0], 'title' | 'kind' | 'children'>;
function ProposalLarge({ item, shell, later }: { item: Extract<DecisionItem, { id: number }>; shell: Shell; later?: CardGesture }) {
  const answers = useProposalAnswers(item.id, { source: item.source });
  if (!answers) return null;
  const words = proposalWords(answers.proposal, answers.kind);
  const source: [string, ReactNode][] = words.link && !answers.drawn?.facts ? [[t('card.fact.source'), <a href={words.link.url} target="_blank" rel="noopener noreferrer">{words.link.name} ↗</a>]] : [];
  return (
    <DecisionLarge {...shell} title={words.title} kind={words.kind}>
      <ProposalCard id={item.id} source={item.source} refuse={t('card.decline')} acceptAll={false} large heading={words.title} facts={source} later={answers.drawn?.ownLater || !answers.pending ? undefined : later} />
    </DecisionLarge>
  );
}
function PointLarge({ item, shell, later }: { item: Extract<DecisionItem, { point: CardPoint }>; shell: Shell; later?: CardGesture }) {
  const { point } = item;
  const words = pointWords(point);
  const openTask = item.onTask && (() => {
    shell.onClose();
    item.onTask!();
  });
  const task = point.number ? `#${point.number}` : t('card.the_task');
  return (
    <DecisionLarge {...shell} title={words.title} kind={words.kind}>
      <Waiting point={point} send={item.send} large later={later} facts={[
        [t('card.fact.project'), projectOfRoot(point.root)],
        [t('card.fact.task'), openTask ? <button type="button" className="decision-fact-link" onClick={openTask}>{task}</button> : task],
        [t('card.fact.agent'), t('card.fact.agent_waits')],
      ]} />
    </DecisionLarge>
  );
}

// What goes on for the cards of ROOTS that left, then what was done, for a moment. Always in the page, so it is read out.
export function CardRun({ roots, children }: { roots: string[]; children?: ReactNode }) {
  const doing = useDoing(roots);
  const said = useSaid(roots);
  const text = doing.length > 1 ? tn('card.doing_n', doing.length) : doing[0] ?? '';
  return (
    <>
      <span className={`dl-run${text || said ? ' on' : ''}`} role="status">
        {text ? <><i className="dl-spin" aria-hidden="true" /><span title={text}>{text}</span></> : said ? <><Glyph name="check" /><span title={said}>{said}</span></> : null}
      </span>
      {text || said ? null : children}
    </>
  );
}

export function DecisionsEmpty() {
  return (
    <div className="dl-empty">
      <span className="dl-ok" aria-hidden="true"><Glyph name="check" /></span>
      <div><b>{t('home.decisions.none')}</b><small>{t('deck.empty_hint')}</small></div>
    </div>
  );
}

const sideOf = (card: Answered | undefined) => (card && !card.gone && !card.error ? card.side : undefined);

// The rows of ITEMS, those answered leaving. EMPTY: what stands there when none waits. READ: whether they are read yet, or
// could not be.
export function DecisionList({ items, now, label, empty = null, read }: { items: DecisionItem[]; now: number; label: string; empty?: ReactNode; read?: { state: 'ready' | 'loading' | 'failed'; retry?: () => void } }) {
  const store = useCardStore();
  const answered = useSelector(store, (state) => state.answered);
  const away = awayCards(answered);
  const closing = useRef(new Set<string>()).current;
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [opened, setOpened] = useState<Opened | null>(null);
  const region = useRef<HTMLDivElement>(null);
  const known = useRef(new Map<string, DecisionItem>());
  const drawn = useRef<string[]>([]);
  for (const item of items) known.current.set(item.key, item);
  const waiting = items.filter((item) => !away.has(item.key)).map((item) => item.key);
  const staying = new Set([...closing, ...drawn.current.filter((key) => sideOf(answered[key]))]);
  const rows = keptPlaces(drawn.current, waiting, staying);
  const standing = waiting.filter((key) => !sideOf(answered[key]) && !closing.has(key));
  const order = useRef(standing);
  const focusNext = useRef('');
  useEffect(() => {
    // The card open is decided, here or elsewhere: the next one, or the list once none is left.
    if (opened && !standing.includes(opened.key)) {
      const next = nextWaiting(order.current, opened.key, standing);
      if (next) setOpened({ key: next, onField: false });
      else close();
    }
    if (focusNext.current) {
      const row = nextWaiting(order.current, focusNext.current, standing);
      focusNext.current = '';
      focusRow(row);
    }
    order.current = standing;
    drawn.current = rows;
    for (const key of known.current.keys()) if (!rows.includes(key)) known.current.delete(key);
  });
  const focusRow = (key: string) => (region.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(key)}"] .dl-open`) ?? region.current)?.focus({ preventScroll: true });
  const close = () => {
    const key = opened?.key ?? '';
    setOpened(null);
    requestAnimationFrame(() => focusRow(key));
  };
  const onSlid = (key: string) => {
    closing.add(key);
    slid(store, key);
  };
  const onClosed = (key: string) => {
    closing.delete(key);
    redraw();
  };
  const at = opened ? standing.indexOf(opened.key) : -1;
  const large = at >= 0 ? known.current.get(opened!.key) : undefined;
  return (
    <div ref={region} className="dl" role="region" aria-label={label} tabIndex={-1}>
      {rows.length ? (
        <ol className="dl-rows">
          {rows.map((key) => (
            <ListSlot key={key} item={known.current.get(key)!} now={now} closing={closing.has(key)} lead={key === standing[0]} onOpen={(onField = false) => setOpened({ key, onField })}
              onLeave={() => (focusNext.current = key)} onSlid={() => onSlid(key)} onClosed={() => onClosed(key)} onGone={() => slid(store, key)} />
          ))}
        </ol>
      ) : read?.state === 'loading' ? <ListLoading label={t('card.loading')} />
        : read?.state === 'failed' ? <div className="dl-empty failed" role="alert"><div><b>{t('todo.failed')}</b><small>{t('todo.failed_note')}</small></div><Button onClick={read.retry}>{t('jobs.retry')}</Button></div>
          : empty}
      {large ? <Large item={large} now={now} place={{ index: at, count: standing.length, step: (by) => setOpened((one) => { const next = standing[at + by]; return next ? { key: next, onField: false } : one; }) }} onField={opened!.onField} onClose={close} /> : null}
    </div>
  );
}

function ListSlot({ item, now, closing, lead, onOpen, onLeave, onSlid, onClosed, onGone }: { item: DecisionItem; now: number; closing: boolean; lead: boolean; onOpen: Open; onLeave: () => void; onSlid: () => void; onClosed: () => void; onGone: () => void }) {
  const side = sideOf(useAnswered(item.key));
  const leave = useLeaveFor(item);
  const row = { item, now, lead, leaving: !!side || closing, onOpen };
  return (
    <Slot side={side} closing={closing} onLeave={onLeave} onSlid={onSlid} onClosed={onClosed} onGone={onGone}>
      <div data-card={item.key}><CardLeave.Provider value={leave}>{'point' in item ? <PointRow {...row} item={item} /> : <ProposalRow {...row} item={item} />}</CardLeave.Provider></div>
    </Slot>
  );
}
