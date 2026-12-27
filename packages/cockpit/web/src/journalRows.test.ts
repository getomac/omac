import assert from 'node:assert/strict';
import test from 'node:test';
import { byDay, mergedRows } from './journalRows.ts';

test('the rows are grouped by day in their order', () => {
  const rows = [{ ts: 30, day: 'mon' }, { ts: 20, day: 'mon' }, { ts: 10, day: 'sun' }, { ts: 5, day: 'sun' }];
  assert.deepEqual(byDay(rows, (row) => row.day), [
    ['mon', [rows[0], rows[1]]],
    ['sun', [rows[2], rows[3]]],
  ]);
});

test('a week of rows groups in linear time', () => {
  const rows = Array.from({ length: 200_000 }, (_, index) => ({ ts: index, day: 'mon' }));
  const started = performance.now();
  const days = byDay(rows, (row) => row.day);
  assert.equal(days[0][1].length, 200_000);
  assert.ok(performance.now() - started < 1000);
});

test('a refresh replaces the newest second and keeps the older rows of the week', () => {
  const rows = [{ ts: 50, id: 'a' }, { ts: 50, id: 'b' }, { ts: 40, id: 'c' }, { ts: 5, id: 'old' }];
  const fresh = [{ ts: 60, id: 'd' }, { ts: 50, id: 'a' }, { ts: 50, id: 'b' }, { ts: 50, id: 'e' }];
  assert.deepEqual(mergedRows(rows, fresh, 50, 10).map((row) => row.id), ['d', 'a', 'b', 'e', 'c']);
});
