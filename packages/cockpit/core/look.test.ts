import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookProblem } from './look.ts';

test('the chat settings take shown or hidden and nothing else', () => {
  for (const name of ['omac.chat-tools', 'omac.chat-omac']) {
    assert.equal(lookProblem(name, 'hidden'), '');
    assert.equal(lookProblem(name, 'shown'), '');
    assert.match(lookProblem(name, 'nord'), /^not a/);
    assert.match(lookProblem(name, ''), /^not a/);
  }
});

test('the avatar is an initial or a planet and nothing else', () => {
  assert.equal(lookProblem('omac.avatar', 'initial'), '');
  assert.equal(lookProblem('omac.avatar', 'planet'), '');
  assert.match(lookProblem('omac.avatar', 'seal'), /^not a/);
  assert.match(lookProblem('omac.avatar', ''), /^not a/);
});

test('theme and fonts keep their pattern, other names are refused', () => {
  assert.equal(lookProblem('omac.theme', 'nord'), '');
  assert.match(lookProblem('omac.theme', 'No Way'), /^not a/);
  assert.match(lookProblem('omac.other', 'shown'), /^look:/);
  assert.match(lookProblem('omac.board', 'lanes'), /^look:/);
});

