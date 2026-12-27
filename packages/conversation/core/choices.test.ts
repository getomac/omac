import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { listMessages } from './inbox.ts';
import { Refused, morningPass, recapOpened, recapSetting, recordChoice } from './choices.ts';

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};
const texts = { title: (count: number) => `${count} choices` };
const at = (hours: number, minutes = 0) => new Date(2026, 11, 1, hours, minutes);
const seconds = (date: Date) => date.getTime() / 1000;

test('the recap hour: 07:00 unset, the last setting, empty or invalid is never', () => {
  assert.equal(recapSetting(''), '07:00');
  assert.equal(recapSetting('OMAC_MORNING_RECAP=6:30\n# OMAC_MORNING_RECAP=05:00\n'), '06:30');
  assert.equal(recapSetting('OMAC_MORNING_RECAP=\n'), '');
  assert.equal(recapSetting('OMAC_MORNING_RECAP=25:00\n'), '');
  assert.equal(recapOpened(at(6, 59), '07:00'), null);
  assert.equal(recapOpened(at(7), '07:00'), seconds(at(7)));
  assert.equal(recapOpened(at(10), '07:00'), null);
  assert.equal(recapOpened(at(8), ''), null);
});

test('a choice is refused empty or too long', () => {
  const db = memory();
  assert.throws(() => recordChoice(db, { root: '/shop', text: '  ' }, 1), Refused);
  assert.throws(() => recordChoice(db, { root: '/shop', text: 'x'.repeat(501) }, 1), Refused);
});

test('the morning recap posts the choices made before its hour once, one message per project, grouped by task', () => {
  const db = memory();
  recordChoice(db, { root: '/shop', path: '/w/12-cart', number: 12, text: 'Kept the old API, behind a flag' }, seconds(at(1)));
  recordChoice(db, { root: '/shop', path: '/w/12-cart', number: 12, text: 'Sorted by date' }, seconds(at(2)));
  recordChoice(db, { root: '/blog', path: '/w/3-feed', number: 3, text: 'RSS only' }, seconds(at(3)));
  recordChoice(db, { root: '/shop', path: '/w/14-pay', number: 14, text: 'Made after the hour' }, seconds(at(7, 5)));
  assert.equal(morningPass({ db, config: '', now: at(6, 59), texts }), 0);
  assert.equal(morningPass({ db, config: '', now: at(7, 10), texts }), 2);
  const shop = listMessages(db).find((message) => message.root === '/shop')!;
  assert.equal(shop.title, '2 choices');
  assert.equal(shop.body, '**#12 (12-cart)**\n- Kept the old API, behind a flag\n- Sorted by date');
  assert.equal(morningPass({ db, config: '', now: at(7, 15), texts }), 0);
  assert.equal(listMessages(db).length, 2);
  assert.equal(morningPass({ db, config: '', now: new Date(2026, 11, 2, 7), texts }), 1);
});
