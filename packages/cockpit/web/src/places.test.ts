import assert from 'node:assert/strict';
import test from 'node:test';
import { movedFolder, roomOf } from './places.ts';

test('each thing lands in its place: what asks a gesture in To do, what is told in To read, what is over in the History (#1560)', () => {
  const now = Date.parse('2026-12-02T15:00:00') / 1000;
  const yesterday = Date.parse('2026-12-01T20:00:00') / 1000;
  const thisMorning = Date.parse('2026-12-02T09:00:00') / 1000;
  assert.equal(roomOf({ kind: 'point' }, now), 'todo', "an agent's question");
  assert.equal(roomOf({ kind: 'proposal', settledAt: null }, now), 'todo');
  assert.equal(roomOf({ kind: 'proposal', settledAt: thisMorning }, now), 'todo', 'struck through in To do until the evening');
  assert.equal(roomOf({ kind: 'proposal', settledAt: yesterday }, now), 'history', 'then a card settled in the History');
  assert.equal(roomOf({ kind: 'message', archived: false }, now), 'read', "a routine's report");
  assert.equal(roomOf({ kind: 'message', archived: true }, now), 'history', 'archived');
  assert.equal(roomOf({ kind: 'triaged' }, now), 'read', "the triage's section");
  assert.equal(roomOf({ kind: 'done' }, now), 'history', 'a finished task');
  assert.equal(roomOf({ kind: 'event' }, now), 'history', 'what moved');
});

test("the Inbox's old folders open the place that took them in", () => {
  assert.deepEqual(movedFolder('asks'), { view: 'todo' });
  assert.deepEqual(movedFolder('proposals'), { view: 'todo' });
  assert.deepEqual(movedFolder(undefined), { view: 'messages', source: 'messages' });
  assert.deepEqual(movedFolder('all'), { view: 'messages', source: 'messages' });
  assert.deepEqual(movedFolder('informed'), { view: 'messages', source: 'informed' });
  assert.deepEqual(movedFolder('done'), { view: 'agents', tab: 'history', source: 'done' });
  assert.deepEqual(movedFolder('events'), { view: 'agents', tab: 'history', source: 'events' });
  assert.deepEqual(movedFolder('archived'), { view: 'agents', tab: 'history', source: 'archived' });
});
