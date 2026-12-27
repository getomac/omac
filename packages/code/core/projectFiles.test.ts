import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempDir } from '@omac/base/tempdir.ts';
import { FileRefused, TREE_MAX, addUpload, copyIntoProject, listFolder, listTree, makeFolder, moveEntry, readFile, removeEntry, writeText } from './projectFiles.ts';

function project(t: test.TestContext) {
  const dir = tempDir('omac-project-files-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'acme');
  fs.mkdirSync(path.join(root, 'files'), { recursive: true });
  fs.mkdirSync(path.join(root, 'memory'));
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'omac-folder'), '');
  fs.writeFileSync(path.join(root, '.env'), 'TOKEN=x');
  fs.writeFileSync(path.join(root, 'notes.md'), '# Notes\n');
  fs.mkdirSync(path.join(root, 'dev', 'web', 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dev', 'web', 'README.md'), 'repo');
  fs.writeFileSync(path.join(dir, 'secret'), 'outside');
  return { dir, root };
}

test('the explorer lists a project folder without its dot files nor node_modules, its repos read only (#1691)', (t) => {
  const { root } = project(t);
  const tree = listTree(root);
  assert.equal(tree.writable, true);
  assert.deepEqual(tree.entries.map((entry) => `${entry.kind}:${entry.path}${entry.readOnly ? ' ro' : ''}`), [
    'folder:dev ro', 'folder:dev/web ro', 'file:dev/web/README.md ro', 'folder:files', 'folder:memory', 'file:notes.md',
  ]);
  assert.equal(readFile(root, 'dev/web/README.md').toString(), 'repo');
});

test('the explorer reads one folder at a time: a repo of more than TREE_MAX entries hides neither the rest nor its own folders (#1696)', (t) => {
  const { root } = project(t);
  const big = path.join(root, 'dev', 'big');
  fs.mkdirSync(path.join(big, 'src'), { recursive: true });
  fs.mkdirSync(path.join(big, 'dist'));
  for (let index = 0; index <= TREE_MAX; index++) fs.writeFileSync(path.join(big, `f${String(index).padStart(5, '0')}.txt`), '');
  const top = listFolder(root, '');
  assert.deepEqual(top.entries.map((entry) => `${entry.kind}:${entry.path}`), ['folder:dev', 'folder:files', 'folder:memory', 'file:notes.md']);
  assert.equal(top.truncated, false);
  const dev = listFolder(root, 'dev');
  assert.deepEqual(dev.entries.map((entry) => `${entry.path}${entry.readOnly ? ' ro' : ''}`), ['dev/big ro', 'dev/web ro']);
  const inside = listFolder(root, 'dev/big');
  assert.equal(inside.entries[0].path, 'dev/big/src', 'its folders first, the heavy ones (dist) left out');
  assert.equal(inside.entries.some((entry) => entry.path === 'dev/big/dist'), false);
  assert.deepEqual([inside.entries.length, inside.truncated, inside.total], [TREE_MAX, true, TREE_MAX + 2]);
  for (const name of ['../', '.git', 'notes.md', 'nowhere']) assert.throws(() => listFolder(root, name), FileRefused, name);
});

test('a file written, uploaded, moved and deleted reads back as it is on the disk', (t) => {
  const { root } = project(t);
  const written = writeText(root, 'files/brief/plan.md', 'v1');
  assert.deepEqual([written.path, written.size], ['files/brief/plan.md', 2]);
  assert.equal(readFile(root, 'files/brief/plan.md').toString(), 'v1');
  assert.equal(addUpload(root, 'files/logo.png', Buffer.from('a')).path, 'files/logo.png');
  assert.equal(addUpload(root, 'files/logo.png', Buffer.from('b')).path, 'files/logo (2).png');
  assert.throws(() => addUpload(root, 'files/empty.txt', Buffer.alloc(0)), FileRefused);
  assert.equal(makeFolder(root, 'files/archive'), 'files/archive');
  assert.throws(() => makeFolder(root, 'files/archive'), FileRefused);
  moveEntry(root, 'files/brief', 'files/archive/brief');
  assert.equal(readFile(root, 'files/archive/brief/plan.md').toString(), 'v1');
  assert.throws(() => moveEntry(root, 'files/archive', 'files/archive/inner'), FileRefused);
  assert.throws(() => moveEntry(root, 'files/logo.png', 'notes.md'), FileRefused);
  removeEntry(root, 'files/archive');
  assert.equal(fs.existsSync(path.join(root, 'files', 'archive')), false);
});

test('nothing is read or written out of the project folder, in its dot files, nor written in its repos', (t) => {
  const { dir, root } = project(t);
  fs.symlinkSync(path.join(dir, 'secret'), path.join(root, 'files', 'leak'));
  fs.symlinkSync(dir, path.join(root, 'files', 'up'));
  assert.equal(listTree(root).entries.some((entry) => entry.path.startsWith('files/leak') || entry.path.startsWith('files/up')), false);
  for (const name of ['../secret', '/etc/passwd', 'files/../../secret', '.env', '.git/config', 'files/leak', 'files/up/secret', '', 'a\\b', 7]) {
    assert.throws(() => readFile(root, name), FileRefused, `read ${String(name)}`);
  }
  for (const name of ['../x', '.env', 'files/up/new.txt', 'files/leak', 'dev/web/README.md', 'dev/new.txt', 'dev']) {
    assert.throws(() => writeText(root, name, 'x'), FileRefused, `write ${name}`);
    assert.throws(() => removeEntry(root, name), FileRefused, `delete ${name}`);
  }
  assert.throws(() => moveEntry(root, 'notes.md', '../notes.md'), FileRefused);
  assert.throws(() => moveEntry(root, 'notes.md', 'files/up/notes.md'), FileRefused);
  assert.equal(fs.readFileSync(path.join(dir, 'secret'), 'utf8'), 'outside');
  assert.equal(fs.existsSync(path.join(root, 'notes.md')), true);
});

test('a project that is a repo is read, never written from the explorer', (t) => {
  const dir = tempDir('omac-project-repo-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.git'));
  fs.writeFileSync(path.join(dir, 'README.md'), 'hi');
  assert.equal(listTree(dir).writable, false);
  assert.equal(readFile(dir, 'README.md').toString(), 'hi');
  assert.throws(() => writeText(dir, 'README.md', 'x'), FileRefused);
});

test('an artifact is copied into the folder\'s artefacts/, asked before replacing a file there, never out of it (#1728)', (t) => {
  const { dir, root } = project(t);
  const source = path.join(dir, 'v2-Plan.html');
  fs.writeFileSync(source, '<h1>v2</h1>');
  assert.deepEqual(copyIntoProject(root, source, 'Plan.html', false), { path: 'artefacts/Plan.html', size: 11, sha: (copyIntoProject(root, source, 'Plan.html', true) as { sha: string }).sha });
  assert.equal(fs.readFileSync(path.join(root, 'artefacts', 'Plan.html'), 'utf8'), '<h1>v2</h1>');
  fs.writeFileSync(path.join(root, 'artefacts', 'Plan.html'), 'mine');
  assert.deepEqual(copyIntoProject(root, source, 'Plan.html', false), { exists: 'artefacts/Plan.html' });
  assert.equal(fs.readFileSync(path.join(root, 'artefacts', 'Plan.html'), 'utf8'), 'mine');
  assert.equal((copyIntoProject(root, source, 'Plan.html', true) as { size: number }).size, 11);
  for (const name of ['../secret', 'a/b.html', '.env', '', '..']) assert.throws(() => copyIntoProject(root, source, name, true), FileRefused, name);
  assert.equal(fs.readFileSync(path.join(dir, 'secret'), 'utf8'), 'outside');
  fs.rmSync(path.join(root, 'artefacts'), { recursive: true });
  fs.symlinkSync(dir, path.join(root, 'artefacts'));
  assert.throws(() => copyIntoProject(root, source, 'secret', true), FileRefused);
  assert.equal(fs.readFileSync(path.join(dir, 'secret'), 'utf8'), 'outside');
});
