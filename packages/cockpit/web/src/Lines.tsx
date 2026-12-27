import type { CSSProperties, MouseEvent, ReactNode, Ref } from 'react';
import { Glyph, type IconName } from './icons.tsx';
import './Lines.css';

// omac — what the cockpit's pages past To do and Agents are drawn with (#2022, docs/mockups/cockpit-iso-vues.html): no card,
// lines on hairlines with one strong information each, under a head that says what they are.

// The head of a list of lines: its icon (or MARK, a service's logo), its title, how many (WARN when they wait on you) or a
// NOTE, then the ACTION that leads further, on the right.
export function LinesHead({ icon, mark, title, count, warn, action }: { icon?: IconName; mark?: ReactNode; title: ReactNode; count?: ReactNode; warn?: boolean; action?: ReactNode }) {
  return (
    <header className="ln-head">
      {mark ?? (icon ? <Glyph name={icon} /> : null)}
      <h2 className="ln-title">{title}</h2>
      {count === undefined || count === '' ? null : <span className={`ln-count${warn ? ' warn' : ''}`}>{count}</span>}
      {action}
    </header>
  );
}

// Where a head leads: a view of the cockpit (a chevron), or another service (OUT, an arrow going out).
export const LinesMore = ({ label, out = false, onClick }: { label: string; out?: boolean; onClick: () => void }) => (
  <button type="button" className={`ln-more${out ? ' out' : ''}`} onClick={onClick}>{label}<Glyph name={out ? 'external' : 'chevron'} /></button>
);

// A line: what it is about (LEAD, an icon; or BAR, a colour), its title cut on one line, whole in its tooltip, SUB under
// it, then TAG (it waits on you) and END (an age, a time). TIGHT: 38 px, a title alone. OFF: over, dimmed.
export function Line({ lead, bar, title, full, sub, tag, end, tight, off, on, onClick }: {
  lead?: ReactNode; bar?: string; title: ReactNode; full?: string; sub?: ReactNode; tag?: ReactNode; end?: ReactNode; tight?: boolean; off?: boolean; on?: boolean; onClick?: () => void;
}) {
  const className = ['ln', tight ? 'tight' : '', off ? 'off' : '', on ? 'on' : ''].filter(Boolean).join(' ');
  const body = (
    <>
      {bar ? <span className="ln-bar" style={{ '--c': bar } as CSSProperties} /> : null}
      {lead}
      <span className="ln-text">
        <b title={full ?? (typeof title === 'string' ? title : undefined)}>{title}</b>
        {sub ? <small>{sub}</small> : null}
      </span>
      {tag ? <span className="ln-tag">{tag}</span> : null}
      {end ? <span className="ln-end">{end}</span> : null}
    </>
  );
  return onClick ? <button type="button" className={className} onClick={onClick}>{body}</button> : <div className={className}>{body}</div>;
}

// A fact in a line: what it is, then its value on the right, cut on one line, whole in TITLE. It leads somewhere with an
// HREF (another page, an arrow going out) or ONCLICK, which may unfold what is under it (EXPANDED).
export function KeyLine({ label, title, href, onClick, expanded, children }: { label: string; title?: string; href?: string; onClick?: (event: MouseEvent) => void; expanded?: boolean; children: ReactNode }) {
  const body = <><span>{label}</span><span className="ln-value">{children}{href ? <Glyph name="external" /> : null}</span></>;
  if (href) return <a className="ln-kv" href={href} target="_blank" rel="noopener noreferrer" title={title}>{body}</a>;
  return onClick ? <button type="button" className="ln-kv" title={title} aria-expanded={expanded} onClick={onClick}>{body}</button> : <div className="ln-kv" title={title}>{body}</div>;
}

// The search of a view, the same everywhere: Escape empties it, then ONESCAPE.
export function SearchField({ value, placeholder, onChange, label = placeholder, hint, field, onEscape }: {
  value: string; placeholder: string; onChange: (value: string) => void; label?: string; hint?: string; field?: Ref<HTMLInputElement>; onEscape?: () => void;
}) {
  return (
    <label className="find-field">
      <Glyph name="search" />
      <input ref={field} type="search" value={value} placeholder={placeholder} aria-label={label} autoComplete="off" autoCapitalize="off" spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          onChange('');
          onEscape?.();
        }} />
      {hint ? <kbd>{hint}</kbd> : null}
    </label>
  );
}

// On or off: the cockpit's one switch.
export function Toggle({ on, label, title, onChange, disabled }: { on: boolean; label: string; title?: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return <button type="button" className={`tgl${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} title={title} disabled={disabled} onClick={() => onChange(!on)} />;
}
