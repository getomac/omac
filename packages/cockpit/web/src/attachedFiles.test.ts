import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type AttachedFile, chatLine, messageWith, shortName } from './attachedFiles.ts';

test('a short name shows whole, a long one keeps its extension after the ellipsis', () => {
  assert.equal(shortName('rapport.pdf'), 'rapport.pdf');
  assert.equal(shortName('a'.repeat(24)), 'a'.repeat(24));
  const long = shortName('rapport-tres-long-du-trimestre.pdf');
  assert.equal(long, 'rapport-tres-long-d….pdf');
  assert.equal(long.length, 24);
});

test('a long name without an extension, or with a dot that is not one, is cut at the end', () => {
  assert.equal(shortName('Makefile-de-la-production-finale'), 'Makefile-de-la-producti…');
  assert.equal(shortName('.env-de-production-tres-longue'), '.env-de-production-tres…');
  assert.equal(shortName('version-1.2-de-la-note-de-cadrage'), 'version-1.2-de-la-note-…');
});

test('the message carries one Image: or File: line per ready file, after the text', () => {
  const files: AttachedFile[] = [
    { id: '1', name: 'shot.png', image: true, state: 'ready', line: chatLine(true, '/up/shot.png') },
    { id: '2', name: 'big.zip', image: false, state: 'sending' },
    { id: '3', name: 'bad.pdf', image: false, state: 'failed', reason: 'too big' },
    { id: '4', name: 'notes.txt', image: false, state: 'ready', line: chatLine(false, '/up/notes.txt') },
  ];
  assert.equal(messageWith('Look at this  \n', files), 'Look at this\nImage: /up/shot.png\nFile: /up/notes.txt');
  assert.equal(messageWith('', files), 'Image: /up/shot.png\nFile: /up/notes.txt');
  assert.equal(messageWith('Just text', []), 'Just text');
});
