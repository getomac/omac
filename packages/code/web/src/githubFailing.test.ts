import assert from 'node:assert/strict';
import { test } from 'node:test';
import { githubFailing } from './githubFailing.ts';

test('only the repos whose last read failed, with when they were last read', () => {
  const rows = [
    { project: 'shop', root: '/w/shop', repo: 'acme/shop', user: '-', updated: '1700000000', error: '-' },
    { project: 'blog', root: '/w/blog', repo: 'acme/blog', user: '-', updated: '1700000100', error: 'Bad credentials' },
    { project: 'new', root: '/w/new', repo: 'acme/new', user: '-', updated: '-', error: 'Could not resolve to a Repository' },
  ];
  assert.deepEqual(githubFailing(rows), [
    { project: 'blog', error: 'Bad credentials', updated: 1700000100 },
    { project: 'new', error: 'Could not resolve to a Repository', updated: 0 },
  ]);
});
