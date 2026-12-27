// The Machines view's decisions (#1772, Machines.tsx): the tone of a resource's bar, the state a machine's row says, the
// machine its panel shows first and the alert band above the table. Pure, tested in machinesTable.test.ts.

export type BarTone = 'good' | 'warn' | 'bad';
export type MachineState = 'online' | 'loaded' | 'lost';

// A bar turns orange from WARN_AT of its resource used, red from BAD_AT.
export const WARN_AT = 0.65;
export const BAD_AT = 0.85;

export function barTone(ratio: number | null | undefined): BarTone {
  if (ratio === null || ratio === undefined) return 'good';
  return ratio >= BAD_AT ? 'bad' : ratio >= WARN_AT ? 'warn' : 'good';
}

// Lost (said « Offline ») when its heartbeat is not live (silent, lost or never heard); loaded when a resource reaches the orange or the Core
// would start nothing more on it (no room); online otherwise.
export function machineState({ live, gauges, full }: { live: boolean; gauges: (number | null | undefined)[]; full: boolean }): MachineState {
  if (!live) return 'lost';
  return full || gauges.some((ratio) => barTone(ratio) !== 'good') ? 'loaded' : 'online';
}

// What the panel and the band need of a row: ID '' is this server; LATE its omac behind this server's (or unknown);
// BLOCKED another protocol, its heartbeats refused; SEEN_AT 0 never heard.
export type MachineFacts = { id: string; name: string; state: MachineState; seenAt: number; late: boolean; blocked: boolean };

// The machine the panel shows when none was picked: PREFERRED (where the shown workspace's tasks go) while it is up, else
// the first machine with a problem, else the first.
export function defaultMachine(rows: MachineFacts[], preferred: string): string {
  const wanted = rows.find((row) => row.id === preferred);
  if (wanted && wanted.state !== 'lost') return wanted.id;
  return (rows.find((row) => row.state !== 'online' || row.late || row.blocked) ?? rows[0])?.id ?? '';
}

// A machine heard once, then silent for WARN_AFTER seconds or more (the Core's offlineWarn, #1816): before that it is only
// shown offline, no band nor menu dot.
export const offlineTooLong = (seenAt: number, now: number, warnAfter: number): boolean => seenAt > 0 && now - seenAt >= warnAfter;

// The band above the table, null when nothing is wrong: a machine offline too long (since when, and where its tasks go
// now: PLACEMENT, the machine omac would start on), else a machine whose omac blocks (its protocol refused).
export type Band =
  | { kind: 'lost'; id: string; name: string; since: number; goesTo: string }
  | { kind: 'blocked'; id: string; name: string };

export function bandOf(rows: MachineFacts[], placement: string, now: number, warnAfter: number): Band | null {
  const lost = rows.filter((row) => row.state === 'lost' && offlineTooLong(row.seenAt, now, warnAfter)).sort((a, b) => b.seenAt - a.seenAt)[0];
  if (lost) return { kind: 'lost', id: lost.id, name: lost.name, since: lost.seenAt, goesTo: placement && placement !== lost.name ? placement : '' };
  const blocked = rows.find((row) => row.blocked && row.state !== 'lost');
  return blocked ? { kind: 'blocked', id: blocked.id, name: blocked.name } : null;
}

// What the menu's dot says of the workers (#1816): one offline too long, else how many online run another omac; an
// offline one is updated on its return and says nothing before WARN_AFTER.
export function workersAlert(workers: { name: string; seenAt: number; live: boolean; late: boolean }[], now: number, warnAfter: number): { away: string; late: number } {
  const away = workers.filter((one) => !one.live && offlineTooLong(one.seenAt, now, warnAfter)).sort((a, b) => b.seenAt - a.seenAt)[0];
  return { away: away?.name ?? '', late: workers.filter((one) => one.live && one.late).length };
}

// The machines Update all would bring up to date, those lost « on their return ».
export const lateMachines = (rows: MachineFacts[]): { name: string; away: boolean }[] =>
  rows.filter((row) => row.late || row.blocked).map((row) => ({ name: row.name, away: row.state === 'lost' }));

// The agents a machine's limit counts (#1772): its tasks, free sessions and companions running; a companion asleep is not
// one. ASLEEP marks a companion at rest.
export type AgentOnMachine = { companion?: boolean; asleep?: boolean };
export const isWorking = (agent: AgentOnMachine) => !(agent.companion && agent.asleep);
export const workingAgents = (agents: AgentOnMachine[]): number => agents.filter(isWorking).length;

// The panel's agents: those at work first, in their order, then the companions asleep, folded under one line.
export function panelAgents<T extends AgentOnMachine>(agents: T[]): { working: T[]; asleep: T[] } {
  return { working: agents.filter(isWorking), asleep: agents.filter((agent) => !isWorking(agent)) };
}

// A worker's pool of Claude plugins and skills (#1813, packages/agents/core/claudePool.ts statusOf), as its inventory says it.
export type PoolFailure = { item: string; reason: string };
export type PoolStatus = { at?: number; state: 'ok' | 'missing' | 'failed'; missing: string[]; failed: PoolFailure[]; kept: { item: string; path: string }[] };
export type PoolOrder = { state: 'pending' | 'done'; code: number | null; out: string };
export type PoolView = { tone: 'good' | 'warn' | 'bad' | 'accent' | 'dim'; state: 'aligning' | 'ok' | 'missing' | 'failed' | 'never'; missing: string[]; failed: PoolFailure[]; kept: string[] };

// What the Machines view says of a worker's pool: aligning while an Align waits, else the last alignment's outcome; never
// aligned (null) waits for its first; undefined is an omac from before the pool, which says nothing and has no Align.
export function poolView(pool: PoolStatus | null | undefined, order: PoolOrder | null | undefined): PoolView | null {
  if (pool === undefined && order?.state !== 'pending') return null;
  const kept = [...new Set((pool?.kept ?? []).map((one) => one.item))];
  const base = { missing: pool?.missing ?? [], failed: pool?.failed ?? [], kept };
  if (order?.state === 'pending') return { tone: 'accent', state: 'aligning', ...base };
  if (!pool) return { tone: 'dim', state: 'never', ...base };
  if (pool.state === 'failed') return { tone: 'bad', state: 'failed', ...base };
  if (pool.state === 'missing') return { tone: 'warn', state: 'missing', ...base };
  return { tone: 'good', state: 'ok', ...base };
}

// The pool's gap for a task's card (#1813): the items a worker lacks or failed, '' when its pool is complete or unknown.
export function poolGap(pool: PoolStatus | null | undefined): string {
  if (!pool || pool.state === 'ok') return '';
  return [...pool.failed.map((one) => one.item), ...pool.missing].map((item) => item.replace(/^(plugin|skill|repo|marketplace) /, '')).join(', ');
}
