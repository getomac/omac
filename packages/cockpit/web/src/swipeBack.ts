// On a phone, an open card closes with a swipe to the right: it follows the finger over the list,
// then slides away (or back) smoothly. A sideways scroll inside it (code, a table, the actions)
// keeps the gesture while it can still scroll left. The list it reveals stays still until the next card
// opens: dropping `swiped` earlier would replay its entrance slide under the user's eyes. A layer over the card that
// closes on its own ([data-swipe-back], e.g. a thread over the companion's chat) is what follows the finger then, the
// card staying still under it; closed, it hears a `swipe-back` event.
const PHONE = '(max-width: 599px)';
const SETTLE_MS = 220;

function scrollsLeft(target: Element | null, until: HTMLElement) {
  for (let element = target; element && element !== until; element = element.parentElement) {
    if (element.scrollWidth > element.clientWidth + 1 && element.scrollLeft > 0) return true;
  }
  return false;
}

export function followSwipeBack(detail: HTMLElement, close: () => void): () => void {
  const body = document.body.classList;
  const main = detail.parentElement;
  let state: 'idle' | 'maybe' | 'drag' | 'no' = 'idle';
  let startX = 0;
  let startY = 0;
  let startAt = 0;
  let shift = 0;
  let layer: HTMLElement | null = null;
  const moved = () => layer ?? detail;

  const reset = () => {
    for (const one of [detail, layer]) {
      if (!one) continue;
      one.style.transition = '';
      one.style.transform = '';
    }
    main?.classList.remove('peeking');
  };

  const start = (event: TouchEvent) => {
    state = 'idle';
    if (!matchMedia(PHONE).matches || !detail.hasAttribute('data-open') || body.contains('sheet') || event.touches.length !== 1) return;
    const target = event.target as Element;
    if (target.closest('textarea, input, select, .screen-term')) return;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    startAt = Date.now();
    shift = 0;
    layer = target.closest<HTMLElement>('[data-swipe-back]');
    state = scrollsLeft(target, detail) ? 'no' : 'maybe';
  };

  const move = (event: TouchEvent) => {
    if (state !== 'maybe' && state !== 'drag') return;
    const dx = event.touches[0].clientX - startX;
    const dy = event.touches[0].clientY - startY;
    if (state === 'maybe') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (dx <= 0 || dx < Math.abs(dy) * 1.5) {
        state = 'no';
        return;
      }
      state = 'drag';
      if (!layer) main?.classList.add('peeking');
      moved().style.transition = 'none';
    }
    event.preventDefault();
    shift = Math.max(0, dx);
    moved().style.transform = `translateX(${shift}px)`;
  };

  const end = () => {
    if (state !== 'drag') {
      state = 'idle';
      return;
    }
    state = 'idle';
    const speed = shift / Math.max(1, Date.now() - startAt);
    const target = moved();
    const closing = shift > target.clientWidth * 0.33 || (speed > 0.5 && shift > 40);
    target.style.transition = `transform ${SETTLE_MS}ms cubic-bezier(.25, 1, .5, 1)`;
    target.style.transform = closing ? 'translateX(100%)' : 'translateX(0)';
    const closed = layer;
    setTimeout(() => {
      if (closing) {
        (document.activeElement as HTMLElement | null)?.blur();
        if (closed) closed.dispatchEvent(new CustomEvent('swipe-back'));
        else {
          body.add('swiped');
          close();
        }
      }
      if (!closing || !closed) reset();
    }, SETTLE_MS);
  };

  detail.addEventListener('touchstart', start, { passive: true });
  detail.addEventListener('touchmove', move, { passive: false });
  detail.addEventListener('touchend', end);
  detail.addEventListener('touchcancel', end);
  return () => {
    detail.removeEventListener('touchstart', start);
    detail.removeEventListener('touchmove', move);
    detail.removeEventListener('touchend', end);
    detail.removeEventListener('touchcancel', end);
    reset();
  };
}
