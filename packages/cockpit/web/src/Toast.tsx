import { type CSSProperties, useEffect, useLayoutEffect, useRef } from 'react';
import { Button } from './Button.tsx';
import { t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { useSelector } from './store.ts';
import { closeToast, failureParts, holdToasts, type Notice, ownWidths, type ToastAction, toastLift, toasts } from './toasts.ts';
import './Toast.css';

const FRONT = ['front', 'behind-1', 'behind-2'];
const LAY_EVERY_MS = 250;

// The page's messages (toast, toasts.ts), over everything: a pile that unfolds and stops its time under the pointer or
// the keyboard; a finger has no hover: its tap on the pile unfolds it, one elsewhere or on an action folds it back. It
// stands above whatever is marked data-foot (a chat's field, the buttons at the foot of a panel), looked at again while
// there is a message, as the page changes under it. Said by a line that is always there: a screen reader misses one that
// comes with its words.
export function Toast() {
  const { list, said, held } = useSelector(toasts, (state) => state);
  const pile = useRef<HTMLDivElement>(null);
  const over = useRef(false);
  const widths = useRef(new Map<number, number>());
  const shown = list.length > 0;

  useEffect(() => {
    const box = pile.current;
    if (!box) return undefined;
    const hold = () => holdToasts(over.current || !!document.activeElement?.closest('.toast-note:not(.out)'));
    const pointer = (on: boolean) => (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      over.current = on;
      hold();
    };
    const [enter, leave] = [pointer(true), pointer(false)];
    const tap = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') return;
      const on = event.target as Element;
      over.current = box.contains(on) && !on.closest('button');
      hold();
    };
    const left = () => queueMicrotask(hold);
    box.addEventListener('pointerenter', enter);
    box.addEventListener('pointerleave', leave);
    box.addEventListener('focusin', hold);
    box.addEventListener('focusout', left);
    document.addEventListener('pointerdown', tap, true);
    const stop = toasts.subscribe(() => {
      if (!toasts.get().list.length) over.current = false;
      queueMicrotask(hold);
    });
    return () => {
      box.removeEventListener('pointerenter', enter);
      box.removeEventListener('pointerleave', leave);
      box.removeEventListener('focusin', hold);
      box.removeEventListener('focusout', left);
      document.removeEventListener('pointerdown', tap, true);
      stop();
    };
  }, []);

  const lay = () => {
    const box = pile.current;
    const notes = [...(box?.children ?? [])] as HTMLElement[];
    const front = notes.find((note) => !note.classList.contains('out'));
    if (!box || !front) return;
    for (const note of notes) note.style.setProperty('--tall', `${note.offsetHeight}px`);
    widths.current = ownWidths(widths.current, notes.map((note) => ({ id: Number(note.dataset.id), width: note.offsetWidth, folded: note !== front && !box.classList.contains('open') })));
    const view = window.visualViewport;
    const page = { width: document.documentElement.clientWidth, height: window.innerHeight, floor: view ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0 };
    const feet = [...document.querySelectorAll('[data-foot]')].filter((foot) => getComputedStyle(foot).visibility === 'visible').map((foot) => foot.getBoundingClientRect());
    box.style.setProperty('--front', `${widths.current.get(Number(front.dataset.id))}px`);
    box.style.setProperty('--lift', `${toastLift(feet, { width: Math.max(...widths.current.values()), height: front.offsetHeight + (notes.length - 1) * 8 }, page)}px`);
  };
  useLayoutEffect(() => {
    const box = pile.current;
    if (!shown || !box) return;
    box.style.transition = 'none';
    lay();
    void box.offsetHeight;
    box.style.transition = '';
  }, [shown]);
  useLayoutEffect(lay, [list, held]);
  useEffect(() => {
    if (!shown) return undefined;
    const timer = setInterval(lay, LAY_EVERY_MS);
    return () => clearInterval(timer);
  }, [shown]);

  return (
    <>
      <div ref={pile} className={`toast-pile${held ? ' open' : ''}`}>
        {list.map((one, at) => <Note key={one.id} one={one} place={FRONT[list.slice(0, at).filter((before) => !before.out).length] ?? 'behind-2'} />)}
      </div>
      <div className="toast-said" role="status">{said}</div>
    </>
  );
}

function Note({ one, place }: { one: Notice; place: string }) {
  const [words, reason] = one.bad ? failureParts(one.text) : [one.text, ''];
  const button = ({ label, run }: ToastAction, className?: string) => (
    <Button tone="ghost" className={className} onClick={() => { closeToast(one.id); run(); }}>{label}</Button>
  );
  const acts = one.also || one.action || one.bad;
  return (
    <div className={`toast-note ${place}${one.bad ? ' bad' : ''}${acts ? '' : ' plain'}${one.out ? ' out' : ''}`} data-id={one.id} inert={one.out} style={{ '--life': `${one.life}ms` } as CSSProperties}>
      <span className="toast-mark" aria-hidden="true">
        <svg className={`toast-ring${one.life ? ' runs' : ''}`} viewBox="0 0 22 22"><circle cx="11" cy="11" r="9" /><circle cx="11" cy="11" r="9" /></svg>
        <Glyph name={one.bad ? 'alert' : 'check'} />
      </span>
      <span className="toast-words">{words}{reason ? <small>{reason}</small> : null}</span>
      {acts ? (
        <span className="toast-acts">
          {one.also ? button(one.also, 'also') : null}
          {one.action ? button(one.action) : null}
          {one.bad ? <Button tone="ghost" className="close" aria-label={t('card.close')} title={t('card.close')} onClick={() => closeToast(one.id)}><Glyph name="close" /></Button> : null}
        </span>
      ) : null}
    </div>
  );
}
