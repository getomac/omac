// The dock over the foot of a conversation (ChatDock.tsx): its height, told to the box that scrolls under it.

/** Sent to the scrolling box, at once, when the dock's height changed: only the box knows whether it keeps to its end. */
export const DOCK_MOVED = 'dock-moved';

const SCROLLERS = ':scope > .scroll, :scope > .thi, :scope > .thp-views > .thp-s';

/** The box that scrolls under DOCK: the one shown beside it. */
export const scrollerOf = (dock: HTMLElement): HTMLElement | null =>
  Array.from(dock.parentElement?.querySelectorAll<HTMLElement>(SCROLLERS) ?? []).find((box) => box.clientHeight) ?? null;

/** The height left to read in BOX, above the dock. */
export const roomOver = (box: HTMLElement) => box.clientHeight - (parseFloat(getComputedStyle(box).getPropertyValue('--dock')) || 0);

/** Sent to a dock whose room changed (--dock-room): what is free between the page's header and the keyboard, whatever the dock
    takes of it. In the iOS app the chat goes on behind its keyboard and its header (viewport.ts), so the page's height is not it. */
export const DOCK_ROOM = 'dock-room';
function measureRoom(dock: HTMLElement, host: HTMLElement, box: HTMLElement | null) {
  const place = host.getBoundingClientRect();
  const bar = host.querySelector(':scope > .task-bar')?.getBoundingClientRect();
  const top = Math.max(place.top, box?.getBoundingClientRect().top ?? 0, bar?.height ? bar.bottom : 0);
  const room = `${Math.max(0, Math.floor(place.bottom - top - parseFloat(getComputedStyle(dock).paddingBottom)))}px`;
  if (!place.height || host.style.getPropertyValue('--dock-room') === room) return;
  host.style.setProperty('--dock-room', room);
  dock.dispatchEvent(new Event(DOCK_ROOM));
}

/** Whether a question is drawn whole in the ROOM left to it: all of it (NATURAL, its height) with some of the conversation
    over it, or enough to read its words over its answers; else it says what it is and its main answer, the rest in large. */
export const ASK_MIN = 340;
const TALK_LEFT = 72;
export const askFits = (room: number, natural: number) => room >= Math.min(natural + TALK_LEFT, ASK_MIN);

export function measureDock(dock: HTMLElement) {
  const host = dock.parentElement;
  if (!host) return;
  const box = scrollerOf(dock);
  measureRoom(dock, host, box);
  const height = `${dock.offsetHeight}px`;
  if (box) host.style.setProperty('--dock-bar', `${(box.offsetWidth - box.clientWidth) / (getComputedStyle(box).scrollbarGutter?.includes('both') ? 2 : 1)}px`);
  if (host.style.getPropertyValue('--dock') === height) return;
  host.style.setProperty('--dock', height);
  host.toggleAttribute('data-docked', dock.offsetHeight > 0);
  box?.dispatchEvent(new Event(DOCK_MOVED));
}

export function leaveDock(host: HTMLElement | null) {
  host?.style.removeProperty('--dock');
  host?.style.removeProperty('--dock-room');
  host?.removeAttribute('data-docked');
}
