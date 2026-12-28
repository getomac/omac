// omac — under each message of yours in the companion's chat (#1745): one chip per thing its turn launched (a task, a card
// of To do, a watch, a hotfix), its state now, and the exchange's line (its replies, answered or waiting on you)
// with its fold button. The Core says it all (GET /api/launched, packages/code/core/launched.ts); this reads it again when
// the chat or the state moves, and draws it. The chat (Chat.tsx) folds the exchange.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { BotAvatar, type BotState } from '@omac/cockpit/web/BotAvatar.tsx';
import type { ExchangeSlot } from '@omac/cockpit/web/Chat.tsx';
import type { Message } from '@omac/cockpit/web/conversation/index.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t, tGiven, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { duration, projectColor, repoUrl } from '@omac/cockpit/web/model.ts';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { ServiceLogo, serviceOf } from '@omac/cockpit/web/ServiceLogo.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { openInTodo } from '@omac/cockpit/web/Todo.tsx';
import { openIssue, select } from '@omac/cockpit/web/ui.ts';
import { moves, withMoves } from './giveTask.ts';
import { aheadStore, readThreadsAgain, rereads, threadsApart, threadsRead } from './threadReads.ts';
import { places, withPlaces } from './threadMove.ts';
import { openRecap } from './openRecap.ts';
import './Launched.css';

export type Open = { path?: string; root?: string; issue?: number; recap?: true; proposal?: number; watch?: number; sha?: string };
export type Launched = {
  kind: 'task' | 'card' | 'watch' | 'commit'; key: string; label: string; say?: { key: string; params: Record<string, string> } | null;
  service: string; project?: string; event?: string; state: string; tone: string; waits: boolean; at: number | null; ended?: number; open: Open; from?: string;
  // A task's key (taskKey, packages/code/core/pilotRule.ts).
  task?: string;
};
// An agent a thread launched, and where the thread stands (packages/code/core/launched.ts).
export type Agent = {
  kind: 'subagent' | 'task' | 'companion'; key: string; name: string; metier: string; project?: string; path?: string; call?: string;
  at: number | null; state: 'working' | 'waiting' | 'done' | 'failed'; ended: number | null; back: { at: number | null; text: string } | null; open: Open; from?: string;
};
export type ThreadState = 'live' | 'waits' | 'failed' | 'back' | 'answered' | 'empty';
export type ThreadShown = ThreadState | 'opening' | 'closing' | 'resting' | 'closed' | 'rested';
// A companion whose threads run apart (#1801): THREAD its fork's thread, FORK where that fork stands (opening: starting;
// closing: closes after its turn; resting: closing now; closed: back at your next message), WORKING whether it works now, SHOWS
// what to show of where it stands, in order (#1992: at work and waiting on you, both),
// CLOSABLE whether you can close it by hand (#1977), ARCHIVED whether you did and it left the list (#1986),
// NAME the one you gave it, shown in place of its first line (#2034), TITLE. BORN and PLACE: when it began and its rank in
// your order (#2073). SUGGESTION: the reply Claude predicts you give next in it. PASSED: the tasks it launched that another thread
// drives now (#2040), for their cards alone.
// A thread opened by a request another project's companion handed (#1877): that PROJECT, the request's LINE, its TEXT.
export type Asked = { project: string; line: string; text: string };
export type Exchange = {
  items: Launched[]; replies: number; waits: boolean; last: number | null;
  agents: Agent[]; spans: [string, string][]; state: ThreadState; back: number | null; line: string; asked?: Asked;
  thread?: string; fork?: 'opening' | 'live' | 'closing' | 'resting' | 'closed'; working?: boolean; shows?: ThreadShown[]; closable?: boolean; archived?: boolean; name?: string; title?: string; passed?: Agent[];
  born?: number; place?: number; suggestion?: string;
};
export type Exchanges = Record<string, Exchange>;

// An exchange settled for a day folds by itself: nothing in it waits on you, and its last message is older than that.
const SETTLED_SECONDS = 86400;
const GLYPHS: Record<string, IconName> = { watch: 'bell', omac: 'proposals' };
const PLANETS: Record<string, BotState> = { starting: 'working', working: 'working', waiting: 'waiting', ready: 'waiting' };

// What a launched item's state says, by its kind and state; an unknown one says the state itself.
const LAUNCHED_STATES: Record<string, () => string> = {
  'card.accepted': () => t('launched.state.card.accepted'),
  'card.done': () => t('launched.state.card.done'),
  'card.failed': () => t('launched.state.card.failed'),
  'card.modified': () => t('launched.state.card.modified'),
  'card.pending': () => t('launched.state.card.pending'),
  'card.refused': () => t('launched.state.card.refused'),
  'card.replaced': () => t('launched.state.card.replaced'),
  'commit.done': () => t('launched.state.commit.done'),
  'task.ended': () => t('launched.state.task.ended'),
  'task.failed': () => t('launched.state.task.failed'),
  'task.merged': () => t('launched.state.task.merged'),
  'task.ready': () => t('launched.state.task.ready'),
  'task.starting': () => t('launched.state.task.starting'),
  'task.waiting': () => t('launched.state.task.waiting'),
  'task.working': () => t('launched.state.task.working'),
  'watch.active': () => t('launched.state.watch.active'),
  'watch.fired': () => t('launched.state.watch.fired'),
  'watch.removed': () => t('launched.state.watch.removed'),
};
export const launchedStateWord = (kind: string, state: string) => LAUNCHED_STATES[`${kind}.${state}`]?.() ?? state;
const stateWord = (item: Launched) => launchedStateWord(item.kind, item.state);
const labelOf = (item: Launched) => tGiven(item.say?.key, item.label, item.say?.params) || item.label;

function Logo({ item }: { item: Launched }) {
  if (item.service === 'project') return <BotAvatar name={item.project ?? ''} state={PLANETS[item.state] ?? 'available'} color={projectColor(item.project ?? '')} size={16} />;
  const service = serviceOf(item.service);
  if (service) return <ServiceLogo service={service} size={14} />;
  return <Glyph name={GLYPHS[item.service] ?? 'proposals'} className="launched-glyph" />;
}

// Opens what the chip names: the task, the card in To do, the issue, the commit on GitHub.
export function openLaunched(open: Open, github: Record<string, string>[]) {
  if (open.path) return select(open.path);
  if (open.proposal !== undefined) return openInTodo(open.proposal);
  if (open.sha && open.root) {
    const repo = repoUrl(github, open.root);
    if (repo) window.open(`${repo}/commit/${open.sha}`, '_blank', 'noopener');
    return;
  }
  if (open.recap && open.root && open.issue) return openRecap(open.root, open.issue);
  if (open.root && open.issue) return openIssue(open.root, String(open.issue));
}

// The chips and the exchange's line: pure, the demo draws it as the chat does.
export function LaunchedFoot({ exchange, fold, onOpen }: { exchange: Exchange; fold: ReactNode; onOpen: (open: Open) => void }) {
  const said = exchange.waits ? t('launched.waits') : exchange.replies ? t('launched.answered') : '';
  if (!exchange.items.length && !exchange.replies && !fold) return null;
  return (
    <div className="launched">
      {exchange.items.length ? (
        <ul className="launched-chips" aria-label={t('launched.list')}>
          {exchange.items.map((item) => (
            <li key={item.key}>
              <button className="launched-chip" onClick={() => onOpen(item.open)} title={labelOf(item)}>
                <Logo item={item} />
                <span className="launched-label">{labelOf(item)}</span>
                <Pill tone={item.tone} working={item.tone === 'accent' && item.kind === 'task'}>{stateWord(item)}</Pill>
                {item.at ? <time className="launched-when">{t('launched.ago', { age: duration(String(item.at)) })}</time> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={`launched-line${exchange.waits ? ' waits' : ''}`}>
        {exchange.replies ? <span>{tn('launched.replies', exchange.replies)}</span> : null}
        {said ? <span className={exchange.waits ? 'launched-waits' : ''}>{said}</span> : null}
        {fold}
      </div>
    </div>
  );
}

// The chat's slot for the exchanges ITEMS gives (null: not read yet, nothing drawn, nothing folded).
export function launchedSlot(exchanges: Exchanges | null, onOpen: (open: Open) => void, now = Date.now() / 1000): ExchangeSlot {
  return {
    under: (message: Message, fold: ReactNode) => {
      const exchange = exchanges?.[String(message.id)];
      return exchange ? <LaunchedFoot exchange={exchange} fold={fold} onOpen={onOpen} /> : null;
    },
    folded: (message: Message) => {
      const exchange = exchanges?.[String(message.id)];
      return !!exchange && !exchange.waits && exchange.last !== null && now - exchange.last > SETTLED_SECONDS;
    },
  };
}

// The threads last read per chat, for this page's life: a chat opened again draws its threads at once, not flat first.
const lastRead = new Map<string, Exchanges>();

// The names just given, by thread.
const renamed = aheadStore<string>();

// THREAD of the companion at PATH named NAME ('' for its first line): shown at once, taken back with a word if it fails.
export async function renameThread(path: string, thread: string, name: string) {
  const given = renamed.put(thread, name);
  const answer = await api<{ ok: boolean; output?: string }>('/api/thread/rename', { path, thread, name }).catch((error: unknown) => ({ ok: false, output: noAnswer(error) }));
  if (answer.ok) given.saved = true;
  else {
    renamed.forget([given]);
    toast(answer.output ? t('thread.rename_failed_why', { reason: answer.output }) : t('thread.rename_failed'), true);
  }
  readThreadsAgain();
}

// EXCHANGES under the names just given.
export const withNames = (exchanges: Exchanges, names = renamed.store.get().by): Exchanges =>
  Object.fromEntries(Object.entries(exchanges).map(([id, exchange]) => [id, exchange.thread && names[exchange.thread] ? { ...exchange, name: names[exchange.thread].value } : exchange]));

// The threads of the companion at PATH, read once: null when the Core refuses them. A server older than the threads sends
// exchanges without their agents: drawn as a plain chat, never a crash.
export async function readExchanges(path: string): Promise<Exchanges | null> {
  const asked = Date.now();
  const answer = await api<{ ok: boolean; apart?: boolean; exchanges: Exchanges; threads?: string[]; partial?: boolean }>(`/api/launched?${new URLSearchParams({ path })}`);
  if (!answer.ok) return null;
  if ((threadsRead.get().by[path]?.asked ?? 0) < asked) threadsRead.set({ by: { ...threadsRead.get().by, [path]: { asked, threads: answer.threads ?? [], partial: !!answer.partial } } });
  if (threadsApart.get().by[path] !== !!answer.apart) threadsApart.set({ by: { ...threadsApart.get().by, [path]: !!answer.apart } });
  return Object.fromEntries(Object.entries(answer.exchanges ?? {}).filter(([, exchange]) => Array.isArray(exchange?.agents)));
}

const CLOSING_POLL_MS = 3000;

// The companion's threads for its chat at PATH (null until read the first time), read again when its messages or the
// state they name move, when a thread apart starts or ends its work (WORKING, those the chat's stream says at work), when a reply was predicted in one (SUGGESTED, their count), and every few seconds while a thread closes, or works out of the list. A first read that fails gives none ({}): the chat is drawn all the same.
export function useExchanges(path: string, messages: Message[], working: string[] = [], suggested = 0): Exchanges | null {
  const [exchanges, setExchanges] = useState<Exchanges | null>(() => lastRead.get(path) ?? null);
  const tasks = useSelector(domains, (state) => state.tasks);
  const proposals = useSelector(domains, (state) => state.agentProposals);
  const watches = useSelector(domains, (state) => state.watches);
  const reread = useSelector(rereads, (state) => state.asked);
  const atWork = working.join(' ');
  const chatAt = `${messages.length}:${messages[messages.length - 1]?.id ?? ''}`;
  // During a turn the chat moves faster than a read answers: an answer is kept unless a later one is already shown, or the
  // threads stayed on the turn's first moments until it ended (#1831).
  const asked = useRef(0);
  const shown = useRef(0);
  useEffect(() => {
    shown.current = asked.current;
    setExchanges(lastRead.get(path) ?? null);
  }, [path]);
  useEffect(() => {
    if (!path) return;
    const ticket = (asked.current += 1);
    const current = () => ticket > shown.current;
    const [savedNames, savedMoves, savedPlaces] = [renamed.saved(), moves.saved(), places.saved()];
    readExchanges(path)
      .then((answer) => {
        if (!current()) return;
        shown.current = ticket;
        if (!answer) return setExchanges((now) => now ?? {});
        lastRead.set(path, answer);
        setExchanges(answer);
        renamed.forget(savedNames);
        moves.forget(savedMoves);
        places.forget(savedPlaces);
      })
      .catch(() => {
        // The threads keep what they last read; the next move of the chat or the state reads them again.
        if (current()) setExchanges((now) => now ?? {});
      });
  }, [path, chatAt, atWork, suggested, tasks, proposals, watches, reread]);
  const closing = !!exchanges && Object.values(exchanges).some((exchange) => exchange.fork === 'closing' || exchange.fork === 'resting' || (!!exchange.archived && !!exchange.working));
  useEffect(() => {
    if (!closing) return undefined;
    const timer = setInterval(readThreadsAgain, CLOSING_POLL_MS);
    return () => clearInterval(timer);
  }, [closing]);
  const names = useSelector(renamed.store, (state) => state.by);
  const moved = useSelector(moves.store, (state) => state.by);
  const placed = useSelector(places.store, (state) => state.by);
  return useMemo(() => exchanges && withPlaces(withMoves(Object.keys(names).length ? withNames(exchanges, names) : exchanges, moved), placed), [exchanges, names, moved, placed]);
}

// The companion's exchanges for its chat at PATH, as chips under each message of yours.
export function useLaunchedSlot(path: string, messages: Message[]): ExchangeSlot {
  const exchanges = useExchanges(path, messages);
  const github = useSelector(domains, (state) => state.github);
  return useMemo(() => launchedSlot(exchanges, (open) => openLaunched(open, github)), [exchanges, github]);
}
