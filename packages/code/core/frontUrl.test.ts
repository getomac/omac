import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { frontUrl, servedOf } from './frontUrl.ts';

test('a front opens on the tailnet once its port is served and the machine has a name there, else on localhost (#1844)', () => {
  const served = servedOf('5173 15173 https\n3000 3000 http\n');
  assert.equal(frontUrl('5173', '/app', 'box.tail.ts.net', served), 'https://box.tail.ts.net:15173/app');
  assert.equal(frontUrl('3000', '', 'box.tail.ts.net', served), 'http://box.tail.ts.net:3000');
  assert.equal(frontUrl('4000', '/app', 'box.tail.ts.net', served), 'http://localhost:4000/app');
  assert.equal(frontUrl('5173', '/app', '', served), 'http://localhost:5173/app');
  assert.deepEqual(servedOf('8080'), new Map([['8080', { tailnet: '8080', scheme: 'http' }]]));
});

test('the bash asks the same rule (front_url)', () => {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'frontUrl.ts');
  const ask = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf-8' }).stdout;
  assert.equal(ask('5173', 'box.tail.ts.net', '5173 15173 https'), 'https://box.tail.ts.net:15173');
  assert.equal(ask('5173', '', ''), 'http://localhost:5173');
});
