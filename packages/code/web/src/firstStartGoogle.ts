// omac — Gmail and Google Calendar by Claude's connectors in the guided first start (#2130, docs/COCKPIT.md § Premiers pas):
// what the screen shows, from Claude's own answers alone. Connected is only ever Claude's word, service by service: not said,
// not known. A check nobody asked for (the screen looks by itself while she is on Claude's page) that fails changes nothing.

export const SERVICES = ['gmail', 'calendar'] as const;
export type Service = (typeof SERVICES)[number];
export type Said = 'connected' | 'absent' | 'unknown';
export type Answer = Partial<Record<Service, Said>>;

// states: Claude's last word, null before it; opened: she went to its page; missed: she said she was done, and it saw nothing.
export type Known = { states: Record<Service, Said> | null; opened: boolean; missed: boolean };
export const NOTHING_KNOWN: Known = { states: null, opened: false, missed: false };

// checking: asked, no answer yet; todo; waiting: on Claude's page; mails, agenda: that one alone; none: done, she says, and
// nothing there; unknown: Claude did not say; ok: both.
export type GoogleScreen = 'checking' | 'todo' | 'waiting' | 'mails' | 'agenda' | 'none' | 'unknown' | 'ok';

// ANSWER: null when the check failed. BY_HAND: she asked for it, or the screen opened with it.
export function answered(known: Known, answer: Answer | null, byHand: boolean): Known {
  const states = { gmail: answer?.gmail ?? 'unknown', calendar: answer?.calendar ?? 'unknown' };
  const silent = Object.values(states).includes('unknown');
  if (silent && !byHand && known.states) return known;
  const none = !silent && !Object.values(states).includes('connected');
  return { ...known, states, missed: none && known.opened && (byHand || known.missed) };
}

export const opened = (known: Known): Known => ({ ...known, opened: true, missed: false });

// ASKING: a check she waits for is under way.
export function screenOf({ states, opened: went, missed }: Known, asking = false): GoogleScreen {
  if (!states) return 'checking';
  if (Object.values(states).includes('unknown')) return asking ? 'checking' : 'unknown';
  const { gmail, calendar } = states;
  if (gmail === 'connected' && calendar === 'connected') return 'ok';
  if (gmail === 'connected') return 'mails';
  if (calendar === 'connected') return 'agenda';
  if (!went) return 'todo';
  return missed ? 'none' : 'waiting';
}

// What a row says of its service: connected on Claude's word alone.
export function rowOf(screen: GoogleScreen, known: Known, service: Service): 'connected' | 'checking' | 'not_yet' | '' {
  if (known.states?.[service] === 'connected') return 'connected';
  if (screen === 'checking') return 'checking';
  return screen === 'waiting' || screen === 'mails' || screen === 'agenda' || screen === 'none' ? 'not_yet' : '';
}

// The screen looks by itself while she is on Claude's page, for a while.
export const LOOK_EVERY_MS = 15_000;
export const LOOK_FOR_MS = 10 * 60_000;
export const looks = (known: Known, screen: GoogleScreen) => known.opened && ['waiting', 'mails', 'agenda', 'none'].includes(screen);
