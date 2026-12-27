import { FENCE, INLINE, tableStarts } from './markdownText.ts';

// The text an agent streams, cut in two for Markdown: the paragraphs it finished (`head`, to
// parse once, memoized on its text) and the one it is writing (`tail`, parsed at each piece).
// The cut is the last blank line before the tail, never inside a code block nor before a line that may go on a list's item.
export function splitStreaming(text: string): [head: string, tail: string] {
  const lines = text.split('\n');
  let fences = 0;
  let cut = -1;
  for (let index = 0; index < lines.length - 1; index++) {
    if (FENCE.test(lines[index])) fences += 1;
    else if (!lines[index].trim() && fences % 2 === 0 && /^\S/.test(lines.slice(index + 1).find((line) => line.trim()) ?? '')) cut = index;
  }
  if (cut < 0) return ['', text];
  return [lines.slice(0, cut).join('\n'), lines.slice(cut).join('\n')];
}

// The text arrives in pieces (packages/agents/lib/stream.ts writes it at most every 150 ms), or whole in one block: the
// bubble writes out what waits at a steady pace instead, so that it reads as typed. A piece of a few words takes REVEAL_MS;
// a longer one more, by its length, up to REVEAL_MAX_MS for LONG_PIECE characters and beyond (#2053).
export const REVEAL_MS = 180;
export const REVEAL_MAX_MS = 1500;
/** The longest a frame counts for: after a stall the writing goes on, a line at most at once. */
export const STALL_MAX_MS = 80;
const SHORT_PIECE = 80;
const LONG_PIECE = 1500;
export const revealMs = (waiting: number) =>
  REVEAL_MS + (REVEAL_MAX_MS - REVEAL_MS) * Math.min(1, Math.max(0, waiting - SHORT_PIECE) / (LONG_PIECE - SHORT_PIECE));

// A text being written out: TARGET, all of it so far; COUNT, how many of its characters are written; PACE, characters per
// ms; BORN, the birth of its words (WordFade); WHOLE, it was just shown at once, its words not to fade in.
export type Writing = { target: string; count: number; pace: number; born: number[]; whole: boolean };

/** A text to write out from its COUNTth character on; whole when COUNT is its length. */
export const writingOf = (target: string, count = 0): Writing => ({ target, count, pace: count < target.length ? (target.length - count) / revealMs(target.length - count) : 0, born: [], whole: count >= target.length });

export const written = (writing: Writing) => writing.count >= writing.target.length;

/** All of it shown now. */
export function writeAll(writing: Writing) {
  if (written(writing)) return;
  writing.count = writing.target.length;
  writing.pace = 0;
  writing.whole = true;
}

/** The text goes on to TARGET: its pace never slows while some of it waits. One that is not it continued shows at once. */
export function writeOn(writing: Writing, target: string) {
  if (target === writing.target) return;
  const continued = target.startsWith(shownOf(writing));
  writing.target = target;
  if (!continued) {
    writing.born.length = 0;
    writing.count = 0;
    return writeAll(writing);
  }
  const waiting = target.length - writing.count;
  writing.pace = Math.max(writing.pace, waiting / revealMs(waiting));
}

/** ELAPSED ms more of it. */
export function writeFor(writing: Writing, elapsed: number) {
  writing.count = Math.min(writing.target.length, writing.count + writing.pace * Math.max(0, elapsed));
  if (written(writing)) writing.pace = 0;
}

export const shownOf = (writing: Writing) => writing.target.slice(0, safeCut(writing.target, writing.count));

/**
 * Where TEXT can be cut once COUNT of its characters are written, so that what shows is drawn as it will stay: a table by
 * whole rows, its head with the first; a code block from its first line on; a link, a word in bold or in code whole; else at the end of
 * a word.
 */
export function safeCut(text: string, count: number): number {
  if (count >= text.length) return text.length;
  if (count <= 0) return 0;
  const at = Math.floor(count);
  let from = 0;
  let fence = '';
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index], end = from + line.length;
    const mark = FENCE.exec(line)?.[1] ?? '';
    if (fence) {
      if (line.trim().startsWith(fence)) {
        if (at <= end) return Math.max(0, from - 1);
        fence = '';
      } else if (at <= end) return at;
    } else if (mark) {
      if (at <= end + 1) return Math.max(0, from - 1);
      fence = mark;
    } else if (tableStarts(line, lines[index + 1])) {
      const head = from;
      let last = index + 1;
      while (last + 1 < lines.length && lines[last + 1].includes('|') && lines[last + 1].trim()) last += 1;
      let rowEnd = end + 1 + lines[index + 1].length;
      let shown = Math.max(0, head - 1);
      if (last === index + 1 && at >= rowEnd) shown = rowEnd;
      for (let row = index + 2; row <= last; row += 1) {
        rowEnd += 1 + lines[row].length;
        if (at >= rowEnd) shown = rowEnd;
      }
      if (at <= rowEnd) return shown;
      index = last;
      from = rowEnd + 1;
      continue;
    } else if (at <= end) return from + cutInLine(line, at - from);
    from = end + 1;
  }
  return at;
}

const LINE_MARK = /^\s*(?:(?:[-*+]|\d+[.)]|#{1,6}|>)\s+)+(?:\[[ xX]\]\s+)?/;
function cutInLine(line: string, at: number): number {
  if (at <= 0) return 0;
  const marked = LINE_MARK.exec(line)?.[0].length ?? 0;
  const least = Math.max(at, Math.min(line.length, marked + 1));
  const end = least + (/^\S*/.exec(line.slice(least))?.[0].length ?? 0);
  const pattern = new RegExp(INLINE.source, 'g');
  for (let match = pattern.exec(line); match && match.index < end; match = pattern.exec(line)) {
    if (!match[0].length) pattern.lastIndex += 1;
    else if (end < match.index + match[0].length) return match.index + match[0].length;
  }
  return end;
}

// A piece of the agent's activity as the chat's stream sends it (core/chat.ts activityPiece): whole, or the text it adds
// (`append`) to the one the chat holds, of `from` characters.
export type NowPiece = { since: number; text?: string; from?: number; append?: string; [key: string]: unknown };

// The activity PIECE makes of the text the chat holds (PREVIOUS); null when it adds to a text the chat does not hold (a piece
// missed): the stream is then opened again, which sends it whole.
export function joinNow<T extends NowPiece>(previous: { since: number; text: string } | null, piece: T): T | null {
  if (piece.append === undefined) return piece;
  if (!previous || previous.since !== piece.since || previous.text.length !== piece.from) return null;
  const { append, from: _from, ...rest } = piece;
  return { ...rest, text: previous.text + append } as T;
}

// Each word the bubble writes out fades in over FADE_MS: the renderer numbers the words in the order it draws them,
// the first time a number is seen is its word's birth, and a word younger than FADE_MS is drawn in its own box that
// fades from its age on (StreamedBubble), so that it goes on where it was when its box is drawn again.
export const FADE_MS = 450;

// The words of one render: BORN, the birth of each by its number (kept from one render to the next); NEXT, the number
// of the next word; ADOPT, whether a word seen for the first time is born NOW (a word the bubble writes out) or was
// always there (the text it opened on, or one shown at once).
export type WordFade = { born: number[]; next: number; now: number; adopt: boolean };

/** TEXT in words, each with the spaces after it, so that a word being written keeps its number as it grows. */
export const wordPieces = (text: string): string[] => text.match(/\s*\S+\s*/g) ?? [];

/** The birth of the next word FADE draws: the moment it was first seen, or -Infinity for one that was always there. */
export function wordBirth(fade: WordFade): number {
  const number = fade.next++;
  if (fade.born[number] === undefined) fade.born[number] = fade.adopt ? fade.now : -Infinity;
  return fade.born[number];
}

/** Whether a word born at BORN still fades at NOW. */
export const fading = (born: number, now: number) => now - born < FADE_MS;
