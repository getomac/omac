import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canGroupIssue } from './issueGroup.ts';

test('group selection admits only available issues of the selected project and keeps deselection possible at the limit', () => {
  assert.equal(canGroupIssue({ root: '/a', number: '1', started: '0' }, []), true);
  assert.equal(canGroupIssue({ root: '/b', number: '2' }, ['/a#1']), false);
  assert.equal(canGroupIssue({ root: '/a', number: '2', started: '1' }, ['/a#1']), false);
  const ids = Array.from({ length: 50 }, (_, index) => `/a#${index + 1}`);
  assert.equal(canGroupIssue({ root: '/a', number: '51' }, ids), false);
  assert.equal(canGroupIssue({ root: '/a', number: '1' }, ids), true);
});
