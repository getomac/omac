import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentScope, ceilingGib, cgroupPath, commandPids, cpuPercent, killNotice, oomKills, parseSlice, sessionOf, sliceView, stopReason } from './agentsSlice.ts';

// systemctl --user show omac-agents.slice -p … as systemd 255 prints it.
const SHOW = [
  'ActiveState=active',
  'MemoryCurrent=3435973836',
  'MemoryHigh=6871947673',
  'MemoryMax=infinity',
  'CPUUsageNSec=120000000000',
  'CPUWeight=20',
].join('\n');

test('the slice read: its memory in MB, no limit as null, its weight', () => {
  assert.deepEqual(parseSlice(SHOW), {
    state: 'on',
    reading: { memoryMb: 3277, highMb: 6554, maxMb: null, cpuNs: 120000000000, weight: 20, active: true },
  });
});

test('a counter systemd does not keep, an inactive slice: nothing made up', () => {
  assert.deepEqual(parseSlice('ActiveState=inactive\nMemoryCurrent=[not set]\nCPUUsageNSec=18446744073709551615\n'), {
    state: 'on',
    reading: { memoryMb: null, highMb: null, maxMb: null, cpuNs: null, weight: null, active: false },
  });
});

test('no slice here: why, once; nothing read: null', () => {
  assert.deepEqual(parseSlice('off\tno systemd user manager\n'), { state: 'off', why: 'no systemd user manager' });
  assert.equal(parseSlice(''), null);
  assert.equal(parseSlice(undefined), null);
});

test('its CPU between two readings, in % of one core', () => {
  assert.equal(cpuPercent(100e9, 115e9, 10), 150);
  assert.equal(cpuPercent(null, 115e9, 10), null);
  assert.equal(cpuPercent(115e9, 100e9, 10), null); // the slice started again: no reading
  const slice = parseSlice(SHOW);
  assert.deepEqual(sliceView(slice, { memoryMb: 1, highMb: null, maxMb: null, cpuNs: 90e9, weight: 20, active: true }, 30), {
    state: 'on', memoryMb: 3277, highMb: 6554, maxMb: null, weight: 20, active: true, cpu: 100,
  });
});

test("a Claude the slice's OOM killed says so; any other stop as before", () => {
  assert.match(stopReason(null, 'SIGKILL', 1), /memory limit \(omac-agents\.slice\)/);
  assert.equal(stopReason(null, 'SIGKILL', 0), 'Claude stopped (SIGKILL)');
  assert.equal(stopReason(1, null, 3), 'Claude stopped (exit 1)');
  assert.equal(oomKills('low 0\nhigh 12\nmax 3\noom 1\noom_kill 1\noom_group_kill 0\n'), 1);
  assert.equal(oomKills(null), 0);
  assert.equal(cgroupPath('0::/user.slice/user-1000.slice/user@1000.service/omac.slice/omac-agents.slice/run-u12.scope\n'),
    '/user.slice/user-1000.slice/user@1000.service/omac.slice/omac-agents.slice/run-u12.scope');
  assert.equal(cgroupPath('12:memory:/foo\n'), null);
});

// #1870: within an agent's scope, its commands die before it; the chat and the agent are told.
test("an agent's scope is one of the slice's scopes, nothing else", () => {
  assert.equal(agentScope('0::/user.slice/user-1000.slice/user@1000.service/omac.slice/omac-agents.slice/run-r7d6.scope\n'),
    '/user.slice/user-1000.slice/user@1000.service/omac.slice/omac-agents.slice/run-r7d6.scope');
  assert.equal(agentScope('0::/user.slice/user-1000.slice/user@1000.service/app.slice/omac-tmux-1-2.scope\n'), null);
  assert.equal(agentScope('0::/user.slice/user-1000.slice/user@1000.service/omac.slice/omac-agents.slice\n'), null);
  assert.equal(agentScope(null), null);
});

test('the session of a process, its command name holding spaces and parentheses', () => {
  assert.equal(sessionOf('3685678 (bash) S 3643795 3685678 3685678 0 -1 4194560 1 0'), 3685678);
  assert.equal(sessionOf('119894 (node (worker) x) R 119686 119332 117459 0 -1'), 117459);
  assert.equal(sessionOf(''), null);
});

test("the agent's commands: every process outside its bridge's session (Claude's setsid), never Claude nor its MCP servers", () => {
  const procs = [
    { pid: 3643498, sid: 3642859 }, // the bridge
    { pid: 3643795, sid: 3642859 }, // Claude
    { pid: 3643900, sid: 3642859 }, // an MCP server
    { pid: 3685678, sid: 3685678 }, // a Bash command
    { pid: 3685700, sid: 3685678 }, // node --test under it
    { pid: 3685800, sid: null }, // gone meanwhile
  ];
  assert.deepEqual(commandPids(procs, 3642859), [3685678, 3685700]);
  assert.deepEqual(commandPids([], 1), []);
});

test("a kill in the scope is said once, with the session's ceiling", () => {
  assert.equal(killNotice(0, 1, ceilingGib('2147483648\n')), '✗ a command was killed: this session reached its memory limit (2 GiB)');
  assert.equal(killNotice(1, 3, ceilingGib('max\n')), '✗ 2 commands were killed: this session reached its memory limit');
  assert.equal(killNotice(3, 3, 2), '');
});
