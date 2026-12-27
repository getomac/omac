// omac — the health of the machine omac runs on (CPU, memory, disk, uptime,
// agents, Docker), read with what Node gives everywhere and /proc/meminfo,
// vm_stat and sysctl where it gives less. Every reading is injected so the
// tests replay Linux and macOS; a measure that cannot be read is null, never
// an error. The thresholds are OMAC_HEALTH_* of config.sh. Under a cgroup v2 CPU
// quota (a systemd user slice), the CPU gauge is omac's own use against that
// quota, from cpu.stat sampled between two readings; the machine's load average
// is rated against all its cores.

export type Level = 'ok' | 'warn' | 'bad';
export type Gauge = { used: number; total: number; ratio: number; level: Level };
export type Volume = Gauge & { path: string };
export type Thresholds = { warn: number; bad: number; diskGb: number; memoryMb: number };
export type Cpu = Gauge & { load: [number, number, number]; cores: number; quota: number | null };
export type CpuSample = { dir: string; usage: number; at: number };
export type CpuTimes = { user: number; system: number; total: number };
export type Memory = { cpu?: CpuSample; times?: CpuTimes };
// The room of a machine as omac worker load reads it (packages/code/lib/worker.sh, #1202): the rule a stack waits on, the same for this
// server and for a worker. ageSeconds: how old the reading is when a worker's poll carries it.
export type MachineLoad = { sessions?: number; agents?: number; memoryMb?: number | null; totalMb?: number | null; full?: boolean; why?: string; ageSeconds?: number };
export type Health = {
  cpu: Cpu | null;
  machine: Gauge | null;
  memory: (Gauge & { availableMb: number }) | null;
  swap: Gauge | null;
  disks: Volume[];
  uptime: number | null;
  host: string;
  os: string;
  agents: number | null;
  load: MachineLoad | null;
  docker: number | null;
  stacks: number | null;
  builds: number | null;
  cpuSplit: { user: number; system: number } | null;
  worst: { key: string; ratio: number; level: Level } | null;
};
export type Deps = {
  platform: string;
  loadavg: () => [number, number, number];
  cores: () => number;
  now: () => number;
  pause: (ms: number) => Promise<void>;
  totalmem: () => number;
  freemem: () => number;
  uptime: () => number;
  hostname: () => string;
  osName: () => string;
  readFile: (file: string) => string | null;
  run: (command: string, args: string[]) => Promise<string | null>;
  volumes: () => Promise<{ path: string; total: number; free: number; id: string }[]>;
  agents: () => number | null;
  cpuTimes?: () => CpuTimes;
  listDir?: (dir: string) => string[];
  machineLoad?: () => Promise<MachineLoad | null>;
};

export const DEFAULTS: Thresholds = { warn: 70, bad: 90, diskGb: 10, memoryMb: 2048 };
const MB = 1048576;
const CGROUP_ROOT = '/sys/fs/cgroup';
const SAMPLE_MS = 250;
const SAMPLE_MAX_AGE_MS = 300000;
const GB = 1073741824;

export const levelOf = (ratio: number, limits: Thresholds): Level => (ratio * 100 >= limits.bad ? 'bad' : ratio * 100 >= limits.warn ? 'warn' : 'ok');
const worse = (a: Level, b: Level): Level => (a === 'bad' || b === 'bad' ? 'bad' : a === 'warn' || b === 'warn' ? 'warn' : 'ok');

function gauge(used: number, total: number, limits: Thresholds, floorLevel: Level = 'ok'): Gauge | null {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return null;
  const ratio = Math.max(0, used / total);
  return { used, total, ratio, level: worse(levelOf(ratio, limits), floorLevel) };
}

export function parseMeminfo(text: string | null) {
  if (!text) return null;
  const kb = (key: string) => {
    const found = new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(text);
    return found ? Number(found[1]) * 1024 : null;
  };
  const total = kb('MemTotal');
  const available = kb('MemAvailable');
  if (total === null || available === null) return null;
  return { total, available, swapTotal: kb('SwapTotal') ?? 0, swapFree: kb('SwapFree') ?? 0 };
}

export function parseVmStat(text: string | null) {
  if (!text) return null;
  const size = Number(/page size of (\d+) bytes/.exec(text)?.[1]);
  const pages = (label: string) => Number(new RegExp(`^Pages ${label}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0);
  if (!size) return null;
  return (pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) * size;
}

export function parseSwapUsage(text: string | null) {
  const found = /total = ([\d.]+)M\s+used = ([\d.]+)M/.exec(text ?? '');
  return found ? { total: Number(found[1]) * MB, used: Number(found[2]) * MB } : null;
}

export function cgroupPathOf(text: string | null): string | null {
  const found = /^0::(\/\S*)$/m.exec(text ?? '');
  return found ? found[1] : null;
}

export function parseCpuMax(text: string | null): number | null {
  const [quota, period] = (text ?? '').trim().split(/\s+/);
  const cores = Number(quota) / Number(period);
  return quota && quota !== 'max' && Number.isFinite(cores) && cores > 0 ? cores : null;
}

export function parseCpuUsage(text: string | null): number | null {
  const found = /^usage_usec\s+(\d+)/m.exec(text ?? '');
  return found ? Number(found[1]) : null;
}

export function cgroupQuota(deps: Deps): { dir: string; cores: number } | null {
  let relative = cgroupPathOf(deps.readFile('/proc/self/cgroup'));
  while (relative && relative !== '/') {
    const dir = `${CGROUP_ROOT}${relative}`;
    const cores = parseCpuMax(deps.readFile(`${dir}/cpu.max`));
    if (cores) return { dir, cores };
    relative = relative.slice(0, relative.lastIndexOf('/')) || '/';
  }
  return null;
}

async function quotaUse(deps: Deps, memory: Memory): Promise<{ quota: number; used: number | null } | null> {
  const quota = cgroupQuota(deps);
  if (!quota) return null;
  const sample = (): CpuSample | null => {
    const usage = parseCpuUsage(deps.readFile(`${quota.dir}/cpu.stat`));
    return usage === null ? null : { dir: quota.dir, usage, at: deps.now() };
  };
  const kept = memory.cpu;
  let before = kept && kept.dir === quota.dir && deps.now() - kept.at < SAMPLE_MAX_AGE_MS ? kept : null;
  if (!before) {
    before = sample();
    if (!before) return { quota: quota.cores, used: null };
    await deps.pause(SAMPLE_MS);
  }
  const after = sample();
  if (!after) return { quota: quota.cores, used: null };
  memory.cpu = after;
  const elapsed = after.at - before.at;
  return { quota: quota.cores, used: elapsed > 0 && after.usage >= before.usage ? (after.usage - before.usage) / (elapsed * 1000) : null };
}

async function memoryOf(deps: Deps, limits: Thresholds) {
  const linux = parseMeminfo(deps.readFile('/proc/meminfo'));
  let total = deps.totalmem();
  let available = deps.freemem();
  let swap: { total: number; used: number } | null = null;
  if (linux) {
    total = linux.total;
    available = linux.available;
    swap = { total: linux.swapTotal, used: linux.swapTotal - linux.swapFree };
  } else if (deps.platform === 'darwin') {
    available = parseVmStat(await deps.run('vm_stat', [])) ?? available;
    swap = parseSwapUsage(await deps.run('sysctl', ['-n', 'vm.swapusage']));
  }
  const floor: Level = available < limits.memoryMb * MB ? 'warn' : 'ok';
  const memory = gauge(total - available, total, limits, floor);
  return { memory: memory ? { ...memory, availableMb: Math.round(available / MB) } : null, swap: swap ? gauge(swap.used, swap.total, limits) : null };
}

async function dockerOf(deps: Deps) {
  const out = await deps.run('docker', ['ps', '--format', '{{.Label "com.docker.compose.project"}}']);
  if (out === null) return { containers: null, stacks: null };
  const lines = out.replace(/\n$/, '').split('\n');
  const named = lines.map((line) => line.trim()).filter(Boolean);
  return { containers: out.trim() === '' && !out.includes('\n') ? 0 : lines.length, stacks: new Set(named).size };
}

const BUILD_COMMAND = /(tests\/run\.sh|node\b.*--test|npm (run )?(test|build|check)|vite build|\btsc\b|pytest|swift build|docker (buildx? )?build|phpunit|composer (install|test))/;

export function countBuilds(deps: Deps): number | null {
  if (!deps.listDir || deps.platform !== 'linux') return null;
  const commandOf = (pid: string) => (deps.readFile(`/proc/${pid}/cmdline`) ?? '').replace(/\0/g, ' ').trim();
  const parentOf = (pid: string) => /^\d+ \(.*\) \S (\d+)/.exec(deps.readFile(`/proc/${pid}/stat`) ?? '')?.[1];
  const matching = new Set(deps.listDir('/proc').filter((name) => /^\d+$/.test(name) && BUILD_COMMAND.test(commandOf(name))));
  let count = 0;
  for (const pid of matching) {
    const parent = parentOf(pid);
    if (!parent || !matching.has(parent)) count++;
  }
  return count;
}

function cpuSplitOf(deps: Deps, memory: Memory): { user: number; system: number } | null {
  if (!deps.cpuTimes) return null;
  const after = deps.cpuTimes();
  const before = memory.times;
  memory.times = after;
  const total = before ? after.total - before.total : 0;
  if (!before || total <= 0) return null;
  return { user: Math.max(0, (after.user - before.user) / total), system: Math.max(0, (after.system - before.system) / total) };
}

async function safely<T>(read: () => T | Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch {
    return fallback;
  }
}

// The CPU gauge: omac's use against its cgroup quota where there is one, else the CPU time used between two readings,
// else (first reading, no times) the 5-minute load against the cores. The load swells for minutes after a burst of
// starts (macOS) without measuring the CPU used: it stays shown, it rates the machine only under a quota.
export async function readHealth(deps: Deps, limits: Thresholds = DEFAULTS, readings: Memory = {}): Promise<Health> {
  const cores = await safely(() => deps.cores(), 0);
  const load = await safely(() => deps.loadavg(), null);
  const machine = load && cores > 0 ? gauge(load[1], cores, limits) : null;
  const quota = deps.platform === 'linux' ? await safely(() => quotaUse(deps, readings), null) : null;
  const quotaGauge = quota && quota.used !== null ? gauge(quota.used, quota.quota, limits) : null;
  const cpuSplit = await safely(() => cpuSplitOf(deps, readings), null);
  const used = cpuSplit && cores > 0 ? gauge((cpuSplit.user + cpuSplit.system) * cores, cores, limits) : null;
  const cpuGauge = quotaGauge ?? used ?? machine;
  const { memory, swap } = await safely(() => memoryOf(deps, limits), { memory: null, swap: null });
  const volumes = await safely(() => deps.volumes(), []);
  const disks: Volume[] = volumes.flatMap((volume) => {
    const found = gauge(volume.total - volume.free, volume.total, limits, volume.free < limits.diskGb * GB ? 'warn' : 'ok');
    return found ? [{ ...found, path: volume.path }] : [];
  });
  const measures: [string, { ratio: number; level: Level } | null][] = [
    ['cpu', cpuGauge], ['load', quotaGauge ? machine : null], ['memory', memory], ['swap', swap], ...disks.map((disk): [string, Volume] => [`disk:${disk.path}`, disk]),
  ];
  let worst: Health['worst'] = null;
  for (const [key, found] of measures) {
    if (!found) continue;
    const rank = (level: Level) => (level === 'bad' ? 2 : level === 'warn' ? 1 : 0);
    if (!worst || rank(found.level) > rank(worst.level) || (rank(found.level) === rank(worst.level) && found.ratio > worst.ratio)) worst = { key, ratio: found.ratio, level: found.level };
  }
  const docker = await safely(() => dockerOf(deps), { containers: null, stacks: null });
  return {
    cpu: cpuGauge && load ? { ...cpuGauge, load, cores, quota: quota?.quota ?? null } : null,
    machine,
    memory,
    swap,
    disks,
    uptime: await safely(() => deps.uptime(), null),
    host: await safely(() => deps.hostname(), ''),
    os: await safely(() => deps.osName(), ''),
    agents: await safely(() => deps.agents(), null),
    load: deps.machineLoad ? await safely(() => deps.machineLoad!(), null) : null,
    docker: docker.containers,
    stacks: docker.stacks,
    builds: await safely(() => countBuilds(deps), null),
    cpuSplit,
    worst,
  };
}
