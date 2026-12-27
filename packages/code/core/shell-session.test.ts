import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const repo = path.resolve(import.meta.dirname, '..', '..', '..');
const SHORT_ROOT_BECAUSE_UNIX_SOCKET_PATHS_ARE_LIMITED = '/tmp';
const available = spawnSync('tmux', ['-V']).status === 0;

test('a private plain shell preserves cwd and variables, streams logs and never calls an agent', { skip: !available, timeout: 20000 }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-shell-session-'));
  const state = path.join(folder, "state with 'quotes'");
  const work = path.join(folder, 'work');
  const socketFolder = fs.mkdtempSync(path.join(SHORT_ROOT_BECAUSE_UNIX_SOCKET_PATHS_ARE_LIMITED, 'omac-tmux-'));
  const socket = path.join(socketFolder, 'tmux');
  const release = path.join(folder, 'release');
  fs.mkdirSync(state);
  fs.mkdirSync(path.join(work, 'sub'), { recursive: true });
  t.after(() => {
    spawnSync('tmux', ['-S', socket, 'kill-server']);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.rmSync(socketFolder, { recursive: true, force: true });
  });
  const script = `
    . "$OMAC_HOME/packages/base/lib/platform.sh"
    . "$OMAC_HOME/packages/base/lib/core.sh"
    . "$OMAC_HOME/packages/agents/lib/shell.sh"
    . "$OMAC_HOME/packages/base/lib/prim.sh"
    . "$OMAC_HOME/packages/code/lib/prim.sh"
    . "$OMAC_HOME/packages/base/lib/state.sh"
    . "$OMAC_HOME/packages/code/lib/state.sh"
    state_file() { printf '%s/%s' "$TEST_STATE" "$1"; }
    tmx() { command tmux -S "$TEST_SOCKET" -f /dev/null "$@"; }
    sess_agent_send() { echo 'unexpected agent call' >&2; return 99; }
    cmd_prim shell-run "$TEST_WORK" "$TEST_ID" "$TEST_COMMAND"
  `;
  const run = (id: string, command: string) => {
    const child = spawn('bash', ['-c', script], { env: { ...process.env, OMAC_HOME: repo, TEST_STATE: state, TEST_SOCKET: socket, TEST_WORK: work, TEST_RELEASE: release, TEST_ID: id, TEST_COMMAND: command } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
    return { child, done };
  };
  const first = run('first', "export SHELL_TEST_VALUE='é * literal'; cd sub; printf '%s\\n' \"$PWD\"; printf 'stderr\\n' >&2; while [ ! -f \"$TEST_RELEASE\" ]; do sleep 0.02; done; printf 'finished\\n'");
  const log = path.join(state, 'shell', 'first', 'output');
  for (let tries = 0; tries < 400; tries++) {
    if (fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('stderr')) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(fs.readFileSync(log, 'utf8'), /stderr/);
  assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /finished/);
  fs.writeFileSync(release, '');
  const result = await first.done;
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, result: { code: 0 } });
  assert.match(fs.readFileSync(log, 'utf8'), /finished/);
  const second = await run('second', 'printf "%s\\n%s\\n" "$SHELL_TEST_VALUE" "$PWD"; false').done;
  assert.equal(second.code, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).result.code, 1);
  assert.equal(fs.readFileSync(path.join(state, 'shell', 'second', 'output'), 'utf8'), `é * literal\n${work}/sub\n`);
  const repeated = await run('second', 'touch must-not-exist').done;
  assert.equal(repeated.code, 2);
  assert.equal(fs.existsSync(path.join(work, 'sub', 'must-not-exist')), false);
  const exited = await run('exit', 'exit 7').done;
  assert.equal(JSON.parse(exited.stdout).result.code, 7);
  const fresh = await run('fresh', 'pwd').done;
  assert.equal(fresh.code, 0, fresh.stderr);
  assert.equal(fs.readFileSync(path.join(state, 'shell', 'fresh', 'output'), 'utf8').trim(), work);
  const terminal = await run('terminal', 'if : < /dev/tty; then echo tty; else echo no-tty; fi 2>/dev/null').done;
  assert.equal(JSON.parse(terminal.stdout).result.code, 0, terminal.stderr);
  assert.equal(fs.readFileSync(path.join(state, 'shell', 'terminal', 'output'), 'utf8').trim(), 'no-tty');
  const stuck = run('stuck', 'sleep 60');
  for (let tries = 0; tries < 400 && !fs.existsSync(path.join(state, 'shell', 'stuck', 'pid')); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
  stuck.child.kill('SIGKILL');
  await stuck.done;
  const after = await run('after', 'pwd').done;
  assert.equal(JSON.parse(after.stdout).result.code, 0, after.stderr);
  assert.equal(fs.readFileSync(path.join(state, 'shell', 'after', 'output'), 'utf8').trim(), work);
});
