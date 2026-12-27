import type { MentionMark } from './Composer.tsx';

// Backspace on a mention drawn as a pill (#1746, Mentions.atomic): the caret right after a known mark, or after the blank the
// pick left behind it, takes the whole mark away at once; null when the caret is not there (Backspace then erases a letter).
export function erasedMark(text: string, caret: number, marks: MentionMark[]): { text: string; caret: number } | null {
  for (const mark of marks) {
    if (!mark.color) continue;
    const end = mark.at + mark.length;
    const to = caret === end ? end : caret === end + 1 && text[end] === ' ' ? end + 1 : -1;
    if (to < 0) continue;
    return { text: text.slice(0, mark.at) + text.slice(to), caret: mark.at };
  }
  return null;
}
