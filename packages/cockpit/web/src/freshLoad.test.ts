import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freshLoad } from './freshLoad.ts';

const gate = () => {
  let open = () => {};
  const shut = new Promise<void>((resolve) => (open = resolve));
  return { shut, open };
};

test('a read asked while one runs ends only after a read begun after it, shared by the calls made meanwhile', async () => {
  const begun: number[] = [];
  const gates = [gate(), gate()];
  const load = freshLoad(async () => {
    const round = begun.length;
    begun.push(round);
    await gates[round].shut;
  });
  const first = load();
  let secondDone = false;
  const second = load().then(() => (secondDone = true));
  const third = load();
  gates[0].open();
  await first;
  await Promise.resolve();
  assert.equal(secondDone, false, 'the second call does not end with the read begun before it');
  assert.deepEqual(begun, [0, 1]);
  gates[1].open();
  await Promise.all([second, third]);
  assert.equal(secondDone, true);
  assert.deepEqual(begun, [0, 1], 'one read again for every call made meanwhile');
});

test('a read that fails does not keep the next one from running', async () => {
  let calls = 0;
  const load = freshLoad(async () => {
    calls += 1;
    if (calls === 1) throw new Error('down');
  });
  const first = load().catch(() => 'failed');
  const second = load();
  assert.equal(await first, 'failed');
  await second;
  assert.equal(calls, 2);
});
