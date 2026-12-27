import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localVoices, pickVoice, type DeviceVoice } from './voices.ts';

const voice = (name: string, lang: string, localService = true): DeviceVoice => ({ name, lang, voiceURI: `uri:${name}`, localService });

test('an online voice is never listed nor picked, even when it is the only one of the language', () => {
  const google = voice('Google français', 'fr-FR', false);
  assert.deepEqual(localVoices([google], 'fr'), []);
  assert.equal(pickVoice([google], 'fr', google.voiceURI), null, 'not even when it was chosen');
  assert.equal(pickVoice([google, voice('Thomas', 'fr-FR')], 'fr', '')?.name, 'Thomas');
});

test('the local voices of the language, enhanced first, then those of France, other languages left out', () => {
  const voices = [voice('Amélie', 'fr-CA'), voice('Samantha', 'en-US'), voice('Thomas', 'fr-FR'), voice('Audrey (améliorée)', 'fr-FR'), voice('Marie', 'fr_FR')];
  assert.deepEqual(localVoices(voices, 'fr').map((one) => one.name), ['Audrey (améliorée)', 'Thomas', 'Marie', 'Amélie']);
});

test('the chosen voice is kept while it is a local voice of the language, else the best one', () => {
  const voices = [voice('Thomas', 'fr-FR'), voice('Amélie', 'fr-CA')];
  assert.equal(pickVoice(voices, 'fr', 'uri:Amélie')?.name, 'Amélie');
  assert.equal(pickVoice(voices, 'fr', 'uri:Gone')?.name, 'Thomas');
  assert.equal(pickVoice(voices, 'en', ''), null);
});
