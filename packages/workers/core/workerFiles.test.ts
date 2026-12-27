import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempDir } from '@omac/base/tempdir.ts';
import { FileRefused, layPoolSkill, readPoolSkill, readUpload } from './workerFiles.ts';

test('a worker gets a file of the uploads/ folder by its name only (#1664): no other folder, no path out of it', (t) => {
  const dir = tempDir('omac-uploads-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const uploads = path.join(dir, 'uploads');
  fs.mkdirSync(uploads);
  fs.writeFileSync(path.join(uploads, 'x.png'), 'image');
  fs.writeFileSync(path.join(dir, 'secret'), 'no');
  fs.symlinkSync(path.join(dir, 'secret'), path.join(uploads, 'link.png'));
  fs.mkdirSync(path.join(uploads, 'sub'));
  assert.equal(readUpload(uploads, 'x.png').toString(), 'image');
  for (const name of ['../secret', '/etc/passwd', 'sub/x.png', '.x', 'link.png', 'sub', 'missing.png', '', 7]) assert.throws(() => readUpload(uploads, name), FileRefused, String(name));
});

test('a folder skill of the pool travels whole, its scripts runnable, never a file out of it (#1813)', (t) => {
  const dir = tempDir('omac-pool-skill-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const skill = path.join(dir, 'impeccable');
  fs.mkdirSync(path.join(skill, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), 'skill');
  fs.writeFileSync(path.join(skill, '.gitignore'), 'x');
  fs.writeFileSync(path.join(skill, 'scripts', 'run.sh'), 'echo', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'secret'), 'no');
  fs.symlinkSync(path.join(dir, 'secret'), path.join(skill, 'leak'));
  const files = readPoolSkill(skill);
  assert.deepEqual(files.map((file) => [file.path, file.mode]), [['.gitignore', 0o644], ['SKILL.md', 0o644], ['scripts/run.sh', 0o755]]);
  const laid = path.join(dir, 'worker', 'impeccable');
  fs.mkdirSync(laid, { recursive: true });
  fs.writeFileSync(path.join(laid, 'old.md'), 'old');
  layPoolSkill(laid, [...files, { path: '../escape', base64: 'eA==', mode: 0o644 }]);
  assert.deepEqual(fs.readdirSync(laid).sort(), ['.gitignore', 'SKILL.md', 'scripts']);
  assert.equal(fs.statSync(path.join(laid, 'scripts', 'run.sh')).mode & 0o111, 0o111);
  assert.equal(fs.existsSync(path.join(dir, 'worker', 'escape')), false);
  assert.throws(() => readPoolSkill(path.join(dir, 'missing')), FileRefused);
});
