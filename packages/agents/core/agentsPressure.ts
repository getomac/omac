// omac — a lasting memory saturation of the agents, told to the user (#1870): the agents' slice's memory.pressure (the
// share of time every one of its processes waited for memory) and what each agent's scope weighs, read through the
// kernel's files alone (no shell: the machine is short of memory). The judge is pure: past THRESHOLD % for LASTING
// seconds, the heaviest session is named once; the episode ends when the pressure falls back under half of it.
// Read here by the cockpit's server each minute, on a worker by `omac worker load` (`node agentsPressure.ts read STATE`).

import fs from 'node:fs';
import path from 'node:path';
import { runAsCommand } from '@omac/base/main.ts';
import { KERNEL, scopeOf, type Kernel } from './agentScope.ts';
import { bridgePid } from './streamBridge.ts';

export type SessionWeight = { session: string; path: string; mb: number };
export type PressureReading = { full: number | null; sessions: SessionWeight[] };
export type Episode = { since: number | null; told: boolean };
export type Saturation = { session: string; path: string; mb: number; full: number; minutes: number };

export const THRESHOLD = 20;
export const LASTING = 180;

// memory.pressure's `full avg60=…`, in %; null unreadable.
export function fullAvg60(text: string | null | undefined): number | null {
  const match = /^full .*\bavg60=([\d.]+)/m.exec(String(text ?? ''));
  return match ? Number(match[1]) : null;
}

// EPISODE and a READING at AT (seconds): the episode after it, and the saturation to tell, once per episode.
export function judge(episode: Episode, reading: PressureReading | null, at: number, threshold = THRESHOLD, lasting = LASTING): { episode: Episode; tell: Saturation | null } {
  const full = reading?.full ?? null;
  if (full === null || full < threshold / 2) return { episode: { since: null, told: false }, tell: null };
  if (full < threshold) return { episode, tell: null };
  const since = episode.since ?? at;
  const heaviest = [...(reading?.sessions ?? [])].sort((a, b) => b.mb - a.mb)[0];
  if (episode.told || at - since < lasting || !heaviest) return { episode: { since, told: episode.told }, tell: null };
  return { episode: { since, told: true }, tell: { ...heaviest, full, minutes: Math.round((at - since) / 60) } };
}

// The message of the inbox for SATURATION.
export function saturationMessage(saturation: Saturation, machine: string): { title: string; body: string } {
  const gb = (saturation.mb / 1024).toFixed(1);
  const where = machine ? ` on ${machine}` : '';
  return {
    title: `Memory saturated${where}: ${saturation.session} weighs ${gb} GB`,
    body: `For ${saturation.minutes} min the agents${where} waited for memory ${Math.round(saturation.full)} % of the time. The heaviest session is ${saturation.session} (${gb} GB, with the commands it runs). Open its task and press Stop to stop it and its commands, or Quit to end it.`,
  };
}

export type MachineReading = { machine: string; reading: PressureReading | null };
export type Told = { machine: string; session: string; path: string; title: string; body: string };

// The readings of AT judged against EPISODES (by machine, kept between passes): what to tell. A worker's session's task
// is its lease's (PATH_OF), the path the cockpit knows it by.
export function saturationPass(episodes: Map<string, Episode>, readings: MachineReading[], at: number, pathOf: (machine: string, session: string, path: string) => string): Told[] {
  const told: Told[] = [];
  for (const { machine, reading } of readings) {
    const judged = judge(episodes.get(machine) ?? { since: null, told: false }, reading, at);
    episodes.set(machine, judged.episode);
    if (!judged.tell) continue;
    told.push({ machine, session: judged.tell.session, path: pathOf(machine, judged.tell.session, judged.tell.path), ...saturationMessage(judged.tell, machine) });
  }
  return told;
}

const read = (file: string): string | null => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// The slice and its sessions now, from the bridges' pids in STATE (stream/SESSION/pid): each one's scope, its weight and
// its checkout (the bridge's folder). Null when no agent runs in the slice here.
export function readPressure(state: string, kernel: Kernel = KERNEL): PressureReading | null {
  let names: string[] = [];
  try {
    names = fs.readdirSync(path.join(state, 'stream'));
  } catch {
    return null;
  }
  let slice = '';
  const sessions: SessionWeight[] = [];
  for (const session of names) {
    const pid = bridgePid(state, session);
    const scope = pid === null ? null : scopeOf(pid, kernel);
    const bytes = scope ? Number(read(path.join(scope, 'memory.current'))) : NaN;
    if (!scope || !Number.isFinite(bytes)) continue;
    slice = path.dirname(scope);
    let checkout = '';
    try {
      checkout = fs.readlinkSync(path.join(kernel.proc, String(pid), 'cwd'));
    } catch {}
    sessions.push({ session, path: checkout, mb: Math.round(bytes / 1024 / 1024) });
  }
  return slice ? { full: fullAvg60(read(path.join(slice, 'memory.pressure'))), sessions } : null;
}

if (runAsCommand(import.meta)) {
  const [verb, state] = process.argv.slice(2);
  if (verb === 'read' && state) process.stdout.write(`${JSON.stringify(readPressure(state))}\n`);
  else {
    process.stderr.write('usage: agentsPressure.ts read STATE\n');
    process.exit(2);
  }
}
