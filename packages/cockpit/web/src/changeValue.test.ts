import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ValueLine, changedLines, folds } from './changeValue.ts';

// A value's lines as written, a changed line between ** **.
const shown = (lines: ValueLine[]) => lines.map((line) => (line.changed ? `**${line.text}**` : line.text)).join('\n');
const both = (value: { before: ValueLine[]; after: ValueLine[] }) => ({ before: shown(value.before), after: shown(value.after) });

test('a value folds past four lines or 280 characters', () => {
  assert.equal(folds('En cours'), false);
  assert.equal(folds('a\nb\nc\nd'), false);
  assert.equal(folds('a\nb\nc\nd\ne'), true);
  assert.equal(folds('x'.repeat(280)), false);
  assert.equal(folds('x'.repeat(281)), true);
});

test('of two long texts, only the lines that change show, a line of context around, the rest an ellipsis', () => {
  const notes = Array.from({ length: 12 }, (_, at) => `line ${at + 1}`).join('\n');
  const after = notes.replace('line 6', 'line six') + '\nclosed';
  assert.deepEqual(both(changedLines(notes, after)), {
    before: '…\nline 5\n**line 6**\nline 7\n…\nline 12',
    after: '…\nline 5\n**line six**\nline 7\n…\nline 12\n**closed**',
  });
});

test('short values, the same text twice, or texts with nothing in common read whole', () => {
  assert.deepEqual(both(changedLines('En cours', 'À valider')), { before: '**En cours**', after: '**À valider**' });
  assert.deepEqual(both(changedLines('a\nb\nc\nd\ne\nf', 'z')), { before: '**a**\n**b**\n**c**\n**d**\n**e**\n**f**', after: '**z**' });
  const same = 'a\nb\nc\nd\ne';
  assert.deepEqual(both(changedLines(same, same)), { before: '**a**\n**b**\n**c**\n**d**\n**e**', after: '**a**\n**b**\n**c**\n**d**\n**e**' });
});
