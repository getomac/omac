import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { InterruptedError, api, session } from './api.ts';
import {
  AgentSteps, Dots, Plan, Row, Scroller, ShellSend, StreamedBubble, agentAnswered, cameStreamed, joinNow, applyDelta, bottomWorkList, chatLayout, clock, configureText, entriesOf, exchangeHeads, replyEnds,
  type Writing, arrivedText, shownOf, writesFrom, writingOf, type LiveWork, StepKeys, type StepGroup, heldThinking, stepGroups, placePending, repliesAhead, threadBlocks, threadMessages, ToolsAside, ReplyActions, streamedSince, streamedText, visibleMessages, waitingPlan, type Delta, type Entry, type Folding, type RepliesTo, type ThreadSpans, type Message, type Now, type SendText,
} from './conversation/index.ts';
import { language, t, tn } from './i18n.ts';
import { turnBoundaries, turnOf } from './turns.ts';
import { TurnFiles } from './TurnFiles.tsx';
import { setPending, ui } from './ui.ts';
import { chatHiding } from './look.ts';
import { awaitingAnswer, failedPending, lastGone, lostPending, threadAsked, threadTaken, HOPE_MS } from './lostPending.ts';
import { undelivered } from './delivered.ts';
import { resend } from './attaching.ts';
import { jobs } from './data.ts';
import { useSelector } from './store.ts';
import { follow } from './live.ts';
import { ChatSkeleton } from './Skeleton.tsx';
import { EXTENSION } from './extend.tsx';
import { ImageStrip } from './ImageViewer.tsx';
import { ArtifactCard } from './Artifacts.tsx';
import { latestVersions, replacedDemo, writtenOf } from './artifactText.ts';
import { ProposalCard, proposalId } from './ProposalCard.tsx';
import { openInTodo } from './Todo.tsx';
import { DecisionPoints } from './DecisionPoints.tsx';
import { announcements, placed } from './decisionPoints.ts';
import { attachmentUrl, type Previews } from './Preview.tsx';
import { reportImages } from './reportImages.ts';
import { openSubagent, ranFor, useSubagents } from './subagents.ts';
import { Button } from './Button.tsx';
import { Chevron, Glyph } from './icons.tsx';
import './ChatFold.css';
import { ListenButton } from './listen/Listen.tsx';
import { repliesShown } from './listen/player.ts';

configureText({ t, tn, language });

export { ShellSend, clock, type SendText };

const QUIET_MS = 6000;
// The turn ended (its activity withdrawn, packages/agents/lib/stream.ts) but the transcript does not show the
// streamed text yet: the bubble stays in place, this long at most, until the message is read.
const SETTLE_MS = 8000;
// The status the agent's hooks or stream bridge last wrote (agents/<agent>), pushed by the chat's
// stream as it is written: ahead of the state, which waits for the agents pass to read it.
export type LiveStatus = { value: string; at: number };
export type Suggestion = { text: string; at: number };

// The last messages each chat showed, for the CHATS_KEPT read last: a chat opened again shows them
// at once while its stream and its read catch up.
const CHATS_KEPT = 12;
const chatsShown = new Map<string, { messages: Message[]; source: string; hash: string }>();

const keepShown = (path: string, shown: { messages: Message[]; source: string; hash: string }) => {
  chatsShown.delete(path);
  chatsShown.set(path, shown);
  for (const oldest of chatsShown.keys()) {
    if (chatsShown.size <= CHATS_KEPT) break;
    chatsShown.delete(oldest);
  }
};

// starting: a new conversation was launched in the agent's session and nothing is written yet
// (its transcript's pin empty, sess_transcript_fresh): the chat says the agent starts.
// arrived: the last text of the agent the stream brought in one block while you looked (arrivedText), and when.
// threads: a companion whose threads run apart (#1992), those at work and what each does, as the Core says it; null else.
type ThreadsLive = { working: string[]; now: Record<string, Now | null> };
type ChatState = { messages: Message[]; source: string; loaded: boolean; error: string; now: Now | null; threads?: ThreadsLive | null; status: LiveStatus | null; suggestion: Suggestion | null; suggested?: number; reports: number; starting: boolean; model: string; arrived?: { id: string; at: number } };

const chatAt = (path: string): ChatState => {
  const shown = chatsShown.get(path);
  return { messages: shown?.messages ?? [], source: shown?.source ?? '', loaded: !!shown, error: '', now: null, status: null, suggestion: null, reports: 0, starting: false, model: '' };
};

type NowSent = Omit<Now, 'at'> & { from?: number; append?: string };

// What the agent does is kept by thread, '' for the main conversation (threadMessages): the text the stream sent last (whole
// or by pieces, joinNow), what its next piece adds to, and the timer of the one settling.
// CAUGHTUP: the chat was read since it opened, or since its stream did again; only then is what the stream brings new.
export function useChat(path: string) {
  const [chat, setChat] = useState<ChatState>(() => chatAt(path));
  useEffect(() => {
    let alive = true;
    let deltas = 0;
    let hash = chatsShown.get(path)?.hash ?? '';
    const settleTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const textHeld = new Map<string, { since: number; text: string }>();
    const nowIn = (known: ChatState, thread: string) => (thread ? known.threads?.now[thread] ?? null : known.now);
    const withNow = (known: ChatState, thread: string, now: Now | null): ChatState => {
      if (!thread) return { ...known, now };
      return { ...known, threads: { working: known.threads?.working ?? [], now: { ...known.threads?.now, [thread]: now } } };
    };
    const messages = { current: chatsShown.get(path)?.messages ?? [] };
    const show = (next: Message[], from: string, starting = false) => {
      messages.current = next;
      keepShown(path, { messages: next, source: from, hash });
      setChat((known) => ['', ...Object.keys(known.threads?.now ?? {})].reduce<ChatState>((state, thread) => {
        const now = nowIn(state, thread);
        return now?.settling && !streamedText(now, threadMessages(next, thread)) ? withNow(state, thread, null) : state;
      }, { ...known, messages: next, source: from, loaded: true, error: '', starting }));
    };
    // The agent's activity withdrawn right after its text streamed, or after a tool that followed
    // it: the text is kept, marked settling, until the transcript shows the message, SETTLE_MS at most.
    const nowGone = (known: ChatState, thread: string): ChatState => {
      const streamed = nowIn(known, thread);
      if (streamed?.settling) return known;
      const since = streamedSince(streamed);
      if (!streamed || since === null || !streamedText(streamed, threadMessages(messages.current, thread))) return withNow(known, thread, null);
      clearTimeout(settleTimers.get(thread));
      settleTimers.set(thread, setTimeout(() => {
        if (alive) setChat((later) => (nowIn(later, thread)?.settling && nowIn(later, thread)?.since === since ? withNow(later, thread, null) : later));
      }, SETTLE_MS));
      return withNow(known, thread, { ...streamed, kind: 'text', since, settling: true });
    };
    const readNow = (piece: NowSent | null, thread = '') => {
      const joined = piece ? joinNow(textHeld.get(thread) ?? null, piece) : null;
      textHeld.delete(thread);
      if (piece && !joined) return stream.reopen();
      if (joined?.kind === 'text' && typeof joined.text === 'string') textHeld.set(thread, { since: joined.since, text: joined.text });
      setChat((known) => (joined ? withNow(known, thread, { ...joined, at: Date.now() - joined.age * 1000 }) : nowGone(known, thread)));
    };
    const suggested = () => setChat((known) => ({ ...known, suggested: (known.suggested ?? 0) + 1 }));
    let caughtUp = false;
    const read = async () => {
      if (!alive || document.visibilityState !== 'visible') return;
      try {
        const since = hash ? `&since=${hash}` : '';
        const asked = deltas;
        const data = await api<{ messages?: Message[]; source?: string; hash?: string; unchanged?: boolean; stale?: boolean; error?: string; starting?: boolean; model?: string }>(
          `/api/transcript?path=${encodeURIComponent(path)}${since}`,
        );
        // A delta of the stream came while it was asked: this read is older than the chat (#614).
        if (!alive || deltas !== asked) return;
        if (data.error) throw new Error(data.error);
        caughtUp = !data.stale;
        if (data.unchanged || data.stale) return;
        hash = data.hash ?? '';
        if (data.model) setChat((known) => (known.model === data.model ? known : { ...known, model: data.model ?? '' }));
        show(data.messages ?? [], data.source ?? '', !!data.starting);
      } catch (failure) {
        const reason = (failure as Error).message;
        if (alive && reason !== 'token' && !(failure instanceof InterruptedError)) setChat((known) => ({ ...known, error: reason }));
      }
    };
    // The chat's stream (live.ts): opened again after QUIET_MS without a beat, the transcript
    // read once each time so that nothing said meanwhile is missed.
    const stream = follow(() => `/api/chat?path=${encodeURIComponent(path)}&token=${encodeURIComponent(session.get().token)}`, {
      chat: (data: Delta) => {
        deltas += 1;
        const merged = applyDelta(messages.current, data);
        if (!merged) {
          hash = '';
          void read();
          return;
        }
        const id = arrivedText(messages.current, merged, { visible: document.visibilityState === 'visible', live: caughtUp });
        caughtUp = true;
        if (id) setChat((known) => ({ ...known, arrived: { id, at: performance.now() } }));
        show(merged, data.source ?? '', !!data.starting);
      },
      now: (data: { now: NowSent | null }) => readNow(data.now),
      // The threads at work (ThreadsStream, packages/conversation/core/chat.ts): what the others wrote settles as at a turn's end.
      threads: ({ working }: { working: string[] }) => setChat((known) => {
        const over = Object.keys(known.threads?.now ?? {}).filter((thread) => !working.includes(thread));
        return over.reduce(nowGone, { ...known, threads: { working, now: known.threads?.now ?? {} } });
      }),
      'thread-suggest': suggested,
      'thread-now': (data: { thread: string; now: NowSent | null }) => readNow(data.now, data.thread),
      status: (data: { status: LiveStatus | null }) => setChat((known) => ({ ...known, status: data.status })),
      suggest: (data: { suggestion: Suggestion | null }) => setChat((known) => ({ ...known, suggestion: data.suggestion })),
      report: () => setChat((known) => ({ ...known, reports: known.reports + 1 })),
      beat: () => {},
    }, { quietMs: QUIET_MS, onReopen: () => { caughtUp = false; suggested(); void read(); } });
    void read();
    return () => {
      alive = false;
      settleTimers.forEach(clearTimeout);
      stream.close();
    };
  }, [path]);
  return chat;
}

// How long after it opens a conversation still shows what it holds at once; and how long after it came a text can begin to be written.
const OPENING_MS = 300;
const ARRIVED_MS = 1000;

// A decision its call left waiting on you, shown as a card.
const showsProposal = (tool: Message) => !!tool.proposal && !tool.failed && tool.status !== 'failed' && proposalId(tool.result) !== null;

export type OnTurn = (kind: 'diff' | 'restore', at: number, text: string) => void;

// A sub-agent the agent launched here: what it was asked, its last step while it runs; a tap opens its transcript.
function SpawnCard({ path, tool }: { path: string; tool: Message }) {
  const live = useSubagents(path)?.find((agent) => agent.call === tool.spawn);
  const running = live ? !live.finished : false;
  return (
    <button className={`spawn${live?.finished ? ' done' : ''}`} onClick={() => openSubagent({ path, ...(live ? { id: live.id } : { call: String(tool.spawn) }) })}>
      <span className="spawn-row">
        {running ? <Dots /> : live?.finished ? <span className="sub-mark"><Glyph name="check" /></span> : null}
        <b>{t('subagent.label')}</b>
        <span className="sub-kind">{live?.type || tool.spawnType}</span>
        {live ? <span className="sub-age">{ranFor(live)}</span> : null}
      </span>
      <span className="spawn-desc">{live?.description || tool.detail}</span>
      {running && live?.step ? <span className="spawn-step">{live.step}</span> : null}
      <span className="spawn-open">{t('subagent.open')}</span>
    </button>
  );
}

// Under a message of yours: put the files back as they were before it. Its turn's diff is the card of changed files.
const turnButtons = (turn: number | undefined, text: string, onTurn?: OnTurn) =>
  turn && onTurn ? (
    <Button tone="ghost" title={t('turn.restore_title')} onClick={() => onTurn('restore', turn, text)}>
      {t('turn.restore')}
    </Button>
  ) : undefined;

// Resend goes once: a second click before the button is gone finds its message taken.
const pendingButtons = (path: string, message: Message, dismiss: () => void, cancelHeld?: (message: Message) => void, send?: SendText) => (
  <>
    {message.state === 'lost' && !message.held && send ? (
      <Button tone="ghost" onClick={() => {
        if (!ui.get().pending[path]?.some((known) => known.id === message.id)) return;
        dismiss();
        void (message.thread ? send(message.text, message.thread) : resend(path, message.text, (text) => send(text)));
      }}>
        {t('chat.resend')}
      </Button>
    ) : null}
    {message.state === 'lost' && !message.held ? (
      <Button tone="ghost" onClick={dismiss}>
        {t('chat.dismiss')}
      </Button>
    ) : null}
    {(message.state === 'held' || (message.state === 'lost' && message.held)) && cancelHeld ? (
      <Button tone="ghost" onClick={() => cancelHeld(message)}>
        {t('chat.cancel_held')}
      </Button>
    ) : null}
  </>
);

// `onPlan`: a plan's line in the conversation, or « Show the plan » under its tool, opens the Plan tab beside it (TaskContext.tsx).
// `trail`: the agent's trail (AgentTrail.tsx), shown at the foot of the conversation while its work list runs, where the
// task's context is not beside it (a phone, a narrow window); wide, the context alone shows it.
// `lead`: what the host draws in place of the transcript's first message when you sent it (a task's brief, folded:
// packages/code/web/src/TaskBrief.tsx).
// Under an omac report call: the images it handed over, as thumbnails that open the viewer.
function ReportImages({ path, files, at, previews }: { path: string; files: string[]; at?: number; previews: Previews | null }) {
  const found = useMemo(() => reportImages(files, at, [...(previews?.shots ?? []), ...(previews?.attachments ?? []).map((one) => one.file)]), [files, at, previews]);
  return <ImageStrip label={t('chat.files')} images={found.map((file) => ({ url: attachmentUrl(path, file), name: file.replace(/^file-[0-9]+-[0-9]+-/, '') }))} />;
}

// What a product draws under each message of yours (#1745, the companion's chat): UNDER, its line, given the exchange's fold
// button to set in it, or null when it knows nothing of it yet; FOLDED, whether the exchange starts folded. An exchange runs
// from your message to your next one; folded, only your message and its line stay.
export type ExchangeSlot = { under: (message: Message, fold: ReactNode) => ReactNode; folded: (message: Message) => boolean };

// A conversation in threads (#1767, the companion's chat): SPANS, which messages each thread holds (the Core's);
// REPLIES_TO, whether a message of yours answers a thread (a reply the Core has not placed yet, one still being sent:
// #1788, in that thread and never in the main flow); SELECTED, the thread open beside the chat, the only one whose body is
// drawn; THREAD draws one: its first message and its line (ACTIVE, the one the main conversation answers now; AHEAD, what it said that
// the Core has not counted yet, the latest of it), and, SELECTED, its HEADING and BODY (the opening row and replies).
// LAUNCHED is the card of what a tool call launched (an agent) in place of the call; HIDES, an
// entry the thread already shows elsewhere (a return, in its agent's card); SHOWN, an entry as the thread shows it.
export type ThreadView = {
  spans: ThreadSpans[];
  repliesTo?: RepliesTo;
  // The thread of its own session (Message.thread) the root opened, when the threads run apart (#1992): it then shows its own
  // work, whatever the main conversation does.
  apart?: (root: string) => string | undefined;
  selected: string | null;
  // Closes the thread open (a page's own Back, a phone's header).
  close?: () => void;
  // Opens the thread of that root (a page's own list of the threads, ThreadInbox).
  open?: (id: string) => void;
  thread: (props: { root: Message; heading: ReactNode; active: boolean; ahead: { count: number; last: Message | null }; body: ReactNode | null }) => ReactNode;
  // A message of yours not confirmed yet that will open a thread, drawn as that thread's root already (#1795), ACTIONS under it.
  pending?: (message: Message, actions: ReactNode) => ReactNode;
  launched: (tool: Message) => ReactNode;
  // NOTE: a line the product wrote among the messages, null for one drawn as any note.
  note?: (message: Message) => ReactNode;
  hides: (entry: Entry) => boolean;
  shown: (entry: Entry) => Entry;
};

// DECISIONS_ASIDE: the page shows the decisions elsewhere (a project's home page, in its deck): their cards stay out of the thread.
export function Conversation({ threads, path, chat, previews = null, onPlan, lang, working, starting: heldStarting, onSend, onCancelHeld, turns = [], onTurn, jump, trail, lead, decisionsAside = false, exchanges }: { threads?: ThreadView; exchanges?: ExchangeSlot; decisionsAside?: boolean; previews?: Previews | null; onPlan?: () => void; trail?: ReactNode; lead?: (message: Message) => ReactNode; jump?: { id: string; n: number } | null; path: string; chat: ReturnType<typeof useChat>; lang: string; working: boolean; starting: boolean; onSend?: SendText; onCancelHeld?: (message: Message) => void; turns?: number[]; onTurn?: OnTurn }) {
  const starting = heldStarting || chat.starting;
  const box = useRef<HTMLDivElement | null>(null);
  const atEnd = useRef(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const pending = useSelector(ui, (state) => state.pending[path]);
  const hideTools = useSelector(chatHiding, (state) => state.tools);
  const hideOmac = useSelector(chatHiding, (state) => state.omac);
  const threadSpans = threads?.spans;
  const visible = useMemo(() => visibleMessages(chat.messages, { tools: hideTools, omac: hideOmac }, new Set(threadSpans?.map((span) => span.root))), [chat.messages, hideTools, hideOmac, threadSpans]);
  const entries = useMemo(() => entriesOf(visible), [visible]);
  const heads = useMemo(() => exchangeHeads(entries), [entries]);
  // The exchanges you folded or unfolded yourself, by your message's id: the rest as the product says.
  const [foldSet, setFoldSet] = useState<Map<string, boolean>>(new Map());
  const isFolded = (message: Message) => !!exchanges && (foldSet.get(String(message.id)) ?? exchanges.folded(message));
  const foldedHeads = new Set(exchanges ? heads.filter((head, index) => head === index && isFolded(entries[index].message)) : []);
  const foldButton = (message: Message, folded: boolean, more: boolean) => (more ? (
    <button className="j-fold" aria-expanded={!folded} onClick={() => setFoldSet((known) => new Map(known).set(String(message.id), !folded))}>
      <Chevron open={!folded} />
      {folded ? t('launched.unfold') : t('launched.fold')}
    </button>
  ) : null);
  // In threads (THREADS given): every thread folded in the chat, the one selected open beside it.
  const repliesTo = threads?.repliesTo;
  // The brief at the head (LEAD drawn in its place) is a card, never a thread: its span is left out.
  const briefId = lead && entries[0]?.kind === 'you' ? String(entries[0].message.id) : '';
  const blocks = useMemo(() => (threads ? threadBlocks(entries, chat.messages, briefId ? threads.spans.filter((span) => span.root !== briefId) : threads.spans, repliesTo) : null), [threads, repliesTo, entries, chat.messages, briefId]);
  const roots = useMemo(() => (blocks ?? []).flatMap((block) => (block.kind === 'thread' ? [entries[block.head].message] : [])), [blocks, entries]);
  const unfoldAll = () => setFoldSet(new Map(entries.filter((_, index) => heads[index] === index).map((entry) => [String(entry.message.id), false])));
  const pinned = useMemo(() => waitingPlan(chat.messages), [chat.messages]);
  const waitingSaid = useMemo(() => announcements(chat.messages), [chat.messages]);
  const waitingAt = useMemo(() => placed(chat.messages, entries.map((entry) => [entry.message, ...entry.tools].map((each) => each.id)), waitingSaid), [chat.messages, entries, waitingSaid]);
  const lastContract = useMemo(() => [...chat.messages].reverse().find((message) => message.contract)?.id, [chat.messages]);

  const toggle = useCallback((id: string) =>
    setExpanded((known) => {
      const next = new Set(known);
      if (!next.delete(id)) next.add(id);
      return next;
    }), []);
  const planRef = useRef(onPlan);
  planRef.current = onPlan;
  const whole = !!threads;
  const folding: Folding = useMemo(() => ({ expanded, toggle, showPlan: () => planRef.current?.(), whole }), [expanded, toggle, whole]);

  // A step of the agent's trail asked for the message where it began (#1056): scrolled to once per ask, its anchor found by any id of its entry.
  useEffect(() => {
    if (!jump) return;
    const target = box.current?.querySelector(`[data-msg~="${CSS.escape(jump.id)}"]`);
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [jump]);

  // What you sent and the transcript shows is never drawn twice: left out as it is read, before the store follows.
  const waiting = useMemo(() => (pending?.length ? undelivered(pending, chat.messages) : pending), [pending, chat.messages]);
  useEffect(() => {
    if (!pending?.length) return;
    if (waiting !== pending) setPending(path, waiting ?? []);
  }, [waiting, pending, path]);

  // A text just sent shows the agent at work at once, before its hook says so: until it answers,
  // or HOPE_MS at most when the hook never comes (an agent gone, a text not delivered).
  const [sentAt, setSentAt] = useState(0);
  const awaiting = awaitingAnswer(pending);
  useEffect(() => {
    if (awaiting) setSentAt(Date.now());
  }, [awaiting]);
  useEffect(() => {
    if (!sentAt) return;
    const timer = setTimeout(() => setSentAt(0), HOPE_MS);
    return () => clearTimeout(timer);
  }, [sentAt]);
  // Its turn seen at work then ended since: answered, even with nothing shown (a `[rien]` to omac's notice, #1613).
  const live = chat.status?.value ?? '';
  const [turnSeen, setTurnSeen] = useState(false);
  useEffect(() => setTurnSeen(false), [sentAt]);
  useEffect(() => {
    if (sentAt && live === 'working') setTurnSeen(true);
  }, [sentAt, live]);
  const answered = agentAnswered(visible) || (turnSeen && !!live && live !== 'working');
  const hoping = !!sentAt && (awaiting > 0 || !answered);
  // An agent being started works before its transcript shows anything (or anything shown, its
  // commands hidden by the Appearance settings): its "working" card says so meanwhile (#635).
  const busy = working || hoping || starting;
  const todos = useMemo(() => bottomWorkList(chat.messages, busy), [chat.messages, busy]);

  const failedStarted = useSelector(jobs, (state) =>
    Math.max(0, ...state.list.filter((job) => job.kind === 'action' && job.verb === 'feedback' && job.key === path && job.state === 'failed').map((job) => job.started)));
  useEffect(() => {
    if (!pending?.length) return;
    const marked = failedPending(pending, failedStarted);
    if (marked !== pending) setPending(path, marked);
  }, [failedStarted, pending, path]);

  const idleSince = useRef(0);
  useEffect(() => {
    if (!busy) idleSince.current = Date.now();
  }, [busy]);
  useEffect(() => {
    if (busy || !pending?.some((message) => message.state !== 'lost')) return;
    const timer = setInterval(() => {
      const marked = lostPending(pending, Date.now(), idleSince.current);
      if (marked !== pending) setPending(path, marked);
    }, 5000);
    return () => clearInterval(timer);
  }, [busy, pending, path]);

  const streamed = chat.now?.text?.length ?? 0;
  const mainMessages = useMemo(() => threadMessages(chat.messages, ''), [chat.messages]);

  // What you send waits under the conversation; a reply in a thread waits in that thread, out of the main flow (#1788).
  const sent = useMemo(() => (threads ? placePending(waiting ?? [], roots, repliesTo) : { loose: waiting ?? [], byRoot: new Map<string, Message[]>() }), [threads, waiting, roots, repliesTo]);
  // The thread being answered now: the one your latest message went to (still being sent, or read); null, the main flow.
  const activeRoot = useMemo(() => {
    if (!blocks) return null;
    const lastSent = lastGone(waiting);
    if (lastSent) return [...sent.byRoot].find(([, list]) => list.includes(lastSent))?.[0] ?? null;
    const lastYou = entries.map((entry) => entry.kind).lastIndexOf('you');
    const holder = blocks.find((block) => block.kind === 'thread' && (block.head === lastYou || block.replies.includes(lastYou)));
    return holder?.kind === 'thread' ? holder.root : null;
  }, [blocks, waiting, sent, entries]);

  // In threads, your last message not in one yet (just sent, or read before its thread is): it is about to become one, and
  // its answer's live line waits for it there rather than show « Working » a moment under the chat.
  const threadToBe = useMemo(() => {
    if (!blocks || activeRoot) return false;
    const lastSent = lastGone(waiting);
    if (lastSent) return sent.loose.includes(lastSent);
    const lastYou = entries.map((entry) => entry.kind).lastIndexOf('you');
    if (lastYou < 0 || String(entries[lastYou].message.id) === briefId) return false;
    return blocks.some((block) => block.kind === 'loose' && block.entry === lastYou);
  }, [blocks, activeRoot, waiting, sent, entries, briefId]);

  // A thread of its own session shows its own work (#1992): the Core says when it works, from the moment your message goes.
  // The main conversation's work then stays out of it, and what you sent it says nothing of the main conversation.
  const apart = threads?.apart;
  const activeApart = !!activeRoot && !!apart?.(activeRoot);
  const mainRoot = activeApart ? null : activeRoot;
  const lastIn = new Map((blocks ?? []).flatMap((block) => (block.kind === 'thread' ? [[block.root, entries[block.replies.filter((index) => !threads!.hides(entries[index])).pop() ?? block.head]] as const] : [])));
  const workedOn = useRef(new Map<string, Message['id']>());
  for (const [root, last] of lastIn) if (chat.threads?.working.includes(apart?.(root) ?? '')) workedOn.current.set(root, last.message.id);
  // Taken for HOPE_MS at most: drawn again then, if nothing else did.
  const [, hopeOver] = useState(0);
  const lastActive = activeApart ? lastIn.get(activeRoot!)?.message.id : undefined;
  useEffect(() => {
    if (lastActive === undefined) return undefined;
    const timer = setTimeout(() => hopeOver((count) => count + 1), HOPE_MS);
    return () => clearTimeout(timer);
  }, [lastActive]);
  const threadWorks = (root: string): boolean => {
    const thread = apart?.(root);
    return !!thread && (!!chat.threads?.working.includes(thread) || threadAsked(sent.byRoot.get(root) ?? []) || threadTaken(lastIn.get(root), workedOn.current.get(root), Date.now()));
  };
  // Of what you sent and is not read yet: the ones that left while the agent was at work, which its steps stay above.
  const sentAtWork = useRef(new Map<string, boolean>());
  const waitsFor = (list: Message[], works: boolean) => {
    for (const message of list) if (!sentAtWork.current.has(String(message.id))) sentAtWork.current.set(String(message.id), works);
    return [...list].reverse().find((message) => message.state !== 'lost' && !sentAtWork.current.get(String(message.id)));
  };
  const nowOf = (root: string) => {
    const thread = apart?.(root);
    return thread ? chat.threads?.now[thread] ?? null : root === mainRoot ? chat.now : null;
  };
  // What each place waits on, sent while the agent was at rest: its last answer is over, its actions stay under it.
  const heldMain = waitsFor(sent.loose, working && !starting);
  const heldIn = (root: string) => waitsFor(sent.byRoot.get(root) ?? [], nowOf(root) !== null);
  // The threads apart at work, by the last entry of each: its answer still goes on.
  const openEnds = new Set((blocks ?? []).flatMap((block) => (block.kind === 'thread' && block.replies.length && threadWorks(block.root) && !heldIn(block.root) ? [block.replies[block.replies.length - 1]] : [])));
  const openKey = [...openEnds].join(' ');
  // The last entry of each thread apart, where what it streamed lands.
  const lastApart = useMemo(() => new Set((blocks ?? []).flatMap((block) => (block.kind === 'thread' && apart?.(block.root) ? block.replies.slice(-1) : []))), [blocks, apart]);

  // What you send brings the conversation back to its end (Scroller's `sent`); a reply in a thread moves nothing.
  const sentCount = useRef(sent.loose.length);
  const sends = useRef(0);
  if (sent.loose.length > sentCount.current) sends.current += 1;
  sentCount.current = sent.loose.length;

  const sendRef = useRef(onSend);
  sendRef.current = onSend;
  const shellSend = useCallback((text: string) => sendRef.current?.(text) ?? Promise.resolve(false), []);
  // The buttons under a message of yours, the same nodes while its entry and its turn are: the
  // memoized Row keeps its nodes across the chat's deltas.
  const turnRef = useRef(onTurn);
  turnRef.current = onTurn;
  const onTurnStable = useCallback<OnTurn>((kind, at, text) => turnRef.current?.(kind, at, text), []);
  const turnNodes = useRef(new WeakMap<Entry, { turn: number | undefined; node: ReactNode }>());
  const turnActionsOf = (entry: Entry) => {
    if (!onTurn) return undefined;
    const turn = turnOf(turns, entry.message.time);
    const cached = turnNodes.current.get(entry);
    if (cached && cached.turn === turn) return cached.node;
    const node = turnButtons(turn, entry.message.text, onTurnStable);
    turnNodes.current.set(entry, { turn, node });
    return node;
  };
  // The card of the files a turn changed closes that turn: just before your next message, or after the last entry.
  const { ends: turnEnds, open: openTurn } = turnBoundaries(entries.map((entry) => ({ you: entry.kind === 'you', shell: !!entry.message.shell, time: entry.message.time })), turns);
  const filesOf = (at: number | undefined, last: boolean) =>
    at && onTurn ? <TurnFiles key={`files-${at}`} path={path} at={at} last={last} version={chat.messages.length} onDiff={() => onTurnStable('diff', at, '')} /> : null;
  // The agent's message read from the transcript where its streamed text was: drawn still, once and for good (a Row
  // whose animation came back would play it again).
  const lastStreamed = useRef(new Map<string, string>());
  const stillIds = useRef(new Set<string>());
  // What you sent, on screen already as the transcript confirms it.
  const sentTexts = useRef(new Map<string, number>());
  for (const message of waiting ?? []) sentTexts.current.set(message.text.trim(), message.time ?? 0);
  for (const [thread, now] of [['', chat.now] as const, ...Object.entries(chat.threads?.now ?? {})]) if (now?.text) lastStreamed.current.set(thread, now.text);
  const stillOf = (entry: Entry, index: number) => {
    const id = String(entry.message.id ?? '');
    if (!id) return false;
    if (stillIds.current.has(id)) return true;
    // The same words said before (« Oui ») are another message: an older one.
    const left = entry.kind === 'you' ? sentTexts.current.get(entry.message.text.trim()) : undefined;
    if (left !== undefined && (entry.message.time ?? 0) >= left - 5) {
      sentTexts.current.delete(entry.message.text.trim());
      stillIds.current.add(id);
      return true;
    }
    if ((index !== entries.length - 1 && !lastApart.has(index)) || entry.kind !== 'agent' || !cameStreamed(entry.message.text, lastStreamed.current.get(entry.message.thread ?? '') ?? '')) return false;
    stillIds.current.add(id);
    return true;
  };
  // What begins under your eyes enters, or is written out; what a conversation or a thread opens with does not.
  const seen = useRef<{ chat: boolean; thread: string | null }>({ chat: false, thread: null });
  const openThread = threads?.selected ?? null;
  useEffect(() => {
    if (!chat.loaded) return undefined;
    const timer = setTimeout(() => { seen.current.chat = true; }, OPENING_MS);
    return () => clearTimeout(timer);
  }, [chat.loaded]);
  useEffect(() => {
    seen.current.thread = null;
    const timer = setTimeout(() => { seen.current.thread = openThread; }, OPENING_MS);
    return () => clearTimeout(timer);
  }, [openThread]);
  // The texts being written out (streaming.ts): the live one of each thread, then its message, which goes on where it had got to;
  // and one that came in one block while its conversation was open.
  const bubbles = useRef(new Map<string, { since: number | null; writing: Writing; given: boolean }>());
  const writings = useRef(new Map<string, Writing | undefined>());
  const bubbleOf = (thread: string, now: Now | null, messages: Message[], open: boolean) => {
    const target = streamedText(now, messages), since = streamedSince(now);
    if (!target) return null;
    const known = bubbles.current.get(thread);
    const held = known && known.since === since ? known : { since, writing: writingOf(target, open ? 0 : target.length), given: false };
    bubbles.current.set(thread, held);
    return <StreamedBubble key="streamed" now={now} target={target} writing={held.writing} lang={lang} />;
  };
  const writingFor = ({ kind, message }: Entry, open: boolean): Writing | undefined => {
    const id = String(message.id ?? '');
    if (!id || kind !== 'agent' || !message.text || message.shell || message.role === 'handback') return undefined;
    if (writings.current.has(id)) return writings.current.get(id);
    const bubble = bubbles.current.get(message.thread ?? '');
    const streamed = bubble && !bubble.given ? bubble.writing : null;
    const arrived = open && chat.arrived?.id === id && performance.now() - chat.arrived.at < ARRIVED_MS;
    const from = writesFrom(message.text, { streamed: streamed?.target ?? '', shown: streamed ? shownOf(streamed) : '', arrived });
    let writing: Writing | undefined;
    if (streamed && cameStreamed(message.text, streamed.target)) {
      bubble!.given = true;
      writing = { ...writingOf(message.text, from ?? message.text.length), born: streamed.born, whole: false };
      writing.pace = Math.max(writing.pace, streamed.pace);
    } else if (from !== null) writing = writingOf(message.text, from);
    writings.current.set(id, writing);
    return writing;
  };
  const answering = busy && !heldMain && !(activeRoot && heldIn(activeRoot));
  const replies = useMemo(() => replyEnds(entries, answering).map((text, index) => (openEnds.has(index) ? undefined : text)), [entries, answering, openKey]);
  // Listen (#1889): the button under each answer that ended, and the ends a conversation read aloud waits for.
  const listenAction = useCallback((reply: { id: string; text: string; when: string }) => <ListenButton item={{ key: reply.id, chat: path, text: reply.text, when: reply.when }} />, [path]);
  useEffect(() => {
    repliesShown(path, replies.flatMap((text, index) => (text === undefined ? [] : [{ key: String(entries[index].message.id), chat: path, text, when: clock(entries[index].message.time, lang) }])));
  }, [path, replies, entries, lang]);
  const latestDemos = useMemo(() => latestVersions(entries.flatMap((entry) => entry.tools.filter((tool) => tool.artifactKind === 'demo').map((tool) => writtenOf(tool.result)))), [entries]);
  const layout = chatLayout({ entries: entries.length, messages: chat.messages.length, pending: waiting?.length ?? 0, loaded: chat.loaded, error: chat.error, busy });
  const showNow = (activeApart ? working || starting : layout.now) || !!chat.now?.settling;
  const pendingActions = (message: Message) => pendingButtons(path, message, () => setPending(path, (ui.get().pending[path] ?? []).filter((known) => known.id !== message.id)), onCancelHeld, onSend);
  const pendingRow = (message: Message, text = message.text) => (
    <Row key={message.id} entry={{ kind: 'you', message: { ...message, text }, tools: [] }} lang={lang} pending folding={folding} stateActions={pendingActions(message)} />
  );
  // In threads, a message that will open one is drawn as its root already: nothing moves once the Core confirms it.
  const loosePending = (message: Message) => (threads?.pending ? <Fragment key={message.id}>{threads.pending(message, pendingActions(message))}</Fragment> : pendingRow(message));
  const notice = { loading: t('chat.loading'), empty: starting ? t('chat.agent_starting') : t('chat.no_transcript'), error: t('chat.transcript_error', { error: chat.error }) };

  // The agent's steps (steps.ts): a call whose card stays under them closes their group.
  const leaves = (tool: Message, inThread: boolean) => !!(tool.spawn || tool.reportFiles || tool.artifact || tool.line || tool.contract)
    || (inThread ? threads!.launched(tool) !== null : !decisionsAside && showsProposal(tool));
  const thinking = useRef(new Map<string, ReturnType<typeof heldThinking>>());
  const workOf = (thread: string, now: Now | null, messages: Message[], asked: number | null = null): LiveWork => {
    const held = heldThinking(thinking.current.get(thread) ?? null, now, messages);
    thinking.current.set(thread, held);
    return { now, messages, streaming: !!streamedText(now, messages), thoughtFrom: held?.since ?? null, hidden: hideTools, asked };
  };
  const stepKeys = useRef(new Map<string, StepKeys>());
  const keysOf = (place: string, found: ReturnType<typeof stepGroups>) => {
    const keys = stepKeys.current.get(place) ?? new StepKeys();
    stepKeys.current.set(place, keys);
    return keys.read([...[...found.byEntry.values()].flat(), ...(found.tail ? [found.tail] : [])]);
  };
  const cardsOf = (tools: Message[], inThread: boolean) => {
    const launched = inThread ? tools.map((tool) => [tool, threads!.launched(tool)] as const).filter(([, card]) => card !== null) : [];
    return (
      <>
        {inThread ? null : tools.filter((tool) => tool.spawn).map((tool) => <SpawnCard key={`spawn-${tool.id}`} path={path} tool={tool} />)}
        {!inThread && tools.some((tool) => tool.contract && tool.id === lastContract) ? EXTENSION.contract?.(path) ?? null : null}
        {tools.filter((tool) => tool.reportFiles).map((tool) => <ReportImages key={`images-${tool.id}`} path={path} files={tool.reportFiles!} at={tool.time} previews={previews} />)}
        {tools.filter((tool) => tool.artifact).map((tool) => <ArtifactCard key={`artifact-${tool.id}`} tool={tool} replacedBy={replacedDemo(latestDemos, tool)} />)}
        {tools.filter((tool) => tool.line).map((tool) => <Fragment key={`line-${tool.id}`}>{EXTENSION.line?.(tool) ?? null}</Fragment>)}
        {inThread || decisionsAside ? null : tools.filter(showsProposal).map((tool) => <ProposalCard key={`proposal-${tool.id}`} id={proposalId(tool.result)!} onDetails={() => openInTodo(proposalId(tool.result)!)} />)}
        {/* What its calls launched, together: the cards a line each, the pointers side by side (Threads.css). */}
        {launched.length ? <div className="th th-launched">{launched.map(([tool, card]) => <Fragment key={`launched-${tool.id}`}>{card}</Fragment>)}</div> : null}
      </>
    );
  };
  // Each group then the cards its calls left, in the same list as the rows: one under way keeps its nodes wherever it stands.
  const stepNodes = (groups: StepGroup[] | undefined, keyOf: (group: StepGroup) => string, enters: boolean, inThread: boolean): ReactNode[] =>
    (groups ?? []).flatMap((group) => [<AgentSteps key={keyOf(group)} group={group} enters={enters} />, group.tools.length ? <Fragment key={`cards-${group.key}`}>{cardsOf(group.tools, inThread)}</Fragment> : null]);

  // One entry of the conversation, loose.
  const entryNode = (entry: Entry, index: number, steps: ReactNode[]): ReactNode[] => {
    const writing = writingFor(entry, seen.current.chat);
    return [
    <Fragment key={entry.message.id ?? index}>
      <span className="msg-anchor" aria-hidden="true" data-msg={[entry.message, ...entry.tools].map((each) => each.id).filter(Boolean).join(' ')} />
      {filesOf(turnEnds[index], false)}
      {entry.kind === 'plan' ? (
        <Plan entry={entry} open={false} waiting={String(entry.message.id) === pinned} folding={folding} />
      ) : index === 0 && entry.kind === 'you' && lead ? (
        lead(entry.message)
      ) : (
        <Row entry={entry} lang={lang} folding={folding} latest={index === entries.length - 1} still={stillOf(entry, index) || !!writing} writing={writing} reply={replies[index]} turnActions={entry.kind === 'you' ? turnActionsOf(entry) : undefined} />
      )}
    </Fragment>,
    ...steps,
    <Fragment key={`after-${entry.message.id ?? index}`}>
      {decisionsAside ? null : waitingAt.get(index)?.map((said) => <DecisionPoints key={`decisions-${said.id}`} root={path} said={said} all={waitingSaid} />)}
      {!threads && exchanges && heads[index] === index ? exchanges.under(entry.message, foldButton(entry.message, foldedHeads.has(index), heads[index + 1] === index)) : null}
    </Fragment>,
    ];
  };

  // An entry in a thread, its words then its steps.
  const replyNode = (index: number, steps: ReactNode[], open: boolean): ReactNode[] => {
    const writing = writingFor(entries[index], open);
    return [
    <Fragment key={entries[index].message.id ?? index}>
      <span className="msg-anchor" aria-hidden="true" data-msg={[entries[index].message, ...entries[index].tools].map((each) => each.id).filter(Boolean).join(' ')} />
      {entries[index].kind === 'plan'
        ? <Plan entry={entries[index]} open={false} waiting={String(entries[index].message.id) === pinned} folding={folding} />
        : (entries[index].kind === 'note' && threads!.note?.(entries[index].message)) || <Row entry={threads!.shown(entries[index])} lang={lang} folding={folding} latest={index === entries.length - 1} still={stillOf(entries[index], index) || !!writing} writing={writing} reply={replies[index]} />}
    </Fragment>,
    ...steps,
    ];
  };

  // A thread open: its replies and steps, what it streams, what you sent there.
  const threadBody = (block: { root: string; head: number; replies: number[] }, mine: Message[], now: Now | null, works: boolean, said: Message[]): ReactNode[] => {
    const shown = block.replies.filter((index) => !threads!.hides(entries[index]));
    const held = heldIn(block.root);
    const found = stepGroups([block.head, ...shown].map((index) => entries[index]), works ? workOf(block.root, now, said, held?.time) : null, (tool) => leaves(tool, true), held ? String(held.id) : '');
    const keyOf = keysOf(block.root, found);
    const enters = seen.current.thread === block.root;
    const tail = found.tail ? stepNodes([found.tail], keyOf, enters, true) : [];
    return [
      ...shown.flatMap((index, at) => replyNode(index, stepNodes(found.byEntry.get(at + 1), keyOf, enters, true), enters)),
      works || now?.settling ? bubbleOf(apart?.(block.root) ?? '', now, said, enters) : null,
      ...(held ? [] : tail),
      ...mine.map((message) => pendingRow(message, threads!.shown({ kind: 'you', message, tools: [] }).message.text)),
      ...(held ? tail : []),
    ];
  };

  // The conversation itself, but its threads' own work: rows, steps, what it streams and what you sent in one list by key.
  const mainFlow = (): ReactNode[] => {
    const loose = blocks ? blocks.flatMap((block) => (block.kind === 'loose' ? [block.entry] : [])) : entries.map((_, index) => index);
    const live = showNow && !mainRoot && !threadToBe;
    const held = heldMain;
    const last = loose[loose.length - 1];
    const hides = (index: number) => !threads && heads[index] !== index && foldedHeads.has(heads[index]);
    const apartFromLast = live && last !== undefined && (blocks ? blocks[blocks.length - 1].kind === 'thread' : hides(last));
    const found = stepGroups(loose.map((index) => entries[index]), live ? workOf('', chat.now, mainMessages, held?.time) : null, (tool) => leaves(tool, false), held ? String(held.id) : apartFromLast ? 'end' : '');
    const keyOf = keysOf('', found);
    const enters = seen.current.chat;
    const rowOf = (index: number) => entryNode(entries[index], index, stepNodes(found.byEntry.get(loose.indexOf(index)), keyOf, enters, false));
    const tail = found.tail ? stepNodes([found.tail], keyOf, enters, false) : [];
    const rows: ReactNode[] = blocks && threads
      ? blocks.flatMap((block) => (block.kind === 'loose' ? rowOf(block.entry) : [threadNode(block)]))
      : entries.flatMap((_, index) => (hides(index) ? [] : rowOf(index)));
    return [
      ...rows,
      live ? bubbleOf('', chat.now, mainMessages, enters) : null,
      ...(held ? [] : tail),
      filesOf(openTurn, true),
      ...sent.loose.map(loosePending),
      todos.length && trail ? <div key="trail" className="chat-trail">{trail}</div> : null,
      ...(held ? tail : []),
    ];
  };

  const threadNode = (block: { root: string; head: number; replies: number[]; ahead: number[] }) => {
    const root = entries[block.head].message;
    const session = apart?.(block.root);
    const active = block.root === mainRoot;
    const mine = sent.byRoot.get(block.root) ?? [];
    const selected = threads!.selected === block.root;
    const now = nowOf(block.root);
    const works = session ? threadWorks(block.root) : active && showNow;
    return (
      <Fragment key={`thread-${block.root}`}>
        <span className="msg-anchor" aria-hidden="true" data-msg={String(root.id)} />
        {threads!.thread({
          root, active,
          heading: selected ? <Row entry={entries[block.head]} lang={lang} folding={folding} /> : null,
          ahead: repliesAhead(entries, block.ahead, mine),
          body: selected ? threadBody(block, mine, now, works, threadMessages(chat.messages, session ?? '')) : null,
        })}
      </Fragment>
    );
  };

  return (
    <ShellSend.Provider value={onSend ? shellSend : undefined}>
    <ToolsAside.Provider value>
    <ReplyActions.Provider value={listenAction}>
    <Scroller id="conversation" boxRef={box} atEnd={atEnd} sent={sends.current} ready={chat.loaded} version={`${chat.messages.length}:${chat.messages[chat.messages.length - 1]?.id ?? ''}:${sent.loose.length}:${mainRoot ? 0 : streamed}:${busy}`}>
      {layout.placeholder ? (
        layout.placeholder === 'loading' ? <ChatSkeleton label={notice.loading} /> : <div className="placeholder">{notice[layout.placeholder]}</div>
      ) : null}
      {layout.placeholder && !showNow ? null : (
        <div className={`journal${threads ? ' th-journal' : ''}`}>
          {foldedHeads.size && !threads ? (
            <div className="j-unfold">
              <button className="j-fold" onClick={unfoldAll}><Chevron open={false} />{tn('launched.unfold_all', foldedHeads.size)}</button>
            </div>
          ) : null}
          {mainFlow()}
        </div>
      )}
    </Scroller>
    </ReplyActions.Provider>
    </ToolsAside.Provider>
    </ShellSend.Provider>
  );
}
