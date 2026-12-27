import assert from 'node:assert/strict';
import { test } from 'node:test';

// prim.ts imports state.ts, which needs omac serve's environment: never the caller's state folder.
process.env.OMAC_SERVE_BIN = '/bin/false';
process.env.OMAC_SERVE_STATE = '/nonexistent';
process.env.OMAC_SERVE_TOKEN_FILE = '/nonexistent/serve.token';

test('the Core knows the primitives of packages/code/lib/prim.sh and envproof.sh (and session-memory of packages/agents/lib/sess.sh, pool-align of packages/workers/lib/pool.sh), routed by packages/base/lib/prim.sh, and which ones are idempotent', async () => {
  const { spawnSync } = await import('node:child_process');
  const path = await import('node:path');
  const { PRIMITIVES, IDEMPOTENT } = await import('@omac/base/prim.ts');
  const listed = spawnSync('bash', ['-c', `. "${path.join(import.meta.dirname, '..', '..', 'base', 'lib', 'prim.sh')}" && . "${path.join(import.meta.dirname, '..', '..', 'base', 'lib', 'projectgit.sh')}" && . "${path.join(import.meta.dirname, '..', '..', 'agents', 'lib', 'sess.sh')}" && . "${path.join(import.meta.dirname, '..', '..', 'workers', 'lib', 'pool.sh')}" && . "${path.join(import.meta.dirname, '..', 'lib', 'prim.sh')}" && . "${path.join(import.meta.dirname, '..', 'lib', 'envproof.sh')}" && cmd_prim --list`], { encoding: 'utf8' }).stdout;
  assert.deepEqual(listed.trim().split('\n').map((line) => line.split('\t')).sort(), PRIMITIVES.map((name) => [name, IDEMPOTENT.has(name) ? 'idempotent' : 'once']).sort());
});
