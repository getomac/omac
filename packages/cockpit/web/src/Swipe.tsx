import { type ReactNode, useEffect, useRef } from 'react';

const SWIPE_SHARE = 0.4;

export type SwipeSpec = { label: string; tone?: string; run: () => Promise<unknown> | unknown };

type Props = { swipe: SwipeSpec; removing: boolean; children: ReactNode };

export function Swipe({ swipe, removing, children }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const latest = useRef({ swipe, removing });
  latest.current = { swipe, removing };

  useEffect(() => {
    const box = wrap.current;
    const card = box?.querySelector<HTMLElement>('.card');
    if (!box || !card) return;
    let start: { x: number; y: number } | null = null;
    let axis: 'x' | 'y' | null = null;
    let dx = 0;
    let swiped = false;
    const slide = (x: number, eased: boolean) => {
      card.style.transition = eased ? 'transform .2s ease-out' : 'none';
      card.style.transform = x ? `translateX(${x}px)` : '';
    };
    const springBack = () => {
      slide(0, true);
      setTimeout(() => box.classList.remove('swiping'), 200);
    };
    const onStart = (event: TouchEvent) => {
      start = latest.current.removing || event.touches.length !== 1 ? null : { x: event.touches[0].clientX, y: event.touches[0].clientY };
      axis = null;
      dx = 0;
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const moveX = event.touches[0].clientX - start.x;
      const moveY = event.touches[0].clientY - start.y;
      if (!axis && Math.abs(moveX) + Math.abs(moveY) > 10) axis = Math.abs(moveX) > Math.abs(moveY) * 1.5 && moveX < 0 ? 'x' : 'y';
      if (axis !== 'x') return;
      event.preventDefault();
      event.stopPropagation();
      dx = Math.min(0, moveX);
      box.classList.add('swiping');
      slide(dx, false);
    };
    const onEnd = () => {
      if (axis !== 'x') {
        start = null;
        return;
      }
      start = null;
      axis = null;
      swiped = true;
      setTimeout(() => (swiped = false), 400);
      if (-dx < card.offsetWidth * SWIPE_SHARE) return springBack();
      slide(-card.offsetWidth, true);
      setTimeout(() => {
        void Promise.resolve(latest.current.swipe.run()).then((result) => {
          if (result === null) springBack();
        });
      }, 200);
    };
    const onCancel = () => {
      dx = 0;
      onEnd();
    };
    const swallowClick = (event: Event) => {
      if (!swiped) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    card.addEventListener('touchstart', onStart, { passive: true });
    card.addEventListener('touchmove', onMove, { passive: false });
    card.addEventListener('touchend', onEnd);
    card.addEventListener('touchcancel', onCancel);
    card.addEventListener('click', swallowClick, true);
    return () => {
      card.removeEventListener('touchstart', onStart);
      card.removeEventListener('touchmove', onMove);
      card.removeEventListener('touchend', onEnd);
      card.removeEventListener('touchcancel', onCancel);
      card.removeEventListener('click', swallowClick, true);
    };
  }, []);

  return (
    <div ref={wrap} className={`swipe${swipe.tone ? ` ${swipe.tone}` : ''}`}>
      <div className="swipe-under" aria-hidden="true">
        {swipe.label}
      </div>
      {children}
    </div>
  );
}
