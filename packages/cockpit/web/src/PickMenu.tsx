import { type CSSProperties, type KeyboardEvent as Keys, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Glyph, type IconName } from './icons.tsx';
import './PickMenu.css';

export type Pick = { value: string; label: string; hint?: string; group?: string; disabled?: boolean };

const GAP = 4;
const MARGIN = 8;

// The menu's life: it closes on the next click outside it, Escape, a scroll of the page (its own scroll keeps it) or a
// resize (not the one a phone's keyboard makes, up for a field of the menu); laid on the page under its button, above it when there is more room there, kept inside the window. `shape`
// changes when what it shows does, so it is placed again. `beside`: the selector of the bar the button is in, to lay the menu
// at that bar's right instead, level with the button.
export function useFloating(open: boolean, close: () => void, shape: string, beside = '') {
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // The path the event took, kept when a choice re-renders the menu and its button leaves the page.
    const outside = (event: Event) => !!menu.current && !event.composedPath().includes(menu.current) && close();
    // Escape taken here, so that what listens on the window under the menu (a full width view) keeps its state.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
    };
    document.addEventListener('click', outside);
    document.addEventListener('keydown', escape);
    const resized = () => !(menu.current?.contains(document.activeElement) && window.matchMedia?.('(pointer: coarse)').matches) && close();
    window.addEventListener('resize', resized);
    document.addEventListener('scroll', outside, true);
    return () => {
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', resized);
      document.removeEventListener('scroll', outside, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !toggle.current || !menu.current) return;
    const at = toggle.current.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = menu.current;
    const bar = beside ? toggle.current.closest(beside) : null;
    if (bar) {
      setPlace({ left: bar.getBoundingClientRect().right + MARGIN, top: Math.max(MARGIN, Math.min(at.top, innerHeight - height - MARGIN)), maxHeight: innerHeight - 2 * MARGIN });
      return;
    }
    const below = innerHeight - at.bottom - GAP - MARGIN;
    const above = at.top - GAP - MARGIN;
    const left = Math.max(MARGIN, Math.min(at.left, innerWidth - MARGIN - width));
    setPlace(height <= below || below >= above ? { top: at.bottom + GAP, left, maxHeight: below } : { bottom: innerHeight - at.top + GAP, left, maxHeight: above });
  }, [open, shape]);
  const hide = () => setPlace({ visibility: 'hidden' });
  return { place, toggle, menu, hide };
}

// The keyboard of a floating menu (useFloating's): the one chosen, else its first choice, else its first line, has the focus as it opens and
// as SHAPE changes; up and down go through them, Tab leaves, and closed it gives the focus back to its button.
export function useMenuKeys(open: boolean, close: () => void, { place, toggle, menu }: Omit<ReturnType<typeof useFloating>, 'hide'>, shape = '') {
  useEffect(() => {
    if (!open) return undefined;
    const button = toggle.current;
    const host = menu.current;
    return () => {
      if (!document.activeElement || document.activeElement === document.body || host?.contains(document.activeElement)) button?.focus();
    };
  }, [open]);
  const shown = open && place.visibility !== 'hidden';
  useEffect(() => {
    if (!shown) return;
    const first = (role: string) => menu.current?.querySelector<HTMLElement>(role);
    (first('[aria-checked="true"]') ?? first('[role="menuitemradio"]') ?? first('[role="menuitem"]:not(:disabled)'))?.focus();
  }, [shown, shape]);
  return (event: Keys) => {
    if (event.key === 'Tab') return close();
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return undefined;
    event.preventDefault();
    const lines = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    const at = lines.indexOf(document.activeElement as HTMLElement);
    return lines[(at + (event.key === 'ArrowDown' ? 1 : -1) + lines.length) % lines.length]?.focus();
  };
}

// The choices of one pick, the chosen one ticked (under a small label where its group starts, when picks have groups).
function PickChoices({ picks, value, onPick }: { picks: Pick[]; value: string; onPick: (value: string) => void }) {
  return (
    <>
      {picks.map((pick, i) => [
        pick.group && pick.group !== picks[i - 1]?.group ? <span key={`group:${pick.group}`} className="pick-group" role="presentation">{pick.group}</span> : null,
        <button key={pick.value} type="button" role="menuitemradio" aria-checked={pick.value === value} disabled={pick.disabled} onClick={() => onPick(pick.value)}>
          <span className="pick-label">
            {pick.label}
            {pick.hint ? <small>{pick.hint}</small> : null}
          </span>
          {pick.value === value ? <Glyph name="check" className="pick-check" /> : null}
        </button>,
      ])}
    </>
  );
}

// A choice as a button: its icon and what is chosen, a chevron; pressed, the choices float in a menu on the ⋯ menu's
// surface, laid on the page itself (fixed, in <body>) so a panel that scrolls never clips it. A choice closes it. `lead`
// is the choice that matters most, a tinted pill.
export function PickMenu({ label, icon, value, picks, onPick, lead = false }: {
  label: string;
  icon?: IconName;
  value: string;
  picks: Pick[];
  onPick: (value: string) => void;
  lead?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { place, toggle, menu, hide } = useFloating(open, () => setOpen(false), '');
  const current = picks.find((pick) => pick.value === value) ?? picks[0];
  return (
    <div className={`pick${open ? ' open' : ''}`}>
      <button
        ref={toggle}
        type="button"
        className={`pick-toggle${lead ? ' lead' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label} : ${current?.label ?? ''}`}
        title={label}
        onClick={(event) => {
          event.stopPropagation();
          flushSync(() => {
            hide();
            setOpen(!open);
          });
        }}
      >
        {icon ? <Glyph name={icon} /> : null}
        <span className="pick-value">{current?.label ?? ''}</span>
        <Glyph name="chevron" className="pick-chevron" />
      </button>
      {open
        ? createPortal(
            <div ref={menu} className="more-menu pick-menu" role="menu" aria-label={label} style={place} onClick={() => setOpen(false)}>
              <PickChoices picks={picks} value={current?.value ?? ''} onPick={onPick} />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export type PickLayer = { key: string; label: string; icon: IconName; value: string; picks: Pick[]; onPick: (value: string) => void };

// Several picks behind one button (the agent's settings in the Dashboard's box): its icon and a summary of what is
// chosen; pressed, a menu lists each setting with its value, and a setting opens its choices in the same menu, with a
// way back. A choice made goes back to the list, so the next one is a tap away; a click outside closes it.
export function PickLayers({ label, icon, summary, layers }: { label: string; icon: IconName; summary: string; layers: PickLayer[] }) {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState('');
  const { place, toggle, menu, hide } = useFloating(open, () => setOpen(false), level);
  const layer = layers.find((one) => one.key === level);
  const valueOf = (one: PickLayer) => (one.picks.find((pick) => pick.value === one.value) ?? one.picks[0])?.label ?? '';
  return (
    <div className={`pick${open ? ' open' : ''}`}>
      <button
        ref={toggle}
        type="button"
        className="pick-toggle lead"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label} : ${summary}`}
        title={label}
        onClick={(event) => {
          event.stopPropagation();
          flushSync(() => {
            hide();
            setLevel('');
            setOpen(!open);
          });
        }}
      >
        <Glyph name={icon} />
        <span className="pick-value">{summary}</span>
        <Glyph name="chevron" className="pick-chevron" />
      </button>
      {open
        ? createPortal(
            <div ref={menu} className="more-menu pick-menu pick-layers" role="menu" aria-label={layer?.label ?? label} style={place}>
              {layer ? (
                <>
                  <button type="button" className="pick-back" onClick={() => setLevel('')}>
                    <Glyph name="back" />
                    {layer.label}
                  </button>
                  <PickChoices picks={layer.picks} value={layer.value} onPick={(value) => { layer.onPick(value); setLevel(''); }} />
                </>
              ) : (
                layers.map((one) => (
                  <button key={one.key} type="button" className="pick-layer" data-layer={one.key} aria-haspopup="menu" onClick={() => setLevel(one.key)}>
                    <Glyph name={one.icon} />
                    <span className="pick-label">{one.label}</span>
                    <span className="pick-now">{valueOf(one)}</span>
                    <Glyph name="chevron" className="pick-next" />
                  </button>
                ))
              )}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
