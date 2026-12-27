import assert from 'node:assert/strict';
import { test } from 'node:test';
import { streamedTail } from './streamedTail.ts';

test('a short text is whole, a long one keeps its end from the start of a line', () => {
  assert.equal(streamedTail('one\ntwo', 100), 'one\ntwo');
  assert.equal(streamedTail('first line\nsecond line\nthird', 14), '…\n\nthird');
});

test('a code block the cut falls in is opened again', () => {
  const text = 'Intro\n```sh\nls -la\npwd\ndate\n```\nend';
  assert.equal(streamedTail(text, 18), '…\n\n```\npwd\ndate\n```\nend');
  assert.equal(streamedTail(text, 5), '…\n\nend');
});
