import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankScore, ranked, rankedBy, urgency } from './rank.ts';

const NOW = 1_800_000_000;
const H = 3600;

test('an important decision due today comes before a minor one, whatever their age', () => {
  const order = ranked([
    { id: 1, importance: 1, dueAt: null, createdAt: NOW - 2 * 24 * H },
    { id: 2, importance: 2, dueAt: NOW + 3 * H, createdAt: NOW - H },
    { id: 3, importance: 2, dueAt: null, createdAt: NOW - 10 * H },
  ], NOW);
  assert.deepEqual(order.map((item) => item.id), [2, 3, 1]);
});

test('a forgotten decision rises a level after a few days, never past an important one due soon', () => {
  const old = rankScore({ importance: 1, dueAt: null, createdAt: NOW - 6 * 24 * H }, NOW);
  assert.equal(old, 15);
  assert.ok(old < rankScore({ importance: 2, dueAt: NOW + 20 * H, createdAt: NOW }, NOW));
});

test('without importance nor deadline, the oldest comes first', () => {
  const order = ranked([
    { id: 1, importance: 1, dueAt: null, createdAt: NOW - 2 * H },
    { id: 2, importance: 1, dueAt: null, createdAt: NOW - 5 * H },
    { id: 3, importance: 1, dueAt: null, createdAt: NOW - H },
  ], NOW);
  assert.deepEqual(order.map((item) => item.id), [2, 1, 3]);
});

test('urgency climbs by steps as the deadline comes near, highest once past', () => {
  assert.deepEqual([null, NOW + 10 * 24 * H, NOW + 5 * 24 * H, NOW + 2 * 24 * H, NOW + 12 * H, NOW + 2 * H, NOW - H].map((due) => urgency(due, NOW)), [0, 0, 2, 4, 8, 10, 12]);
});

test('rankedBy ranks things of another shape and gives them back as they were', () => {
  const rows = [{ name: 'minor', at: NOW - 3 * H }, { name: 'task', at: NOW }];
  assert.deepEqual(rankedBy(rows, (row) => ({ importance: row.name === 'task' ? 2 : 1, dueAt: null, createdAt: row.at }), NOW), [rows[1], rows[0]]);
});
