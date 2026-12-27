// omac — an agent's scope in omac-agents.slice, read and acted on through the kernel's files alone (#1870): no shell, no
// systemctl, no tmux, so that it works on a machine short of memory. Its bridge raises the oom_score_adj of the commands
// it runs (packages/agents/lib/stream.ts); Stop kills those commands, Quit the whole scope (agentActs.ts, sess.sh's
// agent_stop for a worker's task). The decisions are agentsSlice.ts's.

import fs from 'node:fs';
import path from 'node:path';
import { agentScope, commandPids, COMMAND_OOM_SCORE, parentOf, sessionOf } from './agentsSlice.ts';

export type Kernel = { cgroups: string; proc: string };
export const KERNEL: Kernel = { cgroups: '/sys/fs/cgroup', proc: '/proc' };

const read = (file: string): string | null => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// The folder of the scope PID was started in, in the slice; null when PID runs anywhere else or is gone, and when what
// started it is in that scope too: an omac an agent tries (tests/serve/trial.sh, no systemd there) runs its own agents in
// that agent's scope, and stopping one of them must not kill the agent that tries it (#2108).
export function scopeOf(pid: number | 'self', kernel: Kernel = KERNEL): string | null {
  const groupOf = (one: number | 'self') => agentScope(read(path.join(kernel.proc, String(one), 'cgroup')));
  const group = groupOf(pid);
  const parent = parentOf(read(path.join(kernel.proc, String(pid), 'stat')));
  return group && (parent === null || groupOf(parent) !== group) ? path.join(kernel.cgroups, group) : null;
}

// The session id of PID, null when it is gone.
export const sessionOfPid = (pid: number | 'self', kernel: Kernel = KERNEL) => sessionOf(read(path.join(kernel.proc, String(pid), 'stat')));

// The commands the agent of the scope SCOPE runs: its processes outside the session SID of its bridge.
export function scopeCommands(scope: string, sid: number, kernel: Kernel = KERNEL): number[] {
  const pids = String(read(path.join(scope, 'cgroup.procs')) ?? '').split('\n').map(Number).filter((pid) => Number.isInteger(pid) && pid > 0);
  return commandPids(pids.map((pid) => ({ pid, sid: sessionOfPid(pid, kernel) })), sid);
}

// The commands of the scope SCOPE made the kernel's first choice past its ceiling; those already raised left alone.
export function raiseCommands(scope: string, sid: number, kernel: Kernel = KERNEL): void {
  for (const pid of scopeCommands(scope, sid, kernel)) {
    const file = path.join(kernel.proc, String(pid), 'oom_score_adj');
    if (Number(read(file)) >= COMMAND_OOM_SCORE) continue;
    try {
      fs.writeFileSync(file, `${COMMAND_OOM_SCORE}\n`);
    } catch {}
  }
}

// The commands of the scope SCOPE killed (SIGKILL: a command frozen by the memory never handles a TERM). Their count.
export function killCommands(scope: string, sid: number, kernel: Kernel = KERNEL, kill: (pid: number) => void = (pid) => process.kill(pid, 'SIGKILL')): number {
  let killed = 0;
  for (const pid of scopeCommands(scope, sid, kernel)) {
    try {
      kill(pid);
      killed++;
    } catch {}
  }
  return killed;
}

// Every process of the scope SCOPE killed by the kernel at once (cgroup.kill, Linux 5.14+), its agent and all it runs.
export function killScope(scope: string): boolean {
  try {
    fs.writeFileSync(path.join(scope, 'cgroup.kill'), '1\n');
    return true;
  } catch {
    return false;
  }
}
