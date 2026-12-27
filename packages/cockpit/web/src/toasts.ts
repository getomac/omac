import { createStore } from './store.ts';

export type ToastAction = { label: string; run: () => void };
// LIFE: how long it stays, 0 until it is closed. OUT: on its way out, drawn but no longer there.
export type Notice = { id: number; text: string; bad: boolean; shown: number; action: ToastAction | null; also: ToastAction | null; life: number; out: boolean };

export const PILE = 3;
export const LEAVE_MS = 200;

// The page's messages, the newest first; SAID: the last one's words, for screen readers; HELD: their time stands still.
export const toasts = createStore<{ list: Notice[]; said: string; held: boolean }>({ list: [], said: '', held: false });

type Clock = { left: number; since: number; timer?: ReturnType<typeof setTimeout> };
const clocks = new Map<number, Clock>();
let last = 0;

const run = (id: number, clock: Clock) => {
  clock.since = Date.now();
  clock.timer = setTimeout(() => closeToast(id), clock.left);
};

export function closeToast(id: number) {
  const { list } = toasts.get();
  if (!list.some((one) => one.id === id && !one.out)) return;
  clearTimeout(clocks.get(id)?.timer);
  clocks.delete(id);
  toasts.set({ list: list.map((one) => (one.id === id ? { ...one, out: true } : one)) });
  setTimeout(() => {
    const rest = toasts.get().list.filter((one) => one.id !== id);
    toasts.set({ list: rest, ...(rest.length ? {} : { said: '' }) });
  }, LEAVE_MS);
}

// The pointer or the keyboard is on the pile: no message leaves by itself until it goes.
export function holdToasts(held: boolean) {
  if (toasts.get().held === held) return;
  toasts.set({ held });
  for (const [id, clock] of clocks) {
    if (held) {
      clearTimeout(clock.timer);
      clock.left -= Date.now() - clock.since;
    } else run(id, clock);
  }
}

// ALSO: a second, lesser action, before the first. A failure stays until it is closed; the same one again takes its place.
export function toast(text: string, bad = false, action: ToastAction | null = null, also: ToastAction | null = null) {
  if (!text) return;
  const id = ++last;
  const life = bad ? 0 : action ? 6000 : 2500;
  const { list, held } = toasts.get();
  const same = bad && !action ? list.filter((one) => one.bad && !one.action && one.text === text) : [];
  toasts.set({ said: text, list: [{ id, text, bad, shown: Date.now(), action, also, life, out: false }, ...list.filter((one) => !same.includes(one))] });
  if (life) {
    const clock: Clock = { left: life, since: 0 };
    clocks.set(id, clock);
    if (!held) run(id, clock);
  }
  toasts.get().list.filter((one) => !one.out).slice(PILE).forEach((one) => closeToast(one.id));
}

// A failure's words and its reason, cut where its text does (a line, a colon, a sentence), never after one word
// ("error: …"); no cut, all of it.
export function failureParts(text: string): [string, string] {
  const cut = /^(\S+\s\S[\s\S]*?)(?:\s*\n\s*|\s*:\s+|([.!?…])\s+)(\S[\s\S]*)$/.exec(text.trim());
  return cut ? [cut[1] + (cut[2] ?? ''), cut[3]] : [text.trim(), ''];
}

// How wide each message is by its own words: KNOWN, and what is seen now. One folded behind another has the width of the
// one in front, not its own: it is measured once in front or unfolded.
export function ownWidths(known: Map<number, number>, notes: { id: number; width: number; folded: boolean }[]): Map<number, number> {
  const widths = new Map<number, number>();
  for (const { id, width, folded } of notes) {
    const own = folded ? known.get(id) : width;
    if (own !== undefined) widths.set(id, own);
  }
  return widths;
}

type Box = { left: number; right: number; top: number; bottom: number };
const EDGE = 16;
const ABOVE = 10;

// How far from the window's bottom the pile stands: in the corner, or just above the fields and buttons (FEET) it would
// cover there. FLOOR: what the keyboard takes at the bottom.
export function toastLift(feet: Box[], pile: { width: number; height: number }, page: { width: number; height: number; floor: number }): number {
  const left = page.width - EDGE - pile.width;
  const beside = feet.filter((foot) => foot.right > foot.left && foot.right > left && foot.left < page.width - EDGE);
  let up = page.floor + EDGE;
  const covered = () => beside.find((foot) => foot.bottom > page.height - up - pile.height && foot.top < page.height - up);
  for (let foot = covered(); foot; foot = covered()) up = page.height - foot.top + ABOVE;
  return Math.max(EDGE, Math.min(up, page.height - pile.height - EDGE));
}
