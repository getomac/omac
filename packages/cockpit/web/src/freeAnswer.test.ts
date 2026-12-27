import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendsFreeAnswer } from './freeAnswer.ts';

const press = (key: string, extra: object = {}) => ({ key, metaKey: false, ctrlKey: false, ...extra });

test('Cmd+Enter and Ctrl+Enter send the free answer', () => {
  assert.equal(sendsFreeAnswer(press('Enter', { metaKey: true })), true);
  assert.equal(sendsFreeAnswer(press('Enter', { ctrlKey: true })), true);
});

test('Enter alone goes to the next line, as does a composition in progress', () => {
  assert.equal(sendsFreeAnswer(press('Enter')), false);
  assert.equal(sendsFreeAnswer(press('Enter', { metaKey: true, isComposing: true })), false);
  assert.equal(sendsFreeAnswer(press('a', { metaKey: true })), false);
});
