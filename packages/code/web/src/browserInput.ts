// What the browser of a task's agent (#2071) decides on the page, apart from its drawing (BrowserTab.tsx) and its stream
// (browserLive.ts): the state shown, and the user's keys and gestures as the page gets them.
import type { BrowserState, Input } from '@omac/code/browserWire.ts';

// What the panel shows: `opening` nothing yet, `cut` this screen or the worker is not heard, `live`, `closed` its last page.
export type LiveLink = 'opening' | 'live' | 'cut' | 'closed';
export type Live = { link: LiveLink; state: BrowserState | null; cursor: { x: number; y: number; presses: number } | null };

export const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/;

// `agent` acts, `thinks` leaves the page still, `over` ended its turn; `asleep` closed at rest, it opens again by itself.
export type FrameState = 'opening' | 'agent' | 'thinks' | 'over' | 'calls' | 'asked' | 'mine' | 'elsewhere' | 'cut' | 'closed' | 'asleep' | 'offline';
// The agent has the page: the user may take it.
export const agentHas = (shown: FrameState) => shown === 'agent' || shown === 'thinks' || shown === 'over' || shown === 'calls';
// ACTS: a gesture runs or has just ended; WORKING: the agent's turn goes on.
export function frameState(live: Live, { calls = false, offline = false, screen = '', acts = !!live.state?.doing, working = true } = {}): FrameState {
  if (live.link === 'cut') return offline ? 'offline' : 'cut';
  if (live.link === 'closed') return live.state?.asleep ? 'asleep' : 'closed';
  const { state } = live;
  if (state?.who === 'user') return state.screen === screen ? 'mine' : 'elsewhere';
  if (state?.who === 'asked') return state.screen === screen ? 'asked' : 'elsewhere';
  if (live.link === 'opening' || !state) return 'opening';
  return calls ? 'calls' : acts ? 'agent' : working ? 'thinks' : 'over';
}

const ALONE = new Set(['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']);
type Pressed = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean };

// The key as Playwright presses it, '' for what the field itself takes (a letter, an accent, a paste).
export function keyOf(event: Pressed): string {
  const chord = event.ctrlKey || event.metaKey;
  // A letter with ⌘ or Ctrl: the page's shortcut, on the machine it runs on. Paste is the user's own, heard as a paste.
  if (chord && /^[a-z0-9]$/i.test(event.key) && !event.altKey) return /^v$/i.test(event.key) ? '' : `ControlOrMeta+${event.shiftKey ? 'Shift+' : ''}${event.key.toLowerCase()}`;
  if (!ALONE.has(event.key)) return '';
  return [chord ? 'ControlOrMeta' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', event.key].filter(Boolean).join('+');
}

// Moves and wheels of one frame become one: the others keep their order.
export function joinInputs(waiting: Input[], next: Input): Input[] {
  const last = waiting[waiting.length - 1];
  if (last?.kind === 'move' && next.kind === 'move') return [...waiting.slice(0, -1), next];
  if (last?.kind === 'wheel' && next.kind === 'wheel') return [...waiting.slice(0, -1), { ...next, dx: last.dx + next.dx, dy: last.dy + next.dy }];
  if (last?.kind === 'text' && next.kind === 'text' && last.text.length + next.text.length <= PIECE) return [...waiting.slice(0, -1), { kind: 'text', text: last.text + next.text }];
  return [...waiting, next];
}

// A long paste goes in pieces, and a request takes what the server reads at once.
const PIECE = 10_000;
export const pieces = (text: string): Input[] => (text.match(/[^]{1,10000}/gu) ?? []).map((part: string) => ({ kind: 'text', text: part }));
export function batchOf(waiting: Input[]): number {
  let size = 0;
  const past = waiting.findIndex((input, index) => (size += input.kind === 'text' ? input.text.length : 0) > 3 * PIECE || index >= 500);
  return past < 0 ? waiting.length : Math.max(1, past);
}
