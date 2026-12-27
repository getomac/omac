import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMPACT_TOKENS, contextFill } from './contextFill.ts';

test('the ring fills up to where Claude Code compacts the conversation, and only with a measure', () => {
  assert.equal(contextFill(COMPACT_TOKENS / 4), 0.25);
  assert.equal(contextFill(COMPACT_TOKENS + 20_000), 1);
  assert.equal(contextFill(undefined), null);
  assert.equal(contextFill(0), 0);
});
