import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { planSteps, TITLE_LIMIT } from './planSteps.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const plan = (name: string) => fs.readFileSync(path.join(HERE, '..', 'fixtures', 'plans', name), 'utf8');

test('a numbered list under the Steps heading gives one step per item', () => {
  const outline = planSteps(plan('numbered.md'));
  assert.equal(outline?.style, 'list');
  assert.deepEqual(outline?.steps.map((step) => step.title), [
    'Écrire le formateur CSV',
    'Ajouter la route `GET /orders.csv` qui lit les commandes…',
    'Brancher le bouton « Exporter » sur la route, dans…',
    'Tester : `toCsv` sur des cas limites (virgule, guillemet…',
  ]);
  assert.match(outline?.before ?? '', /## Étapes\n$/);
  assert.match(outline?.after ?? '', /^\n## Vérification/);
});

test('the rest of an item is its body, a fenced block and a nested list kept', () => {
  const steps = planSteps(plan('numbered.md'))?.steps ?? [];
  assert.equal(steps[0].body, 'une fonction pure `toCsv(rows)` dans `src/csv.ts`, avec échappement des guillemets.');
  assert.match(steps[1].body, /^Ajouter la route .*\n```ts\nres\.setHeader/s);
  assert.match(steps[2].body, /\n- désactivé pendant le chargement\n- même filtre que la liste$/);
});

test('a title stays short and the whole line moves to the body', () => {
  for (const step of planSteps(plan('numbered.md'))?.steps ?? []) assert.ok(step.title.length <= TITLE_LIMIT);
  assert.match(planSteps(plan('numbered.md'))?.steps[1].body ?? '', /^Ajouter la route `GET \/orders\.csv` qui lit les commandes filtrées/);
});

test('sections give one step each, without their numbering, and leave Context and Verification out', () => {
  const outline = planSteps(plan('sections.md'));
  assert.equal(outline?.style, 'sections');
  assert.deepEqual(outline?.steps.map((step) => step.title), ['Isoler l\'envoi', 'Valider les champs', 'Couvrir par un test']);
  assert.equal(outline?.steps[1].body, 'Refuser un e-mail invalide avant l\'envoi.\nAfficher l\'erreur sous le champ.');
  assert.match(outline?.before ?? '', /## Contexte[\s\S]*\n$/);
  assert.match(outline?.after ?? '', /^## Vérification/);
});

test('sub-sections of the Steps heading are the steps', () => {
  const outline = planSteps(plan('nested.md'));
  assert.deepEqual(outline?.steps.map((step) => step.title), ['Read the parser', 'Handle the empty case']);
  assert.equal(outline?.level, 3);
  assert.match(outline?.after ?? '', /^## Tests/);
});

test('a plan without structure gives null', () => {
  assert.equal(planSteps(plan('flat.md')), null);
  assert.equal(planSteps(''), null);
});

test('a heading or a list inside a code fence is not a step', () => {
  assert.equal(planSteps('Intro\n\n```\n## Step A\n## Step B\n1. one\n```\n'), null);
});
