import assert from 'node:assert/strict';
import test from 'node:test';
import { type MailItem, excerptOf, journalDays, rowOf, shownMail, unreadOf, unreadRows } from './mailbox.ts';

const item = (key: string, title: string, at: number, unread = false): MailItem => ({ key, source: 'messages', from: 'shop', title, excerpt: '', at, unread });
const items = [item('a', 'Le panier échoue', 30, true), item('b', 'Morning digest', 20, true), item('c', 'Loop over', 40)];

test('To read keeps the unread and every word of the search, the latest first', () => {
  assert.deepEqual(shownMail(items, { query: '', unread: false }).map((one) => one.key), ['c', 'a', 'b']);
  assert.deepEqual(shownMail(items, { query: '', unread: true }).map((one) => one.key), ['a', 'b']);
  assert.deepEqual(shownMail(items, { query: 'PANIER echoue', unread: false }).map((one) => one.key), ['a'], 'case and accents do not matter');
  assert.equal(unreadOf(items), 2);
  assert.equal(excerptOf('**Bold** and `code`\n\n- a point'), 'Bold and code a point');
});

test('To read folds the sends of one title on one day into a row, the days the latest first', () => {
  const now = new Date(2026, 11, 9, 18, 0).getTime();
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime() / 1000;
  const sends = [
    item('check-7', 'Suivi #143', at(9, 7)), item('check-11', 'Suivi #143', at(9, 11)), item('check-15', 'Suivi #143', at(9, 15), true),
    item('budget', 'Synthèse budget', at(9, 9)), item('check-y', 'Suivi #143', at(8, 15), true), item('old', 'Point du matin', at(5, 9)),
  ];
  const days = journalDays(sends, now);
  assert.deepEqual(days.map((day) => day.when), ['today', 'yesterday', at(5, 0)]);
  const today = days[0].rows;
  assert.deepEqual(today.map((row) => [row.latest.key, row.earlier.map((one) => one.key), row.unread]), [
    ['check-15', ['check-11', 'check-7'], true],
    ['budget', [], false],
  ], 'the same title the same day is one row, its latest send on top; another day stays apart');
  assert.deepEqual(days[1].rows.map((row) => row.latest.key), ['check-y']);
  assert.equal(unreadRows(days), 2, 'a row is unread when one of its sends is');
  assert.equal(rowOf(days, 'check-7')?.latest.key, 'check-15', 'an earlier send finds its row');
});
