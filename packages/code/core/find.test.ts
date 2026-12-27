import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

// A stub `omac` that counts its `transcript --find` calls and answers after 100 ms with a
// transcript that exists.
const folder = tempDir('omac-find-');
const calls = path.join(folder, 'calls');
const stub = path.join(folder, 'omac');
const transcript = path.join(folder, 't.jsonl');
fs.writeFileSync(transcript, '');
fs.writeFileSync(stub, `#!/bin/sh\necho x >> '${calls}'\nsleep 0.1\nprintf 'claude\\t${transcript}'\n`, { mode: 0o755 });
process.env.OMAC_SERVE_BIN = stub;
process.env.OMAC_SERVE_STATE ??= os.tmpdir();
process.env.OMAC_SERVE_TOKEN_FILE ??= path.join(os.tmpdir(), 'omac-test-token');
const { TRANSCRIPTS } = await import('@omac/conversation/chat.ts');

const count = () => fs.readFileSync(calls, 'utf-8').split('\n').filter(Boolean).length;

test('a chat opened asks omac transcript --find once for its two reads, again only when told to', async () => {
  const both = await Promise.all([TRANSCRIPTS.find('/w/a'), TRANSCRIPTS.find('/w/a')]);
  assert.deepEqual(both, [['claude', transcript], ['claude', transcript]]);
  assert.equal(count(), 1);
  await TRANSCRIPTS.find('/w/a');
  assert.equal(count(), 1);
  await TRANSCRIPTS.find('/w/b');
  assert.equal(count(), 2);
  await TRANSCRIPTS.find('/w/a', 0);
  assert.equal(count(), 3);
});

test('a transcript found then gone (a session cleared, a worktree removed) is looked for again', async () => {
  await TRANSCRIPTS.find('/w/c');
  const before = count();
  fs.rmSync(transcript);
  await TRANSCRIPTS.find('/w/c');
  assert.equal(count(), before + 1);
  fs.writeFileSync(transcript, '');
  await TRANSCRIPTS.find('/w/c');
  assert.equal(count(), before + 1);
});
