import assert from 'node:assert/strict';
import test from 'node:test';
import { csvTable, latestVersions, replacedDemo, writtenOf } from './artifactText.ts';

test('a CSV becomes a Markdown table: quotes, doubled quotes, semicolons, pipes and blank lines (#1335)', () => {
  assert.equal(csvTable('a,b\n"x, y","say ""hi"""\r\n\n3|4,\n'), '| a | b |\n| --- | --- |\n| x, y | say "hi" |\n| 3\\|4 |   |');
  assert.equal(csvTable('Month;Tasks\nOct;24'), '| Month | Tasks |\n| --- | --- |\n| Oct | 24 |');
  assert.equal(csvTable('\n'), '');
});

test('the artifact call\'s result gives the id and version it wrote, nothing else does (#1335)', () => {
  assert.deepEqual(writtenOf('artifact Q4 (v2) v3 (id 12)\n'), { id: 12, version: 3 });
  assert.equal(writtenOf('Error: give the content or the path of a file, one of them'), null);
  assert.equal(writtenOf(undefined), null);
});

test('the last version of a demo is drawn live, an earlier one says which version replaced it (#1642)', () => {
  const written = (id: number, version: number) => `artifact Agent thread v${version} (id ${id})`;
  const latest = latestVersions([writtenOf(written(4, 1)), null, writtenOf(written(9, 1)), writtenOf(written(4, 2))]);
  assert.equal(replacedDemo(latest, { result: written(4, 1) }), 2);
  assert.equal(replacedDemo(latest, { result: written(4, 2) }), undefined);
  assert.equal(replacedDemo(latest, { result: written(9, 1) }), undefined);
  assert.equal(replacedDemo(latest, { result: 'Error: refused' }), undefined);
  assert.deepEqual(writtenOf('Lesson proposed.\nReported (done).\nartifact Demo segmented v3 (id 7)\n'), { id: 7, version: 3 });
});
