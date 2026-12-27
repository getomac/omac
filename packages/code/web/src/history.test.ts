import assert from 'node:assert/strict';
import test from 'node:test';
import { filteredHistory, historyRows } from './history.ts';

test("the History gathers what is over, the latest first; a card settled today stays in To do until the evening (#1560)", () => {
  const now = Date.parse('2026-12-02T15:00:00') / 1000;
  const yesterday = Date.parse('2026-12-01T20:00:00') / 1000;
  const rows = historyRows({
    recaps: [{ root: '/shop', number: 12, ts: yesterday + 60, recap: { issue: { title: 'Saved cards' }, outcome: 'merged' } }],
    events: [{ id: 'e1', root: '/shop', number: 14, kind: 'conflict', title: 'Coupons', at: yesterday + 30 }],
    archived: [{ id: 3, at: yesterday + 10, root: '/shop', number: null, title: 'Morning digest', archived: true }],
    proposals: [
      { id: 1, root: '/shop', why: 'Reply to Priya', state: 'done', answered: yesterday },
      { id: 2, root: '/shop', why: 'Today', state: 'refused', answered: now - 60 },
      { id: 4, root: '/shop', why: 'Waiting', state: 'pending', answered: null },
    ],
    marks: [{ key: 'proposal:1', title: 'Reply to Priya', dismissedAt: yesterday }, { key: 'card:/shop#9', title: 'Start #9', dismissedAt: yesterday - 10 }, { key: 'point:5', title: 'Today', dismissedAt: now - 30 }],
    now,
  });
  assert.deepEqual(rows.map((row) => [row.kind, row.title]), [['done', 'Saved cards'], ['events', 'Coupons'], ['archived', 'Morning digest'], ['cards', 'Reply to Priya'], ['cards', 'Start #9']]);
  assert.deepEqual(filteredHistory(rows, 'cards').map((row) => row.key), ['proposal:1', 'card:/shop#9']);
  assert.equal(filteredHistory(rows, 'all').length, 5);
});
