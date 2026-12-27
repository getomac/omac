import { tempDir } from './tempdir.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

// prim.ts imports state.ts, which needs omac serve's environment; its omac is a stand-in that
// answers like a primitive whose commands wrote on stderr (`omac prim worktree-remove` with
// Docker down).
const fs = await import('node:fs');
const os = await import('node:os');
const { join } = await import('node:path');
const stand = join(tempDir('omac-prim-'), 'omac');
fs.writeFileSync(stand, '#!/bin/sh\necho "Cannot connect to the Docker daemon" >&2\necho \'{"ok":true,"result":{}}\'\necho "tmux: no session" >&2\n', { mode: 0o755 });
process.env.OMAC_SERVE_BIN = stand;
process.env.OMAC_SERVE_STATE ??= '/tmp';
process.env.OMAC_SERVE_TOKEN_FILE ??= '/tmp/none';
const { parsePrim, prim } = await import('./prim.ts');

test('the answers of the contract', () => {
  assert.deepEqual(parsePrim(0, '{"ok":true,"result":{"branch":"7-x"}}\n'), { outcome: 'done', result: { branch: '7-x' }, error: '' });
  assert.deepEqual(parsePrim(1, '{"ok":false,"error":"git push failed"}'), { outcome: 'failed', result: {}, error: 'git push failed' });
  assert.deepEqual(parsePrim(2, '{"ok":false,"error":"no checkout at /w"}'), { outcome: 'refused', result: {}, error: 'no checkout at /w' });
  assert.deepEqual(parsePrim(3, '{"ok":false,"error":"another pull of /w is running"}').outcome, 'busy');
});

test('anything else is broken, never taken for a success', () => {
  for (const [code, out] of [[0, 'Pushed 7-x'], [0, '{"ok":false,"error":"x"}'], [1, '{"ok":true,"result":{}}'], [0, '{"ok":true}'],
    [1, '{"ok":false}'], [127, 'omac: command not found'], [124, '{"ok":false,"error":"timeout"}']] as [number, string][]) {
    assert.equal(parsePrim(code, out).outcome, 'broken', `${code} ${out}`);
  }
});

test('what the primitive said on stderr never makes its answer broken, and explains a broken one', () => {
  assert.deepEqual(parsePrim(0, '{"ok":true,"result":{}}\n', 'Cannot connect to the Docker daemon\n'), { outcome: 'done', result: {}, error: '' });
  assert.equal(parsePrim(1, '{"ok":false,"error":"git push failed"}\n', 'fatal: no remote\n').error, 'git push failed');
  assert.equal(parsePrim(1, '', 'omac: line 3: syntax error\n').error, 'not a JSON line:  (omac: line 3: syntax error)');
});

test('prim reads the answer on stdout while the primitive wrote on stderr around it', async () => {
  assert.deepEqual(await prim('worktree-remove', ['/w/7-x']), { outcome: 'done', result: {}, error: '' });
});

test('a primitive that printed something first is read on its last line', () => {
  assert.equal(parsePrim(0, 'warning: something\n{"ok":true,"result":{}}\n').outcome, 'done');
});
