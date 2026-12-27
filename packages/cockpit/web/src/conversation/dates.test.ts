import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateText } from './dates.ts';

const HOUR = { hour: '2-digit', minute: '2-digit' } as const;
const DAY = { day: 'numeric', month: 'short' } as const;

test('a date reads as the browser writes it, in each language and shape', () => {
  const date = new Date(2026, 11, 27, 9, 5);
  for (const lang of ['fr', 'en']) {
    assert.equal(dateText(date, lang, HOUR), date.toLocaleTimeString(lang, HOUR));
    assert.equal(dateText(date, lang, DAY), date.toLocaleDateString(lang, DAY));
  }
  assert.equal(dateText(new Date(NaN), 'fr', HOUR), '');
});

test('hundreds of hours are written with one formatter', (context) => {
  const made = context.mock.method(Intl, 'DateTimeFormat');
  for (let minute = 0; minute < 300; minute += 1) dateText(new Date(2026, 11, 27, 9, minute), 'de', HOUR);
  assert.equal(made.mock.callCount(), 1);
});
