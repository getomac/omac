import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserLanguage, firstStartGate, owesAnswer } from './firstStartGate.ts';

const asked = { signedIn: true, left: false, seen: false, error: false, answered: false, paused: false, late: false, show: false };

test('an install that has shown its cockpit on this device opens it at once, offline or with a mute server too', () => {
  assert.equal(firstStartGate({ ...asked, seen: true }), 'cockpit');
  assert.equal(firstStartGate({ ...asked, seen: true, paused: true }), 'cockpit');
  assert.equal(firstStartGate({ ...asked, paused: true }), 'cockpit', 'offline: never waits');
  assert.equal(firstStartGate({ ...asked, late: true }), 'cockpit', 'a server slow to answer: the cockpit, not a blank page');
  assert.equal(firstStartGate({ ...asked, error: true }), 'cockpit');
});

test('a fresh device waits a moment for the answer, then shows what it says', () => {
  assert.equal(firstStartGate(asked), 'wait');
  assert.equal(firstStartGate({ ...asked, answered: true, show: true }), 'first-start');
  assert.equal(firstStartGate({ ...asked, answered: true, late: true, show: true }), 'first-start', 'a late answer still takes her to her steps');
  assert.equal(firstStartGate({ ...asked, answered: true, show: true, left: true }), 'cockpit', '« Plus tard »');
  assert.equal(firstStartGate({ ...asked, answered: true, show: false }), 'cockpit');
  assert.equal(firstStartGate({ ...asked, signedIn: false }), 'cockpit');
});

test('her assistant counts as silent only while it owes her an answer and is not at work', () => {
  const said = (role: 'agent' | 'user') => ({ id: role, role, text: 'hi' });
  assert.equal(owesAnswer([], false), true, 'not started yet');
  assert.equal(owesAnswer([said('agent'), said('user')], false), true, 'she spoke last');
  assert.equal(owesAnswer([said('agent'), said('user')], true), false, 'it is working on it: not silent');
  assert.equal(owesAnswer([said('user'), said('agent')], false), false, 'it answered');
});

test("the welcome takes her browser's language, unless one was chosen or omac does not speak it", () => {
  assert.equal(browserLanguage('', 'en', ['fr-FR', 'en-US']), 'fr', "a server in English, her browser in French");
  assert.equal(browserLanguage('', 'fr', ['en-GB', 'fr']), 'en');
  assert.equal(browserLanguage('auto', 'en', ['fr']), 'fr', 'auto is no choice');
  assert.equal(browserLanguage('', 'fr', ['fr-CA']), '', 'already in it');
  assert.equal(browserLanguage('en', 'en', ['fr-FR']), '', 'a language chosen is kept');
  assert.equal(browserLanguage('', 'en', ['de-DE', 'fr']), 'fr', 'the first one omac speaks');
  assert.equal(browserLanguage('', 'en', ['de-DE']), '');
});
