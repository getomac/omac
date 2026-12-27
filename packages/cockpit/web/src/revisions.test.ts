import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freshDomains, freshJobs, noRevisions } from './revisions.ts';

test('a patch older than the snapshot, replayed after a reconnection, is refused', () => {
  const seen = noRevisions();
  assert.deepEqual(freshDomains(seen, { tasks: ['cleanup'], boot: 'a', revs: { tasks: 5 }, cursor: 9 }, true), { tasks: ['cleanup'], boot: 'a' });
  assert.deepEqual(freshDomains(seen, { tasks: ['toi'], revs: { tasks: 4 } }, false), {});
  assert.deepEqual(freshDomains(seen, { tasks: ['toi'], revs: { tasks: 5 } }, false), {});
  assert.deepEqual(freshDomains(seen, { tasks: ['merge'], github: [], revs: { tasks: 6, github: 1 } }, false), { tasks: ['merge'], github: [] });
});

test('a snapshot older than what was heard is refused domain by domain, and a new boot starts over', () => {
  const seen = noRevisions();
  freshDomains(seen, { tasks: ['a'], boot: 'a', revs: { tasks: 7 } }, true);
  assert.deepEqual(freshDomains(seen, { tasks: ['old'], backlog: ['b'], boot: 'a', revs: { tasks: 3, backlog: 1 } }, true), { backlog: ['b'], boot: 'a' });
  assert.deepEqual(freshDomains(seen, { tasks: ['restarted'], boot: 'b', revs: { tasks: 1 } }, true), { tasks: ['restarted'], boot: 'b' });
  assert.equal(freshDomains(seen, { beat: 3 }, false).beat, 3, 'what has no revision is applied');
});

test('a jobs list is refused when its version is lower than the last, and not after a restart', () => {
  const seen = noRevisions();
  assert.equal(freshJobs(seen, 8), true);
  assert.equal(freshJobs(seen, 7), false);
  assert.equal(freshJobs(seen, 8), true);
  freshDomains(seen, { boot: 'new', revs: {} }, true);
  assert.equal(freshJobs(seen, 0), true);
});
