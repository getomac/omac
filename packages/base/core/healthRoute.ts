// omac — what GET /api/health answers: the machine's readings (packages/base/core/health.ts)
// with the real os, /proc, statfs and docker, kept 30 s so a poll never costs
// more than one reading. The last cgroup CPU sample is kept between readings, so omac's
// CPU use is measured over the time between two polls.

import { DEFAULTS, readHealth, type Deps, type Health, type MachineLoad, type Memory } from './health.ts';
import { osDeps } from './healthDeps.ts';
import { omac, readTable } from './state.ts';

const FRESH_MS = 30000;

export const machineDeps = (): Deps => ({
  ...osDeps(),
  agents: () => readTable('tasks').filter((task) => task.agent && task.agent !== '-' && task.pane && task.pane !== '-').length,
  machineLoad: async () => {
    const { code, out } = await omac(['worker', 'load'], { timeout: 30, data: true });
    return code === 0 ? (JSON.parse(out) as MachineLoad) : null;
  },
});

let cached: { at: number; promise: Promise<Health> } | null = null;
const readings: Memory = {};

export function currentHealth(): Promise<Health> {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.promise;
  const promise = readHealth(machineDeps(), DEFAULTS, readings);
  cached = { at: Date.now(), promise };
  promise.catch(() => {
    if (cached?.promise === promise) cached = null;
  });
  return promise;
}

// What a worker's inventory says of it, for this server's card in the Machines view (#1365): its gh login and its agents'
// versions, from the same omac worker inventory, read again every 5 minutes.
type HereAccounts = { gh: string; versions: Record<string, string> };
const ACCOUNTS_MS = 300000;
let accounts: { at: number; promise: Promise<HereAccounts> } | null = null;

export function hereAccounts(): Promise<HereAccounts> {
  if (accounts && Date.now() - accounts.at < ACCOUNTS_MS) return accounts.promise;
  const promise = omac(['worker', 'inventory'], { timeout: 60, data: true }).then(({ code, out }) => {
    try {
      const found = code === 0 ? (JSON.parse(out) as Partial<HereAccounts>) : {};
      return { gh: found.gh ?? '', versions: found.versions ?? {} };
    } catch {
      return { gh: '', versions: {} };
    }
  });
  accounts = { at: Date.now(), promise };
  return promise;
}
