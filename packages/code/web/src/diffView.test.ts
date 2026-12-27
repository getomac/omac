import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDiff, wordParts } from './diffView.ts';

const SAMPLE = `── From your message to now
 src/pricing.ts | 2 +-
 src/new.ts     | 1 +
 2 files changed, 2 insertions(+), 1 deletion(-)

diff --git a/src/pricing.ts b/src/pricing.ts
index 1111111..2222222 100644
--- a/src/pricing.ts
+++ b/src/pricing.ts
@@ -6,3 +6,3 @@ export const plans = [
   { id: "starter", monthly: 0 },
-  { id: "team", monthly: 24 },
+  { id: "team", monthly: 24, popular: true },
   { id: "business", monthly: 79 },
@@ -20,2 +20,2 @@
-const a = 1;
+let zzzzzzzzzzzz = [];
 end();
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1 @@
+export const fresh = true;
diff --git a/old name.png b/new name.png
similarity index 100%
rename from old name.png
rename to new name.png
Binary files a/old name.png and b/new name.png differ
`;

test('a diff reads as its preamble without the stat, then one entry per file', () => {
  const { preamble, files } = parseDiff(SAMPLE);
  assert.equal(preamble, '── From your message to now');
  assert.deepEqual(files.map((file) => [file.path, file.status, file.added, file.removed, file.binary]), [
    ['src/pricing.ts', 'modified', 2, 2, false],
    ['src/new.ts', 'added', 1, 0, false],
    ['new name.png', 'renamed', 0, 0, true],
  ]);
  assert.equal(files[2].from, 'old name.png');
});

test('the lines are numbered on both sides and the lines git left out are counted', () => {
  const [pricing] = parseDiff(SAMPLE).files;
  assert.deepEqual(pricing.blocks.map((block) => (block.kind === 'gap' ? `gap ${block.lines}` : `${block.kind} ${block.old ?? ''}:${block.new ?? ''}`)), [
    'gap 5', 'ctx 6:6', 'del 7:', 'add :7', 'ctx 8:8', 'gap 11', 'del 20:', 'add :20', 'ctx 21:21',
  ]);
});

test('a changed line marks only the words that changed, a rewritten line nothing', () => {
  const rows = parseDiff(SAMPLE).files[0].blocks.filter((block) => block.kind !== 'gap');
  assert.deepEqual(rows[2].parts.filter((part) => part.mark).map((part) => part.text), [', popular: true']);
  assert.deepEqual(rows[1].parts.filter((part) => part.mark), []);
  assert.deepEqual(rows[5].parts, [{ text: 'let zzzzzzzzzzzz = [];' }]);
  assert.deepEqual(wordParts('same', 'same'), [[{ text: 'same', mark: undefined }], [{ text: 'same', mark: undefined }]]);
  assert.deepEqual(wordParts('a b c', 'a x y c')[1], [{ text: 'a ', mark: undefined }, { text: 'x y', mark: true }, { text: ' c' }]);
});

test('no diff, or only text, reads as a preamble and no file', () => {
  assert.deepEqual(parseDiff(null), { preamble: '', files: [] });
  assert.deepEqual(parseDiff('No snapshot\n'), { preamble: 'No snapshot', files: [] });
});
