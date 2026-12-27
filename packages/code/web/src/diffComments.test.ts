import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentMessage, commentOn, keptComments, placeOf, rowsBetween } from './diffComments.ts';
import { parseDiff } from './diffView.ts';

const DIFF = `diff --git a/src/pricing.ts b/src/pricing.ts
index 1111111..2222222 100644
--- a/src/pricing.ts
+++ b/src/pricing.ts
@@ -6,3 +6,3 @@ export const plans = [
   { id: "starter", monthly: 0 },
-  { id: "team", monthly: 24 },
+  { id: "team", monthly: 24, popular: true },
   { id: "business", monthly: 79 },
diff --git a/src/legacy.css b/src/legacy.css
deleted file mode 100644
--- a/src/legacy.css
+++ /dev/null
@@ -1,2 +0,0 @@
-.card { border: 1px solid #ddd; }
-.badge { display: none; }
`;

const WORDS = { intro: 'Comments on the diff:', old: '(old file)' };

test('two comments on two files go in one message, each with file:line, its lines quoted and its text', () => {
  const [pricing, legacy] = parseDiff(DIFF).files;
  const added = commentOn(pricing.path, rowsBetween(pricing, 3, 3), ' Use a flag on the plan instead. ', 'a');
  const removed = commentOn(legacy.path, rowsBetween(legacy, 1, 1), 'Keep this rule.', 'b');
  assert.equal(
    commentMessage([added, removed], WORDS),
    [
      'Comments on the diff:',
      '1. src/pricing.ts:7\n```diff\n+  { id: "team", monthly: 24, popular: true },\n```\nUse a flag on the plan instead.',
      '2. src/legacy.css:2 (old file)\n```diff\n-.badge { display: none; }\n```\nKeep this rule.',
    ].join('\n\n'),
  );
});

test('a range is numbered on the new side across a removed line, on the old side when it only removes', () => {
  const [pricing, legacy] = parseDiff(DIFF).files;
  const range = commentOn(pricing.path, rowsBetween(pricing, 4, 1), 'x', 'a');
  assert.deepEqual([range.line, range.end, range.old, range.quote.length], [6, 8, undefined, 4]);
  const both = commentOn(legacy.path, rowsBetween(legacy, 0, 1), 'x', 'b');
  assert.deepEqual([both.line, both.end, both.old], [1, 2, true]);
  assert.match(commentMessage([both], WORDS), /src\/legacy\.css:1-2 \(old file\)/);
});

test('a quote holding a fence is fenced longer', () => {
  const comment = { id: 'a', path: 'README.md', start: 'n3', line: 3, end: 3, quote: ['+```sh'], text: 'no' };
  assert.match(commentMessage([comment], WORDS), /````diff\n\+```sh\n````\nno$/);
});

test('a sent comment stays on its lines while the diff keeps them, a pending one stays anyway', () => {
  const [pricing] = parseDiff(DIFF).files;
  const sent = { ...commentOn(pricing.path, rowsBetween(pricing, 3, 3), 'x', 'a'), sent: 1 };
  const pending = commentOn(pricing.path, rowsBetween(pricing, 3, 3), 'y', 'b');
  assert.deepEqual(placeOf(sent, pricing), { from: 3, to: 3 });
  const changed = parseDiff(DIFF.replace('popular: true', 'featured: true')).files;
  assert.equal(placeOf(sent, changed[0]), null);
  assert.deepEqual(keptComments([sent, pending], parseDiff(DIFF).files).map((comment) => comment.id), ['a', 'b']);
  assert.deepEqual(keptComments([sent, pending], changed).map((comment) => comment.id), ['b']);
});
