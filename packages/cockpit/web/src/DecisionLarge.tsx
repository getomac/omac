import { type ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { t } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import './DecisionLarge.css';

// A decision in large (#2083), over the page: what it is and since when, the decisions before and after it, then the card
// whole (CHILDREN, a DecisionCard in large) with its gestures at the foot; a phone gives it the whole screen. Left and
// right go from one to the other, except in a field or among answers; Tab stays inside; Escape, the cross or the page
// around close it. ONFIELD opens it on the text to write.
export type DecisionPlace = { index: number; count: number; step: (by: number) => void };

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, [tabindex="0"]';
const BEHIND = '#side-col, #main, #phone-tabs';
const inItsOwn = (target: Element) => target.closest('input, textarea, select, [contenteditable="true"], [role="radiogroup"]') !== null;
const asking = () => document.getElementById('ask-overlay') !== null;

function HeadButton({ icon, label, ...rest }: { icon: IconName; label: string; className?: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} {...rest}><Glyph name={icon} /></button>;
}

export function DecisionLarge({ id, title, kind, tone = 'warn', since, place, onField = false, onClose, children }: {
  id: string; title: string; kind: ReactNode; tone?: string; since?: string; place?: DecisionPlace; onField?: boolean; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    const box = dialog.current;
    if (!box || asking()) return;
    const target = event.target as Element;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.isComposing;
    if (event.key === 'Escape' && !event.isComposing) onClose();
    else if (place && plain && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !inItsOwn(target)) place.step(event.key === 'ArrowLeft' ? -1 : 1);
    else if (event.key === 'Tab') {
      const stops = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((one) => one.getClientRects().length > 0);
      const at = stops.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? at > 0 : at >= 0 && at < stops.length - 1) return;
      if (!event.shiftKey && at < 0 && box.contains(document.activeElement)) return;
      stops[event.shiftKey ? stops.length - 1 : 0]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event);
    // The page's own keys (J and K, an answer's letter) are not for the card over it.
    const hold = (event: KeyboardEvent) => {
      if (!asking() && !event.metaKey && !event.ctrlKey) event.stopPropagation();
    };
    const behind = [...document.querySelectorAll<HTMLElement>(BEHIND)].filter((one) => !one.inert);
    behind.forEach((one) => (one.inert = true));
    document.addEventListener('keydown', onKey, true);
    document.body.addEventListener('keydown', hold);
    return () => {
      behind.forEach((one) => (one.inert = false));
      document.removeEventListener('keydown', onKey, true);
      document.body.removeEventListener('keydown', hold);
    };
  }, []);
  useEffect(() => {
    const field = onField ? dialog.current?.querySelector<HTMLTextAreaElement>('.decision-card textarea, .decision-card input') : null;
    if (!field) {
      // Going on from one to the next by its buttons keeps the focus there.
      if (!dialog.current?.querySelector('.decision-dialog-steps')?.contains(document.activeElement)) dialog.current?.focus();
      return;
    }
    field.focus();
    field.setSelectionRange?.(field.value.length, field.value.length);
    field.scrollIntoView({ block: 'center' });
  }, [id, onField]);
  // The keyboard takes part of it: the field written in stays in sight.
  useEffect(() => {
    if (!dialog.current) return undefined;
    const kept = new ResizeObserver(() => {
      const field = document.activeElement;
      if (field?.matches('textarea, input') && dialog.current?.contains(field)) field.scrollIntoView({ block: 'nearest' });
    });
    kept.observe(dialog.current);
    return () => kept.disconnect();
  }, []);
  return createPortal(
    <div className="decision-scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={dialog} className="decision-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <header className="decision-dialog-head">
          <span className={`dot ${tone}`} aria-hidden="true" />
          <span className="decision-dialog-kind">{kind}</span>
          {since ? <time>{since}</time> : null}
          {place && place.count > 1 ? (
            <span className="decision-dialog-steps">
              <HeadButton icon="back" label={t('card.previous')} disabled={place.index <= 0} onClick={() => place.step(-1)} />
              <span aria-live="polite">{t('card.position', { at: place.index + 1, n: place.count })}</span>
              <HeadButton icon="forward" label={t('card.next')} disabled={place.index >= place.count - 1} onClick={() => place.step(1)} />
            </span>
          ) : null}
          <HeadButton icon="close" label={t('card.close')} className="decision-dialog-close" onClick={onClose} />
        </header>
        <div key={id} className="decision-dialog-card">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
