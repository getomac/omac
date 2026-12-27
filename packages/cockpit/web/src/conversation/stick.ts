export const NEAR_END = 80;

// Whether a conversation stays at its end after a scroll: one that is there leaves it once it
// is NEAR_END away; one you left (a wheel, a finger or a key upwards, however short) comes back
// only when you scroll down to it, so the text an agent streams never pulls you back meanwhile.
export function staysAtEnd(stuck: boolean, distance: number, movedDown: boolean): boolean {
  if (stuck) return distance < NEAR_END;
  return movedDown && distance < NEAR_END;
}

// Whether the user's own scroll, by MOVED px (down when positive), leaves the end the conversation keeps to. While it GLIDES
// there the end may be far (DISTANCE): only going up leaves it, scrolling down with it does not.
export const leavesEnd = ({ gliding, moved, distance }: { gliding: boolean; moved: number; distance: number }): boolean =>
  (gliding ? moved < -1 : !staysAtEnd(true, distance, moved > 0));

// The conversation joins its end by a part of what is left at each frame (#2053), the same way at any frame rate: about a
// ninth of it per 1/60 s, as docs/mockups/loader-etapes.html does.
export const GLIDE_MS = 110;
/** The longest a frame counts for: after a stall the glide goes on, it does not catch up at once. */
export const FRAME_MAX_MS = 32;
export function glideStep(top: number, end: number, elapsed: number): number {
  const next = end - (end - top) * Math.exp(-Math.max(0, elapsed) / GLIDE_MS);
  return Math.abs(end - next) < 0.5 ? end : next;
}

const jumps = () => document.visibilityState === 'hidden' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

type Mark = { row: HTMLElement; top: number };
// Where ROW begins in BOX, whatever is scrolled or moved by a transform.
function topIn(box: HTMLElement, row: HTMLElement): number {
  let top = 0;
  for (let at: HTMLElement | null = row; at && at !== box && box.contains(at); at = at.offsetParent as HTMLElement | null) top += at.offsetTop;
  return top;
}
const markOf = (box: HTMLElement, row: HTMLElement | undefined): Mark | null => (row ? { row, top: topIn(box, row) } : null);
const movedBy = (box: HTMLElement, mark: Mark | null) => (mark?.row.isConnected ? topIn(box, mark.row) - mark.top : 0);

/** How long the room kept under the last row stays once nothing comes to fill it. */
export const SPARE_MS = 1500;

// Keeps BOX to its end: GO glides there, following an end that moves meanwhile, over a view at most (what is further is jumped); JUMP is there
// at once; RESIZED, the box changed height:
// one that FOLLOWS its end keeps its distance to it. A finger on the box (HELD) holds the glide. MOVED: where it put the box.
// ROOM, the height it reads in: the box's, less the dock over its foot (ChatDock.tsx).
// ROWS, what holds its rows. What grows above the last one (an agent's card whose steps come late) moves nothing you see: the
// glide is for what comes after it. What closes in view (the steps, as the agent speaks) does not pull the conversation down: the
// room it leaves stays under the last row (--spare, ChatDock.css) for what comes next to fill, and goes after SPARE_MS.
// Another width (the panel's layout) wraps every row again: nothing closed, no room is kept, the box is at its end at once (#2089).
export function glider(box: HTMLElement, { held, moved, room = () => box.clientHeight, rows = () => null }: { held: () => boolean; moved: (top: number) => void; room?: () => number; rows?: () => Element | null | undefined }) {
  let frame = 0;
  let top = 0;
  let last = 0;
  let view = room();
  let width = box.clientWidth;
  let head: Mark | null = null;
  let foot: Mark | null = null;
  let spare = 0;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  let freeing = false;
  const end = () => Math.max(0, box.scrollHeight - box.clientHeight);
  const put = (value: number) => {
    top = value;
    box.scrollTop = value;
    moved(box.scrollTop);
  };
  const setSpare = (value: number) => {
    if (value === spare) return;
    const bare = box.scrollHeight - spare;
    box.style.setProperty('--spare', `${value}px`);
    spare = Math.max(0, box.scrollHeight - bare);
    // Shorter than its box, the conversation shows none of it: left written, it would show once the conversation is longer.
    if (!spare) box.style.setProperty('--spare', '0px');
  };
  const mark = () => {
    const shown = (Array.from(rows()?.children ?? []) as HTMLElement[]).filter((row) => row.offsetHeight);
    head = markOf(box, shown.find((row) => topIn(box, row) + row.offsetHeight > box.scrollTop));
    foot = markOf(box, shown[shown.length - 1]);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    clearTimeout(leaving);
    leaving = undefined;
    frame = 0;
    freeing = false;
    head = null;
    foot = null;
  };
  const leaveSoon = () => {
    clearTimeout(leaving);
    leaving = spare ? setTimeout(release, SPARE_MS) : undefined;
  };
  const toEnd = () => {
    stop();
    put(end());
    mark();
    leaveSoon();
  };
  const jump = () => {
    setSpare(0);
    toEnd();
  };
  const rewrapped = () => {
    const before = width;
    width = box.clientWidth;
    return width !== before;
  };
  // The box stays on what you see of it, before the glide.
  const steady = () => {
    const kept = spare;
    const grown = movedBy(box, foot), shift = grown > 0 ? grown : movedBy(box, head);
    // Shorter, the box was put back to its new end by the browser: it stood where it was last put.
    const stood = frame || (foot && box.scrollTop >= end() - 1) ? top : box.scrollTop;
    const at = Math.max(0, stood + shift);
    setSpare(at ? Math.max(0, Math.ceil(at + box.clientHeight - (box.scrollHeight - spare))) : 0);
    if (Math.abs(at - box.scrollTop) >= 0.5) put(Math.min(end(), at));
    mark();
    // A change that takes no room (the duration counted each second) does not put off the leaving.
    if (spare !== kept || !leaving) leaveSoon();
  };
  const release = () => {
    leaving = undefined;
    if (frame) return leaveSoon();
    freeing = true;
    last = performance.now();
    const step = (now: number) => {
      const left = Math.floor(glideStep(spare, 0, Math.min(FRAME_MAX_MS, now - last)));
      last = now;
      if (!held()) {
        setSpare(left);
        put(end());
        mark();
      }
      frame = spare ? requestAnimationFrame(step) : 0;
      freeing = frame !== 0;
    };
    frame = requestAnimationFrame(step);
  };
  const step = (now: number) => {
    const elapsed = Math.min(FRAME_MAX_MS, now - last), to = end();
    last = now;
    if (!held()) put(glideStep(Math.min(to, Math.max(top, to - box.clientHeight)), to, elapsed));
    frame = top < to || held() ? requestAnimationFrame(step) : 0;
  };
  return {
    active: () => frame !== 0,
    stop,
    jump,
    go() {
      if (rewrapped()) return jump();
      if (jumps()) return frame ? undefined : jump();
      if (freeing) {
        cancelAnimationFrame(frame);
        frame = 0;
        freeing = false;
      }
      steady();
      if (frame) return;
      top = box.scrollTop;
      if (end() - top < 1) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    },
    resized(follows: boolean): boolean {
      const now = room(), taller = now - view, wrapped = rewrapped();
      view = now;
      if (wrapped && follows) {
        jump();
        return true;
      }
      if (!taller || !follows) return false;
      if (frame) put(Math.max(0, Math.min(end(), top - taller)));
      else toEnd();
      return true;
    },
  };
}

type Reading = { top: number; row: number | null };

// Track the reply in content coordinates, independent of the finger's movement. When the live
// replies briefly disappear, the reply itself or those above it, keep the old position until the
// browser can display it again: following a reply whose rows above vanished threw you to the top (#1828).
export function threadPosition(reading: Reading, row: number | null, end: number): Reading {
  if (end < reading.top) return reading;
  const shift = row !== null && reading.row !== null ? row - reading.row : 0;
  return { top: Math.max(0, reading.top + shift), row };
}

// How long after the user's last input, or the last scroll of their gesture, a scroll is still theirs: a fling's momentum
// scrolls every frame, a wheel or a key in a row of events; a scroll the code or the browser makes (a clamp, the view
// resized) comes alone, long after (#1831).
export const GESTURE_GAP = 150;

// Whether the scrolls of a box are the user's: a finger or a pointer pressed on it, a wheel or a key, and the scrolls that follow
// them without a pause. Only these may say where the user reads; the others are the code's or the browser's.
export function userGesture() {
  let pressed = false;
  let last = -Infinity;
  return {
    pressed: () => pressed,
    input(now: number) {
      last = now;
    },
    press(down: boolean, now: number) {
      pressed = down;
      last = now;
    },
    scrolled(now: number): boolean {
      if (!pressed && now - last >= GESTURE_GAP) return false;
      last = now;
      return true;
    },
  };
}

// The user's gesture on ELEMENT, from its own events (a press released anywhere ends it); PRESSED, a finger or a pointer is down on it; STOP removes the listeners.
export function watchGesture(element: HTMLElement): { scrolled: (now: number) => boolean; pressed: () => boolean; stop: () => void } {
  const gesture = userGesture();
  const down = (event: Event) => gesture.press(true, event.timeStamp);
  const up = (event: Event) => gesture.press('touches' in event && (event as TouchEvent).touches.length > 0, event.timeStamp);
  const input = (event: Event) => gesture.input(event.timeStamp);
  const on: [EventTarget, string, (event: Event) => void][] = [
    [element, 'pointerdown', down], [element, 'touchstart', down], [window, 'pointerup', up], [window, 'pointercancel', up],
    [window, 'touchend', up], [window, 'touchcancel', up], [element, 'wheel', input], [element, 'keydown', input],
  ];
  for (const [target, name, listener] of on) target.addEventListener(name, listener, { passive: true, capture: true });
  return {
    scrolled: (now) => gesture.scrolled(now),
    pressed: () => gesture.pressed(),
    stop: () => { for (const [target, name, listener] of on) target.removeEventListener(name, listener, { capture: true }); },
  };
}
