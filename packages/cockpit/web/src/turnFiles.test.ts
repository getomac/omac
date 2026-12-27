import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupByDir, parseNumstat, totals } from './turnFiles.ts';

const numstat = ['24\t4\tpackages/lakebed/src/anonymous.js', '3\t0\tREADME.md', '-\t-\tassets/logo.png', '1\t1\tsrc/{old.ts => new.ts}', '', 'not a line'].join('\n');

test('a turn\'s numstat reads as files, a binary with no line counted, a rename where it went', () => {
  const files = parseNumstat(numstat);
  assert.deepEqual(files.map((file) => [file.dir, file.name, file.added, file.removed, file.binary]), [
    ['packages/lakebed/src', 'anonymous.js', 24, 4, false],
    ['', 'README.md', 3, 0, false],
    ['assets', 'logo.png', 0, 0, true],
    ['src', 'new.ts', 1, 1, false],
  ]);
  assert.deepEqual(parseNumstat(null), []);
  assert.deepEqual(parseNumstat('No snapshot of the files before this message'), []);
});

test('the files group by folder, the root first, with their sums', () => {
  const groups = groupByDir(parseNumstat(numstat));
  assert.deepEqual(groups.map((group) => [group.dir, group.files.length, group.added, group.removed]), [
    ['', 1, 3, 0], ['assets', 1, 0, 0], ['packages/lakebed/src', 1, 24, 4], ['src', 1, 1, 1],
  ]);
  assert.deepEqual(totals(parseNumstat(numstat)), { added: 28, removed: 5 });
});
