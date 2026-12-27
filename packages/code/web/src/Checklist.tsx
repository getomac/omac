// omac — the page « À faire » of a project (#2108, docs/mockups/a-faire-projet.html): what there is to do,
// a line each, in three groups; its lines, its field and its groups are also « My tasks »'s (MyTasks.tsx, #2109). A line opens in place to change its title, its note and its date; to do, it is handed to the
// companion, to an agent or to you, then says who has it, what they do and what waits on you. ChecklistPart is its short
// part beside the chat. Pure: ProjectHome gives the lines and the gestures (checklist.ts).
import { type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { useFloating, useMenuKeys } from '@omac/cockpit/web/PickMenu.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Message } from '@omac/cockpit/web/conversation/index.ts';
import { runningFor } from '@omac/cockpit/web/model.ts';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import { type Service, ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import type { ChecklistLine } from '@omac/cockpit/web/types.ts';
import { agentTime } from './Agents.tsx';
import { type ChecklistOps, type Hands, removeWritten, toolOf } from './checklist.ts';
import { type ShownLine, lineKey } from './myTasks.ts';
import { TITLE_MAX, dayWords, daysTo, groupsOf, withOlder } from './checklistLines.ts';
import type { Said } from './checklistDay.ts';
import './Checklist.css';

export type ChecklistData = {
  // null while the state has not come; FAILED: it cannot be read now.
  lines: ShownLine[] | null; failed?: boolean;
  // How many are done, those not given with the lines included.
  done: number;
  // The lines removed.
  removed: number[];
  // Whether a project has a companion to hand a line to.
  companion: (root: string) => boolean;
  // Lines of every project (« My tasks »): each says its own, and one of none is handed in the project picked.
  projects?: ProjectPick[];
  ops: ChecklistOps;
  // What a line asks you, as its card says it, and the way to that card.
  asked: (line: ShownLine) => string; onAnswer: (line: ShownLine) => void;
  // The conversation of who has a line, or had it; null for none.
  onTalk: (line: ShownLine) => (() => void) | null;
  document: (line: ShownLine) => string; onDocument: (line: ShownLine) => void;
};
export type ProjectPick = { root: string; label: string };

type ReadDay = (text: string, now: Date, language: string) => Said;
let reader: ReadDay | null = null;
const loadReader = async () => (reader ??= (await import('./checklistDay.ts')).readDay);
// The reader of the days said in a line, null until its part of the page is there.
function useDayReader(): ReadDay | null {
  const [read, setRead] = useState<ReadDay | null>(() => reader);
  useEffect(() => {
    if (!read) void loadReader().then((one) => setRead(() => one), () => undefined);
  }, [read]);
  return read;
}

const DOING: Record<string, () => string> = {
  thinking: () => t('checklist.doing.thinking'), waiting: () => t('checklist.doing.waiting'), read: () => t('checklist.doing.read'), edit: () => t('checklist.doing.edit'),
  run: () => t('checklist.doing.run'), search: () => t('checklist.doing.search'), web: () => t('checklist.doing.web'), agent: () => t('checklist.doing.agent'), todo: () => t('checklist.doing.todo'),
};
const BACK: Record<Exclude<ChecklistLine['back'], ''>, () => string> = {
  start: () => t('checklist.back.start'), cut: () => t('checklist.back.cut'), stopped: () => t('checklist.back.stopped'), gone: () => t('checklist.back.gone'),
  silent: () => t('checklist.back.silent'), failed: () => t('checklist.back.failed'), unsent: () => t('checklist.back.unsent'),
};
const busy = (line: ShownLine) => line.closing || (line.state === 'running' && line.hands !== 'user');
const waits = (line: ShownLine) => !!line.waits || !!line.closing;

// What a line says under its title: who has it, what they do and since when; what they ask; why it came back; its note.
function underTitle(line: ShownLine, now: number, asked: string): { text: string; tone?: 'warn' | 'bad' } | null {
  if (line.failed && line.state !== 'done') return { text: line.failed, tone: 'bad' };
  if (line.closing) return { text: t('mytasks.close_too', { tool: toolOf(line.source) }), tone: 'warn' };
  if (line.state === 'running') {
    if (line.waits) return { text: asked || t('checklist.asks'), tone: 'warn' };
    const seconds = now / 1000 - (line.handedAt ?? now / 1000);
    const since = seconds < 60 ? '' : runningFor(seconds);
    if (line.hands === 'user') return { text: t('checklist.yours') };
    const doing = line.step !== 'live' ? t('checklist.doing.starting') : DOING[line.doing]?.() ?? t('checklist.doing.any');
    return { text: [line.hands === 'agent' ? t('checklist.agent_now', { doing }) : t('checklist.companion_now', { doing }), since].filter(Boolean).join(' · ') };
  }
  if (line.state === 'done') {
    const by = line.hands === 'agent' ? t('checklist.by_agent') : line.hands === 'companion' ? t('checklist.by_companion') : '';
    return by ? { text: line.result ? `${by} · ${line.result}` : by } : null;
  }
  if (line.back) return { text: [BACK[line.back](), line.backText].filter(Boolean).join(' · '), tone: 'bad' };
  return line.note ? { text: line.note } : null;
}

// Where a line is from: the logo of its tool, its project, or the place its tool keeps it in.
export function Where({ line, projects = [] }: { line: ShownLine; projects?: ProjectPick[] }) {
  const project = projects.find((one) => one.root === line.root)?.label ?? line.root.split('/').filter(Boolean).pop() ?? '';
  return (
    <small className="ck-where">
      {line.source ? <ServiceLogo service={line.source as Service} size={13} /> : null}
      {project ? <ProjectIcon name={project} size={14} /> : null}
      <span>{project || line.place || t('mytasks.no_project', { tool: toolOf(line.source) })}</span>
    </small>
  );
}

// The mark before a line: its box, or what who has it is at.
export function Mark({ line, onTick }: { line: ShownLine; onTick: () => void }) {
  if (busy(line)) return <span className={`ck-run${waits(line) ? ' waits' : ''}`} role="img" aria-label={waits(line) ? t('checklist.asks') : t('checklist.working')} />;
  const done = line.state === 'done';
  const tool = toolOf(line.source);
  const [label, short] = line.source
    ? done ? [t('mytasks.reopen', { title: line.title, tool }), t('mytasks.reopen_short', { tool })] : [t('mytasks.close', { title: line.title, tool }), t('mytasks.close_short', { tool })]
    : done ? [t('checklist.untick', { title: line.title }), t('checklist.untick_short')] : [t('checklist.tick', { title: line.title }), t('checklist.tick_short')];
  return (
    <button type="button" className={`ck-box${done ? ' on' : ''}`} aria-label={label} title={short} onClick={onTick}>
      <Glyph name="check" />
    </button>
  );
}

const CHOICES: { to: Hands; icon: IconName; label: () => string; hint: () => string }[] = [
  { to: 'companion', icon: 'chat', label: () => t('checklist.to_companion'), hint: () => t('checklist.to_companion_hint') },
  { to: 'agent', icon: 'agents', label: () => t('checklist.to_agent'), hint: () => t('checklist.to_agent_hint') },
  { to: 'user', icon: 'you', label: () => t('checklist.to_me'), hint: () => t('checklist.to_me_hint') },
];

// A menu of the lines: under its button, a sheet at the bottom of a phone. SHAPE changes with what it shows.
function LineMenu({ label, className, button, shape = '', onClosed, children }: { label: string; className: string; button: ReactNode; shape?: string; onClosed?: () => void; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    onClosed?.();
  };
  const floating = useFloating(open, close, shape);
  const onKeyDown = useMenuKeys(open, close, floating, shape);
  return (
    <>
      <button
        ref={floating.toggle} type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-label={label}
        onClick={(event) => {
          event.stopPropagation();
          flushSync(() => {
            floating.hide();
            if (open) close();
            else setOpen(true);
          });
        }}
      >
        {button}
      </button>
      {open ? createPortal(<div ref={floating.menu} className="more-menu pick-menu ck-menu" role="menu" aria-label={label} style={floating.place} onKeyDown={onKeyDown}>{children(close)}</div>, document.body) : null}
    </>
  );
}

export type PlacePick = { key: string; label: string; mark: ReactNode };
// A choice of a project: each with its mark, the one chosen ticked.
export function PlaceMenu({ label, className, value, picks, onPick }: { label: string; className: string; value: string; picks: PlacePick[]; onPick: (key: string) => void }) {
  const current = picks.find((one) => one.key === value) ?? picks[0];
  return (
    <LineMenu label={`${label} : ${current?.label ?? ''}`} className={className} button={<>{current?.mark}<span>{current?.label}</span><Glyph name="chevron" /></>}>
      {(close) => picks.map((one) => (
        <button key={one.key} type="button" role="menuitemradio" className="ck-place" aria-checked={one.key === value} onClick={() => { close(); onPick(one.key); }}>
          {one.mark}<span className="pick-label">{one.label}</span>{one.key === value ? <Glyph name="check" className="pick-check" /> : null}
        </button>
      ))}
    </LineMenu>
  );
}
export const projectPicks = (projects: ProjectPick[]): PlacePick[] => projects.map(({ root, label }) => ({ key: root, label, mark: <ProjectIcon name={label} size={16} /> }));

// « Confier »: who takes the line; for a task of no project, then the project it is done in.
function HandMenu({ line, data, onHand, whole }: { line: ShownLine; data: ChecklistData; onHand: (to: Hands, root?: string) => void; whole?: boolean }) {
  const [to, setTo] = useState<Hands | null>(null);
  const alone = !!line.source && !line.root;
  const projects = to === 'companion' ? (data.projects ?? []).filter((one) => data.companion(one.root)) : data.projects ?? [];
  const label = t('checklist.hand_line', { title: line.title });
  return (
    <LineMenu label={label} className={whole ? 'primary ck-hand whole' : 'ck-hand'} button={t('checklist.hand')} shape={to ?? ''} onClosed={() => setTo(null)}>
      {(close) => (to ? (
        <>
          <span className="pick-group" role="presentation">{t('mytasks.which_project')}</span>
          {projectPicks(projects).map((one) => <button key={one.key} type="button" role="menuitem" className="ck-place" onClick={() => { close(); onHand(to, one.key); }}>{one.mark}<span className="pick-label">{one.label}</span></button>)}
          {projects.length ? null : <span className="pick-group">{t('mytasks.no_companion')}</span>}
        </>
      ) : CHOICES.map(({ to: hands, icon, label: name, hint }) => {
        const off = hands === 'companion' && !alone && !data.companion(line.root);
        return (
          <button key={hands} type="button" role="menuitem" disabled={off} onClick={() => {
            if (alone && hands !== 'user') return setTo(hands);
            close();
            return onHand(hands);
          }}>
            <Glyph name={icon} />
            <span className="pick-label">{name()}<small>{off ? t('checklist.no_companion') : hint()}</small></span>
          </button>
        );
      }))}
    </LineMenu>
  );
}

// A text changed in place, kept as you leave it (or as the line closes): SAVE is given it only when it changed, and again as
// you next leave it when the Core did not take it.
function useDraft(value: string, save: (text: string) => Promise<boolean>): { draft: string; setDraft: (text: string) => void; keep: () => void; reset: () => void } {
  const [draft, setDraft] = useState(value);
  const now = useRef({ draft, value, save });
  now.current = { draft, value, save };
  const kept = useRef(value);
  useEffect(() => {
    if (now.current.draft === kept.current) setDraft(value);
    kept.current = value;
  }, [value]);
  const keep = () => {
    const { draft: text, save: send } = now.current;
    if (text === kept.current) return;
    kept.current = text;
    void send(text).then((ok) => {
      if (!ok) kept.current = now.current.value;
    });
  };
  useEffect(() => () => keep(), []);
  return { draft, setDraft, keep, reset: () => setDraft(kept.current) };
}

// A field as tall as its text where the browser does not do it itself (field-sizing, Safari).
function fitted(field: HTMLTextAreaElement | null) {
  if (!field || CSS.supports('field-sizing', 'content')) return;
  field.style.height = 'auto';
  field.style.height = `${field.scrollHeight}px`;
}

function DateField({ line, now, onChange }: { line: ChecklistLine; now: number; onChange: (due: string) => Promise<boolean> }) {
  const field = useRef<HTMLInputElement>(null);
  const date = useDraft(line.due, onChange);
  const label = line.due ? dayWords(line.due, now, language()) : t('checklist.pick_date');
  return (
    <span className="ck-date">
      <button type="button" className="ck-act" onClick={() => {
        try {
          field.current?.showPicker();
        } catch {
          field.current?.focus();
        }
      }}><Glyph name="calendar" />{label}</button>
      <input ref={field} type="date" aria-label={t('checklist.date')} value={date.draft} onChange={(event) => date.setDraft(event.target.value)} onBlur={date.keep}
        onKeyDown={(event) => event.key === 'Enter' && date.keep()} />
      {line.due ? <button type="button" className="ck-act ck-clear" aria-label={t('checklist.no_date')} title={t('checklist.no_date')} onClick={() => { date.setDraft(''); void onChange(''); }}><Glyph name="close" /></button> : null}
    </span>
  );
}

export function LineRow({ line, data, now, open, onOpen }: { line: ShownLine; data: ChecklistData; now: number; open: boolean; onOpen: (open: boolean) => void }) {
  const { ops } = data;
  const [asking, setAsking] = useState(false);
  const alone = async (work: () => Promise<unknown>) => {
    if (asking) return;
    setAsking(true);
    await work();
    setAsking(false);
  };
  const title = useDraft(line.title, (text) => ops.edit(line, { title: text }));
  const note = useDraft(line.note, (text) => ops.edit(line, { note: text }));
  const keepTitle = () => (title.draft.trim() ? title.keep() : title.reset());
  // Closed from the keyboard, or as another line opens: its fields go without a blur.
  useEffect(() => {
    if (open) return;
    keepTitle();
    note.keep();
  }, [open]);
  const own = !line.source;
  const said = underTitle(line, now, line.waits ? data.asked(line) : '');
  // Among those of every project, a line says its own rather than its note or who did it.
  const placed = !!data.projects && !said?.tone && line.state !== 'running';
  const under = placed ? null : said;
  const talk = data.onTalk(line);
  const day = line.closing ? '' : line.state === 'done' ? agentTime(line.doneAt ?? 0, now / 1000) : line.due && !(data.projects && line.state === 'todo' && daysTo(line.due, now) === 0) ? dayWords(line.due, now, language()) : '';
  const late = line.state !== 'done' && !!line.due && daysTo(line.due, now) < 0;
  const hand = (to: Hands, root?: string) => void alone(async () => {
    keepTitle();
    note.keep();
    if (await ops.hand(line, to, root)) onOpen(false);
  });
  const onEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    onOpen(false);
  };
  return (
    <li className={`ck-line${open ? ' open' : ''}${line.state === 'done' ? ' done' : ''}`} data-line={lineKey(line)} aria-busy={asking || undefined} onKeyDown={open ? onEscape : undefined}>
      <div className="ck-top">
        <Mark line={line} onTick={() => void alone(() => ops.tick(line, line.state !== 'done'))} />
        {open ? (
          <span className="ck-title">
            {own ? <textarea ref={(field) => fitted(field)} rows={1} value={title.draft} maxLength={TITLE_MAX} aria-label={t('checklist.title_field')} onChange={(event) => title.setDraft(event.target.value.replace(/\n/g, ' '))} onBlur={keepTitle}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.blur();
              }} /> : <b className="ck-read">{line.title}</b>}
            {under?.tone ? <small className={under.tone}>{under.text}</small> : null}
          </span>
        ) : (
          <button type="button" className="ck-title" aria-expanded={false} onClick={() => onOpen(true)}>
            <span>{line.title}</span>
            {under ? <small className={under.tone}>{under.text}</small> : null}
            {placed ? <Where line={line} projects={data.projects} /> : null}
          </button>
        )}
        {line.artifact ? <button type="button" className="ck-doc" title={data.document(line)} onClick={() => data.onDocument(line)}><Glyph name="document" /><span>{data.document(line)}</span></button> : null}
        {day ? <span className={`ck-day${late ? ' late' : ''}`} title={late ? t('checklist.late') : undefined}>{day}</span> : null}
        {line.waits ? <button type="button" className="ck-answer" onClick={() => data.onAnswer(line)}>{t('checklist.answer')}</button> : null}
        {line.closing ? <button type="button" className="ck-answer" disabled={asking} onClick={() => void alone(() => ops.tick(line, true))}>{t('mytasks.close_it')}</button> : null}
        {line.state === 'todo' ? <span className="ck-hand-wide"><HandMenu line={line} data={data} onHand={hand} /></span> : null}
        {open ? <button type="button" className="ck-close" aria-expanded aria-label={t('checklist.close')} title={t('checklist.close')} onClick={() => onOpen(false)}><Glyph name="chevron" /></button> : null}
      </div>
      {open ? (
        <div className="ck-more">
          {data.projects ? <Where line={line} projects={data.projects} /> : null}
          {!own ? line.note ? <p className="ck-note">{line.note}</p> : null : <textarea ref={(field) => fitted(field)} className="ck-note" rows={2} value={note.draft} maxLength={20_000} placeholder={t('checklist.add_note')} aria-label={t('checklist.note')} onChange={(event) => note.setDraft(event.target.value)} onBlur={note.keep} />}
          <div className="ck-acts">
            {own && line.state !== 'done' ? <DateField line={line} now={now} onChange={(due) => ops.edit(line, { due })} /> : null}
            {line.closing ? <button type="button" className="ck-act" disabled={asking} onClick={() => void alone(() => ops.leave(line))}>{t('mytasks.leave')}</button> : null}
            {line.state === 'running' && !line.closing ? <button type="button" className="ck-act" disabled={asking} onClick={() => void alone(() => ops.take(line))}>{busy(line) ? t('checklist.take') : t('checklist.put_back')}</button> : null}
            {talk ? <button type="button" className="ck-act" onClick={talk}><Glyph name="chat" />{t('checklist.talk')}</button> : null}
            {own ? <button type="button" className="ck-act ck-remove" disabled={asking} onClick={() => void alone(() => ops.remove(line))}>{t('checklist.remove')}</button>
              : line.outsideLink ? <a className="ck-act" href={line.outsideLink} target="_blank" rel="noopener noreferrer"><Glyph name="external" />{t('mytasks.open_in', { tool: toolOf(line.source) })}</a> : null}
          </div>
          {line.state === 'todo' ? <div className="ck-hand-phone"><HandMenu line={line} data={data} onHand={hand} whole /></div> : null}
        </div>
      ) : null}
    </li>
  );
}

// The lines glide to their new place as one is ticked, handed or comes back; a new one fades in.
export function useGlide(list: RefObject<HTMLElement | null>) {
  const places = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-line]') ?? [])];
    const top = list.current?.getBoundingClientRect().top ?? 0;
    const now = new Map(rows.map((row) => [row.dataset.line!, row.getBoundingClientRect().top - top]));
    const before = places.current;
    places.current = now;
    if (!before || !rows[0]?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const row of rows) {
      const [from, to] = [before.get(row.dataset.line!), now.get(row.dataset.line!)!];
      if (from === undefined) row.animate([{ opacity: 0 }, { opacity: 1 }], 200);
      else if (Math.abs(from - to) > 1) row.animate([{ transform: `translateY(${from - to}px)` }, { transform: 'none' }], { duration: 250, easing: 'cubic-bezier(.23, 1, .32, 1)' });
    }
  });
}

export function Group({ title, count, tone, folded, onFold, children }: { title: string; count: number; tone?: 'late'; folded?: boolean; onFold?: () => void; children: ReactNode }) {
  if (!count) return null;
  const head = <>{title} <span>{count}</span></>;
  return (
    <section className={`ck-group${tone ? ` ${tone}` : ''}`} aria-label={title}>
      <h2>{onFold ? <button type="button" aria-expanded={!folded} onClick={onFold}><Glyph name="chevron" />{head}</button> : head}</h2>
      {folded ? null : children}
    </section>
  );
}

// The field a line is written in: the day it says shows before it is sent, a click on that day leaves it out.
// PLACE: which project it goes to, when lines of every project show.
export function AddLine({ ops, now, place }: { ops: Pick<ChecklistOps, 'add'>; now: number; place?: ReactNode }) {
  const [text, setText] = useState('');
  const [ignored, setIgnored] = useState(false);
  const [sending, setSending] = useState(false);
  const read = useDayReader();
  const said = !ignored && read && text.trim() ? read(text, new Date(now), language()) : null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    // Emptied at once, for the next line to be typed while this one goes; given back if it was refused.
    setText('');
    setIgnored(false);
    const line = ignored ? { title: text.trim(), due: '' } : (await loadReader().catch(() => null))?.(text, new Date(now), language()) ?? { title: text.trim(), due: '' };
    if (!(await ops.add(line.title, line.due))) setText((typed) => typed || text);
    setSending(false);
  };
  return (
    <form className="ck-add" onSubmit={(event) => void submit(event)}>
      <input type="text" value={text} placeholder={t('checklist.add_hint')} aria-label={t('checklist.add')} autoComplete="off" enterKeyHint="done" onChange={(event) => {
        setText(event.target.value);
        if (!event.target.value) setIgnored(false);
      }} />
      {said?.due ? <button type="button" className="ck-said" aria-label={t('checklist.leave_day', { day: dayWords(said.due, now, language()) })} title={t('checklist.leave_day', { day: dayWords(said.due, now, language()) })} onClick={() => setIgnored(true)}>{dayWords(said.due, now, language())}<Glyph name="close" /></button> : null}
      {place}
      <Button type="submit" tone="primary" className="ck-send" disabled={!text.trim() || sending} aria-label={t('checklist.add')} title={t('checklist.add')}><Glyph name="send" /></Button>
    </form>
  );
}

export function Empty({ ops, now, children }: { ops: Pick<ChecklistOps, 'add'>; now: number; children?: ReactNode }) {
  const [sending, setSending] = useState(false);
  const add = async (text: string) => {
    if (sending) return;
    setSending(true);
    const read = await loadReader().catch(() => null);
    const line = read?.(text, new Date(now), language()) ?? { title: text, due: '' };
    await ops.add(line.title, line.due);
    setSending(false);
  };
  return (
    <div className="ck-empty">
      <h2>{t('checklist.empty')}</h2>
      <p>{t('checklist.empty_note')}</p>
      {[t('checklist.example_friday'), t('checklist.example_compare'), t('checklist.example_meeting')].map((text) => <button key={text} type="button" disabled={sending} onClick={() => void add(text)}><Glyph name="plus" />{text}</button>)}
      {children}
    </div>
  );
}

const SKELETON = [62, 48, 71, 40];
export const LinesLoading = () => <div className="ck-loading" role="status" aria-busy="true" aria-label={t('home.loading')}>{SKELETON.map((width) => <i key={width} style={{ '--width': `${width}%` } as CSSProperties} />)}</div>;
// OPENED: the line open as the page shows, by its key.
export function ChecklistPage({ data, now: seconds, opened = null }: { data: ChecklistData; now: number; opened?: string | null }) {
  const now = seconds * 1000;
  const [open, setOpen] = useState<string | null>(opened);
  const [folded, setFolded] = useState(true);
  const [older, setOlder] = useState<ChecklistLine[]>([]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(opened), [opened]);
  useGlide(list);
  const { running, todo, done } = groupsOf<ShownLine>(withOlder(data.lines ?? [], older, data.removed));
  const rows = (lines: ShownLine[]) => <ul>{lines.map((line) => <LineRow key={lineKey(line)} line={line} data={data} now={now} open={open === lineKey(line)} onOpen={(on) => setOpen(on ? lineKey(line) : null)} />)}</ul>;
  const left = data.done - done.length;
  return (
    <div className="ck" ref={list}>
      {data.failed && !data.lines ? <div className="ck-empty" role="alert"><h2>{t('checklist.unread')}</h2><p>{t('checklist.unread_note')}</p></div>
        : data.lines === null ? <LinesLoading />
        : (
          <>
            <AddLine ops={data.ops} now={now} />
            {running.length + todo.length + data.done === 0 ? <Empty ops={data.ops} now={now} /> : null}
            <Group title={t('checklist.running')} count={running.length}>{rows(running)}</Group>
            <Group title={t('checklist.todo')} count={todo.length}>{rows(todo)}</Group>
            <Group title={t('checklist.done')} count={Math.max(data.done, done.length)} folded={folded} onFold={() => setFolded(!folded)}>
              {rows(done)}
              {left > 0 ? <Button tone="ghost" onClick={() => void data.ops.more().then((lines) => lines && setOlder(lines))}>{t('checklist.more_done', { n: String(left) })}</Button> : null}
            </Group>
          </>
        )}
    </div>
  );
}

export const openCount = (lines: ShownLine[] | null | undefined) => (lines ?? []).filter((line) => line.state !== 'done').length;

// In the chat, the line the companion's TOOL call wrote (#2108): as it is now, whatever became of it since, with Undo while it
// is still to do.
export function WrittenLine({ tool }: { tool: Message }) {
  const lists = useSelector(domains, (state) => state.checklist);
  const [asking, setAsking] = useState(false);
  const id = Number(/^added, line ([0-9]+):/.exec(tool.result ?? '')?.[1]) || 0;
  if (!id) return null;
  const line = lists?.lines.find((one) => one.id === id);
  const gone = !!lists?.removed.includes(id);
  const day = line?.due ? dayWords(line.due, Date.now(), language()) : '';
  const state = gone ? t('checklist.chat.gone') : line?.state === 'done' ? t('checklist.chat.done') : line?.state === 'running' ? t('checklist.chat.running') : day ? t('checklist.chat.added_day', { day }) : t('checklist.chat.added');
  return (
    <div className={`ck-written${gone ? ' gone' : ''}`}>
      <Glyph name={gone ? 'close' : 'check'} />
      <span><b>{line?.title ?? tool.line}</b><small>{state}</small></span>
      {line?.state === 'todo' ? <Button tone="ghost" disabled={asking} onClick={() => {
        setAsking(true);
        void removeWritten(id).finally(() => setAsking(false));
      }}>{t('checklist.undo')}</Button> : null}
    </div>
  );
}

const PART_SHOWN = 4;
// Beside the chat: the next lines, those under way after them. A line opens in its page.
export function ChecklistPart({ data, now, onOpen }: { data: ChecklistData; now: number; onOpen: (line: ShownLine) => void }) {
  const { running, todo } = groupsOf<ShownLine>(data.lines ?? []);
  return (
    <ul className="ck-part">
      {[...todo, ...running].slice(0, PART_SHOWN).map((line) => (
        <li key={lineKey(line)}>
          <button type="button" onClick={() => onOpen(line)}>
            {busy(line) ? <span className={`ck-run${waits(line) ? ' waits' : ''}`} role="img" aria-label={waits(line) ? t('checklist.asks') : t('checklist.working')} /> : <span className="ck-box" aria-hidden="true" />}
            <span>{line.title}</span>
            {line.due ? <small className={daysTo(line.due, now * 1000) < 0 ? 'late' : undefined}>{dayWords(line.due, now * 1000, language())}</small> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
