import assert from 'node:assert/strict';
import { test } from 'node:test';
import { issuePieces, type IssueScope } from './issueRefs.ts';

const scope: IssueScope = {
  root: '/w/shop',
  repo: 'https://github.com/example/shop',
  tasks: [
    { path: '/w/shop-wt/1327-plan', root: '/w/shop', issue: '1327' },
    { path: '/w/blog-wt/12-other', root: '/w/blog', issue: '12' },
  ],
};

test('a #N of a task of the project opens the task, another opens the issue on GitHub', () => {
  assert.deepEqual(issuePieces('#1327 waits on its plan, see #12.', scope), [
    { kind: 'task', number: '1327', path: '/w/shop-wt/1327-plan' },
    ' waits on its plan, see ',
    { kind: 'github', number: '12', url: 'https://github.com/example/shop/issues/12' },
    '.',
  ]);
  assert.deepEqual(issuePieces('(#5)', scope), ['(', { kind: 'github', number: '5', url: 'https://github.com/example/shop/issues/5' }, ')']);
});

test('code and a #N glued to a word stay text', () => {
  assert.deepEqual(issuePieces('abc#12 and `#12` and &#38;', scope), ['abc#12 and `#12` and &#38;']);
  assert.deepEqual(issuePieces('```\nfix #12\n```', scope), ['```\nfix #12\n```']);
  assert.deepEqual(issuePieces('#12a ##12 #12#', scope), ['#12a ##12 #12#']);
});

test('without a known repository a #N stays text, unless a task of the project carries it', () => {
  assert.deepEqual(issuePieces('#12', { ...scope, repo: '' }), ['#12']);
  assert.deepEqual(issuePieces('#1327', { ...scope, repo: '' }), [{ kind: 'task', number: '1327', path: '/w/shop-wt/1327-plan' }]);
  assert.deepEqual(issuePieces('#12', null), ['#12']);
});
