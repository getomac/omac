import assert from 'node:assert/strict';
import { test } from 'node:test';
import { submitsOnEnter } from './sendKey.ts';

test('Enter sends from a keyboard, Shift+Enter or a composition breaks the line', () => {
  assert.equal(submitsOnEnter({ key: 'Enter', shiftKey: false }, false), true);
  assert.equal(submitsOnEnter({ key: 'Enter', shiftKey: true }, false), false);
  assert.equal(submitsOnEnter({ key: 'Enter', shiftKey: false, isComposing: true }, false), false);
  assert.equal(submitsOnEnter({ key: 'a', shiftKey: false }, false), false);
});

test('on a touch screen Enter only breaks the line', () => {
  assert.equal(submitsOnEnter({ key: 'Enter', shiftKey: false }, true), false);
  assert.equal(submitsOnEnter({ key: 'Enter', shiftKey: true }, true), false);
});
