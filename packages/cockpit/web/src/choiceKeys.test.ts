import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choiceIndexForKey } from './choiceKeys.ts';

const press = (key: string, extra: object = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, target: { tagName: 'BODY' }, ...extra });

test('1 picks the first option, 3 the third', () => {
  assert.equal(choiceIndexForKey(press('1'), 3, false), 0);
  assert.equal(choiceIndexForKey(press('3'), 3, false), 2);
});

test('a letter picks the option it marks, a the first, C the third', () => {
  assert.equal(choiceIndexForKey(press('a'), 3, false), 0);
  assert.equal(choiceIndexForKey(press('C'), 3, false), 2);
});

test('a key beyond the options, or neither a digit nor a letter of one, picks nothing', () => {
  assert.equal(choiceIndexForKey(press('4'), 3, false), -1);
  assert.equal(choiceIndexForKey(press('0'), 3, false), -1);
  assert.equal(choiceIndexForKey(press('d'), 3, false), -1);
  assert.equal(choiceIndexForKey(press('z'), 3, false), -1);
  assert.equal(choiceIndexForKey(press('Enter'), 3, false), -1);
});

test('nothing while typing, with a modifier, or with a dialog open', () => {
  assert.equal(choiceIndexForKey(press('1', { target: { tagName: 'TEXTAREA' } }), 3, false), -1);
  assert.equal(choiceIndexForKey(press('1', { target: { tagName: 'INPUT' } }), 3, false), -1);
  assert.equal(choiceIndexForKey(press('1', { target: { tagName: 'DIV', isContentEditable: true } }), 3, false), -1);
  assert.equal(choiceIndexForKey(press('1', { metaKey: true }), 3, false), -1);
  assert.equal(choiceIndexForKey(press('1', { ctrlKey: true }), 3, false), -1);
  assert.equal(choiceIndexForKey(press('1', { altKey: true }), 3, false), -1);
  assert.equal(choiceIndexForKey(press('1'), 3, true), -1);
});
