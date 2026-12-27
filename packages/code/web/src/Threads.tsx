// omac — the companion's chat in threads (#1767, #1788, docs/mockups/cockpit-redesign.html, its th-* and thp-* classes):
// each message of yours opens a thread, always folded in the chat: one line under it (who took part, its state, its last
// line, how many replies). A click opens it in a panel beside the chat: its replies, each agent its turn launched in a live
// card (its steps, the command it runs, how long, « Write to it », « Stop ») and its return in that card once back, and
// its own field; a reply sent there stays there and the chat does not move. What the threads hold and where they stand is
// the Core's (GET /api/launched, packages/code/core/launched.ts); the conversation lays the entries out (Chat.tsx's
// ThreadView); this draws a thread and its panel, reads the agents' live state and sends a reply.
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { act, api, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { derivedTitle, useActivity } from '@omac/cockpit/web/AgentTrail.tsx';
import { byPlace } from '@omac/code/threadOrder.ts';
import { threadAt } from './threadTree.ts';
import { answersThread, latestThread, quotesThread, replyText, unquoted } from '@omac/code/threadReplies.ts';
import { ShellSend, clock, type SendText, type ThreadView } from '@omac/cockpit/web/Chat.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { ChatDock, Markdown, dateText, pendingLabel, spanText, type Message } from '@omac/cockpit/web/conversation/index.ts';
import { glider, leavesEnd, threadPosition, watchGesture } from '@omac/cockpit/web/conversation/stick.ts';
import { DOCK_MOVED, roomOver } from '@omac/cockpit/web/conversation/dock.ts';
import { threadOpening } from '@omac/cockpit/web/lostPending.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { language, t, tGiven, tn } from '@omac/cockpit/web/i18n.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { openSubagent, useSubagents } from '@omac/cockpit/web/subagents.ts';
import { openInTodo } from '@omac/cockpit/web/Todo.tsx';
import { commandNow, progress, type Step, type Trail } from '@omac/cockpit/web/trail.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { select, setPending, ui } from '@omac/cockpit/web/ui.ts';
import { launchedStateWord, openLaunched, type Agent, type Exchange, type Exchanges, type Launched, type ThreadShown } from './Launched.tsx';
import { openRecap } from './openRecap.ts';
import { Composer } from './Detail.tsx';
import { ThreadSky } from './ThreadSky.tsx';
import { readThreadsAgain } from './threadReads.ts';
import { PilotLine, pilotOfNote } from './PilotLine.tsx';
import { ThreadAside } from './ThreadTasks.tsx';
import { RequestCard, RequestFrom, RequestRoot } from './ThreadRequest.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';

const svg = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
const Check = () => <svg className="ico" {...svg}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
const Cross = () => <svg className="ico" {...svg}><path d="M6 6l12 12M18 6 6 18" /></svg>;
const Bot = () => <svg className="ico" {...svg}><rect x="4" y="7" width="16" height="12" rx="3" /><path d="M12 3v4M9 13h.01M15 13h.01" /></svg>;
const Down = () => <svg className="ico" {...svg}><path d="m7 10 5 5 5-5" /></svg>;
const Out = () => <svg className="ico" {...svg}><path d="M7 17 17 7M9 7h8v8" /></svg>;
const Shell = () => <svg className="ico" {...svg}><rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="m7 10 3 2.5L7 15M12.5 15H17" /></svg>;

// What a reply in a thread quotes of its root: a request handed by another companion, its line rather than omac's mark.
const quotedOf = (root: Message, exchange: Exchange | undefined) => exchange?.asked?.line ?? root.text;

// French elides « de » before a vowel: « le compagnon d'Acme Docs ».
const ELIDES = /^[aeiouyhàâéèêëîïôûü]/i;
export const companionName = (project: string) => (ELIDES.test(project) ? t('thread.companion_elided', { project }) : t('thread.companion', { project }));
export const composerText = (project: string) => (ELIDES.test(project) ? t('thread.composer_elided', { project }) : t('thread.composer', { project }));

const RETURN_CHARS = 600;
// How often a working agent's card asks its trail again, for the command it runs now.
const COMMAND_POLL_MS = 5000;

// Seconds since EPOCH (seconds), ticking each second while SHOWN.
function useTicking(epoch: number | null, shown: boolean): number | null {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!shown || epoch === null) return undefined;
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(timer);
  }, [epoch, shown]);
  return epoch === null ? null : Math.max(0, Math.round(now - epoch));
}

const lasted = (seconds: number) => (seconds < 60 ? t('thread.seconds', { s: seconds }) : seconds < 3600 ? t('thread.minutes', { m: Math.floor(seconds / 60), s: String(seconds % 60).padStart(2, '0') }) : t('thread.hours', { h: Math.floor(seconds / 3600), m: String(Math.floor((seconds % 3600) / 60)).padStart(2, '0') }));
const roughly = (seconds: number) => (seconds < 60 ? t('thread.seconds', { s: seconds }) : seconds < 3600 ? t('thread.minutes_only', { m: Math.round(seconds / 60) }) : t('thread.hours', { h: Math.floor(seconds / 3600), m: String(Math.round((seconds % 3600) / 60)).padStart(2, '0') }));

// An agent's face: its project's tile (a task, another companion), else the robot of an agent of its own.
function AgentFace({ agent }: { agent: Agent }) {
  return agent.project && (agent.kind === 'companion' || agent.kind === 'task') ? <ProjectIcon name={agent.project} size={18} labelled /> : <span className="th-agent"><Bot /></span>;
}

// What the agent's head says of it: at work for how long (ticking), waiting on you, finished in how long, failed.
function AgentState({ agent, since }: { agent: Agent; since: number | null }) {
  const running = useTicking(since, agent.state === 'working');
  if (agent.state === 'working') return <span className="th-state accent"><i />{running === null ? t('thread.agent.working') : t('thread.agent.working_for', { time: lasted(running) })}</span>;
  if (agent.state === 'waiting') return <span className="th-state warn"><i />{t('thread.agent.waiting')}</span>;
  if (agent.state === 'failed') return <span className="th-state bad"><Cross />{t('thread.agent.failed')}</span>;
  const end = agent.back?.at ?? agent.ended;
  return <span className="th-state good"><Check />{since !== null && end ? t('thread.agent.done_in', { time: roughly(Math.max(0, end - since)) }) : t('thread.agent.done')}</span>;
}

// The steps of a task's or another companion's work list, as its trail has them (GET /api/activity): done, at work
// (pulsing, with the command it runs and for how long), to come; each with its counter when it has one (« 36 / 40 »).
function stepCounter(step: Step): string {
  if (step.count) return step.count;
  if (!step.derived || step.derived.count < 2) return '';
  return derivedTitle(step.derived).includes(String(step.derived.count)) ? '' : String(step.derived.count);
}

function Command({ text, seconds }: { text: string; seconds: number | null }) {
  return <span className="th-now" title={text}><Shell /><code>{text}</code>{seconds !== null ? <span className="th-sec">{spanText(seconds)}</span> : null}</span>;
}

// The time now (seconds), ticking each second while LIVE.
export function useClock(live: boolean, from: number): number {
  const [now, setNow] = useState(from);
  useEffect(() => {
    if (!live) return undefined;
    setNow(Date.now() / 1000);
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(timer);
  }, [live]);
  return live ? Math.max(now, from) : from;
}

function Steps({ trail, now }: { trail: Trail | null; now: number }) {
  const clock = useClock(!!trail?.command && trail.command.ended === null, now);
  const shown = trail?.steps ?? [];
  const command = trail ? commandNow(trail, clock) : null;
  const current = shown.find((step) => step.status === 'now') ?? shown.find((step) => step.status === 'wait');
  if (!shown.length) return command ? <Command {...command} /> : null;
  return (
    <ol className="th-steps">
      {shown.map((step) => {
        const counter = stepCounter(step);
        return (
          <li key={step.id} className={step.status === 'done' ? 'ok' : step.status === 'now' || step.status === 'wait' ? 'now' : ''}>
            {step.derived ? derivedTitle(step.derived) : step.short || step.text}
            {counter ? <small>{counter}</small> : null}
            {command && (step === current || (!current && step === shown[shown.length - 1])) ? <Command {...command} /> : null}
          </li>
        );
      })}
    </ol>
  );
}

// What the agent handed back: « Back · 09:31 », its words (long ones folded), in the card that launched it.
function Return({ agent }: { agent: Agent }) {
  const [all, setAll] = useState(false);
  if (!agent.back?.text) return null;
  const text = agent.back.text;
  const long = text.length > RETURN_CHARS;
  const when = clock(agent.back.at ?? undefined, language());
  const failed = agent.state === 'failed';
  return (
    <div className={`th-ret${failed ? ' bad' : ''}`}>
      <span className="th-lbl">{failed ? t('thread.agent.failure') : when ? t('thread.agent.back_at', { time: when }) : t('thread.agent.back')}</span>
      <Markdown text={long && !all ? `${text.slice(0, RETURN_CHARS).trimEnd()}…` : text} />
      {long ? <button className="th-more" onClick={() => setAll(!all)}>{all ? t('chat.show_less') : t('chat.show_all')}</button> : null}
    </div>
  );
}

// An agent the thread launched, alive: its name and trade, its state and how long, its progress and steps (a task, another
// companion), the command it runs (a sub-agent), « Write to it » and « Stop » while it works, then its return.
export function AgentCard({ agent, chatPath, tasks, now = Date.now() / 1000 }: { agent: Agent; chatPath: string; tasks: Task[]; now?: number }) {
  const sub = useSubagents(chatPath)?.find((one) => one.call === agent.call);
  const row = agent.path ? tasks.find((one) => one.path === agent.path) : undefined;
  const alive = agent.state === 'working' || agent.state === 'waiting';
  const followed = !!row && (agent.kind === 'task' || alive);
  const activity = useActivity(agent.path ?? '', followed, [row?.head, row?.agent_status, row?.stage, row?.asks].join('|'), agent.state === 'working' ? COMMAND_POLL_MS : 0);
  const done = activity ? progress(activity.trail) : null;
  const since = sub?.started ?? agent.at;
  const target = row ? row.agent || row.pane : '';
  const stepAge = useTicking(sub && !sub.finished ? sub.updated : null, !!sub && !sub.finished);
  const open = () => {
    if (agent.call) return openSubagent({ path: chatPath, call: agent.call });
    if (agent.path) return select(agent.path);
    if (agent.open.recap) openRecap(agent.open.root!, agent.open.issue!);
  };
  const canOpen = !!agent.call || !!agent.path || !!agent.open.recap;
  const name = agent.kind === 'companion' ? companionName(agent.name) : agent.name || t('subagent.label');
  return (
    <div className="th-it">
      <AgentFace agent={agent} />
      <div className="th-c">
        <div className={`th-card${agent.state === 'done' ? ' done' : ''}`}>
          <div className="th-ch">
            <b title={name}>{name}</b>
            {agent.metier ? <span className="th-chip">{agent.metier}</span> : null}
            <AgentState agent={agent} since={since} />
            {canOpen ? <button className="th-x" title={t('thread.agent.open')} aria-label={t('thread.agent.open')} onClick={open}><Out /></button> : null}
          </div>
          {alive && done && done.total > 1 ? <div className="th-bar"><em style={{ width: `${Math.round((done.done / done.total) * 100)}%` } as CSSProperties} /></div> : null}
          <Steps trail={followed ? activity?.trail ?? null : null} now={now} />
          {agent.state === 'working' && sub?.step ? <Command text={sub.step} seconds={stepAge} /> : null}
          {alive && row ? (
            <div className="th-cf">
              <button onClick={open}><svg className="ico" {...svg}><path d="m9 6 6 6-6 6" /></svg>{t('thread.agent.write')}</button>
              {agent.state === 'working' && target ? (
                <button onClick={() => void act('keys', [target, 'esc'], t('task.esc_sent'))}><svg className="ico" {...svg}><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg>{t('thread.agent.stop')}</button>
              ) : null}
            </div>
          ) : null}
          <Return agent={agent} />
        </div>
      </div>
    </div>
  );
}

// A thing launched that is no agent (a card of To do, a watch, a hotfix): a pointer under the reply that launched it.
function Pointer({ item, onOpen }: { item: Launched; onOpen: () => void }) {
  if (item.kind === 'card' && item.state === 'pending') {
    return <button className="th-pointer" onClick={onOpen}><span className="dot warn" />{t('thread.in_decisions')}</button>;
  }
  const label = tGiven(item.say?.key, item.label, item.say?.params) || item.label;
  const state = launchedStateWord(item.kind, item.state);
  // Done or under way: drawn as the agents' cards are, its title on top, its state under it in its colour.
  return (
    <button className="th-card th-pt-card" onClick={onOpen}>
      <span className="th-pt-t">{label}</span>
      <span className={`th-pt-st ${item.tone}`}>{item.tone === 'good' ? <Check /> : <span className={`dot ${item.tone}`} />}{state}</span>
    </button>
  );
}

// Where a thread stands, as its dots and words, in order: what the Core says of it (SHOWS, threadShows of
// packages/code/core/threadView.ts: at work and waiting on you are both said, #1992). A thread of the main conversation has
// its state alone; the one it answers now (BUSY) is at work. Closing is after its turn while it works, resting now (its notebook
// section, then its session stopped); closed once you closed it, rested while you still can.
export type Standing = { shown: ThreadShown; tone: 'warn' | 'bad' | 'accent' | 'good' | 'rest'; word: string; live: boolean };
export function standings(exchange: Exchange | undefined, busy: boolean): Standing[] {
  const answering = busy && exchange?.state !== 'failed' && exchange?.state !== 'waits';
  const shows: ThreadShown[] = exchange?.shows ?? [answering ? 'live' : exchange?.state ?? 'empty'];
  const agents = exchange?.agents.filter((agent) => agent.state === 'working').length ?? 0;
  const back = clock(exchange?.back ?? undefined, language());
  return shows.map((shown): Standing => {
    switch (shown) {
      case 'closing': return { shown, tone: 'accent', word: t('thread.closing_after_turn'), live: true };
      case 'resting': return { shown, tone: 'rest', word: t('thread.closing'), live: false };
      case 'failed': return { shown, tone: 'bad', word: t('thread.failed'), live: false };
      case 'waits': return { shown, tone: 'warn', word: t('thread.waits'), live: false };
      case 'live': return { shown, tone: 'accent', word: agents ? tn('thread.live_agents', agents) : t('thread.live'), live: true };
      case 'opening': return { shown, tone: 'accent', word: t('thread.opening'), live: true };
      case 'closed': return { shown, tone: 'rest', word: t('thread.closed'), live: false };
      case 'rested': return { shown, tone: 'rest', word: t('thread.rested'), live: false };
      default: return { shown, tone: 'good', word: back ? t('thread.back_at', { time: back }) : t('thread.back'), live: false };
    }
  });
}

// « Close the thread » (#1977): its session stopped and its memory freed, the conversation kept, the thread out of the list
// (#1986). Drawn only where the Core says it can be (closable); no question asked, « Undo » a few seconds after, a message in the thread opens it again.
// ID: the message that opened it, which names one of the main conversation. ITEM: a line of the thread's menu (ThreadBar.tsx).
export function CloseThread({ path, id, exchange, className, item = false }: { path: string; id: string; exchange: Exchange | undefined; className: string; item?: boolean }) {
  const [sending, setSending] = useState(false);
  if (!exchange?.closable) return null;
  const thread = exchange.thread ?? id;
  const ask = (route: string) => api<{ ok: boolean; output?: string }>(route, { path, thread }).catch((error: unknown) => ({ ok: false, output: noAnswer(error) }));
  const reopen = async () => {
    const answer = await ask('/api/thread/reopen');
    if (!answer.ok) toast(answer.output || t('thread.reopen_failed'), true);
    readThreadsAgain();
  };
  const close = async () => {
    setSending(true);
    const answer = await ask('/api/thread/close');
    setSending(false);
    if (answer.ok) toast(t('thread.closed_toast'), false, { label: t('thread.close_undo'), run: () => void reopen() });
    else toast(answer.output || t('thread.close_failed'), true);
    readThreadsAgain();
  };
  return (
    <Button tone="ghost" type="button" role={item ? 'menuitem' : undefined} className={className} title={t('thread.end_hint')} disabled={sending} onClick={() => void close()}>
      {item ? <><Glyph name="archive" />{t('thread.end_thread')}</> : t('thread.end')}
    </Button>
  );
}

// Where a thread stands, in its folded line; one answered with nothing it launched says nothing.
function ThreadState({ exchange, busy }: { exchange: Exchange; busy: boolean }) {
  return standings(exchange, busy).filter(({ shown }) => shown !== 'answered' && shown !== 'empty').map(({ shown, tone, word }) => (
    <span key={shown} className={`th-state ${tone}`} title={shown === 'closed' || shown === 'rested' ? t('thread.closed_hint') : undefined}>
      {tone === 'bad' ? <Cross /> : tone === 'good' ? <Check /> : <i />}{word}
    </span>
  ));
}

// Who took part in the thread: the companion, then each agent it launched (another project's by its tile).
function Who({ project, agents }: { project: string; agents: Agent[] }) {
  const faces: ReactNode[] = [<ProjectIcon key="companion" name={project} labelled />];
  const seen = new Set([`p:${project}`]);
  for (const agent of agents) {
    const key = agent.project && (agent.kind === 'companion' || agent.kind === 'task') ? `p:${agent.project}` : 'agent';
    if (seen.has(key) || faces.length >= 4) continue;
    seen.add(key);
    faces.push(key === 'agent' ? <span key={key} className="th-agent"><Bot /></span> : <ProjectIcon key={key} name={agent.project!} labelled />);
  }
  return <span className="th-who">{faces}</span>;
}

export const replyCount = (exchange: Exchange) => exchange.replies + exchange.agents.length;

// How many replies a thread has (the Core's count, what it said since that the Core has not read yet) and its last line.
export function threadSummary(exchange: Exchange | undefined, ahead: { count: number; last: Message | null }): { count: number; line: string } {
  const count = (exchange ? replyCount(exchange) : 0) + ahead.count;
  const said = ahead.last ? unquoted(ahead.last.text).split('\n').map((one) => one.trim()).find(Boolean) ?? '' : '';
  // Shown as plain words: its Markdown marks dropped.
  return { count, line: (said || exchange?.line || '').replace(/\*\*|`/g, '') };
}


const NO_MESSAGES: Message[] = [];

// How long after it opens a thread is still put at its place at once; what comes later makes it glide (glider).
const OPENING_MS = 300;

// Where you read each thread on a wide screen, by its chat and root: a thread shown again (another page, another project
// between) is where you left it; none kept, it is at its end.
const readAt = new Map<string, number>();

// The thread open (#1788, Vespin's Thread panel): the centre of its project's page (#2010), full screen on a phone: your
// message in its bubble, its body (the companion's acts, the agents' live cards, their returns), the line that follows its
// agents, and its own field. Its state and its actions are in the page's bar (#2033, ThreadBar.tsx), and its tasks may
// show in place of its conversation, which stays laid out under them (ThreadAside). It keeps to its end while you are
// there, gliding to it as the chat does (stick.ts).
function ThreadPanel({ path, root, exchange, busy, body, task, lead, stays, onSend, onClose }: {
  path: string; root: Message; exchange: Exchange | undefined; busy: boolean; body: ReactNode; task?: Task; lead?: ReactNode; stays?: boolean;
  onSend?: SendText; onClose: () => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const reading = useRef<{ node: Element | null; top: number; row: number | null } | null>(null);
  const place = `${path}#${root.id}`;
  const remember = (box: HTMLDivElement) => {
    const end = box.scrollHeight - box.clientHeight;
    const top = box.scrollTop;
    // A scroll event from the browser clamping the old position is not a request to follow.
    if (reading.current && end < reading.current.top && top >= end - 1) return;
    if (end - top < 2) {
      reading.current = null;
      readAt.delete(place);
      return;
    }
    if (stays) readAt.set(place, top);
    const edge = box.getBoundingClientRect().top;
    const rows = inner.current?.querySelector('.thp-b')?.children;
    let node: Element | null = null;
    if (rows) for (const child of rows) {
      const rect = child.getBoundingClientRect();
      if (rect.height && rect.bottom > edge) {
        node = child;
        break;
      }
    }
    reading.current = { node, top, row: node ? node.getBoundingClientRect().top - edge + top : null };
  };
  // A phone's swipe to the right slides it away (swipeBack.ts), the chat still under it.
  useEffect(() => {
    const element = panel.current;
    if (!element) return undefined;
    element.addEventListener('swipe-back', onClose);
    return () => element.removeEventListener('swipe-back', onClose);
  }, [onClose]);
  const glide = useRef<ReturnType<typeof glider> | null>(null);
  const gesture = useRef<ReturnType<typeof watchGesture> | null>(null);
  const opened = useRef(false);
  const lastTop = useRef(0);
  const toEnd = () => (opened.current ? glide.current?.go() : glide.current?.jump());
  const aside = useContext(ThreadAside);
  const send = onSend ? (text: string, thread?: string) => {
    aside.leave();
    reading.current = null;
    readAt.delete(place);
    toEnd();
    return onSend(text, thread);
  } : undefined;
  // What is written here goes to this thread: its field, and what the conversation sends itself (a demo's choice, a command's output).
  const reply = send ? (text: string) => send(replyText(quotedOf(root, exchange), text), exchange?.thread) : undefined;
  // Only your scrolls say where you read: the browser clamping the box as the body empties for a moment, or the frame
  // resized, scroll it too, a frame later, and read as a place up the thread it then jumped to (#1831).
  useLayoutEffect(() => {
    const box = scroll.current;
    if (!box) return undefined;
    const watched = watchGesture(box);
    const following = glider(box, { held: watched.pressed, moved: (top) => { lastTop.current = top; }, room: () => roomOver(box), rows: () => inner.current?.querySelector('.thp-b') });
    const docked = () => void following.resized(!reading.current);
    box.addEventListener(DOCK_MOVED, docked);
    gesture.current = watched;
    glide.current = following;
    return () => {
      box.removeEventListener(DOCK_MOVED, docked);
      watched.stop();
      following.stop();
    };
  }, []);
  const scrolled = (box: HTMLDivElement, at: number) => {
    const moved = box.scrollTop - lastTop.current;
    lastTop.current = box.scrollTop;
    if (!gesture.current?.scrolled(at)) return;
    const gliding = !!glide.current?.active();
    if (gliding && !leavesEnd({ gliding, moved, distance: box.scrollHeight - box.scrollTop - box.clientHeight })) return;
    glide.current?.stop();
    remember(box);
  };
  // A thread opens whole and in place (#2023): the entrance of the rows it opens with is over before the first frame; only
  // a row that comes later enters.
  useLayoutEffect(() => {
    for (const animation of inner.current?.getAnimations({ subtree: true }) ?? []) {
      if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
    }
  }, [root.id]);
  useLayoutEffect(() => {
    reading.current = null;
    opened.current = false;
    glide.current?.jump();
    const kept = stays ? readAt.get(place) : undefined;
    if (kept !== undefined && scroll.current) {
      reading.current = { node: null, top: kept, row: null };
      scroll.current.scrollTop = kept;
    }
    const timer = setTimeout(() => { opened.current = true; }, OPENING_MS);
    return () => clearTimeout(timer);
  }, [root.id]);
  useEffect(() => {
    const element = inner.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(() => {
      const box = scroll.current;
      if (!box || !box.clientHeight) return;
      const saved = reading.current;
      const resized = glide.current?.resized(!saved);
      if (!saved) return void (resized || toEnd());
      const row = saved.node?.isConnected
        ? saved.node.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
        : null;
      const next = threadPosition(saved, row, box.scrollHeight - box.clientHeight);
      reading.current = { ...next, node: saved.node };
      if (Math.abs(box.scrollTop - next.top) >= 1) box.scrollTop = next.top;
      if (row === null && box.scrollHeight - box.clientHeight >= next.top) remember(box);
    });
    observer.observe(element);
    if (scroll.current) observer.observe(scroll.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (stays) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, stays]);
  const stands = standings(exchange, busy);
  const live = stands.some((one) => one.live);
  return (
    <aside ref={panel} className={`thp${live ? ' live' : ''}`} aria-label={t('thread.panel')} data-swipe-back>
      <ThreadSky on={live} />
      <div className={`thp-views${aside.view ? ' aside' : ''}`}>
      <div className="thp-s" ref={scroll} inert={!!aside.view} style={{ overflowAnchor: 'none' }}
        onWheel={(event) => { if (event.deltaY < 0) glide.current?.stop(); }} onScroll={(event) => scrolled(event.currentTarget, event.timeStamp)}>
        <div className="thp-in" ref={inner}>
          <ShellSend.Provider value={reply}>
            {lead}
            <div className="thp-b">
              {body}
            </div>
          </ShellSend.Provider>
        </div>
      </div>
      {aside.view}
      </div>
      {/* Its field: a task's own (Detail.tsx), its draft its own, what it sends quoting the thread's root. */}
      {reply && task ? <ChatDock><Composer task={task} messages={NO_MESSAGES} next={exchange?.suggestion ?? ''} working={busy} placeholder={t('thread.reply')} draft={`${task.path}#${root.id}`} deliver={reply} /></ChatDock> : null}
    </aside>
  );
}

// A thread in the chat, always folded (#1788): your message in its bubble, its time above, and its line attached under
// it (who took part, its state, its last line, how many replies; it attaches with a short motion when it first comes,
// glows a moment when that number grows). A click on either opens it in its panel, again closes it; the one
// open is lit. Its panel goes to PANEL (the page's place for it), else under the line.
export function Thread({ path = '', root, exchange, selected, busy, project, task, lead, ahead, toggle, body, panel, stays, onSend }: {
  path?: string; root: Message; exchange: Exchange | undefined; selected: boolean; busy: boolean; project: string; task?: Task; lead?: ReactNode;
  ahead: { count: number; last: Message | null }; toggle: () => void; body: ReactNode; panel?: HTMLElement | null; stays?: boolean; onSend?: SendText;
}) {
  const live = busy || exchange?.state === 'live' || !!exchange?.working;
  const { count, line } = threadSummary(exchange, ahead);
  const [bump, setBump] = useState(0);
  const seen = useRef(count);
  const summed = !!exchange && (count > 0 || live);
  const born = useRef(summed);
  useEffect(() => {
    if (count > seen.current) setBump((one) => one + 1);
    seen.current = count;
  }, [count]);
  const close = useCallback(() => selected && toggle(), [selected, toggle]);
  const opened = selected ? <ThreadPanel path={path} root={root} exchange={exchange} busy={busy} body={body} task={task} lead={lead} stays={stays} onSend={onSend} onClose={close} /> : null;
  return (
    <div className={`th${selected ? ' sel' : ''}${live ? ' live' : ''}${summed ? ' has-sum' : ''}${exchange?.asked ? ' asked' : ''}`} data-th={String(root.id)}>
      <button className="th-root" aria-expanded={selected} onClick={toggle}>
        <span className="th-when">{clock(root.time, language())}</span>
        {exchange?.asked ? <RequestRoot asked={exchange.asked} /> : <span className="th-q">{root.text}</span>}
      </button>
      {exchange && summed ? (
        <button key={bump} className={`th-sum${bump ? ' bump' : born.current ? '' : ' attach'}`} aria-expanded={selected} onClick={toggle}>
          <Who project={project} agents={exchange.agents} />
          <ThreadState exchange={exchange} busy={busy} />
          <span className="th-last">{line}</span>
          {count ? <span className="th-n">{tn('launched.replies', count)}</span> : null}
          <Down />
        </button>
      ) : null}
      {opened && panel ? createPortal(opened, panel) : opened}
    </div>
  );
}

// A message of yours about to open a thread, not confirmed yet (#1795): drawn as the thread's root it becomes (its
// bubble, the line above it), its state where its time will be, so that nothing moves once the Core confirms it; ACTIONS,
// under it, those of a message held or lost (cancel, resend, dismiss).
export function PendingThread({ message, actions }: { message: Message; actions?: ReactNode }) {
  const state = message.state ?? 'sending';
  const lost = state === 'lost';
  const stuck = lost || state === 'held';
  return (
    <div className={`th th-pending ${state}`}>
      <div className="th-root">
        <span className="th-when">{pendingLabel(state)}{lost && message.detail ? ` · ${message.detail}` : null}</span>
        <span className="th-q">{message.text}</span>
      </div>
      {stuck && actions ? <div className="th-pend-acts">{actions}</div> : null}
    </div>
  );
}

// The conversation's ThreadView for the companion of PROJECT at PATH, from the threads the Core read (EXCHANGES, null
// while not read: the chat stays flat until then). The thread you open shows in PANEL (#1788).
// STANDING: the thread shown open while none is picked (a wide home page). BRIEF: the threads a companion's brief opened (IS:
// each fresh start sends one), their root drawn folded (DRAW). OPENED: the thread picked and how to pick one, the address's
// on a project's page (#2010: &thread=ID, so that the browser's back closes it and its panel lists it); its own state in a
// demo. STAYS: the thread is the page's centre, nothing closes it but another one (a wide screen), your closing it neither
// (#2073: the page leaves a thread for another only when you say so).
export type OpenedThread = { id: string | null; pick: (id: string | null) => void };
export function useThreadView({ path, project, exchanges, busy, panel, onSend, standing, brief, opened, stays }: { path: string; project: string; exchanges: Exchanges | null; busy: boolean; panel?: HTMLElement | null; onSend?: SendText; standing?: string | null; brief?: { is: (message: Message) => boolean; draw: (message: Message) => ReactNode }; opened?: OpenedThread; stays?: boolean }): ThreadView | undefined {
  const tasks = useSelector(domains, (state) => state.tasks);
  const github = useSelector(domains, (state) => state.github);
  const [own, setOwn] = useState<string | null>(null);
  const selected = opened ? opened.id : own;
  const pick = opened?.pick ?? setOwn;
  // A reply refused gives its text back to the thread's field: its note leaves the thread, its reason said once.
  const send = useMemo(() => (onSend ? async (text: string, thread?: string) => {
    if (await onSend(text, thread)) {
      readThreadsAgain();
      return true;
    }
    const kept = ui.get().pending[path] ?? [];
    const refused = kept.find((message) => message.text === text.trim() && message.thread === thread && message.state === 'lost');
    if (refused) {
      setPending(path, kept.filter((message) => message !== refused));
      if (refused.detail) toast(refused.detail, true);
    }
    return false;
  } : undefined), [onSend, path]);
  // The thread you opened leaves the list (#1986): its panel closes with it. One opened from the closed ones stays open.
  const listed = useRef<string | null>(null);
  useEffect(() => {
    const archived = selected !== null && !!exchanges?.[selected]?.archived;
    if (archived && listed.current === selected && !stays) pick(null);
    listed.current = archived ? null : selected;
  }, [exchanges, selected, pick, stays]);
  return useMemo(() => {
    if (!exchanges) return undefined;
    const all = Object.values(exchanges);
    const agentFrom = new Map(all.flatMap((exchange) => [...exchange.agents, ...(exchange.passed ?? [])].filter((agent) => agent.from).map((agent) => [agent.from!, agent] as const)));
    const itemFrom = new Map(all.flatMap((exchange) => exchange.items.filter((item) => item.from && item.kind !== 'task' && item.kind !== 'watch').map((item) => [item.from!, item] as const)));
    const returned = new Set(all.flatMap((exchange) => exchange.agents.map((agent) => agent.back?.text.trim() ?? '').filter(Boolean)));
    const spans = Object.entries(exchanges).map(([root, exchange]) => ({ root, spans: exchange.spans, thread: exchange.thread }));
    const open = selected !== null && exchanges[selected] ? selected : standing && exchanges[standing] ? standing : null;
    return {
      spans,
      apart: (root) => exchanges[root]?.thread,
      repliesTo: (message, root) => answersThread(message, { text: quotedOf(root, exchanges[String(root.id)]), thread: exchanges[String(root.id)]?.thread }),
      selected: open,
      close: () => pick(null),
      open: (id: string) => pick(id),
      thread: ({ root, heading, active, ahead, body }) => {
        const id = String(root.id);
        return (
          <Thread path={path} root={root} exchange={exchanges[id]} selected={open === id} busy={busy && active} project={project} ahead={ahead}
            toggle={() => (open !== id ? pick(id) : stays ? undefined : pick(null))} body={body} panel={panel} stays={stays} onSend={send} task={tasks.find((one) => one.path === path)} lead={brief?.is(root) ? brief.draw(root) : pilotOfNote(root) ? <PilotLine message={root} /> : exchanges[id]?.asked ? <RequestCard asked={exchanges[id].asked!} /> : heading} />
        );
      },
      pending: (message, actions) => <PendingThread message={message} actions={actions} />,
      launched: (tool) => {
        const agent = agentFrom.get(String(tool.id));
        if (agent) return <AgentCard agent={agent} chatPath={path} tasks={tasks} />;
        const item = itemFrom.get(String(tool.id));
        if (!item) return null;
        const onOpen = () => (item.open.proposal !== undefined ? openInTodo(item.open.proposal) : openLaunched(item.open, github));
        return <div className="th-it th-pt"><span /><div className="th-c"><Pointer item={item} onOpen={onOpen} /></div></div>;
      },
      note: (message) => (pilotOfNote(message) ? <PilotLine message={message} /> : null),
      hides: (entry) => entry.kind === 'omac' || (entry.message.role === 'handback' && returned.has(String(entry.message.text ?? '').trim())),
      shown: (entry) => (entry.kind === 'you' && quotesThread(entry.message.text) ? { ...entry, message: { ...entry.message, text: unquoted(entry.message.text) } } : entry),
    };
  }, [exchanges, busy, path, project, tasks, github, send, selected, standing, brief, panel, pick, stays]);
}

// The companion's threads as a list (redesign v47, À traiter's language), in your order (#2073, threadOrder.ts), the panel's
// own: a row each, its state's dot, your message, its state in its colour, under it the thread's last line and how many
// replies. One glide slides to the row hovered and rests on the thread open. ROOTS: your messages that opened a thread
// (EXCHANGES' keys); PENDING: yours not confirmed yet, at work.
export type InboxRow = { id: string; text: string; from?: string; time: number; born: number; place?: number; tone: 'warn' | 'bad' | 'accent' | 'good' | 'quiet' | 'rest'; group: 'you' | 'live' | 'done'; word: string; also?: { tone: string; word: string }; line: string; count: number; closed?: boolean; archived?: boolean; fresh?: boolean };
const dayOf = (time: number) => new Date(time * 1000).toDateString();
// ARCHIVED rows, closed by hand, are not in the list but under « See the closed threads »: the Core says which (#1986).
// Each is named by the name you gave it (#2034), else by the title omac kept when it was born, else (a thread of the main
// conversation) by your message.
// BRIEF: a companion's brief (IS), no thread of yours: listed only once you wrote in it, named by your first words there, or
// when it launched something or waits on you, named by its subject (TEXT).
type BriefRow = { is: (message: Message) => boolean; text: string };
const briefReply = (root: Message, exchange: Exchange, messages: Message[], brief: BriefRow): string | undefined => {
  const after = messages.slice(messages.indexOf(root) + 1);
  // Each fresh start sends the same text: a reply goes to the last one before it.
  const next = after.findIndex(brief.is);
  const reply = after.slice(0, next < 0 ? undefined : next).find((message) => message.role === 'user' && answersThread(message, { text: root.text, thread: exchange.thread }));
  return reply && unquoted(reply.text);
};
// MESSAGES without the briefs the list leaves out.
export function withoutBriefs(messages: Message[], exchanges: Exchanges, brief?: BriefRow): Message[] {
  if (!brief) return messages;
  return messages.filter((message) => {
    if (!brief.is(message)) return true;
    const exchange = exchanges[String(message.id)];
    return !!exchange && (exchange.items.length > 0 || exchange.agents.length > 0 || exchange.state === 'waits' || exchange.state === 'failed' || briefReply(message, exchange, messages, brief) !== undefined);
  });
}
export const archivedWhen = (time: number) => (dayOf(time) === dayOf(Date.now() / 1000) ? clock(time, language()) : dateText(new Date(time * 1000), language(), { day: 'numeric', month: 'short' }));
export function inboxRows(exchanges: Exchanges, all: Message[], busy: boolean, brief?: BriefRow): InboxRow[] {
  const messages = withoutBriefs(all, exchanges, brief);
  const roots = messages.filter((message) => exchanges[String(message.id)]);
  // A thread apart whose first message the chat has not read keeps its line.
  const said = new Set(all.map((message) => String(message.id)));
  for (const [id, exchange] of Object.entries(exchanges)) if (exchange.thread && !said.has(id)) roots.push({ id, role: 'user', text: exchange.title ?? '', time: exchange.born ?? 0 });
  const newest = latestThread(messages, exchanges);
  // The companion at work on its brief is at work on none of your threads.
  const last = latestThread(all, exchanges);
  const atWork = busy ? last : null;
  const listed: InboxRow[] = roots.map((root) => {
    const id = String(root.id);
    const exchange = exchanges[id];
    const { count, line } = threadSummary(exchange, { count: 0, last: null });
    const row = { id, text: exchange.name || exchange.title || (exchange.asked?.line ?? (brief?.is(root) ? briefReply(root, exchange, all, brief) ?? brief.text : unquoted(String(root.text ?? '')))), from: exchange.asked?.project, time: root.time ?? 0, born: exchange.born ?? root.time ?? 0, place: exchange.place, line, count, closed: exchange.fork === 'closed', archived: !!exchange.archived };
    if (exchange.archived) return { ...row, tone: 'rest' as const, group: 'done' as const, word: archivedWhen(row.time) };
    const [first, also] = standings(exchange, root === atWork);
    if (first.shown !== 'closed' && first.shown !== 'rested' && first.tone !== 'good') {
      const group = exchange.state === 'failed' || exchange.state === 'waits' ? 'you' as const : first.live ? 'live' as const : 'done' as const;
      return { ...row, tone: first.tone, group, word: first.word, also };
    }
    return { ...row, tone: 'quiet' as const, group: 'done' as const, word: exchange.back || root.time ? archivedWhen(exchange.back || root.time!) : t('thread.back') };
  });
  // Your last message, confirmed but its thread not read yet (the Core reads it a moment after): kept where it will be.
  const yours = [...all].reverse().find((message) => message.role === 'user');
  const fresh = !!yours && !brief?.is(yours) && !exchanges[String(yours.id)] && !(yours.thread && threadAt(exchanges, [], yours.thread)) && !quotesThread(String(yours.text ?? '')) && (yours.time ?? 0) >= (last?.time ?? 0);
  if (fresh) {
    listed.push({ id: String(yours.id), text: String(yours.text ?? ''), time: yours.time ?? 0, born: Infinity, line: '', count: 0, tone: 'accent', group: 'live', word: t('thread.live'), fresh: true });
  }
  listed.sort(byPlace);
  const latest = fresh || !newest ? '' : String(newest.id);
  return listed.map((row) => (row.id === latest && row.tone === 'quiet' && !row.closed ? { ...row, tone: 'good' as const } : row));
}


// Your messages being sent that will open a thread: a reply sent in a thread (its root quoted) opens none, so the list
// keeps no place for it and does not move; a lost one is not being sent.
export function inboxSending(pending: Message[]): Message[] {
  return pending.filter((message) => message.state !== 'lost' && !quotesThread(String(message.text ?? '')));
}

// How the threads list goes back to its top, where a new thread comes: smoothly when one did (a message sent), at once with
// less motion asked. It stays where you read it (null) on its first drawing and when none came.
export function listScroll(previous: number | null, now: number, reduced: boolean): ScrollBehavior | null {
  if (previous === null || now <= previous) return null;
  return reduced ? 'auto' : 'smooth';
}

const lessMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const FOLD_MS = 250;
const FOLD_EASE = 'cubic-bezier(.23, 1, .32, 1)';

// ELEMENT and the gap after it folded from its height to none (OUT), or unfolded, so that its neighbours slide.
function fold(element: HTMLElement, out: boolean): Animation {
  const gap = parseFloat(getComputedStyle(element.parentElement!).rowGap) || 0;
  const open = { height: `${element.offsetHeight}px`, marginBottom: '0px', opacity: 1, overflow: 'hidden' };
  const shut = { height: '0px', marginBottom: `${-gap}px`, opacity: 0, overflow: 'hidden' };
  return element.animate(out ? [open, shut] : [shut, open], { duration: FOLD_MS, easing: FOLD_EASE, fill: out ? 'forwards' : 'none' });
}

// The ROWS that just left the list for the closed ones, by id, as they were in it: drawn there until folded (GONE says
// they are). None with less motion asked: they leave at once.
function useLeaving(rows: InboxRow[]): [Map<string, InboxRow>, (ids: string[]) => void] {
  const [drawn, setDrawn] = useState({ rows, leaving: new Map<string, InboxRow>() });
  let now = drawn;
  if (drawn.rows !== rows) {
    const listed = new Map([...drawn.rows.filter((row) => !row.archived).map((row) => [row.id, row] as const), ...drawn.leaving]);
    const still = lessMotion();
    now = { rows, leaving: new Map(rows.flatMap((row) => (row.archived && listed.has(row.id) && !still ? [[row.id, listed.get(row.id)!] as const] : []))) };
    setDrawn(now);
  }
  const gone = useCallback((ids: string[]) => setDrawn((last) => ({ ...last, leaving: new Map([...last.leaving].filter(([id]) => !ids.includes(id))) })), []);
  return [now.leaving, gone];
}

// PATH: the companion's checkout, whose threads the list closes.
export function ThreadInbox({ path, exchanges, messages, pending, busy, selected, onOpen, brief }: {
  path: string; exchanges: Exchanges; messages: Message[]; pending: Message[]; busy: boolean; selected: string | null; onOpen: (id: string) => void; brief?: { is: (message: Message) => boolean; text: string };
}) {
  const all = useMemo(() => inboxRows(exchanges, messages, busy, brief), [exchanges, messages, busy, brief]);
  const [leaving, gone] = useLeaving(all);
  const rows = useMemo(() => all.map((row) => leaving.get(row.id) ?? row).filter((row) => !row.archived), [all, leaving]);
  // The closed ones: the line that unfolds them is under the others.
  const closed = useMemo(() => all.filter((row) => row.archived && !leaving.has(row.id)), [all, leaving]);
  const archivedCount = closed.length + leaving.size;
  const [unfolded, setUnfolded] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const glide = useRef<HTMLSpanElement>(null);
  const glideTo = useCallback((row: HTMLElement | null | undefined, hover = false) => {
    const mark = glide.current;
    if (!mark) return;
    if (!row) {
      mark.style.opacity = '0';
      return;
    }
    mark.style.opacity = '1';
    const top = row.getBoundingClientRect().top - (list.current?.getBoundingClientRect().top ?? 0);
    mark.style.transform = `translateY(${top}px)`;
    mark.style.height = `${row.offsetHeight}px`;
    mark.classList.toggle('hover', hover);
  }, []);
  const rest = useCallback(() => glideTo(list.current?.querySelector<HTMLElement>('.thi-row.sel')), [glideTo]);
  const sending = inboxSending(pending);
  // A row not there before comes in with a fade (none on the list's first drawing).
  const seen = useRef<Set<string> | null>(null);
  const known = seen.current;
  useEffect(() => {
    seen.current = new Set(rows.filter((row) => !row.fresh).map((row) => row.id));
  }, [rows]);
  // Its scrollbar's width is told to its stylesheet, so its rows keep the field's edges.
  const scroller = useRef<HTMLDivElement>(null);
  const shownCount = rows.length - leaving.size + sending.length;
  useLayoutEffect(rest, [rest, rows, selected, shownCount, unfolded]);
  const counted = useRef<number | null>(null);
  useLayoutEffect(() => {
    const behavior = listScroll(counted.current, shownCount, lessMotion());
    counted.current = shownCount;
    if (behavior) scroller.current?.scrollTo({ top: 0, behavior });
  }, [shownCount]);
  // What leaves folds where it stands; one back before its end is drawn whole again.
  const folding = useRef(new Map<HTMLElement, Animation>());
  useLayoutEffect(() => {
    const parts = new Set(list.current?.querySelectorAll<HTMLElement>('[data-leave]'));
    for (const [element, animation] of folding.current) {
      if (parts.has(element)) continue;
      animation.cancel();
      folding.current.delete(element);
    }
    for (const element of parts) {
      if (folding.current.has(element)) continue;
      const animation = fold(element, true);
      folding.current.set(element, animation);
      animation.onfinish = () => gone([element.dataset.leave!]);
    }
  }, [rows, leaving, gone]);
  // The first thread closed brings the line of the closed ones: it unfolds as the thread folds.
  const line = useRef<HTMLElement>(null);
  const hadLine = useRef(archivedCount > 0);
  useLayoutEffect(() => {
    if (archivedCount && !hadLine.current && line.current && !lessMotion()) fold(line.current, false);
    hadLine.current = archivedCount > 0;
  }, [archivedCount]);
  const drawRow = (row: InboxRow) => (
    <div key={row.id} className="thi-item" data-leave={leaving.has(row.id) ? row.id : undefined}>
      <button type="button" className={`thi-row${row.id === selected ? ' sel' : ''}${known && !known.has(row.id) ? ' enter' : ''}`} aria-current={row.id === selected ? 'true' : undefined} onClick={() => onOpen(row.id)}>
        <span className={`dot ${row.closed && row.tone === 'quiet' ? 'rest' : row.tone}${row.tone === 'accent' ? ' pulse' : ''}`} />
        <span className="thi-t">{row.from ? <RequestFrom project={row.from} /> : null}{row.text}</span>
        <span className={`thi-st ${row.archived ? 'quiet' : row.tone}`}>{row.also ? <><span className="thi-first">{row.word}{' · '}</span><span className={`thi-st ${row.also.tone}`}>{row.also.word}</span></> : row.word}</span>
        {/* Always two lines, its height the same before its first reply and after. */}
        <span className="thi-meta">
          <span className="thi-last">{row.line || '\u00a0'}</span>
          {row.count ? <span className="thi-n">{tn('launched.replies', row.count)}</span> : null}
          {row.closed && !row.archived ? <span className="thi-closed" title={t('thread.closed_hint')}>{exchanges[row.id].closable ? t('thread.rested') : t('thread.closed')}</span> : null}
          {/* The room of its button, laid over the row: a button holds no other. */}
          {exchanges[row.id]?.closable ? <span className="thi-end-room" aria-hidden="true">{t('thread.end')}</span> : null}
        </span>
      </button>
      <CloseThread path={path} id={row.id} exchange={exchanges[row.id]} className="thi-end" />
    </div>
  );
  useEffect(() => {
    const box = scroller.current;
    if (!box) return undefined;
    const observer = new ResizeObserver(() => box.style.setProperty('--thi-bar', `${box.offsetWidth - box.clientWidth}px`));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  // What you just sent holds its place, an empty row of the chat's colour, until its thread is read; then it fades in. One
  // whose thread starts (its session of its own, a few seconds) is drawn at once, saying so.
  const ghost = (key: string) => <div key={key} className="thi-row ghost" aria-hidden="true"><span className="dot" /><span className="thi-t">{'\u00a0'}</span><span className="thi-meta"><span className="thi-last">{'\u00a0'}</span></span></div>;
  return (
    <div className="thi" ref={scroller}><div className="thi-in" ref={list} onMouseOver={(event) => {
      const row = (event.target as Element).closest<HTMLElement>('.thi-row');
      if (row) glideTo(row, !row.classList.contains('sel'));
    }} onMouseLeave={rest}>
      <span className="thi-glide" ref={glide} aria-hidden="true" />
      {rows.length || sending.length ? (
        <section className="thi-sect" aria-label={t('panel.threads')}>
          {sending.map((message) => threadOpening(message) ? (
            <div key={`p${message.id}`} className="thi-row pending" role="status">
              <span className="dot accent pulse" />
              <span className="thi-t">{message.text}</span>
              <span className="thi-st accent">{pendingLabel(message.state!)}</span>
              <span className="thi-meta"><span className="thi-last">{'\u00a0'}</span></span>
            </div>
          ) : ghost(`p${message.id}`))}
          {rows.map((row) => (row.fresh ? ghost(row.id) : drawRow(row)))}
        </section>
      ) : null}
      {archivedCount ? (
        <section className="thi-ended" ref={line}>
          <button type="button" className="thi-ended-line" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}><Down />{t('thread.see_closed', { n: archivedCount })}</button>
          {unfolded ? <div className="thi-sect">{closed.map(drawRow)}</div> : null}
        </section>
      ) : null}
    </div></div>
  );
}
