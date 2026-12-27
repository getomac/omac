import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sayOf, sentences, spokenSentences, toSpeech, type SpeechWords } from './speech.ts';

const FR: SpeechWords = {
  image: 'une image',
  link: 'un lien',
  file: 'un fichier',
  code: 'du code',
  codeBlock: 'Un bloc de code.',
  table: (rows) => `Un tableau de ${rows} ligne${rows > 1 ? 's' : ''}.`,
  done: 'Fait :',
  todo: 'À faire :',
  task: 'tâche',
  theTask: 'la tâche',
  pullRequest: 'pull request',
  linking: 'dans|de|à|avec|pour|sur|et|voir',
  taskNames: 'tâches?|tickets?',
  abbreviations: 'M|Mme|Dr|env|etc|ex|p|n',
};

const said = (markdown: string) => spokenSentences(markdown, FR).map((sentence) => sentence.say);

test('links, images and addresses are said as what they are, a link keeps its words', () => {
  assert.equal(sayOf('Voir [la doc](https://x.dev/a) et https://example.com/page.', FR), 'Voir la doc et un lien.');
  assert.equal(sayOf('[https://x.dev](https://x.dev)', FR), 'un lien.');
  assert.equal(sayOf('![capture](shot.png) jointe', FR), 'une image jointe.');
});

test('code is summed up, a path is a file, plain words in backticks are read', () => {
  assert.equal(sayOf('Lance `node --test x.ts` maintenant', FR), 'Lance du code maintenant.');
  assert.equal(sayOf('Dans `packages/cockpit/web/src/View.tsx` et `README.md`', FR), 'Dans un fichier et un fichier.');
  assert.equal(sayOf('Le bouton `Écouter` marche', FR), 'Le bouton Écouter marche.');
});

test('commit ids are skipped, task and pull request numbers read naturally', () => {
  assert.equal(sayOf('Corrigé dans `9b1df9fd` et 4137e021ab.', FR), 'Corrigé dans et.');
  assert.equal(sayOf('La PR #1886 ferme #1885.', FR), 'La pull request 1886 ferme tâche 1885.');
  assert.equal(sayOf('Voir les tâches #12 et dans #13.', FR), 'Voir les tâches 12 et dans la tâche 13.');
  assert.equal(sayOf('Le mode #4 reste', FR), 'Le mode tâche 4 reste.', 'a linking word inside another word is no linking word');
});

test('emphasis, arrows, emoji and HTML are not said', () => {
  assert.equal(sayOf('**Fait** → _prêt_ 🎉 <br>', FR), 'Fait, prêt.');
  assert.equal(sayOf('🎉', FR), '');
});

test('sentences end at their dot, not at an abbreviation or inside a link or code', () => {
  const cut = sentences('M. Dupont arrive. Voir `a.b.c` puis https://x.dev/a.b. Fini !', FR);
  assert.deepEqual(cut.map((part) => part.raw), ['M. Dupont arrive.', 'Voir `a.b.c` puis https://x.dev/a.b.', 'Fini !']);
  assert.deepEqual(cut.map((part) => part.say), ['M. Dupont arrive.', 'Voir du code puis un lien.', 'Fini !']);
});

test('a very long sentence is cut at a comma past the longest length', () => {
  const long = `${'mot '.repeat(60).trim()}, suite.`;
  assert.equal(sentences(long, FR).length, 2);
});

test('blocks: code and tables are summed up, rules are silent, checklists say done or to do', () => {
  const markdown = ['# Bilan', '', '- [x] Tests verts', '- [ ] Captures', '', '```sh', 'ls', '```', '', '---', '', '| a | b |', '|---|---|', '| 1 | 2 |', '| 3 | 4 |', '', '> Une citation.'].join('\n');
  assert.deepEqual(toSpeech(markdown, FR).map((block) => block.kind), ['title', 'item', 'item', 'code', 'rule', 'table', 'quote']);
  assert.deepEqual(said(markdown), ['Bilan.', 'Fait : Tests verts.', 'À faire : Captures.', 'Un bloc de code.', 'Un tableau de 2 lignes.', 'Une citation.']);
});

test('a paragraph over several lines is one text, a list item takes its following lines', () => {
  assert.deepEqual(said('Première ligne\nsuite de la phrase.\n\n1. Un\n   deux.'), ['Première ligne suite de la phrase.', 'Un deux.']);
});
