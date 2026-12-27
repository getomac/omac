import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { migrate } from '@omac/base/db.ts';
import { readable, shellFailed, shellFinished, shellFolder, shellMessages, shellStarted, withShellLogs } from './shell.ts';

function fixture() {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-shell-'));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const folder = shellFolder(state, 'run1');
  fs.mkdirSync(folder, { recursive: true });
  return { state, db, folder };
}

test('shell output grows without an agent transcript and its exit code survives another reader', (t) => {
  const { db, state, folder } = fixture();
  t.after(() => { db.close(); fs.rmSync(state, { recursive: true, force: true }); });
  shellStarted(db, 'run1', '/w/task', "printf 'é\t*'\nprintf error >&2");
  fs.writeFileSync(path.join(folder, 'output'), 'é\t*\n');
  let messages = shellMessages(db, state, '/w/task');
  assert.equal(messages[0].text, "!printf 'é\t*'\nprintf error >&2");
  assert.equal(messages[1].text, 'é\t*\n');
  assert.equal(messages[1].running, true);
  assert.deepEqual(shellMessages(db, state, '/w/other'), []);
  fs.appendFileSync(path.join(folder, 'output'), 'error\n');
  fs.writeFileSync(path.join(folder, 'code'), '7\n');
  messages = shellMessages(db, state, '/w/task');
  assert.equal(messages[1].text, 'é\t*\nerror\n');
  assert.equal(messages[1].running, false);
  assert.equal(messages[1].exitCode, 7);
  assert.equal(messages[1].failed, true);
  fs.unlinkSync(path.join(folder, 'code'));
  assert.equal(shellMessages(db, state, '/w/task')[1].exitCode, 7);
});

test('an interrupted submission is not running forever and a completed shell can settle after a lost transport', (t) => {
  const { db, state, folder } = fixture();
  t.after(() => { db.close(); fs.rmSync(state, { recursive: true, force: true }); });
  shellStarted(db, 'run1', '/w/task', 'pwd');
  shellFailed(db, 'run1', 'transport interrupted');
  assert.equal(shellMessages(db, state, '/w/task')[1].error, 'transport interrupted');
  fs.writeFileSync(path.join(folder, 'code'), '0\n');
  const output = shellMessages(db, state, '/w/task')[1];
  assert.equal(output.exitCode, 0);
  assert.equal(output.error, '');
  assert.equal(output.failed, false);
});

test('a lost shell process is marked interrupted without executing anything', (t) => {
  const { db, state, folder } = fixture();
  t.after(() => { db.close(); fs.rmSync(state, { recursive: true, force: true }); });
  shellStarted(db, 'run1', '/w/task', 'pwd');
  fs.writeFileSync(path.join(folder, 'pid'), '2147483647');
  const output = shellMessages(db, state, '/w/task')[1];
  assert.equal(output.running, false);
  assert.match(output.error, /interrupted/);
  assert.deepEqual(fs.readdirSync(folder), ['pid']);
});

test('the next agent message points to quoted, readable logs without changing shell or slash commands', (t) => {
  const { db, state } = fixture();
  t.after(() => { db.close(); fs.rmSync(state, { recursive: true, force: true }); });
  const task = "/w/it's $(touch never)";
  assert.equal(withShellLogs(db, task, 'Continue'), 'Continue');
  shellStarted(db, 'run1', task, 'pwd');
  shellFinished(db, 'run1', 0);
  assert.match(withShellLogs(db, task, 'Continue'), /omac shell logs '\/w\/it'\\''s \$\(touch never\)'/);
  assert.equal(withShellLogs(db, task, '!pwd'), '!pwd');
  assert.equal(withShellLogs(db, task, '/clear'), '/clear');
});

test('large output is bounded in chat while the complete log remains available', (t) => {
  const { db, state, folder } = fixture();
  t.after(() => { db.close(); fs.rmSync(state, { recursive: true, force: true }); });
  shellStarted(db, 'run1', '/w/task', 'large-output');
  fs.writeFileSync(path.join(folder, 'output'), 'x'.repeat(300_000) + '\nlast line');
  const output = shellMessages(db, state, '/w/task')[1];
  assert.ok(output.text.length < 201_000);
  assert.ok(output.text.endsWith('\nlast line'));
  assert.equal(fs.statSync(output.log).size, 300_010);
});

test('the agent can read current shell logs without writing to the database', (t) => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-shell-reader-'));
  const db = new DatabaseSync(path.join(state, 'omac.db'));
  migrate(db);
  t.after(() => { db.close(); fs.rmSync(state, { recursive: true, force: true }); });
  shellStarted(db, 'read1', '/w/task', 'pwd');
  const folder = shellFolder(state, 'read1');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'output'), '/w/task\n');
  fs.writeFileSync(path.join(folder, 'code'), '0\n');
  const reader = spawnSync(process.execPath, [path.join(import.meta.dirname, 'shell.ts'), state, '/w/task'], { encoding: 'utf8' });
  assert.equal(reader.status, 0, reader.stderr);
  assert.match(reader.stdout, /!pwd\n\/w\/task\n\nexit 0/);
  assert.equal((db.prepare('SELECT code FROM shell_runs WHERE id = ?').get('read1') as { code: number | null }).code, null);
});

test('the commands run before the conversation shown are left out, their output not read', (t) => {
  const { db, state, folder } = fixture();
  t.after(() => { db.close(); fs.rmSync(state, { recursive: true, force: true }); });
  shellStarted(db, 'run1', '/w/task', 'pwd');
  fs.writeFileSync(path.join(folder, 'output'), 'one\n');
  assert.equal(shellMessages(db, state, '/w/task', true, Date.now() / 1000 + 60).length, 0);
  assert.equal(shellMessages(db, state, '/w/task', true, 0)[1].text, 'one\n');
  fs.appendFileSync(path.join(folder, 'output'), 'two\n');
  assert.equal(shellMessages(db, state, '/w/task', true, 0)[1].text, 'one\ntwo\n');
});

test('an output is shown without a terminal\'s colours, a progress bar as its last state', () => {
  assert.equal(readable('\x1b[31mred\x1b[0m plain\r\n10%\r50%\r100%\n\x1b]0;title\x07done'), 'red plain\n100%\ndone');
});

test('the tail of a long output starts on a whole character', (t) => {
  const { db, state, folder } = fixture();
  t.after(() => { db.close(); fs.rmSync(state, { recursive: true, force: true }); });
  shellStarted(db, 'run1', '/w/task', 'cat big');
  fs.writeFileSync(path.join(folder, 'output'), 'é' + 'é'.repeat(100_000).slice(0, -1) + 'a');
  const text = shellMessages(db, state, '/w/task')[1].text as string;
  assert.equal(text.includes('\ufffd'), false);
  assert.equal(text.endsWith('éa'), true);
});
