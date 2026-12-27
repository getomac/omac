// omac — what each scheduler worker costs (#1034): the CPU seconds and the processes of a run, read where they are
// measured (bash `times` written by `omac tick` on exit, the kernel's process counter), and the rows of
// scheduler_tasks shown as a table by the health and `omac doctor`.

import path from 'node:path';
import { openDatabase } from './db.ts';
import { runAsCommand } from './main.ts';

export type TaskRow = {
  name: string;
  every_seconds: number;
  runs: number;
  skips: number;
  cpu_user: number;
  cpu_system: number;
  procs: number | null;
  last_started: number | null;
  last_ended: number | null;
  since: number | null;
};

export type TaskStats = {
  name: string;
  perMinute: number;
  skipped: number;
  seconds: number | null;
  cpuUser: number | null;
  cpuSystem: number | null;
  processes: number | null;
  processesPerMinute: number | null;
};

// What observe's pass waits for (packages/base/core/scheduler.ts), in seconds: at most `busy` or `idle` since its last one, as an
// agent works or none does; `cooldown` between two; `timeout` for each of its two ticks.
export const OBSERVE = { busy: 12, idle: 300, cooldown: 15, timeout: 120 };

// How old the state may get while the scheduler works: past it, it is stuck (omac doctor).
export const stateMaxAge = () => OBSERVE.idle + OBSERVE.cooldown + 2 * OBSERVE.timeout;

// Bash's `times`: two lines, `0m0.010s 0m0.020s` (the shell's user and system time) then the same for its children.
export function parseTimes(text: string | null): { user: number; system: number } | null {
  if (!text) return null;
  const seconds = (field: string) => {
    const match = /^(\d+)m(\d+(?:[.,]\d+)?)s$/.exec(field);
    return match ? Number(match[1]) * 60 + Number(match[2].replace(',', '.')) : NaN;
  };
  const fields = text.trim().split(/\s+/).map(seconds);
  if (fields.length !== 4 || fields.some(Number.isNaN)) return null;
  return { user: fields[0] + fields[2], system: fields[1] + fields[3] };
}

// The `processes` line of /proc/stat: every process the kernel created since boot.
export function parseProcessCount(text: string | null): number | null {
  const match = text ? /^processes (\d+)$/m.exec(text) : null;
  return match ? Number(match[1]) : null;
}

// The pswpin and pswpout lines of /proc/vmstat: the pages swapped in and out since boot.
export function parseSwapPages(text: string | null): number | null {
  const field = (name: string) => (text ? new RegExp(`^${name} (\\d+)$`, 'm').exec(text) : null);
  const swappedIn = field('pswpin');
  const swappedOut = field('pswpout');
  return swappedIn && swappedOut ? Number(swappedIn[1]) + Number(swappedOut[1]) : null;
}

// How short of memory a Linux machine is (#1511), on the scale of macOS's kern.memorystatus_vm_pressure_level (1 normal,
// 2 warn, 4 critical) so that a worker killed on a saturated machine reads the same on both: /proc/pressure/memory (the
// share of time some, or all, tasks waited for memory over 10 and 60 s; stack.sh holds a stack from 10 % some) and the
// pages swapped per second during the run. The detail says what was measured.
export function linuxMemoryPressure(psi: string | null, swapPagesPerSecond: number | null): { level: string; detail: string } {
  const averages = (kind: string) => {
    const line = psi ? new RegExp(`^${kind} avg10=([\\d.]+) avg60=([\\d.]+)`, 'm').exec(psi) : null;
    return line ? { avg10: line[1], avg60: line[2] } : null;
  };
  const some = averages('some');
  const full = averages('full');
  const swap = swapPagesPerSecond === null ? null : Math.round(swapPagesPerSecond);
  const detail = [some ? `some ${some.avg10}/${some.avg60}` : '', full ? `full ${full.avg10}/${full.avg60}` : '', swap === null ? '' : `swap ${swap}/s`].filter(Boolean).join(' ');
  if (!detail) return { level: '-', detail: '-' };
  const critical = Number(full?.avg10 ?? 0) >= 10 || Number(some?.avg10 ?? 0) >= 40 || Number(some?.avg60 ?? 0) >= 20 || (swap ?? 0) >= 500;
  const warn = Number(some?.avg10 ?? 0) >= 10 || (swap ?? 0) >= 100;
  return { level: critical ? '4' : warn ? '2' : '1', detail };
}

export function taskStats(rows: TaskRow[], at: number): TaskStats[] {
  return rows.map((row) => {
    const minutes = row.since !== null && at > row.since ? (at - row.since) / 60 : null;
    const perRun = (total: number | null) => (row.runs > 0 && total !== null ? total / row.runs : null);
    const procs = row.procs;
    return {
      name: row.name,
      perMinute: minutes ? row.runs / minutes : 0,
      skipped: row.skips,
      seconds: row.runs > 0 && row.last_started !== null && row.last_ended !== null ? row.last_ended - row.last_started : null,
      cpuUser: perRun(row.runs > 0 ? row.cpu_user : null),
      cpuSystem: perRun(row.runs > 0 ? row.cpu_system : null),
      processes: perRun(procs),
      processesPerMinute: minutes && procs !== null ? procs / minutes : null,
    };
  });
}

// The table of omac doctor: one line per worker, the total of processes per minute at the end.
export function statsTable(stats: TaskStats[]): string {
  const number = (value: number | null, digits = 1) => (value === null ? '-' : value.toFixed(digits));
  const lines = ['task\truns/min\tskipped\tseconds\tcpu user\tcpu sys\tprocesses/run\tprocesses/min'];
  for (const row of stats) {
    lines.push([row.name, number(row.perMinute), row.skipped, number(row.seconds), number(row.cpuUser, 2), number(row.cpuSystem, 2), number(row.processes, 0), number(row.processesPerMinute, 0)].join('\t'));
  }
  const counted = stats.filter((row) => row.processesPerMinute !== null);
  if (counted.length) lines.push(`total\t\t\t\t\t\t\t${counted.reduce((sum, row) => sum + (row.processesPerMinute ?? 0), 0).toFixed(0)}`);
  return lines.join('\n');
}

if (runAsCommand(import.meta) && process.argv[2] === '--state-max-age') {
  console.log(stateMaxAge());
} else if (runAsCommand(import.meta)) {
  const folder = process.argv[2] ?? '';
  const database = openDatabase(path.join(folder, 'omac.db'), { migrating: false });
  const rows = database.prepare('SELECT name, every_seconds, runs, skips, cpu_user, cpu_system, procs, last_started, last_ended, since FROM scheduler_tasks ORDER BY name').all() as TaskRow[];
  console.log(statsTable(taskStats(rows, Date.now() / 1000)));
}
