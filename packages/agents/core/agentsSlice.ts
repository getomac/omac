// omac — the agents' slice (#1790): every agent omac starts runs in omac-agents.slice, which bounds them together
// (packages/agents/lib/sess.sh agents_slice_wrap). The bash reads the slice (agents_slice_show: `systemctl show`'s
// Key=Value lines, or `off<TAB>why`); this makes it what the Machines view shows, and names an agent the slice killed.

export type SliceReading = { memoryMb: number | null; highMb: number | null; maxMb: number | null; cpuNs: number | null; weight: number | null; active: boolean };
export type Slice = { state: 'on'; reading: SliceReading } | { state: 'off'; why: string };
export type SliceView = ({ state: 'on'; cpu: number | null } & Omit<SliceReading, 'cpuNs'>) | { state: 'off'; why: string };

const MB = 1024 * 1024;
// systemd says `infinity` for no limit and 18446744073709551615 (or `[not set]`) for a counter it does not keep.
const number = (value: string | undefined): number | null => {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
};
const mb = (value: string | undefined): number | null => {
  const bytes = number(value);
  return bytes === null ? null : Math.round(bytes / MB);
};

// TEXT: agents_slice_show's output (empty when nothing was read: null).
export function parseSlice(text: string | null | undefined): Slice | null {
  const lines = String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return null;
  const off = /^off\t(.*)$/.exec(lines[0]);
  if (off) return { state: 'off', why: off[1].trim() || 'agents run unbounded' };
  const keys = new Map(lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)] as const));
  return {
    state: 'on',
    reading: {
      memoryMb: mb(keys.get('MemoryCurrent')), highMb: mb(keys.get('MemoryHigh')), maxMb: mb(keys.get('MemoryMax')),
      cpuNs: number(keys.get('CPUUsageNSec')), weight: number(keys.get('CPUWeight')), active: keys.get('ActiveState') === 'active',
    },
  };
}

// The CPU the slice used between two readings SECONDS apart, in % of one core (200 = two cores busy); null without both.
export function cpuPercent(before: number | null | undefined, after: number | null | undefined, seconds: number): number | null {
  if (typeof before !== 'number' || typeof after !== 'number' || after < before || seconds <= 0) return null;
  return Math.round((after - before) / 1e7 / seconds);
}

// What the Machines view shows of SLICE, its CPU from the reading before (BEFORE, SECONDS earlier).
export function sliceView(slice: Slice | null, before: SliceReading | null, seconds: number): SliceView | null {
  if (!slice) return null;
  if (slice.state === 'off') return slice;
  const { cpuNs, ...rest } = slice.reading;
  return { state: 'on', ...rest, cpu: cpuPercent(before?.cpuNs, cpuNs, seconds) };
}

// Why the bridge's Claude stopped: CODE and SIGNAL of its exit, OOM_KILLS the kernel's kills in its scope
// (memory.events). A SIGKILL with a kill counted is the slice's memory limit, said so; anything else as before.
export function stopReason(code: number | null, signal: string | null, oomKills: number): string {
  if (signal === 'SIGKILL' && oomKills > 0) return "Claude was killed: the agents' memory limit (omac-agents.slice) was reached";
  return `Claude stopped (${signal ?? `exit ${code}`})`;
}

// The kernel's OOM kills in a cgroup, from its memory.events text; 0 when unreadable.
export function oomKills(events: string | null | undefined): number {
  const match = /^oom_kill (\d+)$/m.exec(String(events ?? ''));
  return match ? Number(match[1]) : 0;
}

// The cgroup of a process, from its /proc/PID/cgroup text (cgroup v2: `0::/path`); null on v1 or unreadable.
export function cgroupPath(text: string | null | undefined): string | null {
  const match = /^0::(\/.*)$/m.exec(String(text ?? ''));
  return match ? match[1] : null;
}

// The scope of an agent in the slice (#1870), from its /proc/PID/cgroup text: its cgroup when it is a scope of
// omac-agents.slice, null anywhere else (a tmux scope, macOS, no systemd), where nothing of it is touched.
export function agentScope(text: string | null | undefined): string | null {
  const group = cgroupPath(text);
  return group && /\/omac-agents\.slice\/[^/]+\.scope$/.test(group) ? group : null;
}

// A number of a process's /proc/PID/stat text, AT fields after its command, whose name may hold spaces and parentheses;
// null unreadable.
function statField(stat: string | null | undefined, at: number): number | null {
  const text = String(stat ?? '');
  const value = Number(text.slice(text.lastIndexOf(')') + 1).trim().split(/\s+/)[at]);
  return text.includes(')') && Number.isInteger(value) && value > 0 ? value : null;
}
// The process that started it, and its session's id.
export const parentOf = (stat: string | null | undefined) => statField(stat, 1);
export const sessionOf = (stat: string | null | undefined) => statField(stat, 3);

// The commands an agent runs (#1870), among the processes of its scope (PROCS: pid and session id): those outside the
// session of its bridge (SID). Claude runs each Bash command in a session of its own (setsid), its MCP servers in the
// bridge's: the commands, and what they start, are what the kernel kills first and what Stop stops with the agent.
export function commandPids(procs: { pid: number; sid: number | null }[], sid: number): number[] {
  return procs.filter((proc) => proc.sid !== null && proc.sid !== sid).map((proc) => proc.pid);
}

// What the oom_score_adj of an agent's commands is raised to: past its scope's ceiling, the kernel kills one of them
// before the agent, its bridge or its MCP servers (inherited by what they start; a process may raise its own, never lower it).
export const COMMAND_OOM_SCORE = 1000;

// The ceiling of a cgroup in GiB, from its memory.max text (`max` or bytes): null without one.
export function ceilingGib(text: string | null | undefined): number | null {
  const bytes = number(String(text ?? '').trim());
  return bytes === null ? null : Math.round((bytes / 1024 ** 3) * 10) / 10;
}

// The line of the chat when the kernel killed processes in an agent's scope (BEFORE and AFTER, its oom_kill counts),
// its ceiling CEILING GiB; '' when it killed none.
export function killNotice(before: number, after: number, ceiling: number | null): string {
  if (after <= before) return '';
  const count = after - before;
  return `✗ ${count === 1 ? 'a command was' : `${count} commands were`} killed: this session reached its memory limit${ceiling === null ? '' : ` (${ceiling} GiB)`}`;
}
