import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { act, api, toast } from './api.ts';
import { Button } from './Button.tsx';
import { eventAcceptWord } from './EventForm.tsx';
import { openPalette } from './CommandPalette.tsx';
import { domains, link } from './data.ts';
import { DecisionCard, type DecisionTone } from './DecisionCard.tsx';
import { useAwayCards, useLeave } from './cardStore.tsx';
import { useFollowed } from './cardWords.ts';
import { DecisionDeck } from './DecisionDeck.tsx';
import { Waiting, coreDecisions, decidedLook, type DecisionBody, type DecisionSource } from './DecisionPoints.tsx';
import type { CardPoint } from './decisionPoints.ts';
import { EXTENSION } from './extend.tsx';
import { useTick } from './hooks.ts';
import { language, t, tGiven, tn } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import { useWide } from './Items.tsx';
import { DetailEmpty, DetailHead, ListLabel, ListLoading, ListRow, shortAge, useRowInSight } from './ListDetail.tsx';
import { mailWhen } from './mailbox.ts';
import { useFloating, useMenuKeys } from './PickMenu.tsx';
import { PanelContent, PanelGroup, PanelRow, PanelToggle } from './SidePanel.tsx';
import { SOURCE_NAME } from './ProactiveFeed.tsx';
import { FORM_KINDS } from './ProposalForm.tsx';
import { ProposalCard, ProposalNumber, cardKey, coreProposals, proposalBody, type AgentProposal, type AgentProposals, type ProposalKindView, type ProposalSource } from './ProposalCard.tsx';
import { createStore, useSelector } from './store.ts';
import { closeHanded, handedState, projectName, sourceLink, useTriage, type Handed, type TriageItem } from './TriageFolder.tsx';
import { type FeedMark, type FeedSource, type TodoApp, type TodoFilter, type TodoItem, TODO_FILTERS, todoProjects, enterAccepts, greetingOf, type LaterKey, laterAt, laterChoices, nextWaiting, todoFeed, tomorrowMorning } from './todo.ts';
import type { Task } from './types.ts';
import { leaveFor, select } from './ui.ts';
import { decideLesson, useProposedLessons } from './Lessons.tsx';
import type { LessonAction, ProposedLesson } from './lessons.ts';
import { isOrchestrator } from './orchestrators.ts';
import './ProactiveFeed.css';
import { Tabs } from './Tabs.tsx';
import { ProjectIcon } from './ProjectIcon.tsx';
import './Todo.css';

// The To-do feed (#1540): what waits on a gesture of the user, one card each with its action ready, decided in place.
// It takes in the agents' proposals (a write outside omac, an action by hand, a routine, a triaged decision), the points
// of the tasks (a question, a permission, a plan) and the cards a product adds (an issue to start). Each card has its
// Later (it leaves the feed and comes back at the hour, with a notification), its Dismiss and its thumbs, kept by the
// server (packages/conversation/core/feed.ts). Wide: the list on the left, the card picked on the right; a phone: the list,
// a card opened over it with « ← To do ».

// A card of the feed: what todo.ts orders, and how it draws itself with the feed's tools (Later, Dismiss, thumbs) after its buttons.
// ASKER: the companion whose question the card is, by its path.
type Marked = TodoItem & { asker?: string; root?: string };
export type TodoEntry = Marked & { render: (tools: ReactNode) => ReactNode; dismiss?: boolean; proposalId?: number; ownLater?: boolean };

const FILTER_ICONS: Record<TodoFilter, IconName> = { all: 'inbox', agents: 'agents', proposals: 'decision', calendar: 'calendar', routines: 'later' };
const FILTER_NAMES: Record<TodoFilter, () => string> = {
  all: () => t('todo.filter.all'), agents: () => t('todo.filter.agents'), proposals: () => t('todo.filter.proposals'),
  calendar: () => t('todo.filter.calendar'), routines: () => t('todo.filter.routines'),
};
const POINT_KINDS: Record<string, () => string> = {
  plan: () => t('decision.kind.plan'), question: () => t('decision.kind.question'), permission: () => t('decision.kind.permission'), report: () => t('decision.kind.report'),
};
// A task waiting on the user weighs as an important decision without deadline (#1506), as on the Dashboard.
const POINT_IMPORTANCE = 2;

export const todoUi = createStore<TodoUi>({ filter: 'all', project: '', open: '', view: 'feed' });
// A proposal's card opened whole in To do, from its short version in a chat (ProposalCard's Details).
export const openInTodo = (id: number) => openTodoCard(`proposal:${id}`);
// To do on one of its cards, by its key.
export const openTodoCard = (key: string) => {
  todoUi.set({ filter: 'all', project: '', open: key, view: 'feed' });
  leaveFor('todo');
};
// The points decided here, shown struck through for the rest of the day (the Core forgets a point once decided).
const decided = createStore<{ points: DecidedPoints }>({ points: {} });

const POINTS = ['feed-points'];
// The points that wait on the user in every project: the feed's, and a project's home page's (its decision deck).
const useFeedQuery = () => useQuery({ queryKey: POINTS, queryFn: () => api<{ ok?: boolean; points?: CardPoint[] }>('/api/feed/points'), refetchInterval: 10_000 });
export const useFeedPoints = () => useFeedQuery().data?.points ?? [];

// A point decided here, from the feed or elsewhere (a project's home page): kept for the feed, the points read again.
function noteDecided(client: QueryClient, point: CardPoint, { decision, text }: Omit<DecisionBody, 'id'>) {
  decided.set({ points: { ...decided.get().points, [point.id]: { point, decision, text, at: Date.now() / 1000 } } });
  void client.invalidateQueries({ queryKey: POINTS });
}

// Decides a point from a card outside the feed: sent to the Core as the feed sends it, then noted the same way.
export function useDecidePoint() {
  const client = useQueryClient();
  return async (point: CardPoint, body: Omit<DecisionBody, 'id'>) => {
    await coreDecisions.answer(point.root, { id: point.id, ...body });
    noteDecided(client, point, body);
  };
}

const projectOf = (root: string, tasks: Task[]) => tasks.find((task) => task.root === root)?.project || root.split('/').filter(Boolean).pop() || '';
const sameDay = (left: number, right: number) => new Date(left * 1000).toDateString() === new Date(right * 1000).toDateString();

// Where a proposal goes: a mail's, an Asana change's or a Slack message's app, its triaged item's app, else the app its target names.
const KIND_SOURCES: Record<string, FeedSource> = { mail: 'gmail', asana: 'asana', slack: 'slack', event: 'calendar' };

export function sourceOf(proposal: AgentProposal, item?: TriageItem): FeedSource {
  if (KIND_SOURCES[proposal.kind]) return KIND_SOURCES[proposal.kind];
  if (item && ['gmail', 'asana', 'calendar', 'slack'].includes(item.source)) return item.source as FeedSource;
  const target = `${proposal.fields.target ?? ''} ${proposal.fields.where ?? ''}`.toLowerCase();
  if (/slack/.test(target)) return 'slack';
  if (/asana/.test(target)) return 'asana';
  if (/gmail|mail/.test(target)) return 'gmail';
  if (/calendar|agenda/.test(target)) return 'calendar';
  return 'omac';
}

// The ready action's word: Create the draft of a mail (Send, a mail the companion writes), Apply the changes to Asana,
// Publish on Slack, Create a routine.
function acceptWord(proposal: AgentProposal, source: FeedSource): string | undefined {
  if (proposal.kind === 'routine') return t('feed.routine.create');
  if (proposal.kind === 'mail') return t('feed.mail.draft');
  if (proposal.kind === 'event') return eventAcceptWord(proposal);
  if (proposal.kind !== 'external' && !KIND_SOURCES[proposal.kind]) return undefined;
  return source === 'gmail' ? t('feed.mail.send') : source === 'asana' ? t('feed.asana.apply') : source === 'slack' ? t('feed.slack.publish') : undefined;
}

// Work on a meeting's preparation: the project's companion, whose task opens its project's home page (#1736, Detail.tsx).
function openCompanion(root: string) {
  const companion = domains.get().tasks.find((task) => task.root === root && isOrchestrator(task));
  if (!companion) return toast(t('todo.no_companion'), true);
  select(companion.path);
}

// How the cards decide: the proposals' source, the points' answer and what follows a point decided.
type Deciders = { proposals: ProposalSource; answer: DecisionSource['answer']; onDecided: (point: CardPoint, body: Omit<DecisionBody, 'id'>) => void };

// The app a proposal's row shows (#1758), its kind in the mockup's words (« brouillon Gmail ») and a detail (to whom, where).
const KIND_APPS: Record<string, TodoApp> = { mail: 'gmail', slack: 'slack', asana: 'asana', event: 'calendar', manual: 'manual', merge: 'merge' };
const SOURCE_APPS: Partial<Record<FeedSource, TodoApp>> = { gmail: 'gmail', slack: 'slack', asana: 'asana', calendar: 'calendar' };
const KIND_WORDS: Record<string, () => string> = {
  mail: () => t('todo.kind.mail'), slack: () => t('todo.kind.slack'), asana: () => t('todo.kind.asana'), manual: () => t('todo.kind.manual'), merge: () => t('todo.kind.merge'), ending: () => t('todo.kind.ending'), reminder: () => t('todo.kind.reminder'),
};
// Who a mail goes to, by name: « Camille Martin <camille@…> » → Camille Martin, camille.martin@… → camille.martin.
const contactName = (address: string) => (address.split(',')[0] ?? '').replace(/<.*$/, '').trim().replace(/@.*$/, '');

function proposalEntry(proposal: AgentProposal, kind: ProposalKindView | undefined, tasks: Task[], now: number, deciders: Deciders, item?: TriageItem): TodoEntry | null {
  const pending = proposal.state === 'pending' || (proposal.state === 'failed' && (!!proposal.undecided || FORM_KINDS.includes(proposal.kind)));
  if (!pending && !(proposal.answered && sameDay(proposal.answered, now))) return null;
  const source = sourceOf(proposal, item);
  const filter = proposal.kind === 'routine' ? 'routines' : source === 'calendar' ? 'calendar' : 'proposals';
  const project = projectOf(proposal.root, tasks);
  const what = proposal.kind === 'external' && source !== 'omac' ? SOURCE_NAME[source]() : kind ? tGiven(kind.key, kind.title) : proposal.kind;
  const fields = proposal.fields;
  const named = proposal.kind === 'mail' ? contactName(item?.lastFrom || fields.to || '') : proposal.kind === 'slack' ? fields.channel ?? '' : proposal.kind === 'asana' ? fields.project ?? '' : '';
  const detail = /^https?:/.test(named) ? '' : named;
  return {
    key: `proposal:${proposal.id}`, proposalId: proposal.id, root: proposal.root, ownLater: !!proposalBody(proposal.kind)?.ownLater, filter, source, title: item?.subject || proposalBody(proposal.kind)?.title?.(proposal) || proposal.why, from: [project, what].filter(Boolean).join(' · '),
    app: KIND_APPS[proposal.kind] ?? SOURCE_APPS[source] ?? 'task', project, kind: proposalBody(proposal.kind)?.label?.(proposal) || KIND_WORDS[proposal.kind]?.() || what, detail,
    importance: proposal.importance ?? 1, dueAt: proposal.dueAt ?? null, createdAt: proposal.created, settledAt: pending ? null : proposal.answered,
    render: (tools) => (
      <ProposalCard id={proposal.id} source={deciders.proposals} accept={acceptWord(proposal, source)} refuse={t('todo.dismiss')} acceptAll={false} footer={tools}
        aside={source === 'calendar' && pending && proposal.kind !== 'event' ? <Button onClick={() => openCompanion(proposal.root)}>{t('feed.event.work')}</Button> : undefined} />
    ),
  };
}

// An item the triage handed to the companion of its project (#1885): in the feed once it is left without an answer, under
// Done today once settled without a card; nothing while the companion prepares it, its own card comes (#1984).
const HANDED_WORDS: Record<Handed, () => string> = {
  back: () => t('todo.handed.back'), lost: () => t('todo.handed.lost'), none: () => t('todo.handed.none'), waiting: () => t('todo.handed.waiting'),
};
const HANDED_TONES: Record<Handed, DecisionTone> = { back: 'pending', lost: 'pending', none: 'settled', waiting: 'settled' };
const handedDay = (at: number) => new Date(at * 1000).toLocaleString(language() || [], { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export function handedEntry(item: TriageItem, tasks: Task[]): TodoEntry | null {
  const state = handedState(item);
  if (!state) return null;
  const project = projectName(item.handedTo!, tasks);
  const settled = state === 'none' || state === 'waiting';
  const source: FeedSource = ['gmail', 'asana', 'calendar', 'slack'].includes(item.source) ? item.source as FeedSource : 'omac';
  const label = t('todo.handed.label');
  const when = handedDay(item.handedAt ?? item.at);
  const sentence = settled ? item.reason || HANDED_WORDS[state]() : state === 'back' ? t('todo.handed.back_sentence', { project, when }) : t('todo.handed.lost_sentence', { project, when });
  const link = sourceLink(item.link);
  return {
    key: `handed:${item.id}`, filter: 'proposals', source, title: item.subject || item.summary, from: [project, t('todo.handed.to', { project })].join(' · '),
    app: SOURCE_APPS[source] ?? 'agent', project, kind: t('todo.handed.kind'), detail: HANDED_WORDS[state](),
    importance: settled ? 0 : 2, dueAt: null, createdAt: item.handedAt ?? item.at, settledAt: settled ? item.updated ?? item.at : null,
    render: (tools) => (
      <DecisionCard tone={HANDED_TONES[state]} label={label} state={HANDED_WORDS[state]()} sentence={sentence} footer={tools}
        note={item.summary || undefined}
        buttons={<>
          <Button onClick={() => openCompanion(item.handedTo!)}>{t('todo.handed.open')}</Button>
          {link ? <Button tone="ghost" onClick={() => window.open(link, '_blank', 'noopener')}>{t('todo.handed.source')}</Button> : null}
          {settled ? null : <>
            <Button onClick={() => void closeHanded(item, 'done').catch((error: Error) => toast(error.message))}>{t('todo.handed.done')}</Button>
            <Button tone="ghost" onClick={() => void closeHanded(item, 'ignore').catch((error: Error) => toast(error.message))}>{t('todo.handed.ignore')}</Button>
          </>}
        </>} />
    ),
  };
}

function PointEntry({ point, tools, deciders }: { point: CardPoint; tools: ReactNode; deciders: Deciders }) {
  const send = async (body: Omit<DecisionBody, 'id'>) => {
    await deciders.answer(point.root, { id: point.id, ...body });
    deciders.onDecided(point, body);
  };
  return <Waiting point={point} send={send} footer={tools} />;
}

const pointEntry = (point: CardPoint, tasks: Task[], deciders: Deciders, settled?: { decision: string; text?: string; at: number }): TodoEntry => ({
  key: `point:${point.id}`, root: point.root, filter: 'agents', source: 'omac', title: point.title || `#${point.number}`,
  app: 'agent', project: projectOf(point.root, tasks), kind: POINT_KINDS[point.kind]?.() ?? point.kind, detail: point.number ? `#${point.number}` : '',
  from: [projectOf(point.root, tasks), point.number ? `#${point.number}` : '', POINT_KINDS[point.kind]?.() ?? point.kind].filter(Boolean).join(' · '),
  importance: POINT_IMPORTANCE, dueAt: null, createdAt: point.since, settledAt: settled?.at ?? null, dismiss: !settled, ...(point.path === point.root && { asker: point.path }),
  render: (tools) => (settled
    ? <DecisionCard tone="done" label={POINT_KINDS[point.kind]?.() ?? point.kind} state={decidedLook(settled.decision, settled.text).word} sentence={point.title || point.text} footer={tools}>
        {settled.text ? <pre className="decision-pre">{settled.text}</pre> : null}
      </DecisionCard>
    : <PointEntry point={point} tools={tools} deciders={deciders} />),
});

// A lesson an agent proposed (#1906): a card until it is accepted or refused, here or in its project's Lessons tab. Its
// sentence is edited in that tab or the inbox; here it is taken as written or refused.
export const lessonEntry = (lesson: ProposedLesson, tasks: Task[], onDecide: (id: number, action: LessonAction) => unknown = decideLesson): TodoEntry => {
  const project = tasks.find((task) => task.root === lesson.root || task.root === lesson.project)?.project || projectOf(lesson.project, tasks);
  const where = [project, lesson.repo, lesson.number ? `#${lesson.number}` : ''].filter(Boolean);
  return {
    key: `lesson:${lesson.id}`, filter: 'agents', source: 'omac', title: lesson.text, from: [...where, t('lessons.card')].join(' · '),
    app: 'agent', project, kind: t('todo.kind.lesson'), detail: where.slice(1).join(' · '),
    importance: 0, dueAt: null, createdAt: lesson.at, settledAt: null,
    render: (tools) => (
      <DecisionCard tone="pending" label={t('lessons.card')} sentence={lesson.text} note={where.join(' · ')} footer={tools}
        buttons={<>
          <Button tone="primary" onClick={() => void onDecide(lesson.id, 'accept')}>{t('lessons.accept')}</Button>
          <Button tone="ghost" onClick={() => void onDecide(lesson.id, 'refuse')}>{t('lessons.refuse')}</Button>
        </>} />
    ),
  };
};

export type DecidedPoints = Record<string, { point: CardPoint; decision: string; text?: string; at: number }>;
export type TodoInputs = {
  proposals: AgentProposals; points: CardPoint[]; decided: DecidedPoints; tasks: Task[]; items: Map<number, TriageItem>; added: TodoEntry[]; now: number; deciders: Deciders;
  lessons?: ProposedLesson[];
};

// The cards of the feed from what waits: the proposals waiting or answered today, the points waiting or decided here
// today, the product's cards.
export function todoEntries({ proposals, points, decided: settled, tasks, items, added, now, deciders, lessons = [] }: TodoInputs): TodoEntry[] {
  const fromProposals = proposals.proposals.flatMap((proposal) => proposalEntry(proposal, proposals.kinds[proposal.kind], tasks, now, deciders, proposal.itemId == null ? undefined : items.get(proposal.itemId)) ?? []);
  const live = new Set(points.map((point) => point.id));
  const fromPoints = [
    ...points.filter((point) => !settled[point.id]).map((point) => pointEntry(point, tasks, deciders)),
    ...Object.values(settled).filter((one) => !live.has(one.point.id) && sameDay(one.at, now)).map((one) => pointEntry(one.point, tasks, deciders, one)),
  ];
  const fromHanded = [...items.values()].flatMap((item) => handedEntry(item, tasks) ?? []);
  return [...fromProposals, ...fromHanded, ...fromPoints, ...lessons.map((lesson) => lessonEntry(lesson, tasks)), ...added];
}

// Every card of the feed from the Core, whatever its state: the feed keeps what todo.ts says.
// The cards answered here follow the same data (useFollowed): this is read wherever the cockpit is open, by the badge.
export function useTodoEntries(): TodoEntry[] {
  const client = useQueryClient();
  const tasks = useSelector(domains, (state) => state.tasks);
  const proposals = coreProposals.useProposals();
  const points = useFeedPoints();
  const settled = useSelector(decided, (state) => state.points);
  const triage = useTriage();
  const added = EXTENSION.todoSources.map((source) => source.useEntries());
  const lessons = useProposedLessons();
  useTick(60_000);
  useFollowed(proposals.proposals, points);
  const deciders: Deciders = {
    proposals: coreProposals, answer: coreDecisions.answer,
    onDecided: (point, body) => noteDecided(client, point, body),
  };
  const items = new Map(Object.values(triage.items).flat().map((item) => [item.id, item]));
  return todoEntries({ proposals, points, decided: settled, tasks, items, added: added.flat(), now: Date.now() / 1000, deciders, lessons });
}

// Without the cards answered that hold no place any more.
function useStanding(entries: TodoEntry[]): TodoEntry[] {
  const away = useAwayCards();
  return entries.filter((entry) => entry.settledAt != null || !away.has(entry.key));
}

// The navigation's badge: the cards that wait on a gesture, nothing else.
export function useTodoCount(): number {
  const marks = useSelector(domains, (state) => state.feedMarks) ?? [];
  return todoFeed(useStanding(useTodoEntries()), marks, Date.now() / 1000).pending;
}

export type MarkChange = { later?: number | null; dismiss?: boolean; vote?: FeedMark['vote'] };
// Whether the cards are read: not yet, or not at all (RETRY asks again).
export type TodoRead = { state: 'ready' | 'loading' | 'failed'; retry?: () => void };
// Where the view reads its cards and keeps their marks: the Core, or a demo's own (Todo.demo.tsx).
export type TodoSource = { useEntries: () => TodoEntry[]; useMarks: () => FeedMark[]; useRead?: () => TodoRead; mark: (entry: TodoItem, change: MarkChange) => Promise<boolean> };
// VIEW: what waits, or, from the panel's « Later », the cards put off or done today.
export type TodoUi = { filter: TodoFilter; open: string; view: 'feed' | 'later' | 'done'; project?: string };

async function markCard(entry: Marked, change: MarkChange) {
  try {
    // A companion's question ignored is set aside in the Core too: its project no longer says it waits.
    if (change.dismiss && entry.asker && (await act('dismiss', [entry.asker])) === null) return false;
    const answer = await api<{ ok?: boolean; output?: string; mark?: FeedMark }>('/api/feed/mark', { key: entry.key, title: entry.title, source: entry.source, ...change });
    if (!answer.ok || !answer.mark) throw new Error(answer.output || t('todo.not_kept'));
    const marks = (domains.get().feedMarks ?? []).filter((one) => one.key !== entry.key);
    domains.set({ feedMarks: [...marks, answer.mark] });
    return true;
  } catch (error) {
    toast((error as Error).message, true);
    return false;
  }
}

// A card put off from outside To do (a project's home, #1756): back in To do tomorrow morning.
const putOff = (key: string, title: string, source: FeedSource) => markCard({ key, title, source } as TodoItem, { later: tomorrowMorning(Date.now() / 1000) });
export const putOffProposal = (proposal: AgentProposal) => putOff(cardKey(proposal.id), proposal.why, sourceOf(proposal));
export const putOffPoint = (point: CardPoint) => putOff(`point:${point.id}`, point.title || `#${point.number}`, 'omac');

const whenText = (at: number) => {
  const date = new Date(at * 1000);
  const far = at - Date.now() / 1000 > 6 * 86_400;
  return date.toLocaleString(language() || [], { weekday: 'long', hour: '2-digit', minute: '2-digit', ...(far ? { day: 'numeric', month: 'long' } : {}) });
};

const LATER_NAMES: Record<LaterKey, () => string> = {
  hour: () => t('watch.remind.hour'), tonight: () => t('feed.later.tonight'), tomorrow: () => t('feed.later.tomorrow'), monday: () => t('todo.later.monday'), week: () => t('watch.remind.week'),
};

// Later: a menu of the hours laterChoices offers, each with its date, then a date picked in the same menu.
function LaterMenu({ onPick }: { onPick: (at: number) => void }) {
  const [open, setOpen] = useState(false);
  const [dating, setDating] = useState(false);
  const [picked, setPicked] = useState('');
  const level = dating ? 'date' : '';
  const floating = useFloating(open, () => setOpen(false), level);
  const onKeyDown = useMenuKeys(open, () => setOpen(false), floating, level);
  const now = Date.now() / 1000;
  const typed = laterAt(now, picked);
  const pick = (at: number) => {
    setOpen(false);
    onPick(at);
  };
  const toggle = () => flushSync(() => {
    floating.hide();
    setDating(false);
    setPicked('');
    setOpen(!open);
  });
  return (
    <>
      <button ref={floating.toggle} type="button" className="ghost" aria-haspopup={dating ? 'dialog' : 'menu'} aria-expanded={open} onClick={(event) => { event.stopPropagation(); toggle(); }}>
        <Glyph name="later" />{t('feed.later')}
      </button>
      {open ? createPortal(
        dating ? (
          <div ref={floating.menu} className="more-menu pick-menu todo-later-menu" role="dialog" aria-label={t('watch.remind.pick')} style={floating.place}>
            <input type="datetime-local" autoFocus aria-label={t('watch.remind.pick')} value={picked} onChange={(event) => setPicked(event.target.value)} />
            <Button tone="primary" disabled={typed === null} onClick={() => typed !== null && pick(typed)}>{t('feed.later.ok')}</Button>
          </div>
        ) : (
          <div ref={floating.menu} className="more-menu pick-menu todo-later-menu" role="menu" aria-label={t('feed.later')} style={floating.place} onKeyDown={onKeyDown}>
            {laterChoices(now).map(({ key, at }) => (
              <button key={key} type="button" role="menuitem" onClick={() => pick(at)}><span className="pick-label">{LATER_NAMES[key]()}</span><small>{whenText(at)}</small></button>
            ))}
            <button type="button" role="menuitem" onClick={() => setDating(true)}><span className="pick-label">{t('watch.remind.pick')}</span></button>
          </div>
        ), document.body) : null}
    </>
  );
}

// The feed's tools on a card, at the right of its buttons: thumbs up or down, Dismiss (when the card has none of its own),
// Later. Later and Dismiss send the card off to the left of the deck (#1743).
function FeedTools({ entry, mark, markCard }: { entry: TodoEntry; mark?: FeedMark; markCard: TodoSource['mark'] }) {
  const leave = useLeave();
  const vote = (side: 'up' | 'down') => void markCard(entry, { vote: mark?.vote === side ? '' : side });
  const waiting = entry.settledAt == null;
  return (
    <>
      <span className="feed-thumbs">
        <Button tone="ghost" aria-label={t('feed.useful')} title={t('feed.useful')} aria-pressed={mark?.vote === 'up'} className={mark?.vote === 'up' ? 'on' : ''} onClick={() => vote('up')}><Glyph name="thumbUp" /></Button>
        <Button tone="ghost" aria-label={t('feed.not_useful')} title={t('feed.not_useful')} aria-pressed={mark?.vote === 'down'} className={mark?.vote === 'down' ? 'on' : ''} onClick={() => vote('down')}><Glyph name="thumbDown" /></Button>
      </span>
      {waiting && entry.dismiss ? <Button tone="ghost" onClick={() => void leave('dismiss', () => markCard(entry, { dismiss: true })).then((ok) => ok && toast(t('todo.dismissed', { title: entry.title })))}>{t('todo.dismiss')}</Button> : null}
      {waiting && !entry.ownLater ? (
        <LaterMenu onPick={(at) => void leave('later', () => markCard(entry, { later: at })).then((ok) => ok && toast(t('feed.later.toast', { when: whenText(at) })))} />
      ) : null}
    </>
  );
}

const GREETINGS = {
  day: (name: string) => (name ? t('todo.greeting.day_named', { name }) : t('todo.greeting.day')),
  evening: (name: string) => (name ? t('todo.greeting.evening_named', { name }) : t('todo.greeting.evening')),
};

// What a card is, as an icon: in the detail's pill, and on its row when it has no project.
const APP_ICONS: Record<TodoApp, IconName> = { task: 'proof', merge: 'merge', manual: 'you', agent: 'agents', gmail: 'messages', slack: 'chat', asana: 'proof', calendar: 'calendar' };
const OMAC_APPS: Partial<Record<FeedSource, TodoApp>> = { gmail: 'gmail', slack: 'slack', asana: 'asana', calendar: 'calendar' };
const iconOf = (entry: TodoItem) => APP_ICONS[entry.app ?? OMAC_APPS[entry.source] ?? 'task'];

// How long a card waits, as the mockup says it: il y a 4 min, il y a 2 h, hier 18:12, else its date.
export function waitedText(at: number, now: number): string {
  const seconds = Math.max(0, now - at);
  if (seconds < 60) return t('todo.age.now');
  if (seconds < 3600) return t('todo.age.minutes', { n: Math.floor(seconds / 60) });
  if (sameDay(at, now)) return t('todo.age.hours', { n: Math.floor(seconds / 3600) });
  const time = new Date(at * 1000).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' });
  if (sameDay(at, now - 86_400)) return t('todo.age.yesterday', { time });
  return mailWhen(at, language(), now * 1000);
}

// What a card is and for which project, under its title.
export const cardMeta = (entry: TodoEntry) => [entry.kind, entry.project].filter(Boolean).join(' · ') || entry.from;

// A row: its project's icon, its title on two lines, its kind and its project, how long it waits (AGO in place of it: when a
// card put off comes back). Everything it says is in its title's tooltip.
function Row({ entry, on, now, ago, onOpen }: { entry: TodoEntry; on?: boolean; now: number; ago?: string; onOpen?: () => void }) {
  const project = entry.project ?? '';
  return (
    <ListRow id={entry.key} project={project} lead={project ? undefined : <Glyph name={iconOf(entry)} />} title={entry.title} full={[entry.title, entry.detail].filter(Boolean).join(' · ')}
      meta={ago ?? cardMeta(entry)} end={ago || !(entry.settledAt ?? entry.createdAt) ? undefined : shortAge(entry.settledAt ?? entry.createdAt, now)} on={on} onOpen={onOpen} />
  );
}

// A card put off, with its way back.
function LaterRow({ entry, on, now, onOpen, onBack }: { entry: TodoEntry & { until: number }; on?: boolean; now: number; onOpen?: () => void; onBack: () => void }) {
  return (
    <div className="todo-later">
      <Row entry={entry} on={on} now={now} ago={t('feed.later.row', { when: whenText(entry.until) })} onOpen={onOpen} />
      <Button tone="ghost" onClick={onBack}>{t('feed.bring_back')}</Button>
    </div>
  );
}

// A fold under a phone's list: « Done today », or the cards put off; wide, the panel leads to them.
function Fold({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return (
    <details className="todo-fold">
      <summary><Glyph name="chevron" /><ListLabel label={label} count={count} /></summary>
      {children}
    </details>
  );
}

// The view (#1540): its greeting and how many things wait, the filters, the list and the cards.
export const coreTodo: TodoSource = {
  useEntries: useTodoEntries,
  useMarks: () => useSelector(domains, (state) => state.feedMarks) ?? [],
  useRead: () => {
    const query = useFeedQuery();
    const loaded = useSelector(link, (state) => state.loaded);
    return { state: query.isError ? 'failed' : loaded && query.isSuccess ? 'ready' : 'loading', retry: () => void query.refetch() };
  },
  mark: markCard,
};

const READY: TodoRead = { state: 'ready' };

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

// SOURCE, UI, WIDE, HOUR and NAME are the Core's, the view's store, the screen's width, the hour and OMAC_USER_NAME by
// default; a demo gives its own. Wide (#2015, docs/mockups/cockpit-iso.html): the filters, the projects, the cards put off
// and those done today in the panel beside the rail (#2010); the bar (its name, the keys, where you are in the list, the
// search); the list with its greeting; the card picked, on the page itself. J and K move along the list, Enter takes the
// card's first action, one card a press (todo.ts, enterAccepts). A phone: the list, a card opened over it.
export function TodoView({ source = coreTodo, ui = todoUi, wide: asked, hour, name: given }: { source?: TodoSource; ui?: typeof todoUi; wide?: boolean; hour?: number; name?: string }) {
  const userName = useSelector(domains, (state) => state.userName) ?? '';
  const greeting = greetingOf(hour ?? new Date().getHours(), given ?? userName);
  const entries = useStanding(source.useEntries());
  const marks = source.useMarks();
  const { filter, project = '', open, view } = useSelector(ui, (state) => state);
  const read = source.useRead?.() ?? READY;
  const screenWide = useWide();
  const wide = asked ?? screenWide;
  const markCard = source.mark;
  const scroller = useRef<HTMLElement>(null);
  const [arrive, setArrive] = useState<'down' | 'up'>('down');
  const now = Date.now() / 1000;
  const all = todoFeed(entries, marks, now);
  const { feed, done, later, pending } = todoFeed(entries, marks, now, filter, project);
  const markOf = new Map(marks.map((mark) => [mark.key, mark]));
  // What the list shows: what waits, the only thing a phone lists, or one of the panel's « Later ».
  const listed: TodoEntry[] = !wide || view === 'feed' ? feed : view === 'later' ? later : done;
  const waiting = listed.map((entry) => entry.key);
  const picked = listed.find((entry) => entry.key === open)?.key ?? (wide ? waiting[0] ?? '' : '');
  const index = waiting.indexOf(picked);
  // A card asked from elsewhere (the home, a notification) that the filters hide: they give way to it.
  const hidden = !!open && !waiting.includes(open) && all.feed.some((entry) => entry.key === open);
  useEffect(() => { if (hidden) ui.set({ filter: 'all', project: '', view: 'feed' }); }, [hidden]);
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [picked]);
  const listBox = useRowInSight(wide ? picked : '');
  // A card decided here opens the next one still waiting.
  const order = useRef<string[]>(waiting);
  useEffect(() => {
    const before = order.current;
    order.current = waiting;
    if (wide && before.includes(picked) && !waiting.includes(picked)) ui.set({ open: nextWaiting(before, picked, waiting) });
  });
  const pick = (key: string) => {
    if (!key || key === picked) return;
    setArrive(waiting.indexOf(key) < index ? 'up' : 'down');
    ui.set({ open: key });
  };
  const step = (by: number) => pick(waiting[Math.max(0, Math.min(waiting.length - 1, index + by))] ?? '');
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wide) return undefined;
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      if (event.key === 'j' || event.key === 'k') {
        event.preventDefault();
        step(event.key === 'j' ? 1 : -1);
      } else if (event.key === 'Enter' && !event.repeat && enterAccepts(event.target as Element)) {
        const accept = stage.current?.querySelector<HTMLButtonElement>('.deck-slot[data-depth="0"] :is(button.primary, .choice-row.lead):not(:disabled)');
        if (!accept) return;
        event.preventDefault();
        accept.click();
      }
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  });
  const card = (entry: TodoEntry) => (
    <section data-card={entry.key} className={`feed-card todo-card${entry.settledAt != null ? ' done' : ''}`}>
      <DetailHead project={entry.project} pill={entry.kind || entry.from} icon={<Glyph name={iconOf(entry)} />} end={entry.settledAt ?? entry.createdAt ? waitedText(entry.settledAt ?? entry.createdAt, now) : undefined}>
        {entry.proposalId != null ? <ProposalNumber id={entry.proposalId} /> : null}
        {entry.dueAt ? <span className="todo-due">{t('todo.due', { when: mailWhen(entry.dueAt, language()) })}</span> : null}
      </DetailHead>
      {entry.render(<FeedTools entry={entry} mark={markOf.get(entry.key)} markCard={markCard} />)}
    </section>
  );
  // The card open; answered, it leaves (accepted to the right, any other way to the left) and the next one comes up sharp.
  const stack = (key: string) => {
    const entry = listed.find((one) => one.key === key);
    if (!entry) return null;
    return (
      <div ref={stage} className="todo-stack" data-arrive={arrive}>
        <DecisionDeck card={{ key, root: entry.root ?? '', node: card(entry) }} label={t('view.todo')}
          onLeft={(left) => { setArrive('down'); ui.set({ open: nextWaiting(waiting, left, waiting.filter((one) => one !== left)) }); }}
          onBack={(back) => ui.set({ open: back })} />
      </div>
    );
  };
  const opened = !wide && open ? feed.find((entry) => entry.key === open) : undefined;
  if (opened) {
    return (
      <div className="todo-frame">
        <div className="feed todo todo-open">
          <button className="mail-back todo-back" onClick={() => ui.set({ open: '' })}><Glyph name="back" />{t('view.todo')}</button>
          {stack(opened.key)}
        </div>
      </div>
    );
  }
  const counts = Object.fromEntries(TODO_FILTERS.map((one) => [one, one === 'all' ? all.feed.length : all.feed.filter((entry) => entry.filter === one).length])) as Record<TodoFilter, number>;
  const filters = (
    <Tabs label={t('todo.filters')} value={filter} onChange={(one) => ui.set({ filter: one, open: '' })}
      options={TODO_FILTERS.map((one) => ({ value: one, label: FILTER_NAMES[one](), count: counts[one] || undefined }))} />
  );
  const show = (next: Partial<TodoUi>) => ui.set({ view: 'feed', open: '', ...next });
  const panel = (
    <PanelContent title={t('view.todo')}>
      {TODO_FILTERS.map((one) => <PanelRow key={one} icon={FILTER_ICONS[one]} label={FILTER_NAMES[one]()} count={counts[one] || undefined} on={view === 'feed' && filter === one} onClick={() => show({ filter: one })} />)}
      {all.feed.some((one) => one.project) ? (
        <PanelGroup id="todo-projects" label={t('side.projects')}>
          {todoProjects(all.feed).map((one) => (
            <PanelRow key={one.project} lead={<ProjectIcon name={one.project} size={20} />}
              label={one.project} count={one.count} on={project === one.project} onClick={() => show({ project: project === one.project ? '' : one.project })} />
          ))}
        </PanelGroup>
      ) : null}
      {all.later.length || all.done.length ? (
        <PanelGroup id="todo-later" label={t('feed.later')}>
          {all.later.length ? <PanelRow icon="later" label={t('todo.put_off')} count={all.later.length} on={view === 'later'} onClick={() => show({ view: 'later', filter: 'all', project: '' })} /> : null}
          {all.done.length ? <PanelRow icon="check" label={t('todo.done_today')} count={all.done.length} on={view === 'done'} onClick={() => show({ view: 'done', filter: 'all', project: '' })} /> : null}
        </PanelGroup>
      ) : null}
    </PanelContent>
  );
  const openRow = (key: string) => (wide ? pick(key) : ui.set({ open: key }));
  const laterRow = (entry: TodoEntry & { until: number }) => (
    <LaterRow key={entry.key} entry={entry} on={wide && picked === entry.key} now={now} onOpen={wide ? () => pick(entry.key) : undefined} onBack={() => void markCard(entry, { later: null })} />
  );
  const rows = read.state === 'loading' && !all.feed.length ? <ListLoading label={t('todo.loading')} />
    : wide && view === 'later' ? later.map(laterRow)
      : listed.map((entry) => <Row key={entry.key} entry={entry} on={wide && picked === entry.key} now={now} onOpen={() => openRow(entry.key)} />);
  const count = pending ? tn('todo.waiting', pending) : read.state === 'ready' ? t('todo.none') : '';
  const list = (
    <aside ref={listBox} className="ld-list todo-list" aria-label={t('view.todo')}>
      <div className="todo-hello">
        <b>{!wide || view === 'feed' ? GREETINGS[greeting.part](greeting.name) : view === 'later' ? t('todo.put_off') : t('todo.done_today')}</b>
        {!wide || view === 'feed' ? <span>{count}</span> : null}
      </div>
      {rows}
      {!wide && done.length ? <Fold label={t('todo.done_today')} count={done.length}>{done.map((entry) => <Row key={entry.key} entry={entry} now={now} />)}</Fold> : null}
      {!wide && later.length ? <Fold label={t('todo.put_off')} count={later.length}>{later.map(laterRow)}</Fold> : null}
    </aside>
  );
  const nothing = read.state === 'failed'
    ? <DetailEmpty icon="warn" tone="bad" title={t('todo.failed')} note={t('todo.failed_note')} action={<Button onClick={read.retry}>{t('jobs.retry')}</Button>} />
    : read.state === 'loading' ? null : <DetailEmpty title={t('todo.empty.title')} note={t('todo.empty.note')} />;
  if (!wide) {
    return (
      <div className="todo-frame">
        <div className="feed todo">
          {filters}
          {list}
          {feed.length ? null : nothing}
        </div>
      </div>
    );
  }
  return (
    <div className="todo-frame">
      {panel}
      <div className="feed todo wide">
        <div className="view-bar ld-bar">
          <PanelToggle />
          <h1>{t('view.todo')}</h1>
          <span className="todo-keys"><kbd>J</kbd><kbd>K</kbd> {t('todo.keys.move')} · <kbd>{t('todo.keys.enter')}</kbd> {t('todo.keys.accept')}</span>
          {picked ? (
            <span className="todo-nav">
              <span className="todo-pos">{index + 1} / {waiting.length}</span>
              <button type="button" className="todo-step up" aria-label={t('todo.previous')} title={t('todo.previous')} disabled={index <= 0} onClick={() => step(-1)}><Glyph name="chevron" /></button>
              <button type="button" className="todo-step" aria-label={t('todo.next')} title={t('todo.next')} disabled={index >= waiting.length - 1} onClick={() => step(1)}><Glyph name="chevron" /></button>
            </span>
          ) : null}
          <Button onClick={openPalette}><Glyph name="search" />{t('rail.search')}</Button>
        </div>
        <div className="ld-body">
          {list}
          <section ref={scroller} className="ld-detail">{picked ? stack(picked) : nothing}</section>
        </div>
      </div>
    </div>
  );
}
