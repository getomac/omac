// A decision as a row of a list (#2083, DecisionList.tsx): what it is, its gestures (one in words, two as icons), its
// opinion in a few words; and what the cards share: a link named by its app (Gmail, Asana…), when a card came.

export const URLS = /https?:\/\/[^\s<>"«»]+/g;
const APPS: [RegExp, string][] = [
  [/^mail\.google\.com$/, 'Gmail'], [/^calendar\.google\.com$/, 'Google Calendar'], [/^docs\.google\.com$/, 'Google Docs'], [/^drive\.google\.com$/, 'Google Drive'],
  [/^meet\.google\.com$/, 'Google Meet'], [/(^|\.)asana\.com$/, 'Asana'], [/(^|\.)slack\.com$/, 'Slack'], [/(^|\.)notion\.so$/, 'Notion'],
  [/(^|\.)github\.com$/, 'GitHub'], [/(^|\.)hubspot\.com$/, 'HubSpot'], [/(^|\.)figma\.com$/, 'Figma'], [/(^|\.)linear\.app$/, 'Linear'],
];

// A link named by its app (Gmail, Asana…), else by its host.
export function linkName(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return APPS.find(([pattern]) => pattern.test(host))?.[1] ?? host;
  } catch {
    return url;
  }
}

export type TextPart = string | { url: string; name: string };

// A text cut where its links are, each link named by its app; the punctuation that closes a sentence stays out of it.
export function textParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(URLS)) {
    const trail = /[.,;:!?)\]]+$/.exec(match[0])?.[0] ?? '';
    const url = match[0].slice(0, match[0].length - trail.length).replace(/…$/, '');
    if (match.index > at) parts.push(text.slice(at, match.index));
    parts.push({ url, name: linkName(url) });
    at = match.index + match[0].length - trail.length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

export const firstLink = (...texts: (string | undefined)[]) => texts.map((text) => text?.match(URLS)?.[0] ?? '').find(Boolean) ?? '';

// About how many characters a line of a card's preview holds (12 px text across a 440 px column), and so whether a text
// runs past LINES: then it fades and « Read all » opens it.
export const LINE_CHARS = 56;
export function linesOf(text: string, chars = LINE_CHARS): number {
  return text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.trim().length / chars)), 0);
}
export const isLong = (text: string, lines: number, chars = LINE_CHARS) => linesOf(text.trim(), chars) > lines;

// What a row says a card is. Any other kind keeps its own word.
export type RowType = 'merge' | 'merge_fix' | 'plan' | 'question' | 'permission' | 'task' | 'manual' | 'other';
const ROW_TYPES: Record<string, RowType> = { merge: 'merge', plan: 'plan', question: 'question', report: 'question', permission: 'permission', task: 'task', manual: 'manual' };
export const rowType = (kind: string, fields: Record<string, string> = {}): RowType => (kind === 'merge' && fields.recommend === 'fix' ? 'merge_fix' : ROW_TYPES[kind] ?? 'other');

// The gestures of a row, taken in order from its card's own and from what its place adds (ADDED: Later, the agent's
// thread, the app it comes from): the first in words, the next two as icons. What refuses, hands the work over or takes
// several cards at once is only on the card in large, in full; a permission's refusal and the dismissal of a run that
// failed stay at hand.
type RowGesture = { key: string; tone?: string };
export const ROW_ICONS = 2;
const LARGE_ONLY = new Set(['refuse', 'cancel', 'group', 'self', 'agent']);
export function compactRow<G extends RowGesture>(gestures: G[], added: G[], failed = false): { main: G | undefined; more: G[] } {
  const [main, ...rest] = gestures;
  return { main, more: [...rest.filter((one) => (failed && one.key === 'refuse') || (!LARGE_ONLY.has(one.key) && one.tone !== 'danger')), ...added].slice(0, ROW_ICONS) };
}

// What a permission asks to run, as its point says it: its command, without the question under it. WHOLE: short enough for a
// row to show all of it, wrapped, and so to allow it from there; else, or cut before it came, it is read in large first.
const COMMAND_CHARS = 120;
export function permissionAsked(text: string, chars = COMMAND_CHARS): { command: string; whole: boolean } {
  const lines = text.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim());
  if (lines.length > 1 && /\?$/.test(lines[lines.length - 1])) lines.pop();
  const command = lines.join('\n');
  return { command, whole: !!command && lines.length <= 2 && command.length <= chars && !/(…|\.\.\.)$/.test(command) };
}

// An opinion in a few words: its first sentence, its links named, the row cutting what is still too long.
export function shortOpinion(text: string): string {
  const line = textParts(text.replace(/[#*`_>]+/g, '')).map((part) => (typeof part === 'string' ? part : part.name)).join('').replace(/\s+/g, ' ').trim();
  return (/^.+?[.!?…](?=\s+\p{Lu}|$)/u.exec(line)?.[0] ?? line).replace(/[.…]$/, '');
}

// When a card came, as its head says it: minutes, then hours within the day, yesterday with its hour, else its date.
export type Ago = { unit: 'now' | 'min' | 'h' | 'yesterday' | 'date'; n: number };
export function agoOf(at: number, now: number): Ago {
  const seconds = Math.max(0, now - at);
  if (seconds < 60) return { unit: 'now', n: 0 };
  if (seconds < 3600) return { unit: 'min', n: Math.floor(seconds / 60) };
  const day = new Date(at * 1000);
  const today = new Date(now * 1000);
  if (day.toDateString() === today.toDateString()) return { unit: 'h', n: Math.floor(seconds / 3600) };
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  return { unit: day.toDateString() === yesterday.toDateString() ? 'yesterday' : 'date', n: 0 };
}
