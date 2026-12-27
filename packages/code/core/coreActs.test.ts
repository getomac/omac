import assert from 'node:assert/strict';
import test from 'node:test';
import { coreAct, type CorePrimitive } from './coreActs.ts';
import type { PrimAnswer } from '@omac/base/prim.ts';

const done = (result: Record<string, unknown>): PrimAnswer => ({ outcome: 'done', result, error: '' });
const failed = (error: string): PrimAnswer => ({ outcome: 'failed', result: {}, error });

function primitives(answers: Record<string, PrimAnswer>) {
  const calls: string[][] = [];
  const run: CorePrimitive = async (name, args) => (calls.push([name, ...args]), answers[name] ?? done({}));
  return { calls, run };
}

test('a git read answers the text of git-read, its reason when it fails', async () => {
  const read = primitives({ 'git-read': done({ text: '1\t0\ta.ts\n' }) });
  assert.deepEqual(await coreAct('turn-files', ['/w/x', '1792300000'], read.run), { code: 0, out: '1\t0\ta.ts' });
  assert.deepEqual(read.calls, [['git-read', 'turn-files', '/w/x', '1792300000']]);
  const refused = primitives({ 'git-read': failed('No commit 0000000 in /w/x') });
  assert.deepEqual(await coreAct('commit-diff', ['/w/x', '0000000'], refused.run), { code: 1, out: 'No commit 0000000 in /w/x' });
});

test('a loop control answers what loop-control said', async () => {
  const loop = primitives({ 'loop-control': done({ said: 'Stopped the loop\n' }) });
  assert.deepEqual(await coreAct('loop-stop', ['/r'], loop.run), { code: 0, out: 'Stopped the loop' });
  assert.deepEqual(loop.calls, [['loop-control', 'loop-stop', '/r']]);
});

test('an edit reads the backlog again, never after GitHub refused it', async () => {
  const edited = primitives({});
  assert.deepEqual(await coreAct('edit', ['/r', '7', 'Title', '/tmp/b.md'], edited.run), { code: 0, out: '' });
  assert.deepEqual(edited.calls, [['issue-edit', '/r', '7', 'Title', '/tmp/b.md'], ['backlog-sync', '/r']]);
  const refused = primitives({ 'issue-edit': failed('GitHub refused the edit of #7') });
  assert.deepEqual(await coreAct('edit', ['/r', '7', 'Title', '/tmp/b.md'], refused.run), { code: 1, out: 'GitHub refused the edit of #7' });
  assert.deepEqual(refused.calls, [['issue-edit', '/r', '7', 'Title', '/tmp/b.md']]);
  const stale = primitives({ 'backlog-sync': failed('gh: rate limited') });
  assert.deepEqual(await coreAct('edit', ['/r', '7', 'Title', '/tmp/b.md'], stale.run), { code: 0, out: 'Edited; the backlog could not be refreshed: gh: rate limited' }, 'the edit stands, the stale backlog is said (#1844)');
});

test('another verb is not one of these', async () => {
  assert.equal(await coreAct('logs', ['/w/x'], primitives({}).run), null);
});
