// omac — the real os, /proc, statfs and docker that packages/base/core/health.ts reads, without the server's state: GET /api/health
// (packages/base/core/healthRoute.ts) adds its agents and room to them, and a worker's daemon (packages/workers/core/worker.ts) reads its own health with
// them for its inventory (#1365).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Deps } from './health.ts';

function run(command: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 5000, encoding: 'utf-8' }, (error, stdout) => resolve(error ? null : stdout));
  });
}

function readFile(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
}

let osLabel: string | null = null;
function osName(): string {
  if (osLabel) return osLabel;
  const pretty = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(readFile('/etc/os-release') ?? '')?.[1];
  osLabel = pretty ?? (os.platform() === 'darwin' ? `macOS ${os.release()}` : `${os.type()} ${os.release()}`);
  return osLabel;
}

async function volumes() {
  const home = os.homedir();
  const places = [home, process.env.OMAC_HOME ?? '', path.join(home, '.omac', 'worktrees')];
  const seen = new Set<string>();
  const found: { path: string; total: number; free: number; id: string }[] = [];
  for (const place of places) {
    if (!place) continue;
    try {
      const id = String(fs.statSync(place).dev);
      if (seen.has(id)) continue;
      seen.add(id);
      const stat = await fs.promises.statfs(place);
      found.push({ path: place.startsWith(home) ? place.replace(home, '~') : place, total: stat.blocks * stat.bsize, free: stat.bavail * stat.bsize, id });
    } catch {}
  }
  return found;
}

export const osDeps = (): Omit<Deps, 'agents'> => ({
  platform: os.platform(),
  loadavg: () => os.loadavg() as [number, number, number],
  cores: () => os.cpus().length,
  now: () => performance.now(),
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  totalmem: () => os.totalmem(),
  freemem: () => os.freemem(),
  uptime: () => os.uptime(),
  hostname: () => os.hostname(),
  osName,
  readFile,
  run,
  volumes,
  cpuTimes: () => {
    const times = os.cpus().map((cpu) => cpu.times);
    const sum = (key: 'user' | 'nice' | 'sys' | 'idle' | 'irq') => times.reduce((total, one) => total + one[key], 0);
    const user = sum('user') + sum('nice');
    const system = sum('sys') + sum('irq');
    return { user, system, total: user + system + sum('idle') };
  },
  listDir: (dir) => fs.readdirSync(dir),
});
