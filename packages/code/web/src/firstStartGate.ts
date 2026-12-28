// What the cockpit opens on (#1887): her first steps, the cockpit, or a short wait for the server's answer. An install
// whose cockpit this device has already shown (SEEN), an answer that cannot come (offline: PAUSED; an error) or is LATE
// never holds the cockpit back; a late answer that asks for the first steps still takes her there.
export type GateInput = {
  signedIn: boolean; left: boolean; seen: boolean; error: boolean; answered: boolean; paused: boolean; late: boolean; show: boolean;
};

export function firstStartGate(input: GateInput): 'first-start' | 'cockpit' | 'wait' {
  if (!input.signedIn || input.left || input.error) return 'cockpit';
  if (input.answered) return input.show ? 'first-start' : 'cockpit';
  return input.seen || input.paused || input.late ? 'cockpit' : 'wait';
}

// Whether her assistant owes her an answer and is not at work on it (#1887): it has not spoken yet, or she spoke last,
// and it is not working. Only then can its silence be said, and Relancer offered; at work, it is never cut short.
export function owesAnswer(messages: { role: string }[], working: boolean): boolean {
  if (working) return false;
  return !messages.some((message) => message.role === 'agent') || messages[messages.length - 1]?.role === 'user';
}

// The language the welcome turns to by itself: her browser's first one omac speaks, '' to stay in SHOWN. The machine's is
// only a guess (a server is in English); a language chosen (WRITTEN, OMAC_LANG) is kept.
export const LANGUAGES = ['en', 'fr'];
export function browserLanguage(written: string, shown: string, browser: readonly string[]): string {
  if (written && written !== 'auto') return '';
  const hers = browser.map((one) => one.slice(0, 2).toLowerCase()).find((one) => LANGUAGES.includes(one)) ?? '';
  return hers === shown ? '' : hers;
}
