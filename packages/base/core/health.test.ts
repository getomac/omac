import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cgroupQuota, parseCpuMax, readHealth, DEFAULTS, type Deps, type Memory } from './health.ts';

const GB = 1073741824;
const MEMINFO = 'MemTotal:       16000000 kB\nMemFree:          100000 kB\nMemAvailable:    12000000 kB\nSwapTotal:        2000000 kB\nSwapFree:         1500000 kB\n';
const VM_STAT = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                     1000.\nPages inactive:                 3000.\nPages speculative:               500.\nPages purgeable:                 500.\n';

const deps = (more: Partial<Deps> = {}): Deps => ({
  platform: 'linux',
  loadavg: () => [1, 2, 3],
  cores: () => 4,
  now: () => 0,
  pause: async () => {},
  totalmem: () => 8 * GB,
  freemem: () => GB,
  uptime: () => 3600,
  hostname: () => 'box',
  osName: () => 'Ubuntu 24.04',
  readFile: (file) => (file === '/proc/meminfo' ? MEMINFO : null),
  run: async (command) => (command === 'docker' ? 'a\nb\n' : null),
  volumes: async () => [{ path: '/home/u', total: 100 * GB, free: 50 * GB, id: '1' }],
  agents: () => 2,
  ...more,
});

test('Linux: memory and swap come from /proc/meminfo, load is rated against the cores', async () => {
  const health = await readHealth(deps());
  assert.equal(health.memory!.availableMb, Math.round(12000000 * 1024 / 1048576));
  assert.equal(Math.round(health.memory!.ratio * 100), 25);
  assert.equal(Math.round(health.swap!.ratio * 100), 25);
  assert.equal(health.cpu!.ratio, 0.5);
  assert.equal(health.docker, 2);
  assert.equal(health.agents, 2);
  assert.equal(health.worst!.key, 'cpu');
  assert.equal(health.worst!.level, 'ok');
});

test('macOS: vm_stat and sysctl replace /proc/meminfo, and a missing swap stays null', async () => {
  const mac = (swap: string | null) => deps({
    platform: 'darwin', totalmem: () => 16384 * 10000, readFile: () => null,
    run: async (command) => (command === 'vm_stat' ? VM_STAT : command === 'sysctl' ? swap : null),
  });
  const health = await readHealth(mac('total = 2048.00M  used = 1024.00M  free = 1024.00M  (encrypted)'));
  assert.equal(health.memory!.availableMb, Math.round(5000 * 16384 / 1048576));
  assert.equal(health.swap!.ratio, 0.5);
  assert.equal(health.docker, null);
  assert.equal((await readHealth(mac(null))).swap, null);
});

test('a measure that cannot be read is null, never an error', async () => {
  const boom = () => { throw new Error('no'); };
  const health = await readHealth(deps({ loadavg: boom, readFile: boom, volumes: boom, uptime: boom, agents: boom, run: async () => { throw new Error('x'); } }));
  assert.equal(health.cpu, null);
  assert.equal(health.disks.length, 0);
  assert.equal(health.uptime, null);
  assert.equal(health.agents, null);
  assert.equal(health.docker, null);
});

test('thresholds: a gauge warns and goes bad, a low free disk or memory warns on its own', async () => {
  const hot = await readHealth(deps({ loadavg: () => [0, 3.7, 0] }));
  assert.equal(hot.cpu!.level, 'bad');
  assert.equal(hot.worst!.key, 'cpu');
  const warm = await readHealth(deps({ loadavg: () => [0, 3, 0] }));
  assert.equal(warm.cpu!.level, 'warn');
  const small = await readHealth(deps({ volumes: async () => [{ path: '/h', total: 12 * GB, free: 5 * GB, id: '1' }] }));
  assert.equal(small.disks[0].level, 'warn');
  const tight = await readHealth(deps({ readFile: () => 'MemTotal: 4000000 kB\nMemAvailable: 1500000 kB\n' }));
  assert.equal(tight.memory!.level, 'warn');
});

const SLICE = '/sys/fs/cgroup/user.slice/user-1001.slice';
const SCOPE = '0::/user.slice/user-1001.slice/user@1001.service/app.slice/omac.scope\n';

function cgroupDeps(usages: number[], times: number[], more: Partial<Deps> = {}) {
  let usageRead = 0;
  let timeRead = 0;
  const files: Record<string, string> = {
    '/proc/meminfo': MEMINFO,
    '/proc/self/cgroup': SCOPE,
    [`${SLICE}/user@1001.service/app.slice/omac.scope/cpu.max`]: 'max 100000\n',
    [`${SLICE}/user@1001.service/app.slice/cpu.max`]: 'max 100000\n',
    [`${SLICE}/user@1001.service/cpu.max`]: 'max 100000\n',
    [`${SLICE}/cpu.max`]: '400000 100000\n',
  };
  return deps({
    cores: () => 8,
    loadavg: () => [5, 5.5, 5],
    readFile: (file) => (file === `${SLICE}/cpu.stat` ? `usage_usec ${usages[Math.min(usageRead++, usages.length - 1)]}\nuser_usec 1\n` : files[file] ?? null),
    now: () => times[Math.min(timeRead++, times.length - 1)],
    ...more,
  });
}

test('a cgroup v2 quota: the nearest limited ancestor of /proc/self/cgroup gives the quota cores', () => {
  assert.equal(parseCpuMax('max 100000'), null);
  assert.equal(parseCpuMax('400000 100000'), 4);
  assert.equal(parseCpuMax(null), null);
  assert.deepEqual(cgroupQuota(cgroupDeps([0], [0])), { dir: SLICE, cores: 4 });
  assert.equal(cgroupQuota(deps({ readFile: (file) => (file === '/proc/self/cgroup' ? SCOPE : file.endsWith('cpu.max') ? 'max 100000' : null) })), null);
});

test('under a quota the CPU gauge is omac\'s use against it, the load is rated against all the cores', async () => {
  const readings: Memory = {};
  const first = await readHealth(cgroupDeps([1000000, 1500000], [0, 250]), DEFAULTS, readings);
  assert.equal(first.cpu!.quota, 4);
  assert.equal(first.cpu!.cores, 8);
  assert.equal(first.cpu!.used, 2);
  assert.equal(first.cpu!.ratio, 0.5);
  assert.equal(first.machine!.ratio, 5.5 / 8);
  assert.equal(first.machine!.level, 'ok');
  assert.equal(first.worst!.key, 'load');
  const next = await readHealth(cgroupDeps([1500000 + 3.8 * 60000000], [250, 60250]), DEFAULTS, readings);
  assert.equal(Math.round(next.cpu!.ratio * 100), 95);
  assert.equal(next.cpu!.level, 'bad');
  assert.equal(next.worst!.key, 'cpu');
});

test('a full machine still warns under a quota, and an unreadable cpu.stat falls back to the load', async () => {
  const busy = await readHealth(cgroupDeps([0, 0], [0, 250], { loadavg: () => [8, 7.5, 8] }));
  assert.equal(busy.cpu!.ratio, 0);
  assert.equal(busy.machine!.level, 'bad');
  assert.equal(busy.worst!.key, 'load');
  const blind = await readHealth(cgroupDeps([], [0], { readFile: (file) => (file === '/proc/self/cgroup' ? SCOPE : file === `${SLICE}/cpu.max` ? '400000 100000' : null) }));
  assert.equal(blind.cpu!.quota, 4);
  assert.equal(blind.cpu!.ratio, 5.5 / 8);
});

test('without a quota (cpu.max max everywhere, or macOS) the CPU gauge is the load against all the cores', async () => {
  const free = await readHealth(deps({ cores: () => 8, loadavg: () => [4, 4, 4], readFile: (file) => (file === '/proc/self/cgroup' ? SCOPE : file.endsWith('cpu.max') ? 'max 100000' : file === '/proc/meminfo' ? MEMINFO : null) }));
  assert.equal(free.cpu!.quota, null);
  assert.equal(free.cpu!.ratio, 0.5);
  assert.equal(free.worst!.key, 'cpu');
  const mac = await readHealth(cgroupDeps([0, 1], [0, 1], { platform: 'darwin', loadavg: () => [4, 4, 4] }));
  assert.equal(mac.cpu!.quota, null);
  assert.equal(mac.cpu!.ratio, 0.5);
});

test('the CPU split is the delta between two readings, null on the first', async () => {
  let times = { user: 100, system: 50, total: 1000 };
  const memory: Memory = {};
  const withTimes = deps({ cpuTimes: () => times });
  assert.equal((await readHealth(withTimes, DEFAULTS, memory)).cpuSplit, null);
  times = { user: 130, system: 60, total: 1100 };
  const split = (await readHealth(withTimes, DEFAULTS, memory)).cpuSplit!;
  assert.equal(split.user, 0.3);
  assert.equal(split.system, 0.1);
});

test('Docker stacks are the distinct compose projects, containers count every line', async () => {
  const health = await readHealth(deps({ run: async (command) => (command === 'docker' ? 'shop\nshop\n\nblog\n' : null) }));
  assert.equal(health.docker, 4);
  assert.equal(health.stacks, 2);
  assert.equal((await readHealth(deps({ run: async () => '' }))).docker, 0);
});

test('tests and builds are counted from /proc without counting a child of a match twice', async () => {
  const files: Record<string, string> = {
    '/proc/10/cmdline': 'npm\0run\0test\0', '/proc/10/stat': '10 (npm) S 1 0',
    '/proc/11/cmdline': 'node\0--test\0core/x.test.ts\0', '/proc/11/stat': '11 (node) S 10 0',
    '/proc/12/cmdline': 'vite\0build\0', '/proc/12/stat': '12 (node) S 1 0',
    '/proc/13/cmdline': 'bash\0', '/proc/13/stat': '13 (bash) S 1 0',
  };
  const found = deps({ readFile: (file) => files[file] ?? null, listDir: () => ['10', '11', '12', '13', 'self'] });
  assert.equal((await readHealth(found)).builds, 2);
  assert.equal((await readHealth(deps({ platform: 'darwin' }))).builds, null);
});

test('with CPU times, the CPU gauge is the CPU used between two readings, not the load', async () => {
  const cases: { name: string; delta: { user: number; system: number }; ratio: number; level: string }[] = [
    { name: 'a high load on an idle CPU', delta: { user: 3, system: 2 }, ratio: 0.05, level: 'ok' },
    { name: 'a saturated CPU', delta: { user: 80, system: 18 }, ratio: 0.98, level: 'bad' },
  ];
  for (const { name, delta, ratio, level } of cases) {
    let times = { user: 0, system: 0, total: 0 };
    const memory: Memory = {};
    const mac = deps({ platform: 'darwin', cores: () => 8, loadavg: () => [70, 70, 70], cpuTimes: () => times });
    await readHealth(mac, DEFAULTS, memory);
    times = { user: delta.user, system: delta.system, total: 100 };
    const health = await readHealth(mac, DEFAULTS, memory);
    assert.equal(Math.round(health.cpu!.ratio * 100) / 100, ratio, name);
    assert.equal(health.cpu!.level, level, name);
    assert.deepEqual(health.cpu!.load, [70, 70, 70], name);
    assert.equal(health.worst!.key === 'cpu' ? health.worst!.level : 'ok', level, name);
  }
});
