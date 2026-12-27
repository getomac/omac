// Where a sentence read aloud is in the text the page shows (#1889), to highlight it. Pure: from the sentence's Markdown
// to the words drawn, then found in the shown text whatever its spaces and line breaks.

/** What the page draws of a sentence's Markdown: the words, without its syntax. */
export const shownWords = (raw: string): string[] =>
  raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .split(/\s+/)
    .filter(Boolean);

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where the sentence RAW is in TEXT, from FROM on: [start, end), or null. Its first words alone when the whole is not shown (a folded reply). */
export function findSentence(text: string, raw: string, from = 0): [number, number] | null {
  const words = shownWords(raw);
  for (const count of [words.length, Math.min(words.length, 6), Math.min(words.length, 4)]) {
    if (!count) return null;
    const pattern = new RegExp(words.slice(0, count).map(escape).join('\\s+'), 'u');
    const found = pattern.exec(text.slice(from));
    if (found) return [from + found.index, from + found.index + found[0].length];
  }
  return null;
}
