import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testsSummary } from './mergeCompact.ts';

test("a merge card in a chat says its tests on one line: passed over total, and the names that failed", () => {
  assert.deepEqual(testsSummary([
    { name: 'node --test', ok: true, detail: '183/183' },
    { name: 'red without', ok: true },
    { name: 'tsc code/web', ok: false, detail: 'MergeProposal.tsx' },
  ]), { passed: 2, total: 3, failed: ['tsc code/web'] });
  assert.deepEqual(testsSummary([]), { passed: 0, total: 0, failed: [] });
});
