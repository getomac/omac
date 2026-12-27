import { Fragment, createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { dateText } from './dates.ts';
import { entriesOf, replyEnds, type Entry } from './entries.ts';
import { Markdown, markdownBlocks, useIssueLinks } from './Markdown.tsx';
import { folded } from './fold.ts';
import { FADE_MS, STALL_MAX_MS, type Writing, shownOf, splitStreaming, writeAll, writeFor, writeOn, written } from './streaming.ts';
import { copyText } from './clipboard.ts';
import { ChatMark, SLACK_MARK, TELEGRAM_MARK } from './chatMarks.tsx';
import { ToolRun } from './ToolRun.tsx';
import { Chevron } from './Chevron.tsx';
import { type NowVerb, nowWords } from './toolMatrix.ts';
import { language, t, tn } from './text.ts';
import type { Message, Now, Todo } from './types.ts';
import './Handback.css';
import './PlanLine.css';
import './ShellBubble.css';
import './Threads.css';

export const clock = (epoch: number | undefined, lang: string) =>
  epoch ? dateText(new Date(epoch * 1000), lang, { hour: '2-digit', minute: '2-digit' }) : '';

/** A span of seconds, short: « 41 s », « 3 min 05 ». */
export const spanText = (seconds: number) => (seconds < 60 ? t('thread.seconds', { s: seconds }) : t('thread.minutes', { m: Math.floor(seconds / 60), s: String(seconds % 60).padStart(2, '0') }));

export const FOLD = 900;

// The mark of a message the user wrote elsewhere than the cockpit (via: 'slack' or 'telegram', a companion's bot): the
// conversation stays one.
function ViaMark({ via }: { via: string }) {
  if (via === 'telegram') {
    return (
      <span className="j-via" title={t('chat.via_telegram')}>
        <ChatMark mark={TELEGRAM_MARK} size={12} />
        Telegram
      </span>
    );
  }
  if (via !== 'slack') return null;
  return (
    <span className="j-via" title={t('chat.via_slack')}>
      <ChatMark mark={SLACK_MARK} size={12} />
      Slack
    </span>
  );
}

export { entriesOf, replyEnds, type Entry };

export const waitingPlan = (messages: Message[]) => {
  const last = messages[messages.length - 1];
  return last?.plan && last.text === 'ExitPlanMode' && !last.failed ? String(last.id) : '';
};

const isHeading = (line: string) => /^#{1,6}\s+\S/.test(line);

export const planTitle = (text: string) => {
  const heading = text.split('\n').find(isHeading);
  return heading ? heading.replace(/^#+\s*/, '').replace(/\s*#+\s*$/, '').trim() : '';
};

// The plan without the heading planTitle shows above it, so the title is said once.
export const planBody = (text: string) => {
  const lines = text.split('\n');
  const at = lines.findIndex(isHeading);
  return at < 0 ? text : [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n').replace(/^\s*\n/, '');
};

export const pendingLabel = (state: string) =>
  ({ queued: t('chat.queued'), waiting: t('chat.queued'), held: t('chat.held'), starting: t('chat.starting'), opening: t('chat.thread_opening'), full: t('chat.thread_full'), waking: t('chat.waking'), sent: t('chat.sent'), lost: t('chat.not_delivered') })[state] ?? t('chat.sending');

// The notes the transcript's reader writes itself (core/conversation/transcript.ts), said in the reader's language.
const NOTES = new Map<string, () => string>([
  ['Interrupted', () => t('chat.note_interrupted')],
  ['Conversation compacted', () => t('chat.note_compacted')],
  ['A background task finished', () => t('chat.note_background')],
  ['Too large to relay, left out', () => t('chat.note_omitted')],
]);

// WHOLE: no message folded (a chat in threads: each is read in its own, folding only made it jump).
export type Folding = { expanded: Set<string>; toggle: (id: string) => void; showPlan: (id: string) => void; whole?: boolean };

// The three dots of an agent at work, before what it does.
export const Dots = () => (
  <span className="work-dots" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// WRITING goes on a frame at a time to all of TARGET, drawn again as more of it shows; at once with reduced motion or a tab
// nobody looks at.
function useWriting(writing: Writing, target: string) {
  const [, draw] = useState(0);
  writeOn(writing, target);
  useEffect(() => {
    if (written(writing)) return undefined;
    const again = () => draw((count) => count + 1);
    const finish = () => {
      if (document.visibilityState !== 'hidden' && !reducedMotion()) return false;
      writeAll(writing);
      again();
      return true;
    };
    if (finish()) return undefined;
    let last = performance.now();
    let shown = shownOf(writing).length;
    let frame = requestAnimationFrame(function step(at) {
      writeFor(writing, Math.min(STALL_MAX_MS, at - last));
      last = at;
      const length = shownOf(writing).length;
      if (length !== shown || written(writing)) again();
      shown = length;
      if (!written(writing)) frame = requestAnimationFrame(step);
    });
    document.addEventListener('visibilitychange', finish);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', finish);
    };
  }, [writing, target]);
}

// The boxes of the words still fading in BOX, each faded from its age on: one already fading goes on.
function fadeWords(box: HTMLElement | null) {
  if (!box) return;
  const now = performance.now();
  for (const word of box.querySelectorAll<HTMLElement>('.md-w')) {
    const age = now - Number(word.dataset.born);
    if (age >= FADE_MS || word.getAnimations().length) continue;
    const motion = word.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS });
    motion.currentTime = Math.max(0, age);
  }
}

// A text of the agent being written out, the live one and the one read from the transcript alike: one .md box, its words
// fading in as they come (streaming.ts). It stays drawn so once whole, so that nothing is made again nor moves. WHOLE_SAID: all of
// it is known, and a screen reader is given it rather than the words as they come.
function WrittenText({ writing, target, wholeSaid = false }: { writing: Writing; target: string; wholeSaid?: boolean }) {
  useWriting(writing, target);
  const text = shownOf(writing), adopt = !writing.whole, { born } = writing;
  const [head, tail] = useMemo(() => splitStreaming(text), [text]);
  const links = useIssueLinks();
  const box = useRef<HTMLDivElement>(null);
  const headShown = useMemo(() => {
    const fade = { born, next: 0, now: performance.now(), adopt };
    return { blocks: head ? markdownBlocks(head, false, links, fade) : null, words: fade.next };
  }, [head, links, born]);
  const tailShown = markdownBlocks(tail, false, links, { born, next: headShown.words, now: performance.now(), adopt });
  useLayoutEffect(() => {
    writing.whole = false;
    if (!reducedMotion()) fadeWords(box.current);
  });
  const silent = wholeSaid && !written(writing);
  return (
    <>
      <div className="md" ref={box} aria-hidden={silent || undefined}>
        <Fragment key="head">{headShown.blocks}</Fragment>
        <Fragment key="tail">{tailShown}</Fragment>
      </div>
      {silent ? <span className="md-said">{target}</span> : null}
    </>
  );
}

// The text the agent streams (TARGET, streamedText), drawn where its message will land and as Row will draw it (one .md box,
// its hidden time beside it), so that the message read from the transcript takes its place without a jump and goes on
// where WRITING had got to.
export function StreamedBubble({ now, target, writing, lang }: { now: Now | null; target: string; writing: Writing; lang: string }) {
  const when = clock(now?.kind === 'text' ? now.since : now?.textSince, lang);
  return (
    <div className="j-row agent">
      <div className="j-line">
        <div className="bubble streaming"><WrittenText writing={writing} target={target} /></div>
        {when ? <time className="j-when">{when}</time> : null}
      </div>
    </div>
  );
}

const NOW_WORDS: Record<NowVerb, (target: string) => string> = {
  read: (target) => t('chat.now.read', { target }), search: (target) => t('chat.now.search', { target }),
  run: (target) => t('chat.now.run', { target }), edit: (target) => t('chat.now.edit', { target }),
  web: (target) => t('chat.now.web', { target }), agent: (target) => t('chat.now.agent', { target }),
  todo: () => t('chat.now.todo'), tool: (target) => t('chat.now.tool', { target }),
};

/** A tool call in words, as the host's list of calls says it. */
export const toolText = (tool: string | undefined, detail: string | undefined) => {
  const words = nowWords(tool, detail);
  return NOW_WORDS[words.verb](words.target);
};

const COPIED_MS = 1600;

// Under an agent's answer (#1612), at its last row only (replyEnds): a quiet row like the one under your bubble (j-turn),
// shown on hover (always on touch). Only what works: Copy, the whole answer, and when it ended. The cockpit cannot regenerate a turn, so there is no Retry.
// The host's own actions on an answer, before Copy (the cockpit's Listen, #1889): given its last row's id, its text and time.
export type ReplyAction = (reply: { id: string; text: string; when: string }) => ReactNode;
export const ReplyActions = createContext<ReplyAction | null>(null);

function AgentActions({ id, text, when }: { id: string; text: string; when: string }) {
  const extra = useContext(ReplyActions);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="j-acts" data-listen-end={id}>
      {extra?.({ id, text, when })}
      <button type="button" className={`j-act${copied ? ' done' : ''}`} aria-label={copied ? t('chat.copied') : t('chat.copy')} title={copied ? t('chat.copied') : t('chat.copy')} onClick={async () => setCopied(await copyText(text))}>
        <svg className="icon" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {copied ? <path d="m5 12.5 4.5 4.5L19 7.5" /> : (
            <>
              <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
              <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
            </>
          )}
        </svg>
      </button>
      {when ? <time className="j-act-when">{when}</time> : null}
    </div>
  );
}

// Plan and Row are memoized: the text an agent streams (now) redraws its bubble alone, not the conversation.
// A plan is one line in the conversation, « Plan — its title — its state »: a click opens it in the Plan tab beside the
// conversation (Chat.tsx); a sub-agent's transcript (TranscriptRows) unfolds it in place, `open`.
export const Plan = memo(function Plan({ entry, open, waiting, folding }: { entry: Entry; open: boolean; waiting: boolean; folding: Folding }) {
  const id = String(entry.message.id);
  const title = planTitle(entry.message.plan ?? '');
  return (
    <div className="j-card">
      <div>
        <div className={`plan-line${waiting ? ' waiting' : ''}`} data-plan={id}>
          <button type="button" onClick={() => folding.showPlan(id)}>
            <span className="plan-line-label">{t('chat.plan')}</span>
            <span className="plan-line-title" title={title || undefined}>{title || t('chat.agents_plan')}</span>
            {waiting ? (
              <span className="plan-state">
                <span className="dot accent breathe" />
                {t('chat.waiting_on_you')}
              </span>
            ) : (
              <time>{clock(entry.message.time, language())}</time>
            )}
            <Chevron open={open} />
          </button>
          {open ? (
            <div className="plan-body">
              <Markdown text={entry.message.plan ?? ''} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
});

// THREAD: the thread apart the text was written in, if any (#2001).
export type SendText = (text: string, thread?: string) => Promise<boolean>;

export const ShellSend = createContext<SendText | undefined>(undefined);
const SHELL_FOLD_LINES = 12;
const SHELL_SENT_CHARS = 8000;

const shellSendText = (message: Message) => {
  const output = (message.text ?? '').replace(/\n+$/, '');
  const tail = output.length > SHELL_SENT_CHARS ? output.slice(-SHELL_SENT_CHARS) : output;
  const ended = message.error ? message.error : `exit code ${message.exitCode ?? '?'}`;
  return [
    `I ran this command in the task's folder (${ended}):`,
    '', '````sh', `$ ${message.command ?? ''}`, '````', '',
    output.length > tail.length ? `Its output, last ${SHELL_SENT_CHARS} characters:` : 'Its output:',
    '', '````', tail || '(no output)', '````',
  ].join('\n');
};

// A background sub-agent's report handed back to the agent: a card of its own, never a bubble of yours.
function HandbackCard({ message, id, folding }: { message: Message; id: string; folding: Folding }) {
  const open = folding.expanded.has(id);
  const long = !folding.whole && message.text.length > FOLD;
  return (
    <div className="j-row agent">
      <div className="handback">
        <div className="handback-head">
          <span className="sub-mark">✓</span>
          <b>{t('chat.handback')}</b>
          {message.detail ? <span className="handback-from">{String(message.detail).slice(0, 7)}</span> : null}
        </div>
        <Markdown text={long && !open ? folded(message.text, FOLD) : message.text} />
        {long ? <button className="j-more" onClick={() => folding.toggle(id)}>{open ? t('chat.show_less') : t('chat.show_all')}</button> : null}
      </div>
    </div>
  );
}

// A ! command's output: a terminal card with its exit code, folded when long, and a button that hands it to the agent.
function ShellOutput({ message, id, folding }: { message: Message; id: string; folding: Folding }) {
  const send = useContext(ShellSend);
  const [sent, setSent] = useState(false);
  const text = (message.text ?? '').replace(/\n+$/, '');
  const lines = text ? text.split('\n').length : 0;
  const open = folding.expanded.has(id);
  const long = lines > SHELL_FOLD_LINES || text.length > FOLD;
  const tone = message.running ? 'running' : message.failed ? 'ko' : 'ok';
  const head = message.running ? t('chat.shell_running') : message.error || t('chat.shell_exit', { code: message.exitCode ?? '?' });
  return (
    <div className="j-row agent shell-output">
      <div className={`shell-out ${tone}${long && !open ? ' folded' : ''}`}>
        <div className="shell-head">
          <span className="shell-dot" />
          <span className="shell-code">{head}</span>
          {lines ? <span className="shell-meta">{tn('chat.shell_lines', lines)}</span> : null}
          {long ? <button className="shell-more" onClick={() => folding.toggle(id)}>{open ? t('chat.show_less') : t('chat.show_all')}</button> : null}
        </div>
        {text ? <pre>{long && !open && text.length > FOLD ? `${text.slice(0, FOLD)}…` : text}</pre> : null}
      </div>
      {send && !message.running ? (
        <button className="shell-send" disabled={sent} onClick={async () => setSent(await send(shellSendText(message)))}>
          {sent ? t('chat.shell_sent') : t('chat.shell_send')}
        </button>
      ) : null}
    </div>
  );
}

// A message as a bubble: yours on the right in a quiet bubble, the agent's as plain text across the column; its time shows on
// hover, or when the conversation is swiped to the left on a phone.
// latest: the last message of the conversation is shown whole, the answer you are reading never folds as it lands.
// writing: it is written out word by word (WrittenText), and never folds under your eyes.
// still: the message takes the place of the text that streamed it, already on screen: it does not enter again.
// The host draws the agent's tool calls itself, as steps (AgentSteps): the rows leave them out. A sub-agent's transcript
// (TranscriptRows) keeps them in its rows.
export const ToolsAside = createContext(false);

export const Row = memo(function Row({ entry, lang, pending, folding, latest, still, writing, reply, turnActions, stateActions }: { entry: Entry; writing?: Writing; lang: string; pending?: boolean; folding: Folding; latest?: boolean; still?: boolean; reply?: string; turnActions?: ReactNode; stateActions?: ReactNode }) {
  const { message, kind } = entry;
  const aside = useContext(ToolsAside);
  if (kind === 'note') return <div className="j-note">{NOTES.get(message.text)?.() ?? message.text}</div>;
  const id = String(message.id);
  const open = folding.expanded.has(id);
  const you = kind === 'you';
  const omac = kind === 'omac';
  const [first, ...rest] = omac ? message.text.split('\n') : [message.text];
  const more = omac ? rest.join('\n').trim() : '';
  const long = !writing && !folding.whole && !omac && !(latest && !you) && message.text.length > FOLD;
  const state = message.state ?? 'sending';
  const shown = long && !open ? folded(message.text, FOLD) : message.text;
  const toggle = (
    <button className="j-more" onClick={() => folding.toggle(id)}>
      {open ? t('chat.show_less') : t('chat.show_all')}
    </button>
  );
  const when = clock(message.time, lang);
  if (aside && !you && !message.text && !pending) return null;
  if (message.shell && !you) return <ShellOutput message={message} id={id} folding={folding} />;
  if (message.role === 'handback') return <HandbackCard message={message} id={id} folding={folding} />;
  if (omac)
    return (
      <div className="j-row omac">
        <div className="omac-head">{first.replace(/^#+\s*/, '')}</div>
        {more && open ? <Markdown text={more} /> : null}
        {more ? toggle : null}
      </div>
    );
  return (
    <div className={`j-row ${you ? 'you' : 'agent'}${still ? ' still' : ''}${you && message.text.startsWith('!') ? ' shell' : ''}${pending ? ` pending ${state}` : ''}`}>
      {message.text ? (
        <div className="j-line">
          {you && message.text.startsWith('!') ? (
            <div className="shell-cmd">
              <span className="prompt">$</span>
              <code>{message.text.slice(1)}</code>
            </div>
          ) : (
            <div className="bubble">
              {writing ? <WrittenText writing={writing} target={message.text} wholeSaid /> : <Markdown text={shown} literal={you} />}
              {long ? toggle : null}
            </div>
          )}
          {you && message.via ? <ViaMark via={message.via} /> : null}
          {when && !pending ? <time className="j-when">{when}</time> : null}
        </div>
      ) : null}
      {you && turnActions && !pending ? <div className="j-turn">{turnActions}</div> : null}
      {entry.tools.length && !aside ? <ToolRun tools={entry.tools} id={`tools-${entry.tools[0].id}`} folding={folding} latest={latest} /> : null}
      {!you && reply && !pending ? <AgentActions id={id} text={reply} when={when} /> : null}
      {pending && state !== 'sending' && state !== 'sent' ? (
        <div className="j-state">
          {pendingLabel(state)}
          {state === 'lost' && message.detail ? ` · ${message.detail}` : null}
          {stateActions}
        </div>
      ) : null}
    </div>
  );
});

// A transcript read-only, as the chat draws it: a sub-agent's (Subagents.tsx).
export function TranscriptRows({ messages, lang }: { messages: Message[]; lang: string }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const folding: Folding = useMemo(() => ({
    expanded,
    toggle: (id: string) => setExpanded((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    }),
    showPlan: (id: string) => setExpanded((before) => {
      const next = new Set(before);
      if (!next.delete(`plan-${id}`)) next.add(`plan-${id}`);
      return next;
    }),
  }), [expanded]);
  const entries = entriesOf(messages);
  const replies = replyEnds(entries, false);
  return (
    <div className="journal">
      {entries.map((entry, index) => (
        entry.kind === 'plan'
          ? <Plan key={entry.message.id ?? index} entry={entry} open={expanded.has(`plan-${entry.message.id}`)} waiting={false} folding={folding} />
          : <Row key={entry.message.id ?? index} entry={entry} lang={lang} folding={folding} reply={replies[index]} />
      ))}
    </div>
  );
}

