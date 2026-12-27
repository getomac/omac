import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { t } from './i18n.ts';
import { usePanelAside } from './SidePanel.tsx';
import { type Edge, PANEL_EDGE, PANEL_STEP, clampWidth, keeper, readWidth, writeWidth } from './panelWidth.ts';

// The left edge of a column (`edge`: the panel that slides over the page by default, the context beside an open task):
// dragged (mouse, touch or pen) or moved with the arrows, it sets the column's width (its CSS variable on the page), kept
// in this browser; a double click goes back to the default.
export function PanelGrip({ edge = PANEL_EDGE }: { edge?: Edge }) {
  const aside = usePanelAside();
  const kept = () => {
    const store = keeper();
    return clampWidth(edge, store ? readWidth(edge, store) : edge.initial, window.innerWidth, aside);
  };
  const [width, setWidth] = useState(kept);
  const drag = useRef<{ right: number; id: number } | null>(null);

  useEffect(() => document.documentElement.style.setProperty(edge.variable, `${width}px`), [edge, width]);
  // A narrower window brings a width beyond its maximum back within it.
  useEffect(() => {
    const fit = () => setWidth((now) => clampWidth(edge, now, window.innerWidth, aside));
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [edge, aside]);
  // The panel beside the rail folded or opened: the width kept, as far as the room left allows.
  useEffect(() => setWidth(kept()), [aside]);

  const settle = (next: number) => {
    const clamped = clampWidth(edge, next, window.innerWidth, aside);
    setWidth(clamped);
    return clamped;
  };
  const keep = (next: number) => {
    const store = keeper();
    if (store) try { writeWidth(edge, store, next); } catch {}
  };

  const grab = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const panel = event.currentTarget.closest(edge.anchor);
    if (!panel) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { right: panel.getBoundingClientRect().right, id: event.pointerId };
    document.body.classList.add('panel-resizing');
  };
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    settle(drag.current.right - event.clientX);
  };
  const release = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    document.body.classList.remove('panel-resizing');
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    keep(width);
  };
  const reset = () => keep(settle(edge.initial));
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowLeft: width + PANEL_STEP, ArrowRight: width - PANEL_STEP, Home: edge.min, End: edge.max(window.innerWidth, aside) };
    if (!(event.key in moves)) return;
    event.preventDefault();
    keep(settle(moves[event.key]));
  };

  return (
    <div
      className="panel-grip"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('panel.resize')}
      aria-valuenow={width}
      aria-valuemin={edge.min}
      aria-valuemax={edge.max(window.innerWidth, aside)}
      tabIndex={0}
      title={t('panel.resize')}
      onPointerDown={grab}
      onPointerMove={follow}
      onPointerUp={release}
      onPointerCancel={release}
      onDoubleClick={reset}
      onKeyDown={step}
    />
  );
}
