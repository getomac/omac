import { type CSSProperties, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from 'react';
import { submitsOnEnter, touchScreen } from './sendKey.ts';
import { erasedMark } from './mentions.ts';
import { type SlashCommand, slashMatches } from './slash.ts';
import './Composer.css';

export type Quick = { text: string; highlighted?: boolean; title?: string };

// Mentions a host knows (#1634): an @NAME typed proposes its matches (suggest, from the @ to the caret), each mark is drawn
// under the text, a known one as a pill of its color, an unknown one underlined as an error. atomic: Backspace takes a known
// pill away whole (#1746).
export type MentionItem = { key: string; name: string; about?: string; color: string; face?: ReactNode };
export type MentionMark = { at: number; length: number; color?: string };
export type Mentions = { suggest: (text: string, caret: number) => { from: number; items: MentionItem[] } | null; marks: (text: string) => MentionMark[]; label: string; atomic?: boolean };

// The text again under the field, the marks in it: the field's own font, size and padding copied, its scroll followed.
const MIRRORED = ['font', 'letterSpacing', 'lineHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'tabSize'] as const;
function MentionMirror({ value, marks, field }: { value: string; marks: MentionMark[]; field: RefObject<HTMLTextAreaElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = field.current, mirror = box.current;
    if (!element || !mirror) return;
    const style = getComputedStyle(element);
    for (const name of MIRRORED) mirror.style[name] = style[name];
    mirror.scrollTop = element.scrollTop;
    const follow = () => { mirror.scrollTop = element.scrollTop; };
    element.addEventListener('scroll', follow);
    return () => element.removeEventListener('scroll', follow);
  });
  const pieces: ReactNode[] = [];
  let from = 0;
  for (const mark of [...marks].sort((a, b) => a.at - b.at)) {
    if (mark.at < from) continue;
    pieces.push(value.slice(from, mark.at));
    const words = value.slice(mark.at, mark.at + mark.length);
    pieces.push(mark.color
      ? <mark key={mark.at} className="mention" style={{ '--mention': mark.color } as CSSProperties}>{words}</mark>
      : <mark key={mark.at} className="mention unknown">{words}</mark>);
    from = mark.at + mark.length;
  }
  pieces.push(`${value.slice(from)}\u200b`);
  return <div ref={box} className="mention-mirror" aria-hidden="true">{pieces}</div>;
}

// The field you write to the agent in: quick replies above, then the host's own buttons after them (`after`),
// the files joined to the message (`files`), the text, then the buttons the host puts beside it (`before`, e.g. attach) and Send. A text starting with ! is a shell command, / a slash command.
// `stop` (the host's button that interrupts the agent) takes Send's place while the agent works and nothing waits to go:
// one round button, its icon telling which; a word typed, it is Send again (a host with a file joined passes no `stop`).
// Enter sends (on a touch screen it only breaks the line, Send sends), Alt+Enter asks to send after the agent's turn (`onSend(text, true)`) when `canHold`.
// `commands`, the agent's skills and commands the host loaded: a text starting with / and no blank yet lists those it names,
// ↑/↓ to move, Enter or Tab to put `/NAME ` in the field, Escape to close the list (#1296).
// `mentions`: @NAME proposes the host's names the same way (↑/↓, Enter or Tab puts `@NAME `), and the names typed are drawn.
export function Composer({ value, onChange, onSend, onPaste, placeholder, quick = [], quickRoom = false, onQuick, canHold = false, files, before, above, after, stop, commands = [], mentions, labels }: {
  value: string;
  onChange: (text: string) => void;
  onSend: (text: string, later: boolean) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  quick?: Quick[];
  // A click on a quick reply leaves the field its focus: Safari gives a button none, and the row that folds without it was
  // gone before the click.
  // The quick replies are away for a while (the agent works): their row keeps its height, the field does not move.
  quickRoom?: boolean;
  onQuick?: (text: string) => void;
  canHold?: boolean;
  files?: ReactNode;
  before?: ReactNode;
  above?: ReactNode;
  after?: ReactNode;
  stop?: ReactNode;
  commands?: SlashCommand[];
  mentions?: Mentions;
  labels: { options?: string; send: string; sendLabel: string; sendTitle: string; sendIcon?: ReactNode; later?: string; laterTitle?: string; laterIcon?: ReactNode; commands?: string };
}) {
  // Narrow, what the host puts beside the field (attach, the task's chips) folds behind one + at its left (Composer.css).
  const [opts, setOpts] = useState(false);
  useEffect(() => {
    if (!opts) return;
    const away = (event: PointerEvent) => !(event.target as Element).closest?.('.row-opts, .opts, [role="menu"], [role="dialog"]') && setOpts(false);
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [opts]);
  const field = useRef<HTMLTextAreaElement>(null);
  const [closedOn, setClosedOn] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const matches = useMemo(() => (value === closedOn ? [] : slashMatches(commands, value)), [commands, value, closedOn]);
  const picked = matches.length ? matches[Math.min(at, matches.length - 1)] : null;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setAt(0), [value]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [picked]);
  const pick = (command: SlashCommand) => {
    onChange(`/${command.name} `);
    field.current?.focus();
  };
  const [caret, setCaret] = useState(value.length);
  const [closedMention, setClosedMention] = useState<string | null>(null);
  const typed = mentions && !matches.length && value !== closedMention ? mentions.suggest(value, caret) : null;
  const people = typed?.items ?? [];
  const person = people.length ? people[Math.min(at, people.length - 1)] : null;
  const typingFrom = mentions?.suggest(value, caret)?.from;
  const marks = useMemo(() => (mentions?.marks(value) ?? []).filter((mark) => mark.color || mark.at !== typingFrom), [mentions, value, typingFrom]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [person]);
  const mention = (item: MentionItem) => {
    if (!typed) return;
    const next = `${value.slice(0, typed.from)}@${item.name} ${value.slice(caret).replace(/^\s+/, '')}`;
    const end = typed.from + item.name.length + 2;
    onChange(next);
    setCaret(end);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(end, end);
    });
  };
  const moveCaret = () => setCaret(field.current?.selectionStart ?? 0);

  // As ChatGPT's on a phone: past one line the text takes the whole box, the + and Send under it (Composer.css); back on
  // one line only once shorter than where it wrapped, so the wider field never bounces it back and forth.
  // Measured again once the layout switched: the field, wider, may hold the text on fewer lines.
  const [multi, setMulti] = useState(0);
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = 'auto';
    const style = getComputedStyle(element);
    const minHeight = element.style.minHeight;
    element.style.minHeight = '0';
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4;
    const lines = (element.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / line;
    element.style.minHeight = minHeight;
    element.style.height = `${element.scrollHeight}px`;
    if (!multi && lines > 1.5) setMulti(value.length);
    else if (multi && value.length < multi) setMulti(0);
  }, [value, multi]);

  return (
    <div className="composer">
      {above}
      <div className={`quick${quickRoom ? ' room' : ''}`} id="quick">
        {quick.map(({ text, highlighted, title }) => (
          <button key={text} className={highlighted ? 'next' : undefined} title={title} onMouseDown={(event) => event.preventDefault()} onClick={() => onQuick?.(text)}>
            {text}
          </button>
        ))}
        {after}
      </div>
      {files}
      {matches.length ? (
        <div className="slash-menu" role="listbox" aria-label={labels.commands} ref={list}>
          {matches.map((command) => (
            <button
              type="button"
              role="option"
              key={command.name}
              aria-selected={command === picked}
              className="slash-row"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(command)}
            >
              <span className="slash-name">/{command.name}</span>
              {command.about ? <span className="slash-about">{command.about}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {people.length ? (
        <div className="slash-menu mention-menu" role="listbox" aria-label={mentions?.label} ref={list}>
          {people.map((item) => (
            <button
              type="button"
              role="option"
              key={item.key}
              aria-selected={item === person}
              className="slash-row mention-row"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => mention(item)}
            >
              {item.face}
              <span className="mention-name" style={{ '--mention': item.color } as CSSProperties}>@{item.name}</span>
              {item.about ? <span className="slash-about">{item.about}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      <div className={`${value.startsWith('!') ? 'row shell' : value.startsWith('/') ? 'row command' : mentions ? 'row mentions' : 'row'}${opts ? ' opts-open' : ''}${multi ? ' multi' : ''}`} data-foot>
        {mentions ? <MentionMirror value={value} marks={marks} field={field} /> : null}
        <textarea
          id="draft"
          ref={field}
          rows={1}
          placeholder={placeholder}
          value={value}
          onChange={(event) => {
            setCaret(event.target.selectionStart ?? event.target.value.length);
            onChange(event.target.value);
          }}
          onSelect={moveCaret}
          onPaste={onPaste}
          onKeyDown={(event) => {
            if (person && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              setAt((index) => (Math.min(index, people.length - 1) + (event.key === 'ArrowDown' ? 1 : people.length - 1)) % people.length);
              return;
            }
            if (person && event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setClosedMention(value);
              return;
            }
            if (person && (event.key === 'Tab' || event.key === 'Enter') && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              mention(person);
              return;
            }
            const element = event.currentTarget;
            const erased = mentions?.atomic && event.key === 'Backspace' && element.selectionStart === element.selectionEnd ? erasedMark(value, element.selectionStart, marks) : null;
            if (erased) {
              event.preventDefault();
              onChange(erased.text);
              setCaret(erased.caret);
              requestAnimationFrame(() => field.current?.setSelectionRange(erased.caret, erased.caret));
              return;
            }
            if (picked && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              setAt((index) => (Math.min(index, matches.length - 1) + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
              return;
            }
            if (picked && event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setClosedOn(value);
              return;
            }
            if (picked && event.key === 'Tab' && !event.shiftKey) {
              event.preventDefault();
              pick(picked);
              return;
            }
            if (picked && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && value !== `/${picked.name}`) {
              event.preventDefault();
              pick(picked);
              return;
            }
            if (!submitsOnEnter({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing }, touchScreen())) return;
            event.preventDefault();
            onSend(value, event.altKey && canHold);
          }}
        />
        {before ? (
          <>
            <button type="button" className="ghost opts" aria-label={labels.options} title={labels.options} aria-expanded={opts} onClick={() => setOpts((open) => !open)}>
              <svg className="icon" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            </button>
            <span className="row-opts" onClick={(event) => (event.target as Element).closest('.attach') && setOpts(false)}>{before}</span>
          </>
        ) : null}
        <span className="row-end">
          {canHold ? (
            <button className="ghost later" title={labels.laterTitle} aria-label={labels.later} onClick={() => onSend(value, true)}>
              {labels.laterIcon}
            </button>
          ) : null}
          {stop && !value.trim() ? stop : (
            <button className="primary send" title={labels.sendTitle} aria-label={labels.send} onClick={() => onSend(value, false)}>
              {labels.sendIcon}
              <span className="label">{labels.sendLabel}</span>
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
