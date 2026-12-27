import { diffArrays } from 'diff';

// A field's value before → after on a proposal's card (#1939): past FOLD_LINES lines or FOLD_CHARS characters it folds
// to its first lines, « Show all » opening it; of two long texts, only the lines that change show.
export const FOLD_LINES = 4;
export const FOLD_CHARS = 280;

export const folds = (text: string) => text.length > FOLD_CHARS || text.split('\n').length > FOLD_LINES;

// A line of a value as it shows: CHANGED when the change removes or adds it, else a line of context or the « … » of
// the lines left out.
export type ValueLine = { text: string; changed: boolean };

const GAP: ValueLine = { text: '…', changed: false };

// The lines that change in BEFORE and AFTER, a line of context around each change, the lines left out as one « … ».
// Short values, the same text twice, or texts with no line in common come back whole, every line changed.
export function changedLines(before: string, after: string): { before: ValueLine[]; after: ValueLine[] } {
  const whole = (text: string) => text.split('\n').map((line) => ({ text: line, changed: true }));
  if (!folds(before) && !folds(after)) return { before: whole(before), after: whole(after) };
  const lines = diffArrays(before.split('\n'), after.split('\n')).flatMap((part) =>
    part.value.map((text) => ({ text, side: part.added ? 'after' : part.removed ? 'before' : 'both' })));
  if (lines.every((line) => line.side === 'both') || !lines.some((line) => line.side === 'both')) return { before: whole(before), after: whole(after) };
  const changed = (at: number) => !!lines[at] && lines[at].side !== 'both';
  const kept = lines.map((_, at) => changed(at - 1) || changed(at) || changed(at + 1));
  const of = (side: 'before' | 'after') => {
    const out: ValueLine[] = [];
    lines.forEach((line, at) => {
      if (line.side !== side && line.side !== 'both') return;
      if (kept[at]) out.push({ text: line.text, changed: line.side === side });
      else if (out[out.length - 1] !== GAP) out.push(GAP);
    });
    return out;
  };
  return { before: of('before'), after: of('after') };
}
