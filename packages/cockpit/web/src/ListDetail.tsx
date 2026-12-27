import { type ReactNode, useEffect, useRef } from 'react';
import { language } from './i18n.ts';
import { type IconName, Glyph } from './icons.tsx';
import { ProjectIcon } from './ProjectIcon.tsx';
import './ListDetail.css';

// omac — what À traiter and Agents share (#2015, docs/mockups/cockpit-iso.html): a list of rows beside the one picked.
// Wide, the list is 380 px and the detail a 640 px column at the centre of what is left; a phone shows one, then the other.

// A row: its project's icon, or LEAD; its title on two lines; under it what it is, META, in the citron when it WAITS on
// you; END on the right (how long it waits, how long it lives). Without ON_OPEN it is only read, dimmed. A message's (CUT): its
// title on one line, an EXCERPT under it, QUIET once it was read.
export function ListRow({ id, project = '', lead, title, full, excerpt, meta, waits, end, on, cut, quiet, onOpen }: {
  id: string; project?: string; lead?: ReactNode; title: string; full?: string; excerpt?: string; meta?: ReactNode; waits?: boolean; end?: ReactNode; on?: boolean; cut?: boolean; quiet?: boolean; onOpen?: () => void;
}) {
  const body = (
    <>
      <span className="ld-lead">{lead ?? (project ? <ProjectIcon name={project} size={20} labelled /> : null)}</span>
      <span className="ld-text">
        <span className="ld-title" title={full ?? title}>{title}</span>
        {excerpt ? <span className="ld-excerpt">{excerpt}</span> : null}
        {meta ? <span className={`ld-meta${waits ? ' warn' : ''}`}>{meta}</span> : null}
      </span>
      {end ? <span className="ld-end">{end}</span> : null}
    </>
  );
  if (!onOpen) return <div className="ld-row read" data-key={id}>{body}</div>;
  return <button type="button" className={`ld-row${on ? ' on' : ''}${cut ? ' cut' : ''}${quiet ? ' quiet' : ''}`} data-key={id} aria-current={on || undefined} onClick={onOpen}>{body}</button>;
}

// The list's element, its row PICKED kept in sight (J and K, a card opened from elsewhere): the list scrolls, never the page.
export function useRowInSight(picked: string) {
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = list.current?.getBoundingClientRect();
    const row = picked ? list.current?.querySelector(`.ld-row[data-key="${CSS.escape(picked)}"]`)?.getBoundingClientRect() : undefined;
    if (!box || !row) return;
    if (row.top < box.top) list.current!.scrollTop -= box.top - row.top;
    else if (row.bottom > box.bottom) list.current!.scrollTop += row.bottom - box.bottom;
  }, [picked]);
  return list;
}

// A group's name over its rows, and how many.
export const ListLabel = ({ label, count }: { label: string; count?: number }) => <div className="ld-label">{label}{count ? <span>{count}</span> : null}</div>;

// The list before what it holds is read: rows drawn as the real ones, grey bars that breathe.
export function ListLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} aria-busy="true">
      {[72, 56, 64].map((width) => (
        <div key={width} className="ld-row read">
          <span className="ld-lead"><i className="skeleton-bar" /></span>
          <span className="ld-text"><i className="skeleton-bar" style={{ width: `${width}%` }} /><i className="skeleton-bar" style={{ width: '40%' }} /></span>
        </div>
      ))}
    </div>
  );
}

// The head of the detail: its project, what it is or where it stands in a pill (its ICON, or a dot of its TONE), then what
// a view adds; END on the right.
export function DetailHead({ project, pill, icon, tone = '', end, children }: { project?: string; pill?: string; icon?: ReactNode; tone?: '' | 'warn' | 'accent' | 'good'; end?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ld-head">
      {project ? <><ProjectIcon name={project} size={20} /><span className="ld-project">{project}</span></> : null}
      {pill ? <span className={`ld-pill ${tone}`}>{icon ?? <span className={`dot ${tone}`} aria-hidden="true" />}<span>{pill}</span></span> : null}
      {children}
      {end ? <span className="ld-end">{end}</span> : null}
    </div>
  );
}

// Nothing in the detail: nothing waits, or what it reads could not be read (its ACTION tries again).
export function DetailEmpty({ icon = 'check', tone = 'good', title, note, action }: { icon?: IconName; tone?: 'good' | 'bad'; title: string; note?: string; action?: ReactNode }) {
  return (
    <div className="ld-empty">
      <span className={`ld-empty-icon ${tone}`} aria-hidden="true"><Glyph name={icon} /></span>
      <b>{title}</b>
      {note ? <small>{note}</small> : null}
      {action}
    </div>
  );
}

// The facts of a decision or an agent's last steps, a line each under hairlines: what each is by its icon, in the colour
// of its TONE when it is good or a risk.
export function Facts({ label, children }: { label: string; children: ReactNode }) {
  return <ul className="facts" aria-label={label}>{children}</ul>;
}
export const Fact = ({ icon, tone = '', children }: { icon?: IconName; tone?: '' | 'good' | 'warn' | 'bad'; children: ReactNode }) => (
  <li className={tone || undefined}>{icon ? <Glyph name={icon} /> : <span className="dot" aria-hidden="true" />}<span>{children}</span></li>
);

const UNITS = [['day', 86_400], ['hour', 3600], ['minute', 60]] as const;

// How long since AT, in short: 4 min, 2 h, 3 j; under a minute, 1 min.
export function shortAge(at: number, now: number): string {
  const seconds = Math.max(60, now - at);
  const [unit, size] = UNITS.find((one) => seconds >= one[1])!;
  return new Intl.NumberFormat(language() || [], { style: 'unit', unit, unitDisplay: 'short' }).format(Math.floor(seconds / size)).replace('\u202f', '\u00a0');
}
