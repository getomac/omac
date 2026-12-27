import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactRow, firstLink, isLong, linkName, permissionAsked, rowType, shortOpinion, textParts } from './deckCard.ts';

test('a link reads as the name of its app, else its host', () => {
  assert.equal(linkName('https://mail.google.com/mail/u/0/#inbox/FMfcg'), 'Gmail');
  assert.equal(linkName('https://app.asana.com/0/1209/1210'), 'Asana');
  assert.equal(linkName('https://www.example.org/a'), 'example.org');
  assert.deepEqual(textParts('Reply in https://mail.google.com/mail/u/0/#inbox/X. Then close https://app.asana.com/0/1/2'), [
    'Reply in ', { url: 'https://mail.google.com/mail/u/0/#inbox/X', name: 'Gmail' }, '. Then close ', { url: 'https://app.asana.com/0/1/2', name: 'Asana' },
  ]);
  assert.deepEqual(textParts('no link'), ['no link']);
  assert.equal(firstLink('', 'see https://github.com/o/r/pull/1 now'), 'https://github.com/o/r/pull/1');
});

test('only a long content fades with « Read all »', () => {
  assert.equal(isLong('Salut Théo, ça va bien merci !', 3), false);
  assert.equal(isLong('one\ntwo\nthree\nfour\nfive', 4), true);
  assert.equal(isLong('x'.repeat(56 * 4), 4), false);
  assert.equal(isLong('x'.repeat(56 * 4 + 1), 4), true);
});

// The gestures of each kind as its card gives them, and what a project's list adds to them.
const primary = (key: string) => ({ key, tone: 'primary' });
const plain = (...keys: string[]) => keys.map((key) => ({ key }));
const LATER = plain('later', 'link');
const CHAT = plain('chat', 'later');
const ROWS: [string, { key: string; tone?: string }[], { key: string }[], string, string[]][] = [
  ['a PR ready', [primary('accept'), ...plain('send_back')], LATER, 'accept', ['send_back', 'later']],
  ['a PR to fix', [primary('refuse0'), ...plain('accept1')], LATER, 'refuse0', ['accept1', 'later']],
  ['a plan', [primary('approve'), ...plain('refuse')], plain('correct', 'chat', 'later'), 'approve', ['correct', 'chat']],
  ['a plan its companion corrects', [primary('send_back'), ...plain('approve', 'refuse')], CHAT, 'send_back', ['approve', 'chat']],
  ['a question', [primary('answer')], plain('write', 'chat', 'later'), 'answer', ['write', 'chat']],
  ['a permission', [primary('allow'), ...plain('deny')], CHAT, 'allow', ['deny', 'chat']],
  ['a task to start', [primary('accept'), ...plain('edit', 'refuse')], LATER, 'accept', ['edit', 'later']],
  ['an action for you', [primary('accept'), ...plain('agent', 'refuse')], LATER, 'accept', ['later', 'link']],
  ['a mail', [primary('accept'), ...plain('self', 'refuse')], LATER, 'accept', ['later', 'link']],
  ['the end of a task', [primary('accept0'), { key: 'accept1' }, { key: 'accept2', tone: 'danger' }], LATER, 'accept0', ['accept1', 'later']],
];

test('a row shows one gesture in words and two icons; what refuses is on the card in large', () => {
  for (const [what, gestures, added, main, more] of ROWS) {
    const row = compactRow(gestures, added);
    assert.equal(row.main?.key, main, what);
    assert.deepEqual(row.more.map((one) => one.key), more, what);
  }
});

test('a run that failed is tried again from its row, or set aside there', () => {
  const row = compactRow([primary('retry'), ...plain('refuse')], LATER, true);
  assert.deepEqual([row.main?.key, row.more.map((one) => one.key)], ['retry', ['refuse', 'later']]);
  assert.equal(compactRow(plain('refuse'), LATER, true).main?.key, 'refuse');
});

test('each kind of card has its word, a PR to fix its own', () => {
  const kinds: [string, Record<string, string>, string][] = [
    ['merge', { recommend: 'merge' }, 'merge'], ['merge', {}, 'merge'], ['merge', { recommend: 'fix' }, 'merge_fix'], ['plan', {}, 'plan'], ['question', {}, 'question'], ['report', {}, 'question'],
    ['permission', {}, 'permission'], ['task', {}, 'task'], ['manual', {}, 'manual'], ['mail', {}, 'other'], ['something new', {}, 'other'],
  ];
  for (const [kind, fields, type] of kinds) assert.equal(rowType(kind, fields), type, kind);
});

test('an opinion in a few words: its first sentence, its links named', () => {
  assert.equal(shortOpinion('Ready to merge: 3 tests out of 3. Nothing else moves.'), 'Ready to merge: 3 tests out of 3');
  assert.equal(shortOpinion('Answer in https://mail.google.com/mail/u/0/#inbox/X\nbefore noon'), 'Answer in Gmail before noon');
  assert.equal(shortOpinion('Reads v1.2 of the file'), 'Reads v1.2 of the file');
  assert.equal(shortOpinion(''), '');
});

test('a permission is allowed from its row only when the row shows all of its command', () => {
  const cases: [string, string, boolean][] = [
    ['Bash npm install pdfkit\nDo you want to allow Bash?', 'Bash npm install pdfkit', true],
    ['Bash npm install pdfkit', 'Bash npm install pdfkit', true],
    [`Bash ${'echo ok && '.repeat(12)}rm -rf data\nDo you want to proceed?`, `Bash ${'echo ok && '.repeat(12)}rm -rf data`, false],
    ['Bash cd site\nnpm ci\nrm -rf data\nDo you want to proceed?', 'Bash cd site\nnpm ci\nrm -rf data', false],
    ['Bash npm run …\nDo you want to proceed?', 'Bash npm run …', false],
    ['', '', false],
  ];
  for (const [text, command, whole] of cases) assert.deepEqual(permissionAsked(text), { command, whole }, text);
});
