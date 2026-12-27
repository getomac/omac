import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { tempDir } from './tempdir.ts';

const state = tempDir('omac-state-');
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_BIN = '/bin/false';
process.env.OMAC_SERVE_TOKEN_FILE = `${state}/token`;
const { killGroup, readTail } = await import('./state.ts');

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('a timeout stops the whole process group: what the command started dies with it', async () => {
  const child = spawn('sh', ['-c', 'sleep 30 & echo $!; wait'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const grandchild = await new Promise<number>((resolve) => child.stdout!.once('data', (chunk: Buffer) => resolve(Number(chunk.toString().trim()))));
  assert.ok(alive(grandchild));
  const closed = new Promise((resolve) => child.once('close', resolve));
  killGroup(child);
  await closed;
  for (let tries = 0; tries < 200 && alive(grandchild); tries++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(alive(grandchild), false);
});

test("an omac command launched from a preview does not carry the preview's own variables (#1364)", async () => {
  const { omacEnv, PREVIEW_ONLY_ENV } = await import('./state.ts');
  const saved = Object.fromEntries(PREVIEW_ONLY_ENV.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { OMAC_SERVE_DEV: '1', OMAC_SERVE_PORT_TRIES: '20' });
  try {
    const env = omacEnv({ OMAC_ORIGIN: 'watch' });
    for (const name of ['OMAC_SERVE_DEV', 'OMAC_SERVE_STATE', 'OMAC_SERVE_BIN', 'OMAC_SERVE_PORT_TRIES']) assert.equal(env[name], undefined, name);
    assert.equal(env.OMAC_ORIGIN, 'watch');
    assert.equal(env.OMAC_SERVE_TOKEN_FILE, `${state}/token`);
    assert.equal(process.env.OMAC_SERVE_DEV, '1');
    delete process.env.OMAC_SERVE_DEV;
    assert.equal(omacEnv().OMAC_SERVE_PORT_TRIES, '20');
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('a big log is read from its end, no more than asked, and a missing one is empty', (t) => {
  const log = path.join(state, 'big.log');
  fs.writeFileSync(log, `${'x'.repeat(1_000_000)}\nthe last line\n`);
  const opened = t.mock.method(fs, 'readFileSync');
  assert.equal(readTail(log, 20), 'xxxxx\nthe last line\n');
  assert.equal(opened.mock.callCount(), 0);
  assert.equal(readTail(path.join(state, 'none.log'), 20), '');
});
