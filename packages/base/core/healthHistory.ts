// omac — the history of the machine's consumption (#1033): one sample a minute of what packages/base/core/health.ts reads and of what was
// running (agents, Docker stacks, tests and builds), kept 90 days in omac.db. The samples of more than 7 days are summed up
// by hour and by number of agents (average, p95, max) and deleted, so the tables stay bounded. The summaries (p95 and max of
// the CPU, the RAM and the swap over 7, 30 and 90 days, overall and by number of agents) and the server size they suggest
// are pure functions of the base; `omac health --history` prints them and GET /api/health/history serves them.

import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from './db.ts';
import type { Health } from './health.ts';
import { runAsCommand } from './main.ts';

export const RAW_DAYS = 7;
export const KEEP_DAYS = 90;
export const WINDOWS = [7, 30, 90] as const;
export const MARGIN = 1.25;
export const VCPU_SIZES = [2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128];
export const RAM_GB_SIZES = [4, 8, 16, 32, 64, 128, 256, 512];
const DAY = 86400;
const HOUR = 3600;
const GB = 1073741824;

export type Sample = {
  at: number;
  cpuUser: number | null; cpuSystem: number | null; load1: number | null; load5: number | null; cores: number | null;
  ramUsed: number | null; ramTotal: number | null; swapUsed: number | null; swapTotal: number | null;
  diskUsed: number | null; diskTotal: number | null;
  agents: number | null; stacks: number | null; builds: number | null;
};
export type Stat = { p95: number | null; max: number | null };
export type Measures = { cpu: Stat; load5: Stat; ram: Stat; swap: Stat };
export type Summary = {
  days: number;
  minutes: number;
  cores: number | null;
  ramTotal: number | null;
  overall: Measures;
  byAgents: (Measures & { agents: number | null; minutes: number })[];
};
export type Target = { agents: number; cpuCores: number; ramGb: number; vcpu: number; ramSizeGb: number };
export type Suggestion = { margin: number; targets: Target[] } | null;

export function sampleOf(health: Health, at: number): Sample {
  const disk = health.disks[0];
  const cpu = health.cpuSplit;
  return {
    at: Math.floor(at),
    cpuUser: cpu?.user ?? null, cpuSystem: cpu?.system ?? null,
    load1: health.cpu?.load[0] ?? null, load5: health.cpu?.load[1] ?? null, cores: health.cpu?.cores ?? null,
    ramUsed: health.memory?.used ?? null, ramTotal: health.memory?.total ?? null,
    swapUsed: health.swap?.used ?? null, swapTotal: health.swap?.total ?? null,
    diskUsed: disk?.used ?? null, diskTotal: disk?.total ?? null,
    agents: health.agents, stacks: health.stacks, builds: health.builds,
  };
}

export function recordSample(db: DatabaseSync, sample: Sample) {
  db.prepare(`INSERT OR REPLACE INTO health_samples (at, cpu_user, cpu_system, load1, load5, cores, ram_used, ram_total, swap_used, swap_total, disk_used, disk_total, agents, stacks, builds)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    sample.at, sample.cpuUser, sample.cpuSystem, sample.load1, sample.load5, sample.cores, sample.ramUsed, sample.ramTotal,
    sample.swapUsed, sample.swapTotal, sample.diskUsed, sample.diskTotal, sample.agents, sample.stacks, sample.builds,
  );
}

const present = (values: (number | null)[]) => values.filter((value): value is number => value !== null);
const average = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

export function percentile(values: number[], fraction: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))];
}

export function weightedPercentile(points: { value: number; weight: number }[], fraction: number): number | null {
  if (!points.length) return null;
  const sorted = [...points].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((sum, point) => sum + point.weight, 0);
  let seen = 0;
  for (const point of sorted) {
    seen += point.weight;
    if (seen >= total * fraction) return point.value;
  }
  return sorted[sorted.length - 1].value;
}

const cpuOf = (user: number | null, system: number | null) => (user === null || system === null ? null : user + system);

export function rollup(db: DatabaseSync, now: number) {
  const cutoff = Math.floor((now - RAW_DAYS * DAY) / HOUR) * HOUR;
  const rows = db.prepare('SELECT * FROM health_samples WHERE at < ? ORDER BY at').all(cutoff) as Record<string, number | null>[];
  if (!rows.length) return 0;
  const groups = new Map<string, Record<string, number | null>[]>();
  for (const row of rows) {
    const key = `${Math.floor((row.at as number) / HOUR) * HOUR}:${row.agents ?? -1}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const insert = db.prepare(`INSERT OR REPLACE INTO health_hours (hour, agents, minutes, cpu_avg, cpu_p95, cpu_max, load5_avg, load5_p95, load5_max, ram_avg, ram_p95, ram_max, swap_avg, swap_p95, swap_max, cores)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  transaction(db, () => {
    for (const [key, group] of groups) {
      const [hour, agents] = key.split(':').map(Number);
      const stats = (values: (number | null)[]) => {
        const found = present(values);
        return [average(found), percentile(found, 0.95), found.length ? Math.max(...found) : null];
      };
      const cpu = stats(group.map((row) => cpuOf(row.cpu_user, row.cpu_system)));
      const load5 = stats(group.map((row) => row.load5));
      const ram = stats(group.map((row) => row.ram_used));
      const swap = stats(group.map((row) => row.swap_used));
      const cores = present(group.map((row) => row.cores)).pop() ?? null;
      insert.run(hour, agents, group.length, ...cpu, ...load5, ...ram, ...swap, cores);
    }
    db.prepare('DELETE FROM health_samples WHERE at < ?').run(cutoff);
  });
  return rows.length;
}

export function purge(db: DatabaseSync, now: number) {
  const cutoff = now - KEEP_DAYS * DAY;
  db.prepare('DELETE FROM health_samples WHERE at < ?').run(cutoff);
  db.prepare('DELETE FROM health_hours WHERE hour < ?').run(cutoff);
}

type Point = { agents: number | null; weight: number; cpu: number | null; cpuMax: number | null; load5: number | null; load5Max: number | null; ram: number | null; ramMax: number | null; swap: number | null; swapMax: number | null };

function statOf(points: Point[], value: (point: Point) => number | null, max: (point: Point) => number | null): Stat {
  const weighted = points.flatMap((point) => (value(point) === null ? [] : [{ value: value(point) as number, weight: point.weight }]));
  const maxima = present(points.map(max));
  return { p95: weightedPercentile(weighted, 0.95), max: maxima.length ? Math.max(...maxima) : null };
}

const measuresOf = (points: Point[]): Measures => ({
  cpu: statOf(points, (point) => point.cpu, (point) => point.cpuMax),
  load5: statOf(points, (point) => point.load5, (point) => point.load5Max),
  ram: statOf(points, (point) => point.ram, (point) => point.ramMax),
  swap: statOf(points, (point) => point.swap, (point) => point.swapMax),
});

export function summarize(db: DatabaseSync, now: number, days: number): Summary {
  const since = now - days * DAY;
  const raw = db.prepare('SELECT * FROM health_samples WHERE at >= ? ORDER BY at').all(since) as Record<string, number | null>[];
  const hours = db.prepare('SELECT * FROM health_hours WHERE hour + 3600 > ? ORDER BY hour').all(since) as Record<string, number | null>[];
  const points: Point[] = [
    ...raw.map((row): Point => {
      const cpu = cpuOf(row.cpu_user, row.cpu_system);
      return { agents: row.agents, weight: 1, cpu, cpuMax: cpu, load5: row.load5, load5Max: row.load5, ram: row.ram_used, ramMax: row.ram_used, swap: row.swap_used, swapMax: row.swap_used };
    }),
    ...hours.map((row): Point => ({
      agents: row.agents === -1 ? null : row.agents, weight: row.minutes as number,
      cpu: row.cpu_p95, cpuMax: row.cpu_max, load5: row.load5_p95, load5Max: row.load5_max, ram: row.ram_p95, ramMax: row.ram_max, swap: row.swap_p95, swapMax: row.swap_max,
    })),
  ];
  const counts = [...new Set(points.map((point) => point.agents))].sort((a, b) => (a ?? -1) - (b ?? -1));
  const latest = db.prepare('SELECT cores, ram_total FROM health_samples WHERE cores IS NOT NULL ORDER BY at DESC LIMIT 1').get() as { cores: number; ram_total: number | null } | undefined;
  return {
    days,
    minutes: points.reduce((sum, point) => sum + point.weight, 0),
    cores: latest?.cores ?? (present(hours.map((row) => row.cores)).pop() ?? null),
    ramTotal: latest?.ram_total ?? null,
    overall: measuresOf(points),
    byAgents: counts.map((agents) => {
      const own = points.filter((point) => point.agents === agents);
      return { agents, minutes: own.reduce((sum, point) => sum + point.weight, 0), ...measuresOf(own) };
    }),
  };
}

const roundUp = (value: number, sizes: number[]) => sizes.find((size) => size >= value) ?? sizes[sizes.length - 1];

function line(points: { n: number; weight: number; y: number }[]) {
  const weight = points.reduce((sum, point) => sum + point.weight, 0);
  const meanN = points.reduce((sum, point) => sum + point.n * point.weight, 0) / weight;
  const meanY = points.reduce((sum, point) => sum + point.y * point.weight, 0) / weight;
  const spread = points.reduce((sum, point) => sum + point.weight * (point.n - meanN) ** 2, 0);
  const covariance = points.reduce((sum, point) => sum + point.weight * (point.n - meanN) * (point.y - meanY), 0);
  const slope = spread > 0 ? Math.max(0, covariance / spread) : 0;
  return (n: number) => Math.max(0, meanY + slope * (n - meanN));
}

// The rule: per number of agents, the CPU need is the p95 of the 5 min load (in cores) and the RAM need the p95 of the RAM used
// without cache plus the p95 of the swap used; a line through those points (weighted by minutes, never decreasing) is read at
// the wanted number of agents, times MARGIN, rounded up to the next usual vCPU and RAM size. Under two distinct numbers of
// agents there is nothing to extrapolate from: no suggestion.
export function suggest(summary: Summary, maxAgents: number): Suggestion {
  const observed = summary.byAgents.filter((entry): entry is typeof entry & { agents: number } => entry.agents !== null && entry.load5.p95 !== null && entry.ram.p95 !== null);
  if (new Set(observed.map((entry) => entry.agents)).size < 2) return null;
  const cpu = line(observed.map((entry) => ({ n: entry.agents, weight: entry.minutes, y: entry.load5.p95 as number })));
  const ram = line(observed.map((entry) => ({ n: entry.agents, weight: entry.minutes, y: (entry.ram.p95 as number) + (entry.swap.p95 ?? 0) })));
  const base = maxAgents > 0 ? maxAgents : Math.max(...observed.map((entry) => entry.agents), 1);
  const higher = Math.max(base + 2, Math.ceil(base * 1.5));
  const target = (agents: number): Target => {
    const cpuCores = cpu(agents);
    const ramGb = ram(agents) / GB;
    return { agents, cpuCores: Number(cpuCores.toFixed(2)), ramGb: Number(ramGb.toFixed(2)), vcpu: roundUp(cpuCores * MARGIN, VCPU_SIZES), ramSizeGb: roundUp(ramGb * MARGIN, RAM_GB_SIZES) };
  };
  return { margin: MARGIN, targets: [target(base), target(higher)] };
}

export type History = { windows: Summary[]; suggestion: Suggestion };

export function historyOf(db: DatabaseSync, now: number, maxAgents: number): History {
  const windows = WINDOWS.map((days) => summarize(db, now, days));
  return { windows, suggestion: suggest(windows[windows.length - 1], maxAgents) };
}

const percentText = (value: number | null) => (value === null ? '-' : `${Math.round(value * 100)}%`);
const gbText = (value: number | null) => (value === null ? '-' : `${(value / GB).toFixed(1)} GB`);
const coresText = (value: number | null) => (value === null ? '-' : value.toFixed(1));

export function historyText(history: History): string {
  const lines: string[] = [];
  for (const window of history.windows) {
    lines.push(`${window.days} days (${window.minutes} min sampled)`, '  measure   p95        max');
    lines.push(`  cpu       ${percentText(window.overall.cpu.p95).padEnd(10)} ${percentText(window.overall.cpu.max)}`);
    lines.push(`  load 5m   ${coresText(window.overall.load5.p95).padEnd(10)} ${coresText(window.overall.load5.max)}`);
    lines.push(`  ram       ${gbText(window.overall.ram.p95).padEnd(10)} ${gbText(window.overall.ram.max)}`);
    lines.push(`  swap      ${gbText(window.overall.swap.p95).padEnd(10)} ${gbText(window.overall.swap.max)}`);
    if (window.days === WINDOWS[WINDOWS.length - 1]) {
      lines.push('  by number of agents (agents, minutes, cpu p95/max, ram p95/max, swap p95/max)');
      for (const entry of window.byAgents) {
        lines.push(`  ${String(entry.agents ?? '?').padEnd(3)} ${String(entry.minutes).padEnd(6)} cpu ${percentText(entry.cpu.p95)}/${percentText(entry.cpu.max)}  ram ${gbText(entry.ram.p95)}/${gbText(entry.ram.max)}  swap ${gbText(entry.swap.p95)}/${gbText(entry.swap.max)}`);
      }
    }
    lines.push('');
  }
  if (!history.suggestion) {
    lines.push('Server size: not enough data yet (needs samples with at least two different numbers of agents).');
  } else {
    lines.push('Server size:');
    for (const target of history.suggestion.targets) lines.push(`  ${target.agents} agents in parallel: ${target.vcpu} vCPU, ${target.ramSizeGb} GB RAM (need ${target.cpuCores} cores, ${target.ramGb} GB)`);
    lines.push(`Rule: per number of agents, CPU = p95 of the 5 min load, RAM = p95 of the RAM used without cache + p95 of the swap used; a line through those points is read at the wanted number of agents, times ${history.suggestion.margin}, rounded up to the next usual size.`);
  }
  return lines.join('\n');
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, ...rest] = process.argv.slice(2);
  if (stateDir && action === 'summary') {
    const json = rest.includes('--json');
    const maxAgents = Number(rest.find((arg) => /^\d+$/.test(arg)) ?? 0);
    const db = openDatabase(`${stateDir}/omac.db`);
    try {
      const history = historyOf(db, Date.now() / 1000, maxAgents);
      process.stdout.write(json ? `${JSON.stringify(history)}\n` : `${historyText(history)}\n`);
    } finally {
      db.close();
    }
  } else {
    process.stderr.write('Usage: healthHistory.ts STATE_DIR summary [--json] [MAX_AGENTS]\n');
    process.exitCode = 2;
  }
}
