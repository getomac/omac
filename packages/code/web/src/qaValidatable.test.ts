import assert from 'node:assert/strict';
import { test } from 'node:test';
import { qaValidatable } from './qa.ts';
import type { Row } from '@omac/cockpit/web/types.ts';

const row = (fields: Partial<Row>) => ({ path: '/w/task', step: 'needs', need: 'qa', ...fields }) as Row;

test('the validate button shows only for a loop row waiting on the QA', () => {
  assert.equal(qaValidatable([row({})], '/w/task'), true);
  assert.equal(qaValidatable([row({ need: 'question' })], '/w/task'), false);
  assert.equal(qaValidatable([row({ step: 'review' })], '/w/task'), false);
  assert.equal(qaValidatable([row({ path: '/w/other' })], '/w/task'), false);
  assert.equal(qaValidatable([], '/w/task'), false);
});
