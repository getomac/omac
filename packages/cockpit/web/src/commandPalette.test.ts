import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paletteMatches } from './commandPalette.ts';

const entries = [
  { id: 'journal', label: 'Journal', group: 'Vues' },
  { id: 'todo', label: 'À traiter', group: 'Vues' },
  { id: 'settings:notifications', label: 'Notifications', group: 'Réglages' },
  { id: 'settings:general', label: 'Général', group: 'Réglages' },
];

test('the palette keeps the entries holding every word typed, accents and case aside, a label that starts with it first', () => {
  assert.deepEqual(paletteMatches('', entries).map((one) => one.id), ['journal', 'todo', 'settings:notifications', 'settings:general']);
  assert.deepEqual(paletteMatches('a traiter', entries).map((one) => one.id), ['todo']);
  assert.deepEqual(paletteMatches('REGLAGES gen', entries).map((one) => one.id), ['settings:general']);
  assert.deepEqual(paletteMatches('n', entries).map((one) => one.id), ['settings:notifications', 'journal', 'settings:general']);
  assert.deepEqual(paletteMatches('zzz', entries), []);
});
