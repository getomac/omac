// omac — who acts in the browser of a task's agent (#2071): the agent, or the user who took the hand. One at a time: a hand
// asked during a gesture of the agent waits for its end, and what the agent asks meanwhile is held (browserGate.ts). A hand
// nobody uses goes back by itself. Decisions alone, no clock and no browser.

// Not less: on a phone, reading the code in Messages cuts the page.
export const LINK_MS = 2 * 60_000;
export const IDLE_MS = 10 * 60_000;
export const WARN_MS = 60_000;

export type Hand = {
  who: 'agent' | 'asked' | 'user';
  screen: string;
  hereAt: number;
  usedAt: number;
  // The user had the hand since the agent's last call: that call is told so.
  back: boolean;
};

export const agentHand = (): Hand => ({ who: 'agent', screen: '', hereAt: 0, usedAt: 0, back: false });

// SCREEN takes the hand: at once when the agent does nothing, or from another screen of the user.
export function take(hand: Hand, screen: string, agentBusy: boolean, now: number): Hand {
  const who = hand.who === 'user' || !agentBusy ? 'user' : 'asked';
  return { ...hand, who, screen, hereAt: now, usedAt: now };
}

export const gestureEnded = (hand: Hand, now: number): Hand => (hand.who === 'asked' ? { ...hand, who: 'user', usedAt: now } : hand);

export function give(hand: Hand): Hand {
  return { ...agentHand(), back: hand.back || hand.who === 'user' };
}

export const mayAct = (hand: Hand, screen: string): boolean => hand.who === 'user' && !!screen && hand.screen === screen;

export function here(hand: Hand, screen: string, now: number): Hand {
  return hand.who !== 'agent' && hand.screen === screen ? { ...hand, hereAt: now } : hand;
}

// When the hand goes back by itself if nothing more comes from its screen, 0 for the agent's.
export const endsAt = (hand: Hand): number => (hand.who === 'agent' ? 0 : Math.min(hand.hereAt + LINK_MS, hand.usedAt + IDLE_MS));
export const forgotten = (hand: Hand, now: number): boolean => hand.who !== 'agent' && now >= endsAt(hand);
// Only the lack of a gesture is announced: a screen that is gone reads nothing.
export const warnedAt = (hand: Hand, now: number): number | undefined =>
  (hand.who === 'user' && now >= hand.usedAt + IDLE_MS - WARN_MS ? hand.usedAt + IDLE_MS : undefined);

// What still makes sense on a page the user changed: a look, or an address. The others aim at an element of the page before.
const READS = new Set(['snapshot', 'navigate', 'navigate_back', 'take_screenshot', 'tabs', 'console_messages', 'network_requests', 'network_request', 'wait_for', 'resize', 'close', 'find']);

// The first call after the hand came back: `told`, run with a word on it; `stale`, not run, its target is of the page before.
export function callAfter(hand: Hand, tool: string): 'run' | 'told' | 'stale' {
  if (!hand.back) return 'run';
  return READS.has(tool) ? 'told' : 'stale';
}
