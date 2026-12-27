import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileLink, inlineImage } from './attachmentLink.ts';

test('a PNG, JPEG, WebP or GIF shows inline, an SVG or any other file does not', () => {
  for (const name of ['file-1-0-shot.png', 'file-1-0-photo.JPG', 'file-1-0-a.jpeg', 'file-1-0-a.webp', 'file-1-0-a.gif']) assert.equal(inlineImage(name), true, name);
  for (const name of ['file-1-0-logo.svg', 'file-1-0-rapport.pdf', 'file-1-0-png', 'file-1-0-a.png.zip']) assert.equal(inlineImage(name), false, name);
});

test('a home screen app opens a file beside itself instead of downloading it in its own window', () => {
  assert.deepEqual(fileLink('rapport.pdf', true), { target: '_blank', rel: 'noopener' });
  assert.deepEqual(fileLink('rapport.pdf', false), { download: 'rapport.pdf' });
});
