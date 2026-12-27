import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptFor, memoByStamp } from './memo.ts';

test('computes once per stamp and shares the computation in flight', async () => {
  let stamp = 'a';
  let calls = 0;
  const read = memoByStamp(() => stamp, async () => `${stamp}${++calls}`);
  assert.deepEqual(await Promise.all([read(), read(), read()]), ['a1', 'a1', 'a1']);
  assert.equal(await read(), 'a1');
  stamp = 'b';
  assert.equal(await read(), 'b2');
  assert.equal(calls, 2);
});

test('a failed computation is tried again at the next read', async () => {
  let fail = true;
  const read = memoByStamp(() => 'a', async () => {
    if (fail) throw new Error('down');
    return 'ok';
  });
  await assert.rejects(read());
  fail = false;
  assert.equal(await read(), 'ok');
});

test('keptFor: kept KEEP ms, then read again, one read at a time; a failure keeps nothing', async () => {
  let at = 0;
  let calls = 0;
  let fail = false;
  const kept = keptFor<string>(1000, { now: () => at });
  const load = async () => {
    calls++;
    if (fail) throw new Error('down');
    return `v${calls}`;
  };
  assert.deepEqual(await Promise.all([kept.get('k', load), kept.get('k', load)]), ['v1', 'v1']);
  at = 999;
  assert.equal(await kept.get('k', load), 'v1');
  assert.equal(calls, 1);
  at = 1000;
  fail = true;
  await assert.rejects(kept.get('k', load));
  fail = false;
  assert.equal(await kept.get('k', load), 'v3');
  kept.forget();
  assert.equal(await kept.get('k', load), 'v4');
  assert.equal(calls, 4);
});

test('keptFor with stale: an old value at once, one read behind it, a failed one keeps the old value', async () => {
  let at = 0;
  let calls = 0;
  let fail = false;
  let release = () => {};
  const kept = keptFor<string>(1000, { stale: true, now: () => at });
  const load = () => {
    calls++;
    if (calls === 1) return Promise.resolve('v1');
    return new Promise<string>((resolve, reject) => {
      const n = calls;
      release = () => (fail ? reject(new Error('down')) : resolve(`v${n}`));
    });
  };
  assert.equal(await kept.get('k', load), 'v1');
  at = 5000;
  assert.equal(await kept.get('k', load), 'v1');
  assert.equal(await kept.get('k', load), 'v1');
  assert.equal(calls, 2, 'one read in the background, not one per reader');
  fail = true;
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await kept.get('k', load), 'v1', 'a failed read keeps the old value');
  assert.equal(calls, 3, 'and the next reader tries again');
  fail = false;
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await kept.get('k', load), 'v3');
  assert.equal(await kept.get('other', async () => 'o'), 'o', 'keys are kept apart');
});

test('keptFor: a read under way when forget is said does not keep its answer', async () => {
  let release = (_: string) => {};
  const kept = keptFor<string>(1000, { now: () => 0 });
  const first = kept.get('k', () => new Promise<string>((resolve) => (release = resolve)));
  kept.forget();
  release('old');
  assert.equal(await first, 'old');
  assert.equal(await kept.get('k', async () => 'new'), 'new');
});
