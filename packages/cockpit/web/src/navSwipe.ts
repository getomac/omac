// Swipe right to reveal navigation over the current view, left to dismiss it.
// Let go past a third of its width (or with a flick) to finish the gesture.
// A task open (`#detail[data-open]`, whose swipe to the right closes it), a field, the
// card swipe (to the left, its own) and a sideways scroll that can still go left keep their gestures.
const PHONE = '(max-width: 899px)';

function scrollsLeft(target: Element | null) {
  for (let element = target; element && element !== document.body; element = element.parentElement) {
    if (element.scrollWidth > element.clientWidth + 1 && element.scrollLeft > 0) return true;
  }
  return false;
}

export function followNavSwipe(drawer: HTMLElement, veil: HTMLElement, isOpen: () => boolean, setOpen: (open: boolean) => void): () => void {
  const body = document.body.classList;
  let state: 'idle' | 'maybe' | 'drag' | 'no' = 'idle';
  let opening = true;
  let startX = 0;
  let startY = 0;
  let startAt = 0;
  let shift = 0;

  const layers = [drawer, veil];
  const clear = () => {
    for (const layer of layers) {
      layer.classList.remove('dragging');
      layer.style.removeProperty('--nav-progress');
    }
  };

  const start = (event: TouchEvent) => {
    if (state === 'drag') clear();
    state = 'idle';
    if (!matchMedia(PHONE).matches || document.getElementById('detail')?.hasAttribute('data-open') || body.contains('sheet') || body.contains('home-menu-open') || event.touches.length !== 1) return;
    const target = event.target as Element;
    if (target.closest('textarea, input, select, .screen-term')) return;
    opening = !isOpen();
    if (opening && scrollsLeft(target)) return;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    startAt = Date.now();
    shift = 0;
    state = 'maybe';
  };

  const move = (event: TouchEvent) => {
    if (state !== 'maybe' && state !== 'drag') return;
    const dx = event.touches[0].clientX - startX;
    const dy = event.touches[0].clientY - startY;
    if (state === 'maybe') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if ((opening ? dx <= 0 : dx >= 0) || Math.abs(dx) < Math.abs(dy) * 1.5) {
        state = 'no';
        return;
      }
      state = 'drag';
      for (const layer of layers) layer.classList.add('dragging');
    }
    event.preventDefault();
    const width = drawer.offsetWidth;
    shift = Math.min(width, Math.max(0, opening ? dx : -dx));
    const progress = opening ? shift / width : 1 - shift / width;
    for (const layer of layers) layer.style.setProperty('--nav-progress', String(progress));
  };

  const end = (event: TouchEvent) => {
    if (state !== 'drag') {
      state = 'idle';
      return;
    }
    state = 'idle';
    const speed = shift / Math.max(1, Date.now() - startAt);
    const moved = shift > drawer.offsetWidth / 3 || (speed > 0.5 && shift > 40);
    // The class goes with the styles, in one frame: the drawer's own transition carries it from the finger to where it rests.
    const open = event.type !== 'touchcancel' && moved ? opening : !opening;
    for (const element of layers) element.classList.toggle('open', open);
    body.toggle('nav-open', open);
    clear();
    setOpen(open);
  };

  document.addEventListener('touchstart', start, { passive: true });
  document.addEventListener('touchmove', move, { passive: false });
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
  return () => {
    document.removeEventListener('touchstart', start);
    document.removeEventListener('touchmove', move);
    document.removeEventListener('touchend', end);
    document.removeEventListener('touchcancel', end);
    clear();
  };
}
