import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OBSERVE, linuxMemoryPressure, parseProcessCount, parseSwapPages, parseTimes, stateMaxAge, statsTable, taskStats } from './schedulerStats.ts';

test('bash times: the shell and its children, user and system', () => {
  assert.deepEqual(parseTimes('0m0.010s 0m0.020s\n1m2.500s 0m3.000s\n'), { user: 62.51, system: 3.02 });
  assert.equal(parseTimes(''), null);
  assert.equal(parseTimes('0m0.010s 0m0.020s'), null);
});

test('the kernel process counter is read from /proc/stat', () => {
  assert.equal(parseProcessCount('cpu  1 2 3\nprocesses 4242\nprocs_running 1\n'), 4242);
  assert.equal(parseProcessCount(null), null);
});

// /proc/pressure/memory as the VPS gave it on 1 December while seven orphaned Chrome made it swap (#1511).
const SATURATED = 'some avg10=31.52 avg60=24.07 avg300=3.98 total=912345678\nfull avg10=18.40 avg60=12.11 avg300=1.75 total=512345678\n';
const CALM = 'some avg10=0.00 avg60=0.12 avg300=0.05 total=1234\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=567\n';

test('Linux memory pressure: PSI and the swap traffic on the macOS scale (1 normal, 2 warn, 4 critical)', () => {
  assert.deepEqual(linuxMemoryPressure(SATURATED, null), { level: '4', detail: 'some 31.52/24.07 full 18.40/12.11' });
  assert.deepEqual(linuxMemoryPressure(CALM, 0), { level: '1', detail: 'some 0.00/0.12 full 0.00/0.00 swap 0/s' });
  assert.equal(linuxMemoryPressure(CALM, 1851).level, '4');
  assert.equal(linuxMemoryPressure(CALM, 150).level, '2');
  assert.equal(linuxMemoryPressure('some avg10=12.00 avg60=3.00 avg300=1.00 total=1\nfull avg10=1.00 avg60=0.50 avg300=0.10 total=1\n', null).level, '2');
  assert.deepEqual(linuxMemoryPressure(null, 1851), { level: '4', detail: 'swap 1851/s' });
  assert.deepEqual(linuxMemoryPressure(null, null), { level: '-', detail: '-' });
});

test('the swap pages in and out since boot are read from /proc/vmstat', () => {
  assert.equal(parseSwapPages('pgpgin 10\npswpin 824\npswpout 1027\n'), 1851);
  assert.equal(parseSwapPages('pgpgin 10\n'), null);
  assert.equal(parseSwapPages(null), null);
});

test('per run and per minute figures, and the total of processes per minute', () => {
  const row = { name: 'observe', every_seconds: 3, runs: 10, skips: 50, cpu_user: 20, cpu_system: 10, procs: 600, last_started: 100, last_ended: 112, since: 0 };
  const [stats] = taskStats([row, { ...row, name: 'maintenance', runs: 0, procs: null, cpu_user: 0, cpu_system: 0, last_started: null, last_ended: null }], 120);
  assert.deepEqual(stats, { name: 'observe', perMinute: 5, skipped: 50, seconds: 12, cpuUser: 2, cpuSystem: 1, processes: 60, processesPerMinute: 300 });
  const table = statsTable(taskStats([row], 120));
  assert.match(table, /^observe\t5\.0\t50\t12\.0\t2\.00\t1\.00\t60\t300$/m);
  assert.match(table, /^total\t.*300$/m);
});

test('the state may be as old as observe rests, waits and runs, never less', () => {
  assert.ok(stateMaxAge() >= OBSERVE.idle + OBSERVE.cooldown + OBSERVE.timeout);
});
