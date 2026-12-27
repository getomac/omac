// The cells of a table's row: cut at each |, but not one inside a code span (`a | b`) nor an
// escaped one (\\|), which is shown as a plain |.
export function tableCells(row: string): string[] {
  const line = row.trim().replace(/^\|/, '');
  const cells: string[] = [];
  let cell = '';
  let at = 0;
  while (at < line.length) {
    const character = line[at];
    if (character === '\\' && line[at + 1] === '|') {
      cell += '|';
      at += 2;
    } else if (character === '`') {
      let run = 1;
      while (line[at + run] === '`') run += 1;
      const fence = '`'.repeat(run);
      const close = line.indexOf(fence, at + run);
      const end = close < 0 ? at + run : close + run;
      cell += line.slice(at, end).split('\\|').join('|');
      at = end;
    } else if (character === '|') {
      cells.push(cell.trim());
      cell = '';
      at += 1;
    } else {
      cell += character;
      at += 1;
    }
  }
  if (cell.trim() || !cells.length) cells.push(cell.trim());
  return cells;
}

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

// The line that opens a block of code, and what stands out in a line: code, bold, struck, italic, a link.
export const FENCE = /^\s*(`{3,}|~{3,})/;
export const INLINE =
  /(`+)([\s\S]*?[^`])\1(?!`)|\*\*((?:[^*]|\*[^*\s][^*]*\*)+?)\*\*|__([^_]+?)__|~~([^~]+?)~~|\*([^*\s][^*]*?)\*|\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

// A table starts with a row and, under it, a rule of as many columns: a line of dashes under a
// sentence that holds a | is a rule of the text, not a table.
export const tableStarts = (row: string, rule: string | undefined) =>
  rule !== undefined && row.includes('|') && TABLE_RULE.test(rule) && tableCells(rule).length === tableCells(row).length;

// A heading's text: the #s that close it are dropped only after a space (« Using C# » keeps its own).
export function headingOf(line: string): { level: number; text: string } | null {
  const match = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
  return match ? { level: match[1].length, text: match[2] } : null;
}

// A name written between two double underscores (__init__, __main__, __name__) is a name of
// the code, shown as written, not a word in bold.
export const dunderName = (inside: string) => /^[a-z][a-z0-9]*$/.test(inside);

// A line of a paragraph as you typed it: its indentation, kept as spaces that do not collapse, and the rest.
export function indented(line: string): [indent: string, rest: string] {
  const spaces = /^[ \t]*/.exec(line)![0].replace(/\t/g, '  ').length;
  return ['\u00a0'.repeat(spaces), line.trim()];
}
