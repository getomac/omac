import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { Chevron } from './Chevron.tsx';
import { copyText } from './clipboard.ts';
import { t, tn } from './text.ts';
import { TEST_TIMEOUT, capped, elapsed, foldedKey, groupLabel, groupSeconds, isLate, isOpen, pretty, toolKey, toolSeconds, toolStatus, type ToolStatus } from './toolCard.ts';
import type { Message } from './types.ts';
import type { Folding } from './View.tsx';
import './ToolRun.css';

// The agent works (its calls without a result are running) and how long a test command may run before it is late.
export const ToolLive = createContext<{ live: boolean; testTimeout: number }>({ live: false, testTimeout: TEST_TIMEOUT });

// A tool as its line says it, the way the reader thinks of it: a file changed, a command run, a file read, a search.
const TOOL_KINDS: Record<string, { kind: string; word: () => string }> = {
  Edit: { kind: 'edit', word: () => t('chat.tool.edit') }, MultiEdit: { kind: 'edit', word: () => t('chat.tool.edit') },
  Write: { kind: 'edit', word: () => t('chat.tool.edit') }, NotebookEdit: { kind: 'edit', word: () => t('chat.tool.edit') },
  Bash: { kind: 'run', word: () => t('chat.tool.run') },
  Read: { kind: 'read', word: () => t('chat.tool.read') },
  Grep: { kind: 'search', word: () => t('chat.tool.search') }, Glob: { kind: 'search', word: () => t('chat.tool.search') },
  WebSearch: { kind: 'web', word: () => t('chat.tool.web') }, WebFetch: { kind: 'web', word: () => t('chat.tool.web') },
};
const TOOL_ICONS: Record<string, ReactNode> = {
  edit: <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />,
  run: <path d="M4 17l5-5-5-5M11 19h9" />,
  read: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4-4" /></>,
  web: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17" /></>,
  other: <circle cx="12" cy="12" r="3" />,
};
const toolKind = (name: string) => TOOL_KINDS[name] ?? { kind: 'other', word: () => name };

const COPIED_MS = 1500;

// Opens or folds a card the reader clicked, by hand: what it shows now decides which of the two marks it leaves.
function flipByHand(folding: Folding, key: string, open: boolean) {
  const hand = folding.expanded.has(key);
  const folded = folding.expanded.has(foldedKey(key));
  if (open) {
    if (hand) folding.toggle(key);
    if (!folded) folding.toggle(foldedKey(key));
  } else {
    if (folded) folding.toggle(foldedKey(key));
    if (!hand) folding.toggle(key);
  }
}

// The epoch seconds, moving once a second while something runs: the card's own clock, no request to the Core.
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now() / 1000);
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}

// A call's dot: a ring with a pulsing point while the call runs, a check in
// accent when it is done, a cross in red when it failed (a shape, not the colour alone), orange when a test is late.
const ToolDot = ({ status, late = false }: { status: ToolStatus; late?: boolean }) => <span className={`tool-dot ${status}${late ? ' late' : ''}`} aria-hidden="true" />;

// A text of the detail (the arguments, the result): capped in height, "Show all" for the rest, and a button that copies it.
function Block({ label, text }: { label: string; text: string }) {
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const { shown, hidden } = capped(text);
  return (
    <div className="tool-block">
      <div className="tool-block-head">
        <span>{label}</span>
        <button type="button" className="tool-copy" aria-label={`${t('chat.copy')} · ${label}`} onClick={async () => setCopied(await copyText(text))}>
          {copied ? t('chat.copied') : t('chat.copy')}
        </button>
      </div>
      <pre className={all ? 'all' : ''} tabIndex={0} aria-label={label}>{all ? text : shown}</pre>
      {hidden ? <button type="button" className="tool-more" onClick={() => setAll(!all)}>{all ? t('chat.show_less') : t('chat.show_all')}</button> : null}
    </div>
  );
}

function State({ status, seconds, late }: { status: ToolStatus; seconds: number | null; late: boolean }) {
  if (status === 'failed') return <span className="t-state bad">{t('chat.tool_failed')}{seconds !== null ? ` · ${elapsed(seconds)}` : ''}</span>;
  if (status === 'running') {
    return (
      <span className={`t-state running${late ? ' late' : ''}`}>
        {seconds !== null ? <time>{elapsed(seconds)}</time> : null}
      </span>
    );
  }
  if (status === 'stopped') return <span className="t-state dim">{t('chat.tool_stopped')}</span>;
  return seconds !== null ? <span className="t-state dim"><time>{elapsed(seconds)}</time></span> : null;
}

function Tool({ tool, index, folding, now }: { tool: Message; index: number; folding: Folding; now: number }) {
  const { live, testTimeout } = useContext(ToolLive);
  const identity = useId();
  const key = toolKey(tool, index);
  const status = toolStatus(tool, live);
  const seconds = toolSeconds(tool, status, now);
  const late = isLate(tool, status, seconds, testTimeout);
  const open = isOpen(status === 'failed', folding.expanded.has(key), folding.expanded.has(foldedKey(key)));
  const { kind, word } = toolKind(String(tool.text ?? ''));
  const args = tool.args ? pretty(tool.args) : '';
  const result = tool.result ? pretty(tool.result) : '';
  const flip = () => flipByHand(folding, key, open);
  const plan = tool.plan ? String(tool.id) : tool.planRef || '';
  const showPlanLabel = t('chat.show_plan');
  const title = late ? t('chat.tool_late', { time: elapsed(seconds ?? 0), limit: testTimeout }) : [tool.text, tool.detail].filter(Boolean).join(' · ');
  return (
    <div className={`tool ${status}${late ? ' late' : ''}${open ? ' open' : ''}`} data-tool={tool.id}>
      <button type="button" className="tool-head" aria-expanded={open} aria-controls={open ? identity : undefined} title={title} onClick={flip}>
        <ToolDot status={status} late={late} />
        <svg className="mark" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TOOL_ICONS[kind]}</svg>
        <span className="name">{word()}</span>
        <span className="detail">{plan && !tool.detail ? showPlanLabel : tool.detail}</span>
        <State status={status} seconds={seconds} late={late} />
      </button>
      {open ? (
        <div className="tool-detail" id={identity}>
          {args ? <Block label={t('chat.tool_args')} text={args} /> : null}
          {result ? <Block label={t('chat.tool_result')} text={result} /> : status === 'running' ? <p className="tool-none">{t('chat.tool_no_result')}</p> : null}
          {plan ? <button type="button" className="tool-more" onClick={() => folding.showPlan(plan)}>{showPlanLabel}</button> : null}
        </div>
      ) : null}
    </div>
  );
}

// An agent's tool runs in one compact card, folded until the reader opens it: its label ("Using 3 tools" with a shimmer
// while one runs, then "Used 3 tools"), the duration of the group at the right (counting up while a call
// runs), the failed ones counted in red; opened, one live card per tool (status, timer or duration; opened by itself
// when it failed, unless folded by hand; its arguments and result unfolded).
// latest: the last entry of the conversation, the only one whose calls the agent can still be running.
export function ToolRun({ tools, id, folding, latest }: { tools: Message[]; id: string; folding: Folding; latest?: boolean }) {
  const { live, testTimeout } = useContext(ToolLive);
  const running = !!latest && live;
  const group = groupLabel(tools, running);
  const open = isOpen(false, folding.expanded.has(id), folding.expanded.has(foldedKey(id)));
  const now = useNow(group.working);
  const seconds = groupSeconds(tools, group.working, now);
  const label = group.working ? tn('chat.tools_using', group.count) : tn('chat.tools_count', group.count);
  return (
    <ToolLive.Provider value={{ live: running, testTimeout }}>
      <div className={`tools${open ? ' open' : ''}`}>
        <button className="tools-head" aria-expanded={open} onClick={() => flipByHand(folding, id, open)}>
          <Chevron open={open} className="chevron" />
          <span className={`tools-label${group.working ? ' shine' : ''}`}>{label}</span>
          {group.failed ? <span className="tools-failed">{tn('chat.tools_failed', group.failed)}</span> : null}
          {seconds !== null ? <time className="tools-time">{elapsed(seconds)}</time> : null}
        </button>
        {open ? (
          <div className="tools-list">
            {tools.map((tool, index) => <Tool key={tool.id ?? index} tool={tool} index={index} folding={folding} now={now} />)}
          </div>
        ) : null}
      </div>
    </ToolLive.Provider>
  );
}
