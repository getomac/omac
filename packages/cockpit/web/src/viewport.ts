import { measureDock, scrollerOf } from './conversation/dock.ts';

const KEYBOARD_PX = 120;
const phone = window.matchMedia('(max-width: 599px)');

let tallest = 0;
let lastHeight = 0;

function followKeyboard(viewport: VisualViewport) {
  const conversation = document.getElementById('conversation');
  if (phone.matches && conversation && lastHeight > viewport.height) conversation.scrollTop += lastHeight - viewport.height;
  lastHeight = viewport.height;
}

// The keyboard is only up while a field has the focus: back from another app, iOS can keep the
// height it had with the keyboard, and the cockpit would stay cut at the bottom.
function editing() {
  const element = document.activeElement as HTMLElement | null;
  if (!element || element.id === 'keyboard-primer') return !!element;
  if (element.isContentEditable || element.tagName === 'TEXTAREA') return true;
  return element.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range', 'file'].includes((element as HTMLInputElement).type);
}

// The keyboard's height the iOS app tells (Capacitor's keyboardWillShow): its web view keeps its size and its visual
// viewport does not shrink as Safari's does, so the cockpit would never see the keyboard. 0 in a browser.
let appKeyboard = 0;

/** Where the cockpit sits while typing: in a browser, the visual viewport; in the iOS app, above the height it told. There a
    chat (DOCKED) keeps the whole height, the keyboard being room under its field (inset): its conversation goes on behind. */
export function keyboardFit({ typing, inner, tallest, visible, offsetTop, app, docked = false }: { typing: boolean; inner: number; tallest: number; visible: number; offsetTop: number; app: number; docked?: boolean }): { keyboard: boolean; height: number | null; top: number; inset: number } {
  if (typing && app > KEYBOARD_PX) return docked ? { keyboard: true, height: null, top: 0, inset: app } : { keyboard: true, height: inner - app, top: 0, inset: 0 };
  const keyboard = typing && tallest - visible > KEYBOARD_PX;
  return typing && inner - visible > KEYBOARD_PX ? { keyboard, height: visible, top: offsetTop, inset: 0 } : { keyboard, height: null, top: 0, inset: 0 };
}

// The iOS keyboard's motion (#2054), fitted within 1 % to a recording of Claude's app: the app tells the keyboard's height,
// neither its duration nor its curve. The page hears of it a moment after it left: KEYBOARD_LEAD_MS makes up for that,
// ahead rather than behind, since a wider gap shows less than a field covered.
export const KEYBOARD_MS = 350;
export const KEYBOARD_BEZIER = [0.3, 0.75, 0.25, 1] as const;
export const KEYBOARD_LEAD_MS = 16;

/** The part of its way the keyboard has done ELAPSED ms after it left. */
export function keyboardWay(elapsed: number): number {
  const x = elapsed / KEYBOARD_MS;
  if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
  const [x1, y1, x2, y2] = KEYBOARD_BEZIER;
  const at = (a: number, b: number, s: number) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s * s * b + s ** 3;
  let low = 0, high = 1;
  for (let turn = 0; turn < 30; turn += 1) {
    const middle = (low + high) / 2;
    if (at(x1, x2, middle) < x) low = middle;
    else high = middle;
  }
  return at(y1, y2, high);
}

type Box = { left: number; top: number; right: number; bottom: number };
/** What is seen of a chat: its field's box, the parts of its dock, those of its conversation. */
export type Seen = { field: Box; parts: Box[]; talk: Box[] };
type Shift = { x: number; y: number };

/** How far each thing starts from its place so that nothing jumps: the dock follows its field's foot, its parts are placed
    within it (PARTS), the field's ground grows from the box it had (GROUND, insets), the conversation by its own way (TALK). */
export function dockTravel(before: Seen, after: Seen): { dock: number; parts: Shift[]; talk: number[]; ground: { top: number; left: number; right: number } } {
  const dock = before.field.bottom - after.field.bottom;
  return {
    dock,
    parts: after.parts.map((box, index) => ({ x: before.parts[index].left - box.left, y: before.parts[index].top - box.top - dock })),
    talk: after.talk.map((box, index) => before.talk[index].top - box.top),
    ground: { top: before.field.top - dock - after.field.top, left: before.field.left - after.field.left, right: after.field.right - before.field.right },
  };
}

function partsOf(dock: HTMLElement, field: HTMLElement): HTMLElement[] {
  const parts: HTMLElement[] = [];
  const walk = (parent: Element) => {
    for (const child of Array.from(parent.children) as HTMLElement[]) {
      if (child === field) parts.push(...(Array.from(field.children) as HTMLElement[]));
      else if (child.contains(field)) walk(child);
      else parts.push(child);
    }
  };
  walk(dock);
  return parts;
}

function chatOf(dock: HTMLElement) {
  const field = dock.querySelector<HTMLElement>('.composer .row');
  if (!field) return null;
  const parts = partsOf(dock, field), talk = Array.from(scrollerOf(dock)?.children ?? []) as HTMLElement[];
  const boxOf = (element: HTMLElement): Box => element.getBoundingClientRect();
  const seen = (): Seen => {
    const row = boxOf(field), ground = getComputedStyle(field, '::before');
    const inset = (side: string) => parseFloat(side) || 0;
    return { field: { left: row.left + inset(ground.left), top: row.top + inset(ground.top), right: row.right - inset(ground.right), bottom: row.bottom }, parts: parts.map(boxOf), talk: talk.map(boxOf) };
  };
  return { dock, field, parts, talk, seen };
}

const moving = new Map<HTMLElement, Animation[]>();
function still(dock: HTMLElement) {
  for (const animation of moving.get(dock) ?? []) animation.cancel();
  dock.removeAttribute('data-moving');
  moving.delete(dock);
}

// The page is laid out once in its final place, then each part comes to it from where it was seen, by transform. A move that
// cuts another starts from what is on screen.
export function moveDock(dock: HTMLElement, lay: () => void): Animation[] {
  const chat = chatOf(dock);
  const before = chat?.seen();
  still(dock);
  lay();
  if (!chat || !before) return [];
  const travel = dockTravel(before, chat.seen());
  const timing = { duration: KEYBOARD_MS, easing: `cubic-bezier(${KEYBOARD_BEZIER.join(', ')})`, delay: -KEYBOARD_LEAD_MS };
  const animations: Animation[] = [];
  const slide = (element: HTMLElement, x: number, y: number) => {
    if (Math.abs(x) >= 0.5 || Math.abs(y) >= 0.5) animations.push(element.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }], timing));
  };
  slide(dock, 0, travel.dock);
  chat.parts.forEach((part, index) => part.getClientRects().length && slide(part, travel.parts[index].x, travel.parts[index].y));
  chat.talk.forEach((part, index) => slide(part, 0, travel.talk[index]));
  const { top, left, right } = travel.ground;
  if (getComputedStyle(chat.field, '::before').position === 'absolute' && [top, left, right].some((side) => Math.abs(side) >= 0.5)) {
    animations.push(chat.field.animate([{ top: `${top}px`, left: `${left}px`, right: `${right}px` }, { top: '0px', left: '0px', right: '0px' }], { ...timing, pseudoElement: '::before' }));
  }
  if (!animations.length) return animations;
  dock.setAttribute('data-moving', '');
  moving.set(dock, animations);
  void Promise.all(animations.map((animation) => animation.finished)).then(() => moving.get(dock) === animations && still(dock), () => {});
  return animations;
}

const shownDocks = () => Array.from(document.querySelectorAll<HTMLElement>('.chat-dock')).filter((dock) => dock.offsetHeight && getComputedStyle(dock).visibility !== 'hidden');

// The chat being written in; the hidden field that opens the keyboard (primeKeyboard) stands for the open card's.
function typingDock(): HTMLElement | null {
  const active = document.activeElement;
  if (active?.id === 'keyboard-primer') return shownDocks().find((dock) => dock.closest('#detail')) ?? null;
  return active?.closest<HTMLElement>('.chat-dock') ?? null;
}

let last = { inset: 0, height: null as number | null, width: 0, field: null as HTMLElement | null };
let lastDock: HTMLElement | null = null;

function fitViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement.style;
  tallest = Math.max(tallest, window.innerHeight);
  const dock = typingDock();
  const docked = !!dock || document.activeElement?.id === 'keyboard-primer';
  const fit = keyboardFit({ typing: editing(), inner: window.innerHeight, tallest, visible: viewport.height, offsetTop: viewport.offsetTop, app: appKeyboard, docked });
  const composing = document.activeElement?.id === 'keyboard-primer' || !!document.activeElement?.closest('.composer');
  const field = fit.keyboard && composing ? dock : null;
  const lay = () => {
    document.body.classList.toggle('keyboard', fit.keyboard);
    if (last.field !== field) last.field?.removeAttribute('data-typing');
    field?.setAttribute('data-typing', '');
    field?.setAttribute('data-typed', '');
    root.setProperty('--keyboard', `${fit.inset}px`);
    if (fit.height !== null) {
      root.setProperty('--viewport-height', `${fit.height}px`);
      root.setProperty('--viewport-top', `${fit.top}px`);
    } else {
      root.removeProperty('--viewport-top');
      root.removeProperty('--viewport-height');
    }
    if (fit.keyboard && appKeyboard) window.scrollTo(0, 0);
    shownDocks().forEach(measureDock);
  };
  const changed = fit.inset !== last.inset || fit.height !== last.height || field !== last.field;
  const travels = changed && (fit.inset || last.inset) && window.innerWidth === last.width && document.visibilityState === 'visible' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const moved = dock ?? lastDock;
  if (travels && moved?.isConnected) moveDock(moved, lay);
  else {
    if (changed) for (const each of moving.keys()) still(each);
    lay();
  }
  lastDock = moved;
  last = { inset: fit.inset, height: fit.height, width: window.innerWidth, field };
  followKeyboard(viewport);
}

export function followViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  window.addEventListener('orientationchange', () => {
    tallest = 0;
  });
  window.addEventListener('keyboardWillShow', (event) => {
    appKeyboard = Number((event as Event & { keyboardHeight?: number }).keyboardHeight) || 0;
    fitViewport();
  });
  window.addEventListener('keyboardWillHide', () => {
    appKeyboard = 0;
    fitViewport();
  });
  viewport.addEventListener('scroll', fitViewport);
  viewport.addEventListener('resize', fitViewport);
  // iOS settles its viewport late after a return or a blur: measure again a little after.
  const settle = () => [0, 300, 800].forEach((ms) => setTimeout(fitViewport, ms));
  document.addEventListener('focusout', settle);
  document.addEventListener('focusin', settle);
  window.addEventListener('pageshow', settle);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    settle();
    focusDraft();
  });
  fitViewport();
}

// On a phone, an open card is ready to type in: the tap that opens it focuses a hidden field at once
// (iOS opens the keyboard only inside a tap), and the composer takes the focus once it is drawn.
// WAIT: what the task waits on you for ('' for nothing). One to decide is read first: the keyboard only comes when you touch its field.
const DECIDED_FIRST = ['question', 'plan', 'permission', 'report', 'blocked'];
export const opensKeyboard = (wait: string) => !DECIDED_FIRST.includes(wait);
export function primeKeyboard(wait = '') {
  if (!phone.matches || !opensKeyboard(wait)) return;
  let primer = document.getElementById('keyboard-primer') as HTMLInputElement | null;
  if (!primer) {
    primer = document.createElement('input');
    primer.id = 'keyboard-primer';
    primer.type = 'text';
    primer.tabIndex = -1;
    primer.setAttribute('aria-hidden', 'true');
    primer.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;pointer-events:none';
    document.body.appendChild(primer);
  }
  primer.focus({ preventScroll: true });
}

export function focusDraft() {
  if (!phone.matches || !document.getElementById('detail')?.hasAttribute('data-open')) return;
  const draft = (document.getElementById('ask-other') ?? document.getElementById('draft')) as HTMLTextAreaElement | null;
  const active = document.activeElement;
  // What stands over the chat (the task's browser or context, a dialog) keeps the screen: no keyboard for the field under it.
  if (document.querySelector('[aria-modal="true"], [data-over-chat]')) {
    if (active?.id === 'keyboard-primer') (active as HTMLElement).blur();
    return;
  }
  if (!draft || active === draft || document.querySelector('#detail .ask-card.accent')) return;
  if (active && active !== document.body && active.id !== 'keyboard-primer') return;
  draft.focus({ preventScroll: true });
}
