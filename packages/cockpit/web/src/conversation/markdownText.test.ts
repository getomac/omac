import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dunderName, headingOf, indented, tableCells, tableStarts } from './markdownText.ts';

test('a row is cut at its pipes', () => {
  assert.deepEqual(tableCells('| a | b |'), ['a', 'b']);
  assert.deepEqual(tableCells('a | b'), ['a', 'b']);
  assert.deepEqual(tableCells('| a |  | c |'), ['a', '', 'c']);
});

test('a pipe inside a code span or escaped stays in its cell', () => {
  assert.deepEqual(tableCells("| `'a' | 'b'` | union type |"), ["`'a' | 'b'`", 'union type']);
  assert.deepEqual(tableCells('| `ps \\| grep x` | a \\| b |'), ['`ps | grep x`', 'a | b']);
  assert.deepEqual(tableCells('| one ` tick | two |'), ['one ` tick', 'two']);
});

test('a dunder name is not a word in bold', () => {
  assert.equal(dunderName('init'), true);
  assert.equal(dunderName('Important'), false);
  assert.equal(dunderName('two words'), false);
});

test('the indentation of a line is kept', () => {
  assert.deepEqual(indented('    return 1  '), ['\u00a0'.repeat(4), 'return 1']);
  assert.deepEqual(indented('\tx'), ['\u00a0\u00a0', 'x']);
  assert.deepEqual(indented('x'), ['', 'x']);
});

test('a table needs a rule of as many columns as its first row', () => {
  assert.equal(tableStarts('| a | b |', '|---|---|'), true);
  assert.equal(tableStarts('a | b', '-|-'), true);
  assert.equal(tableStarts('| a | b |', '|:-|-:|'), true);
  assert.equal(tableStarts('use a | b here', '---'), false);
  assert.equal(tableStarts('| a | b |', undefined), false);
  assert.equal(tableStarts('no pipe', '---'), false);
});

test('a heading keeps a # that belongs to its text', () => {
  assert.deepEqual(headingOf('## Using C#'), { level: 2, text: 'Using C#' });
  assert.deepEqual(headingOf('## Title ##'), { level: 2, text: 'Title' });
  assert.equal(headingOf('#no space'), null);
});
