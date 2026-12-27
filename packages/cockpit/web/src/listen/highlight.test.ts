import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findSentence, shownWords } from './highlight.ts';

test('a sentence is found in the shown text without its Markdown, whatever its line breaks', () => {
  assert.deepEqual(shownWords('Voir **la** [doc](https://x.dev) et `a.ts`.'), ['Voir', 'la', 'doc', 'et', 'a.ts.']);
  const text = 'Bonjour. Voir la\ndoc et a.ts. Fin.';
  const at = findSentence(text, 'Voir **la** [doc](https://x.dev) et `a.ts`.');
  assert.deepEqual(at, [9, 29]);
  assert.equal(text.slice(...at!), 'Voir la\ndoc et a.ts.');
});

test('the search starts after the sentence before, and falls back to the first words', () => {
  const text = 'Oui. Oui. Plus loin dans le texte, folded…';
  assert.deepEqual(findSentence(text, 'Oui.', 4), [5, 9]);
  assert.deepEqual(findSentence(text, 'Plus loin dans le texte, cette suite est repliée et cachée.'), [10, 27]);
  assert.equal(findSentence(text, 'Absent.'), null);
});
