import type { Block, DiffFile, Row } from './diffView.ts';

// Comments left on lines of a task's diff (DiffView.tsx), sent to its agent in one message. A comment holds where it
// starts (the row's number on the new side, or on the old side for a removed line), the lines it quotes as the diff
// shows them, and its text. It sits under its lines as long as the diff still shows those lines there; a sent one is
// forgotten once they are gone, a pending one stays and goes with the rest.

export type DiffComment = { id: string; path: string; start: string; line: number; end: number; old?: boolean; quote: string[]; text: string; sent?: number };
export type Placed = { from: number; to: number };
export type MessageWords = { intro: string; old: string };

const SIGN: Record<Row['kind'], string> = { add: '+', del: '-', ctx: ' ' };

export const rowKey = (row: Row) => (row.kind === 'del' ? `o${row.old}` : `n${row.new}`);

export const rowText = (row: Row) => SIGN[row.kind] + row.parts.map((part) => part.text).join('');

const isRow = (block: Block | undefined): block is Row => !!block && block.kind !== 'gap';

// The rows from one block to another of a file, in either order, stopping at a gap: a comment covers lines that touch.
export function rowsBetween(file: DiffFile, one: number, other: number): Row[] {
  const [from, to] = one <= other ? [one, other] : [other, one];
  const rows: Row[] = [];
  for (let index = from; index <= to; index += 1) {
    const block = file.blocks[index];
    if (!isRow(block)) break;
    rows.push(block);
  }
  return rows;
}

// A comment on rows: numbered on the new file's side, or on the old file's when the rows are only removed lines.
export function commentOn(path: string, rows: Row[], text: string, id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`): DiffComment {
  const kept = rows.filter((row) => row.kind !== 'del');
  const numbers = kept.length ? kept.map((row) => row.new ?? 0) : rows.map((row) => row.old ?? 0);
  return { id, path, start: rowKey(rows[0]), line: numbers[0], end: numbers[numbers.length - 1], old: kept.length ? undefined : true, quote: rows.map(rowText), text: text.trim() };
}

// Where a comment's lines are in the file as the diff shows it now, or null once they changed.
export function placeOf(comment: DiffComment, file: DiffFile | undefined): Placed | null {
  if (!file || file.path !== comment.path) return null;
  const from = file.blocks.findIndex((block) => isRow(block) && rowKey(block) === comment.start);
  if (from < 0) return null;
  const to = from + comment.quote.length - 1;
  const rows = rowsBetween(file, from, to);
  return rows.length === comment.quote.length && rows.every((row, index) => rowText(row) === comment.quote[index]) ? { from, to } : null;
}

export const lineLabel = (comment: DiffComment, words: Pick<MessageWords, 'old'>) =>
  `${comment.path}:${comment.end > comment.line ? `${comment.line}-${comment.end}` : comment.line}${comment.old ? ` ${words.old}` : ''}`;

const fenceFor = (lines: string[]) => {
  let fence = '```';
  while (lines.some((line) => line.includes(fence))) fence += '`';
  return fence;
};

// The one message the comments go in, in the order they were written: for each, file:line, the lines it quotes and
// its text.
export function commentMessage(comments: DiffComment[], words: MessageWords): string {
  const items = comments.map((comment, index) => {
    const fence = fenceFor(comment.quote);
    return [`${index + 1}. ${lineLabel(comment, words)}`, `${fence}diff`, ...comment.quote, fence, comment.text].join('\n');
  });
  return [words.intro, ...items].join('\n\n');
}

// What is kept of a task's comments once its diff is read: the pending ones, and the sent ones still on their lines.
export function keptComments(comments: DiffComment[], files: DiffFile[]): DiffComment[] {
  return comments.filter((comment) => !comment.sent || !!placeOf(comment, files.find((file) => file.path === comment.path)));
}
