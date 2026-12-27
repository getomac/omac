import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { tempDir } from './tempdir.ts';
import { watchFolder } from './watch.ts';

test('a watch that cannot start or that stops (#1844) is said once in the log, and never crashes the server', (t) => {
  const said: string[] = [];
  t.mock.method(console, 'error', (text: string) => void said.push(text));
  assert.equal(watchFolder(path.join(tempDir('omac-watch-'), 'gone'), 'deliver', () => undefined), null);
  assert.match(said[0], /the deliver watch could not start/);
  const watcher = watchFolder(tempDir('omac-watch-'), 'state', () => undefined)!;
  watcher.emit('error', new Error('ENOSPC'));
  watcher.emit('error', new Error('ENOSPC'));
  assert.deepEqual(said.slice(1), ['omac serve: the state watch stopped: ENOSPC']);
});
