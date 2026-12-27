import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { killCommands, killScope, raiseCommands, scopeOf, type Kernel } from './agentScope.ts';

// #1870: a fake /proc and /sys/fs/cgroup, an agent's scope as omac-worker had it: its bridge, Claude and an MCP server in
// the pane's session, a Bash command in a session of its own (Claude's setsid) and the node --test it started.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-scope-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const kernel: Kernel = { cgroups: path.join(root, 'cgroup'), proc: path.join(root, 'proc') };
const GROUP = '/user.slice/user-1000.slice/user@1000.service/omac.slice/omac-agents.slice/run-r7d6.scope';
const scope = path.join(kernel.cgroups, GROUP);
const PANE = 3642859;
const procs: [number, string, number][] = [[3643498, 'MainThread', PANE], [3643795, 'claude', PANE], [3643900, 'MainThread', PANE], [3685678, 'bash', 3685678], [3685700, 'node (test)', 3685678]];
fs.mkdirSync(scope, { recursive: true });
fs.writeFileSync(path.join(scope, 'cgroup.procs'), procs.map(([pid]) => pid).join('\n') + '\n');
for (const [pid, name, sid] of procs) {
  const dir = path.join(kernel.proc, String(pid));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'cgroup'), `0::${GROUP}\n`);
  fs.writeFileSync(path.join(dir, 'stat'), `${pid} (${name}) S 1 ${sid} ${sid} 0 -1 4194560\n`);
  fs.writeFileSync(path.join(dir, 'oom_score_adj'), '200\n');
}
fs.mkdirSync(path.join(kernel.proc, '999'));
fs.writeFileSync(path.join(kernel.proc, '999', 'cgroup'), '0::/user.slice/user-1000.slice/user@1000.service/app.slice/omac-tmux-1-2.scope\n');
const adj = (pid: number) => fs.readFileSync(path.join(kernel.proc, String(pid), 'oom_score_adj'), 'utf8').trim();

test("a process's scope: the slice's, never another cgroup", () => {
  assert.equal(scopeOf(3643498, kernel), scope);
  assert.equal(scopeOf(999, kernel), null);
  assert.equal(scopeOf(4242, kernel), null);
});

test('the scope of what started it is not its own: an agent of an omac tried by an agent (#2108)', () => {
  const tried = path.join(kernel.proc, '3700000');
  fs.mkdirSync(tried);
  fs.writeFileSync(path.join(tried, 'cgroup'), `0::${GROUP}\n`);
  fs.writeFileSync(path.join(tried, 'stat'), '3700000 (node (stream)) S 3685678 3700000 3700000 0 -1 4194560\n');
  assert.equal(scopeOf(3700000, kernel), null);
});

test("past the scope's ceiling the kernel kills the agent's commands first: theirs raised, the agent's left", () => {
  raiseCommands(scope, PANE, kernel);
  assert.deepEqual(procs.map(([pid]) => adj(pid)), ['200', '200', '200', '1000', '1000']);
});

test('Stop kills the commands the agent runs, never the agent, its bridge or its MCP servers', () => {
  const killed: number[] = [];
  assert.equal(killCommands(scope, PANE, kernel, (pid) => killed.push(pid)), 2);
  assert.deepEqual(killed, [3685678, 3685700]);
});

test('Quit kills the whole scope at once through the kernel', () => {
  assert.equal(killScope(scope), true);
  assert.equal(fs.readFileSync(path.join(scope, 'cgroup.kill'), 'utf8'), '1\n');
  assert.equal(killScope(path.join(root, 'none')), false);
});
