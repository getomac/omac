import assert from 'node:assert/strict';
import { test } from 'node:test';
import { READ_VERBS } from './readVerbs.ts';

test('one list of the verbs that only read, for the server and the page (#1844): the pool\'s accounts and the front\'s links read, an action does not', () => {
  for (const verb of ['pool-options', 'activity', 'front-urls', 'front-hops', 'diff', 'start-options']) assert.ok(READ_VERBS.has(verb), verb);
  for (const verb of ['merge', 'ship', 'pool-switch', 'edit']) assert.ok(!READ_VERBS.has(verb), verb);
});
