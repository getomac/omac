import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickerProjects } from './projectSearch.ts';

const NAMES = ['shop-ops', 'Éclair & Co', 'Agence', 'La Boutique Éphémère'];

test('the picker lists the pinned projects first, in their order, then the others by name', () => {
  assert.deepEqual(pickerProjects(NAMES, ['shop-ops', 'gone', 'Agence']), ['shop-ops', 'Agence', 'Éclair & Co', 'La Boutique Éphémère']);
});

test('what is typed finds a project whatever its accents and case, by any of its words, and may find none', () => {
  assert.deepEqual(pickerProjects(NAMES, [], 'eclair'), ['Éclair & Co']);
  assert.deepEqual(pickerProjects(NAMES, [], ' EPHEMERE bout '), ['La Boutique Éphémère']);
  assert.deepEqual(pickerProjects(NAMES, [], 'nope'), []);
});
