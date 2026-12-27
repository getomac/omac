import { type ReactNode, createContext, useCallback, useContext, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import { QuotaWeek } from './QuotaCard.tsx';
import { useSelector } from './store.ts';
import { fold as foldGroup, isFolded, ui } from './ui.ts';
import './SidePanel.css';

// omac — the panel beside the rail (#2010, docs/mockups/cockpit-iso.html), wide only: 300 px that show what is open in the
// rail, a project's threads and pages or a view's own list and filters. The rail, the panel and the page touch, each
// parted from the next by a hairline. What it holds is drawn by the page itself, which keeps its state and its data: PanelContent
// sets it in the panel through a portal. Folded, the page takes the whole width and its bar keeps a button to open it again
// (PanelToggle). Which page has a panel is the route's (panelOf, route.ts).

export const PANEL_WIDTH = 300;
const RAIL_WIDTH = 62;

type Place = { host: HTMLElement | null; shown: boolean; folded: boolean; fold: (folded: boolean) => void };
const PanelPlace = createContext<Place>({ host: null, shown: false, folded: false, fold: () => {} });

// What stands on the left of the page, in pixels (0 out of a sheet): a column measures the room it has (PanelGrip.tsx).
export function usePanelAside(): number {
  const { shown, folded, host } = useContext(PanelPlace);
  return shown && host ? RAIL_WIDTH + (folded ? 0 : PANEL_WIDTH) : 0;
}

// Opens the panel if it is folded, then does THEN once what it holds can take the focus.
export function usePanelUnfold() {
  const { folded, fold } = useContext(PanelPlace);
  return useCallback((then: () => void) => {
    if (!folded) return then();
    fold(false);
    requestAnimationFrame(() => requestAnimationFrame(then));
  }, [folded, fold]);
}

// The sheet: the panel (SHOWN when the page has one) and the page beside it. FOOT: what the panel's foot holds, the week's
// usage by default (a demo gives its own).
export function PanelSheet({ id, shown, folded, onFold, foot, children }: { id?: string; shown: boolean; folded: boolean; onFold: (folded: boolean) => void; foot?: ReactNode; children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const place = useMemo(() => ({ host, shown, folded, fold: onFold }), [host, shown, folded, onFold]);
  return (
    <PanelPlace.Provider value={place}>
      <div id={id} className="sheet-page">
        {shown ? (
          <aside className={`side-panel${folded ? ' folded' : ''}`} aria-label={t('panel.side')} inert={folded}>
            <div className="sp-in">
              <div className="sp-host" ref={setHost} />
              <div className="sp-foot">{foot ?? <QuotaWeek />}</div>
            </div>
          </aside>
        ) : null}
        {children}
      </div>
    </PanelPlace.Provider>
  );
}

// What is drawn while OFF has no part of the panel: a view stays mounted, hidden, under the task or the page open over it.
export function PanelScope({ off, children }: { off: boolean; children: ReactNode }) {
  const place = useContext(PanelPlace);
  const none = useMemo(() => ({ ...place, host: null }), [place]);
  return <PanelPlace.Provider value={off ? none : place}>{children}</PanelPlace.Provider>;
}

// A page's own part of the panel: its head (its title, or HEAD in its place; TOOLS before the fold button), then its rows.
export function PanelContent({ title, head, tools, children }: { title: string; head?: ReactNode; tools?: ReactNode; children: ReactNode }) {
  const { host, fold } = useContext(PanelPlace);
  if (!host) return null;
  return createPortal(
    <>
      <header className="sp-head">
        {head ?? <b title={title}>{title}</b>}
        <span className="sp-tools">
          {tools}
          <button type="button" className="sp-tool" aria-label={t('panel.fold')} title={t('panel.fold')} aria-expanded="true" onClick={() => fold(true)}><Glyph name="panel" /></button>
        </span>
      </header>
      <div className="sp-body">{children}</div>
    </>,
    host,
  );
}

// The button that opens the panel again, first in the page's bar: only while it is folded.
export function PanelToggle() {
  const { shown, folded, fold } = useContext(PanelPlace);
  if (!shown || !folded) return null;
  return <button type="button" className="sp-tool sp-open" aria-label={t('panel.unfold')} title={t('panel.unfold')} aria-expanded="false" onClick={() => fold(false)}><Glyph name="panel" /></button>;
}

// A line of the panel: its icon (or LEAD), its NUMBER in grey, its name cut to one line, its count (WARN when it waits on you).
export function PanelRow({ icon, lead, number, label, count, warn, on, title, onClick }: { icon?: IconName; lead?: ReactNode; number?: string; label: string; count?: ReactNode; warn?: boolean; on?: boolean; title?: string; onClick: () => void }) {
  return (
    <button type="button" className={`sp-row${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} title={title ?? label} onClick={onClick}>
      {lead ?? (icon ? <Glyph name={icon} /> : null)}
      {number ? <small className="sp-num">{number}</small> : null}
      <span className="sp-name">{label}</span>
      {count ? <span className={`sp-n${warn ? ' warn' : ''}`}>{count}</span> : null}
    </button>
  );
}

// A group of lines under its label and its COUNT; ID given, it folds, and stays as you left it on this device. TOOLS: its buttons, beside the label.
// DROP: what its label means to a line dragged onto it (data-drop), folded or not.
export function PanelGroup({ id, label, count, tools, drop, children }: { id?: string; label: string; count?: number; tools?: ReactNode; drop?: string; children: ReactNode }) {
  const key = `panel:${id}`;
  const folded = useSelector(ui, (state) => !!id && isFolded(state.folded, key));
  const toggle = useCallback(() => foldGroup(key), [key]);
  return (
    <section className={`sp-group${folded ? ' shut' : ''}`} aria-label={label}>
      <div className="sp-lab" data-drop={drop}>
        {id ? <button type="button" className="sp-fold" aria-expanded={!folded} onClick={toggle}><span>{label}</span><Glyph name="chevron" /></button> : <span className="sp-fold">{label}</span>}
        {tools}
        {count ? <span className="sp-n">{count}</span> : null}
      </div>
      {folded ? null : children}
    </section>
  );
}

// What a group says when it holds nothing.
export const PanelQuiet = ({ children }: { children: ReactNode }) => <p className="sp-quiet">{children}</p>;
