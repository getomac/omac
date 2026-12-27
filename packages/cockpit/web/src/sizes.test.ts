import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sizeText } from './sizes.ts';

const catalog = (lang: string) => {
  const text = new Map(fs.readFileSync(new URL(`../../../../i18n/${lang}.tsv`, import.meta.url), 'utf8').split('\n').map((line) => line.split('\t') as [string, string]));
  return (key: string, params: { n: string }) => (text.get(key) ?? key).replace('{n}', params.n);
};

test('a size is written in the language of the cockpit', () => {
  const en = catalog('en');
  const fr = catalog('fr');
  assert.equal(sizeText(1.5 * 1024 ** 3, en, 'en'), '1.5 GB');
  assert.equal(sizeText(1.5 * 1024 ** 3, fr, 'fr'), '1,5 Go');
  assert.equal(sizeText(512, en, 'en'), '512 B');
  assert.equal(sizeText(512, fr, 'fr'), '512 o');
  assert.equal(sizeText(2048, fr, 'fr'), '2 Ko');
  assert.equal(sizeText(300 * 1024 ** 2, en, 'en'), '300 MB');
  assert.equal(sizeText(12.34 * 1024 ** 2, en, 'en'), '12.3 MB');
});
