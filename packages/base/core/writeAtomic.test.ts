import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { tempDir } from './tempdir.ts';
import { writeAtomic } from './writeAtomic.ts';

test('a file replaced whole: its mode, its folder made when asked, no temporary left beside it', () => {
  const dir = tempDir('omac-atomic-');
  const file = path.join(dir, 'sub', 'state.tsv');
  writeAtomic(file, 'one\n', { mkdir: true });
  writeAtomic(file, Buffer.from('two\n'), { mode: 0o644 });
  assert.equal(fs.readFileSync(file, 'utf-8'), 'two\n');
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['state.tsv']);
});

test("another writer's temporary (#1844): a .new another process is writing is never taken over", () => {
  const dir = tempDir('omac-atomic-');
  const file = path.join(dir, 'flows-unsafe');
  fs.mkdirSync(`${file}.new`);
  writeAtomic(file, 'a\tship\tShipping\n');
  assert.equal(fs.readFileSync(file, 'utf-8'), 'a\tship\tShipping\n');
  assert.ok(fs.statSync(`${file}.new`).isDirectory());
});

test('a write that fails leaves the file as it was and no temporary', () => {
  const dir = tempDir('omac-atomic-');
  const file = path.join(dir, 'actions.tsv');
  fs.mkdirSync(file);
  assert.throws(() => writeAtomic(file, 'x'));
  assert.deepEqual(fs.readdirSync(dir), ['actions.tsv']);
});

test('the mode (#1844): a new file is 0644 as a plain write leaves it, an existing one keeps its own, a secret asks 0600', () => {
  const dir = tempDir('omac-atomic-');
  const plain = path.join(dir, 'actions.tsv');
  writeAtomic(plain, 'a\n');
  assert.equal(fs.statSync(plain).mode & 0o777, 0o644);
  fs.chmodSync(plain, 0o640);
  writeAtomic(plain, 'b\n');
  assert.equal(fs.statSync(plain).mode & 0o777, 0o640);
  const secret = path.join(dir, 'credentials.tsv');
  writeAtomic(secret, 'k\tv\n', { mode: 0o600 });
  assert.equal(fs.statSync(secret).mode & 0o777, 0o600);
});
