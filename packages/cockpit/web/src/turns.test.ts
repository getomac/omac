import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEpochs, turnBoundaries, turnOf } from './turns.ts';

test('a message gets the snapshot nearest to its time, within a few seconds, or none', () => {
  const epochs = parseEpochs('1792300000\n1792300004\n1792300100\nnot one\n');
  assert.deepEqual(epochs, [1792300000, 1792300004, 1792300100]);
  assert.equal(turnOf(epochs, 1792300003.4), 1792300004);
  assert.equal(turnOf(epochs, 1792300101), 1792300100);
  assert.equal(turnOf(epochs, 1792300050), undefined);
  assert.equal(turnOf(epochs, undefined), undefined);
});

test('a message of yours without a snapshot, or a ! command, does not close the open turn', () => {
  const you = (time: number | undefined, shell = false) => ({ you: true, shell, time });
  const agent = { you: false, shell: false, time: 1 };
  const kinds = [you(100), agent, you(250), agent, you(400), agent, you(undefined), agent, you(405, true)];
  assert.deepEqual(turnBoundaries(kinds, [100, 400]).open, 400);
  assert.deepEqual(turnBoundaries(kinds, [100]).open, 100);
  const { ends } = turnBoundaries(kinds, [100, 400]);
  assert.equal(ends[2], undefined);
  assert.equal(ends[4], 100);
  assert.equal(ends[6], undefined);
  assert.equal(ends[8], undefined);
});
