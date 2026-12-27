import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerOption, answerRows, recommendedChoice } from './answerOption.ts';

const LONG = 'Rouvrir la tâche précédente et y reprendre toute la vue du Contexte telle quelle';

const CASES: [name: string, option: string, choice: string, detail: string, recommended: boolean][] = [
  ['a choice and its detail', 'Attendre : me relancer une fois #2022 fusionnée', 'Attendre', 'me relancer une fois #2022 fusionnée', false],
  ['an English colon', 'Wait: I start again from main', 'Wait', 'I start again from main', false],
  ['a no-break space before the colon', 'Attendre : plus tard', 'Attendre', 'plus tard', false],
  ['no separator', 'Oui', 'Oui', '', false],
  ['a start too long to be a choice', `${LONG} : sans conflit`, `${LONG} : sans conflit`, '', false],
  ['the mark at the end of the choice', 'Attendre #2022 (recommandé) : je repars de main', 'Attendre #2022', 'je repars de main', true],
  ['the mark at the end of the text', 'Attendre : je repars de main (Recommandée).', 'Attendre', 'je repars de main.', true],
  ['the mark without a detail', 'Keep both (Recommended)', 'Keep both', '', true],
  ['the mark after a start too long', `${LONG} (recommandé) : sans conflit`, `${LONG} : sans conflit`, '', true],
  ['the word alone is no mark', 'Suivre le format recommandé', 'Suivre le format recommandé', '', false],
  ['the colon of an address', 'Garder https://omac.dev/a', 'Garder https://omac.dev/a', '', false],
  ['the colon of an hour', 'Envoyer à 12:30', 'Envoyer à 12:30', '', false],
  ['an hour in the choice, then its detail', 'Envoyer à 12:30 : avant la réunion', 'Envoyer à 12:30', 'avant la réunion', false],
  ['only the first colon separates', 'Attendre : deux raisons : la vue et le menu', 'Attendre', 'deux raisons : la vue et le menu', false],
  ['nothing before the colon', ': rien', ': rien', '', false],
];

for (const [name, option, choice, detail, recommended] of CASES) {
  test(`an answer's choice, detail and mark: ${name}`, () => assert.deepEqual(answerOption(option), { choice, detail, recommended }));
}

test("the choice the companion's opinion names first is the recommended one (#1852); none when it names none", () => {
  const choices = ['#general', '#ops-stock', 'A private message'];
  assert.equal(recommendedChoice('#ops-stock: the team follows the shortages there, not #general', choices), '#ops-stock');
  assert.equal(recommendedChoice('I would send A PRIVATE MESSAGE to logistics', choices), 'A private message');
  assert.equal(recommendedChoice('Ask the client first', choices), '');
  assert.equal(recommendedChoice('', choices), '');
});

test("an opinion that names the short choice recommends the whole option, and a choice inside another word is not named", () => {
  const options = ['Non : on garde tout', 'Attendre #2022 (recommandé) : je repars de main'];
  assert.equal(recommendedChoice('Attendre #2022, sans conflit ensuite', options), options[1]);
  assert.equal(recommendedChoice('Le nonce suffit', options), '');
});

test("a question's rows send the whole option; one leads at most: the companion's pick, else the agent's mark", () => {
  const options = ['Attendre #2022 (recommandé) : je repars de main', 'Rouvrir #2022 : tout dans la même PR'];
  assert.deepEqual(answerRows(options), [
    { id: options[0], label: 'Attendre #2022', detail: 'je repars de main', lead: 'recommended' },
    { id: options[1], label: 'Rouvrir #2022', detail: 'tout dans la même PR' },
  ]);
  assert.deepEqual(answerRows(options, 'Rouvrir #2022 : une seule relecture.').map((row) => [row.id, row.lead]), [[options[1], 'recommended'], [options[0], undefined]]);
  assert.deepEqual(answerRows(['Oui', 'Non']), [{ id: 'Oui', label: 'Oui' }, { id: 'Non', label: 'Non' }]);
});
