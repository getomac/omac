import assert from 'node:assert/strict';
import test from 'node:test';
import { lastAsked } from './lastAsked.ts';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};

test('a slow answer to a file opened before does not replace the file opened last', async () => {
  const asked = lastAsked();
  let shown = '';
  const open = async (read: Promise<string>) => {
    const ticket = asked.ask();
    const text = await read;
    if (asked.current(ticket)) shown = text;
  };
  const slow = deferred<string>();
  const fast = deferred<string>();
  const first = open(slow.promise);
  const second = open(fast.promise);
  fast.resolve('b.md');
  await second;
  slow.resolve('a.md');
  await first;
  assert.equal(shown, 'b.md');
});

test('answers in order: the last one shows', async () => {
  const asked = lastAsked();
  const one = asked.ask();
  assert.equal(asked.current(one), true);
  const two = asked.ask();
  assert.equal(asked.current(one), false);
  assert.equal(asked.current(two), true);
});
