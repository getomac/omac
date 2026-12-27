import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ENV_FILE_MAX, envFiles, envName, layEnv } from './workerEnv.ts';

const folder = (t: { after: (fn: () => void) => void }) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'omac-workerenv-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('the .env files a worker gets: relative .env files of the project, never a production one, a path out of it or node_modules', () => {
  assert.deepEqual(['./.env', '.env.local', './app/.env.development.local', 'docker/.env-dev'].map(envName), ['.env', '.env.local', 'app/.env.development.local', 'docker/.env-dev']);
  for (const refused of ['.env.production', './.env.production.local', '.env.prod', 'app/.env.PRODUCTION', '../.env', '/etc/.env', 'a/../.env', 'node_modules/x/.env', '.envrc', 'env', '.env/x', '', 'a//.env', 7]) {
    assert.equal(envName(refused), null, String(refused));
  }
});

test('the VPS reads the files it lists from its checkout and the worker lays them in the worktree, never over one it has, readable by its owner only (#1208)', (t) => {
  const root = folder(t);
  const worktree = folder(t);
  const outside = folder(t);
  fs.writeFileSync(path.join(root, '.env'), 'MYSQL_ROOT_PASSWORD=secret\n');
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app', '.env.local'), 'API=1\n');
  fs.writeFileSync(path.join(root, '.env.production'), 'PROD=1\n');
  fs.writeFileSync(path.join(root, '.env.big'), 'x'.repeat(ENV_FILE_MAX + 1));
  fs.writeFileSync(path.join(outside, '.env'), 'NOT=mine\n');
  fs.symlinkSync(path.join(outside, '.env'), path.join(root, '.env.linked'));

  const given = envFiles(root, ['./.env', './app/.env.local', './.env.production', './.env.big', './.env.linked', './.env.gone', '../x/.env']);
  assert.deepEqual(given.map((file) => file.name), ['.env', 'app/.env.local'], 'a production file, a link, one too large or gone stay here');

  fs.writeFileSync(path.join(worktree, '.env'), 'MYSQL_ROOT_PASSWORD=kept\n');
  fs.symlinkSync(outside, path.join(worktree, 'out'));
  const laid = layEnv(worktree, [...given, { name: 'out/.env.local', base64: Buffer.from('ESCAPED=1\n').toString('base64') }, { name: '../.env', base64: 'eA==' }]);
  assert.deepEqual(laid, ['app/.env.local']);
  assert.equal(fs.readFileSync(path.join(worktree, '.env'), 'utf-8'), 'MYSQL_ROOT_PASSWORD=kept\n', 'a file of the worktree is never overwritten');
  assert.equal(fs.readFileSync(path.join(worktree, 'app', '.env.local'), 'utf-8'), 'API=1\n');
  assert.equal(fs.statSync(path.join(worktree, 'app', '.env.local')).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(path.join(outside, '.env.local')), false, 'never through a link out of the worktree');
});
