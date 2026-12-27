import { useEffect, useRef, useState, type MutableRefObject, type ReactNode, type Ref, type UIEvent } from 'react';
import { NEAR_END, glider, leavesEnd, staysAtEnd, watchGesture } from './stick.ts';
import { DOCK_MOVED, roomOver } from './dock.ts';
import { t } from './text.ts';

// The scrolling box of a conversation: kept at the end while you are there (the conversation grows after
// its messages arrive, its box shrinks when the keyboard opens). `version` changes when something new is to be shown: while you read
// above, then or as what is written there grows, a pill at the bottom says so and brings you back to the latest message. While you read above,
// the text you read stays put (#1015): WebKit has no scroll anchoring, so when the oldest message leaves the
// top or a card above changes height, the box scrolls by as much as what you read moved. What comes at the end makes it
// glide there (glider, #2053), and what the dock over its foot takes (DOCK_MOVED: the keyboard, a longer text) is no news;
// it is there at once as it opens (READY: its content is there) and for OPENING_MS after.
// `sent` counts the messages you sent: each brings you back to the end, where it is.
type Anchor = { node: Element; top: number };

const OPENING_MS = 300;

function readAnchor(box: HTMLElement): Anchor | null {
  const boxTop = box.getBoundingClientRect().top;
  let parent: Element = box;
  let found: Element | null = null;
  for (let depth = 0; depth < 4; depth += 1) {
    const next = Array.from(parent.children).find((child) => child.getBoundingClientRect().bottom > boxTop);
    if (!next) break;
    found = next;
    parent = next;
  }
  return found ? { node: found, top: found.getBoundingClientRect().top - boxTop } : null;
}

export function Scroller({ id, version, sent = 0, ready = true, boxRef, atEnd, onScroll, children }: {
  id?: string;
  version: string;
  sent?: number;
  ready?: boolean;
  boxRef?: MutableRefObject<HTMLDivElement | null>;
  atEnd?: MutableRefObject<boolean>;
  onScroll?: () => void;
  children: ReactNode;
}) {
  const own = useRef<HTMLDivElement | null>(null);
  const box = boxRef ?? own;
  const ownAtEnd = useRef(true);
  const stuck = atEnd ?? ownAtEnd;
  const [behind, setBehind] = useState(false);
  const behindNow = useRef(false);
  const lastTop = useRef(0);
  const anchor = useRef<Anchor | null>(null);
  const glide = useRef<ReturnType<typeof glider> | null>(null);
  const opened = useRef(false);
  const gesture = useRef<ReturnType<typeof watchGesture> | null>(null);
  const showBehind = (value: boolean) => {
    if (behindNow.current === value) return;
    behindNow.current = value;
    setBehind(value);
  };

  const toEnd = () => (opened.current ? glide.current?.go() : glide.current?.jump());

  useEffect(() => {
    if (!ready) return undefined;
    const timer = setTimeout(() => { opened.current = true; }, OPENING_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    if (stuck.current) toEnd();
    else if (element.scrollHeight - element.scrollTop - element.clientHeight >= NEAR_END) showBehind(true);
  }, [version]);

  const toLatest = () => {
    stuck.current = true;
    showBehind(false);
    toEnd();
  };
  useEffect(() => {
    if (sent) toLatest();
  }, [sent]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let tall = element.scrollHeight;
    const stick = () => {
      const grew = element.scrollHeight > tall + 1;
      tall = element.scrollHeight;
      if (stuck.current) return void toEnd();
      if (grew && tall - element.scrollTop - element.clientHeight >= NEAR_END) showBehind(true);
      const read = anchor.current;
      if (read?.node.isConnected) {
        const moved = read.node.getBoundingClientRect().top - element.getBoundingClientRect().top - read.top;
        if (Math.abs(moved) >= 1) {
          element.scrollTop += moved;
          lastTop.current = element.scrollTop;
        }
      }
      anchor.current = readAnchor(element);
    };
    // The scrollbar's gutters, both edges kept (app.css), handed to the column so that it stays as wide as the field.
    const gutter = () => element.style.setProperty('--gutter', `${Math.max(0, element.offsetWidth - element.clientWidth) / 2}px`);
    const resized = new ResizeObserver(() => {
      gutter();
      if (!glide.current?.resized(stuck.current)) stick();
    });
    resized.observe(element);
    // The conversation's own height too: a row that grows by its class alone (the answer done, its actions under it) or by
    // its motion (a step that comes) is no mutation the observer below sees.
    for (const child of Array.from(element.children)) resized.observe(child);
    const docked = () => {
      tall = element.scrollHeight;
      glide.current?.resized(stuck.current);
    };
    element.addEventListener(DOCK_MOVED, docked);
    const changed = new MutationObserver(stick);
    changed.observe(element, { childList: true, subtree: true, characterData: true });
    element.addEventListener('load', stick, true);
    // You scroll up, however little: the conversation lets go of its end at once.
    const leave = () => {
      if (element.scrollHeight <= element.clientHeight) return;
      stuck.current = false;
      glide.current?.stop();
    };
    let touchY = 0;
    const wheel = (event: WheelEvent) => {
      if (event.deltaY < 0) leave();
    };
    const touchStart = (event: TouchEvent) => {
      touchY = event.touches[0].clientY;
    };
    const touchMove = (event: TouchEvent) => {
      if (event.touches[0].clientY - touchY > 8) leave();
    };
    const key = (event: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) && !(event.target as HTMLElement).closest?.('input, textarea, [contenteditable]')) leave();
    };
    element.addEventListener('wheel', wheel, { passive: true });
    element.addEventListener('touchstart', touchStart, { passive: true });
    element.addEventListener('touchmove', touchMove, { passive: true });
    element.addEventListener('keydown', key);
    const watched = watchGesture(element);
    gesture.current = watched;
    glide.current = glider(element, { held: watched.pressed, moved: (top) => { lastTop.current = top; }, room: () => roomOver(element), rows: () => element.querySelector('.journal') });
    gutter();
    stick();
    return () => {
      resized.disconnect();
      changed.disconnect();
      element.removeEventListener('load', stick, true);
      element.removeEventListener(DOCK_MOVED, docked);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchstart', touchStart);
      element.removeEventListener('touchmove', touchMove);
      element.removeEventListener('keydown', key);
      watched.stop();
      glide.current?.stop();
    };
  }, []);

  // Only your scroll lets go of the end or comes back to it: the browser's own, a frame late (a clamp as the conversation
  // shrinks for a moment, the frame resized), would read as you leaving it (#1831).
  const scrolled = (event: UIEvent<HTMLDivElement>) => {
    const element = box.current;
    if (element) {
      const distance = element.scrollHeight - element.scrollTop - element.clientHeight, moved = element.scrollTop - lastTop.current;
      if (gesture.current?.scrolled(event.timeStamp)) {
        stuck.current = stuck.current ? !leavesEnd({ gliding: !!glide.current?.active(), moved, distance }) : staysAtEnd(false, distance, moved > 0);
        if (!stuck.current) glide.current?.stop();
      }
      lastTop.current = element.scrollTop;
      anchor.current = stuck.current ? null : readAnchor(element);
      if (stuck.current) showBehind(false);
    }
    onScroll?.();
  };

  return (
    <div className="scroll" id={id} ref={box as Ref<HTMLDivElement>} onScroll={scrolled} style={{ overflowAnchor: 'none' }}>
      {children}
      {behind ? (
        <button type="button" className="scroll-latest" onClick={toLatest}>
          {t('chat.latest')}
        </button>
      ) : null}
    </div>
  );
}
