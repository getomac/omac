import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dropLock, takeLock } from './lock.ts';
import { tempDir } from './tempdir.ts';

const LIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../lib');
const bashTake = (lock: string) => spawnSync('bash', ['-c', `. "${LIB}/platform.sh"; . "${LIB}/core.sh"; lock_take "$1" 0 900`, '_', lock]).status;

// A lock left by a holder that died: an old folder naming a pid no process has.
function staleLock(lock: string) {
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), '999999999\n');
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(lock, old, old);
}

test('a lock held by a live process is not taken; its holder gives it back, then it is', () => {
  const lock = path.join(tempDir('omac-lock-'), 'loop.lock');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), `${process.ppid}\n`);
  assert.equal(takeLock(lock, 900), false);
  dropLock(lock);
  assert.ok(fs.existsSync(lock), 'only its holder removes it');
  fs.rmSync(lock, { recursive: true });
  assert.equal(takeLock(lock, 900), true);
  assert.equal(fs.readFileSync(path.join(lock, 'pid'), 'utf-8'), `${process.pid}\n`);
  dropLock(lock);
  assert.equal(fs.existsSync(lock), false);
});

test('a stale lock is taken over', () => {
  const lock = path.join(tempDir('omac-lock-'), 'loop.lock');
  staleLock(lock);
  assert.equal(takeLock(lock, 900), true);
});

test('two takers of a stale lock (#1844): while another clears it, it is left to that one, never held by both', () => {
  const lock = path.join(tempDir('omac-lock-'), 'loop.lock');
  staleLock(lock);
  fs.mkdirSync(`${lock}.clear`);
  assert.equal(takeLock(lock, 900), false);
  assert.equal(fs.readFileSync(path.join(lock, 'pid'), 'utf-8'), '999999999\n');
});

test('the Core and the bash take the same lock: one holding it shuts the other out', async () => {
  const lock = path.join(tempDir('omac-lock-'), 'loop.lock');
  assert.equal(takeLock(lock, 900), true);
  assert.equal(bashTake(lock), 1);
  dropLock(lock);
  const holder = spawn('bash', ['-c', `. "${LIB}/platform.sh"; . "${LIB}/core.sh"; lock_take "$1" 0 900 && echo took && read -r _`, '_', lock], { stdio: ['pipe', 'pipe', 'ignore'] });
  await new Promise((resolve) => holder.stdout!.once('data', resolve));
  assert.equal(takeLock(lock, 900), false);
  holder.stdin!.end('\n');
  await new Promise((resolve) => holder.once('close', resolve));
});
