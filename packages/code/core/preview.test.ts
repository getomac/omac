import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { previewFile, previewKey, previewList } from './preview.ts';

test('previewList keeps html paths, an index first, the rest by path', () => {
  assert.deepEqual(
    previewList('docs/b.html\nindex.html\n../x.html\n/etc/a.html\nnotes.md\ndocs/a.htm\ndocs/b.html\n'),
    ['index.html', 'docs/a.htm', 'docs/b.html'],
  );
  assert.deepEqual(previewList(''), []);
});

test('previewKey is stable per task and differs between tasks', () => {
  assert.equal(previewKey('/a'), previewKey('/a'));
  assert.notEqual(previewKey('/a'), previewKey('/b'));
});

test('previewFile serves files of the worktree and refuses what leaves it', () => {
  const dir = tempDir('preview-');
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(path.join(tree, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(tree, '.git'));
  fs.writeFileSync(path.join(tree, 'docs', 'a.html'), '<p>a</p>');
  fs.writeFileSync(path.join(tree, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(tree, '.git', 'x.css'), 'x');
  fs.writeFileSync(path.join(dir, 'outside.png'), 'x');
  fs.symlinkSync(path.join(dir, 'outside.png'), path.join(tree, 'link.png'));
  fs.symlinkSync(dir, path.join(tree, 'out'));
  const page = previewFile(tree, 'docs/a.html');
  assert.ok(typeof page === 'object' && page.kind.startsWith('text/html'));
  for (const bad of ['../outside.png', '%2e%2e/outside.png', '/etc/passwd', 'link.png', 'out/outside.png', '.env', '.git/x.css', 'docs/%2e%2e/docs/a.html', 'docs\\a.html', 'a.sh', '%zz'])
    assert.equal(previewFile(tree, bad), 'forbidden', bad);
  assert.equal(previewFile(tree, 'nope.png'), 'missing');
});
