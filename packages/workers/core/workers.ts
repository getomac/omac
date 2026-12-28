// omac — task workers (#1155, docs/WORKERS.md): a machine of the tailnet runs tasks for the Core under a lease. Kept in omac.db
// (workers, task_leases, worker_orders), written here only. The worker calls the Core (poll, result), never the reverse; every
// poll is its heartbeat. A lease goes live → silent (DEFAULT_SILENT_SECONDS) → lost (DEFAULT_LOST_SECONDS) and back to live at the next
// heartbeat: nothing is ever restarted on another machine by itself. The user moves a lost task (#1157, moveLease): its epoch
// grows, the worker that lost it is told to stop its agent when it comes back, and nothing it says of that task is taken.

import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '@omac/base/db.ts';
import type { MachineLoad } from '@omac/base/health.ts';
import type { PrimAnswer } from '@omac/base/prim.ts';
import { applyRows, tableRows, type Row } from '@omac/base/store.ts';

export const ORDERS = ['task-start', 'agent-switch', 'agent-send', 'agent-answer', 'agent-stop', 'commit', 'deliver-prepare', 'push', 'worktree-remove', 'test-run', 'front-restart', 'update', 'front-logs', 'env-set', 'pool-align', 'computer-use-install', 'computer-use-apply', 'computer-use-stop', 'computer-use-grant', 'computer-use-apps', 'computer-use-session', 'env-prove'] as const;
// The orders whose answer neither side keeps once it is given: those that only read (#1182), asked every few seconds, and a
// trial of an environment (#2059), whose answer carries a capture.
export const READ_ORDERS = new Set<string>(['front-logs', 'computer-use-apps', 'env-prove']);
// The orders of a machine, not of a task: no lease to check their answer against.
const TASKLESS_ORDERS = new Set<string>(['pool-align', 'env-prove']);
export type Order = (typeof ORDERS)[number];
export type LeaseState = 'waiting' | 'live' | 'silent' | 'lost' | 'waited' | 'moved' | 'abandoned' | 'released';
export type Lease = { task: string; worker: string; epoch: number; renewedAt: number; state: LeaseState; path: string; session: string; branch: string; seq: number; git: GitFacts; agent?: string; account: string; title?: string };
export type GitFacts = { ahead?: number; added?: number; removed?: number; dirty?: number; unpushed?: number; upstream?: number; head?: string; front?: string; dev?: string; port?: number; unpublished?: string; agent?: AgentSeen; files?: string };
// The process of the task's agent (#1964): up or gone as its worker sees it (worker_stats); died, the Core's own word: gone
// in the middle of its turn, nobody having asked it to stop (agentEnded).
export type AgentSeen = 'up' | 'gone' | 'died';
export type Batch = 'applied' | 'stale' | 'duplicate';
export type WorkerOrder = { id: string; worker: string; task: string; name: Order; args: string[]; epoch: number; state: 'pending' | 'done'; code: number | null; out: string };
export type OmacVersion = { commit?: string; date?: string };
export type Inventory = { version?: string; protocol?: number; omac?: OmacVersion; load?: MachineLoad; [key: string]: unknown };
export type RoomState = 'free' | 'full' | 'none';
export type Room = { machine: string; state: RoomState; why: string; availableMb: number | null; totalMb: number | null; agents: number; limit?: number | null };

export const PROTOCOL = 3;
export const DEFAULT_SILENT_SECONDS = 60;
export const DEFAULT_LOST_SECONDS = 600;
// A machine without a heartbeat is only shown offline (#1816): it is warned of, in the Machines view and its menu, after this.
export const DEFAULT_OFFLINE_WARN_SECONDS = 96 * 3600;
// How often a worker reads its load again (omac worker load), and how old a reading may be for a start to be decided on it.
export const LOAD_SECONDS = 30;
export const LOAD_FRESH_SECONDS = 120;
// How long a machine has for a real start of an environment (env-prove, #2059): an install, its services and its front.
export const PROVE_SECONDS = 1200;
// The highest limit of agents a machine may be given (OMAC_MAX_AGENTS has the same, packages/base/core/settings.ts).
export const MAX_AGENTS_BOUND = 999;

export class Refused extends Error {}

// The VPS, the implicit worker of every task without a lease. A lease of HERE is the mark a task moved here, was abandoned or
// ended leaves (moved, abandoned, released): it keeps the epoch that fences the worker it left, and routes nothing.
export const HERE = 'local';

export const silentAfter = () => DEFAULT_SILENT_SECONDS;
export const lostAfter = () => DEFAULT_LOST_SECONDS;
export const offlineWarnAfter = () => DEFAULT_OFFLINE_WARN_SECONDS;
export const enabled = (): boolean => process.env.OMAC_WORKERS === 'on' || process.env.OMAC_WORKERS === '1';
// The label that sends an issue's task to the VPS whatever its project's PROJECT_WORKER (#1291): a task that changes the
// cockpit previews it on the VPS's real state.
export const vpsLabel = (): string => (process.env.OMAC_VPS_LABEL ?? '').trim() || 'vps';
export const asksVps = (labels: string, label = vpsLabel()): boolean => labels.split(',').some((name) => name.trim().toLowerCase() === label.toLowerCase());

// The machine a message names with @NAME (#1746): the last known one, its case ignored, 'vps' for this server (its label HERE,
// e.g. @vps); null when none. A name is whole: @mac does not read @mac-mini, nor an address's user@mac; a final dot ends it.
export function mentionedMachine(text: string, names: string[], here = vpsLabel()): string | null {
  const known = [...new Set([here, 'vps', ...names])].filter(Boolean).sort((a, b) => b.length - a.length);
  let found: string | null = null;
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    if (at > 0 && /[A-Za-z0-9._-]/.test(text[at - 1])) continue;
    const rest = text.slice(at + 1);
    const name = known.find((one) => rest.toLowerCase().startsWith(one.toLowerCase()) && !/^([A-Za-z0-9_-]|\.[A-Za-z0-9])/.test(rest.slice(one.length)));
    if (name) found = name.toLowerCase() === here.toLowerCase() || name === 'vps' ? 'vps' : name;
  }
  return found;
}

// The machine a start is asked for by name (#1746: the start tool, a proposed task): 'vps' for this server, a paired worker
// by its own name; '' for none. Refused for a name omac does not know; a worker offline is taken (its task waits for it).
export function knownMachine(given: string, names: string[], here = vpsLabel()): string {
  const name = given.trim().replace(/^@/, '');
  if (!name || name === '-') return '';
  if ([here, 'vps'].some((one) => one.toLowerCase() === name.toLowerCase())) return 'vps';
  const found = names.find((one) => one.toLowerCase() === name.toLowerCase());
  if (!found) throw new Refused(`machine: ${[here, ...names].join(', ')}, not ${given}`);
  return found;
}
export const machineNames = (db: DatabaseSync): string[] =>
  enabled() ? (db.prepare('SELECT name FROM workers ORDER BY name').all() as { name: string }[]).map((row) => row.name) : [];

type LeaseRow = { task: string; worker: string; epoch: number; renewed_at: number; state: LeaseState; path: string; session: string; branch: string; seq: number; git: string; agent: string; account: string; title?: string };
const lease = (row: LeaseRow | undefined): Lease | null =>
  row ? { task: row.task, worker: row.worker, epoch: row.epoch, renewedAt: row.renewed_at, state: row.state, path: row.path, session: row.session, branch: row.branch, seq: row.seq, git: JSON.parse(row.git || '{}') as GitFacts, agent: row.agent ?? 'claude', account: row.account ?? '', title: row.title ?? '' } : null;

type OrderRow = { id: string; worker: string; task: string; name: Order; args: string; epoch: number; state: 'pending' | 'done'; code: number | null; out: string };
const order = (row: OrderRow | undefined): WorkerOrder | null =>
  row ? { id: row.id, worker: row.worker, task: row.task, name: row.name, args: JSON.parse(row.args) as string[], epoch: row.epoch, state: row.state, code: row.code, out: row.out } : null;

export const leaseOf = (db: DatabaseSync, task: string): Lease | null =>
  lease(db.prepare('SELECT * FROM task_leases WHERE task = ?').get(task) as LeaseRow | undefined);

export const leases = (db: DatabaseSync): Lease[] =>
  (db.prepare('SELECT * FROM task_leases ORDER BY task').all() as LeaseRow[]).map((row) => lease(row)!);

// The lease of the task an order is about: task-start by the task's key, the commands of a worktree by its path, the agent's
// by its session.
export function leaseFor(db: DatabaseSync, name: string, args: string[]): Lease | null {
  const key = args[0] ?? '';
  if (!key) return null;
  const column = name === 'task-start' ? 'task' : name !== 'agent-switch' && name.startsWith('agent-') ? 'session' : 'path';
  return lease(db.prepare(`SELECT * FROM task_leases WHERE ${column} = ? AND worker != ?`).get(key, HERE) as LeaseRow | undefined);
}

// A task's lease, taken by one worker for good: asking for another worker is refused (the user moves a lost task: moveLease).
// A task that left its worker for here, or was abandoned, starts again on a worker at the next epoch.
export function openLease(db: DatabaseSync, task: string, worker: string, at: number): Lease {
  const kept = leaseOf(db, task);
  if (kept?.worker === HERE) {
    db.prepare("UPDATE task_leases SET worker = ?, epoch = epoch + 1, renewed_at = ?, state = 'waiting', path = '', session = '', seq = 0, git = '{}' WHERE task = ?").run(worker, at, task);
    return leaseOf(db, task)!;
  }
  if (kept) {
    if (kept.worker !== worker) throw new Refused(`the task ${task} belongs to ${kept.worker}`);
    return kept;
  }
  db.prepare("INSERT INTO task_leases (task, worker, renewed_at, state) VALUES (?, ?, ?, 'waiting')").run(task, worker, at);
  return leaseOf(db, task)!;
}

export const seenAt = (db: DatabaseSync, worker: string): number | null =>
  (db.prepare('SELECT seen_at FROM workers WHERE name = ?').get(worker) as { seen_at: number } | undefined)?.seen_at ?? null;

export const online = (db: DatabaseSync, worker: string, at: number): boolean => {
  const seen = seenAt(db, worker);
  return seen !== null && at - seen < silentAfter();
};

// The paired workers that connected at least once, for the cockpit: when each was last heard (0: only a heartbeat of another
// protocol), whether it is online, its last update asked from the Machines view (#1182) and when an update all asked it to
// follow this server (#1292, 0: not asked).
export function workerList(db: DatabaseSync, at: number): { name: string; seenAt: number; online: boolean; inventory: Inventory; update: WorkerOrder | null; poolAlign: WorkerOrder | null; updateWanted: number }[] {
  return (db.prepare('SELECT name, seen_at, inventory, update_wanted FROM workers ORDER BY name').all() as { name: string; seen_at: number; inventory: string; update_wanted: number }[])
    .map((row) => ({ name: row.name, seenAt: row.seen_at, online: row.seen_at > 0 && at - row.seen_at < silentAfter(), inventory: JSON.parse(row.inventory) as Inventory, update: lastUpdate(db, row.name), poolAlign: lastOrder(db, row.name, 'pool-align'), updateWanted: row.update_wanted }));
}

// The omac this Core runs, as a worker's inventory gives its own (packages/code/lib/worker.sh worker_omac_version).
export function omacVersion(): OmacVersion {
  try {
    const [commit, date] = execFileSync('git', ['-C', process.env.OMAC_HOME ?? '.', 'log', '-1', '--format=%H%x09%cI'], { encoding: 'utf-8', timeout: 5000 }).trim().split('\t');
    return { commit, date };
  } catch {
    return {};
  }
}

const otherProtocol = (worker: string, inventory: Inventory | null): string =>
  inventory?.protocol !== undefined && inventory.protocol !== PROTOCOL ? `${worker} speaks protocol ${String(inventory.protocol)}, this server ${PROTOCOL}: omac update on the worker` : '';

// Why a task cannot start on a worker (#1186): it speaks another protocol (its heartbeats are refused), does not say which
// omac it runs (one from before #1182), or this Core does not know its own (HERE, omacVersion). Null when it can: one on another commit takes a task, now or once updated (startHeld).
export function versionRefusal(worker: string, inventory: Inventory | null, here: OmacVersion): string | null {
  const protocol = otherProtocol(worker, inventory);
  if (protocol) return protocol;
  if (!here.commit) return 'the version of omac on this server is unknown: it cannot tell whether a worker is up to date';
  if (!inventory?.omac?.commit) return `${worker} does not say its version of omac: Update it from the Machines view`;
  return null;
}

// A worker that says it runs another commit of omac than this server's (#1474).
export const behind = (inventory: Inventory | null, here: OmacVersion): boolean =>
  !!here.commit && !!inventory?.omac?.commit && inventory.omac.commit !== here.commit;

// The tasks whose agent works on WORKER, of TASKS (the domain tasks).
export const busyTasks = (tasks: Row[], worker: string): string[] =>
  tasks.filter((task) => task.worker === worker && task.agent_status === 'working').map((task) => `${task.project} #${task.issue}`);

// What an update of WORKER waits for: the tasks whose agent works there, and those being started (#1999): the task-start it was
// given is not answered, or is, START_STALL_SECONDS ago at most, and no turn of its agent was heard yet.
export const START_STALL_SECONDS = 300;
export function busyOn(db: DatabaseSync, worker: string, at: number): string[] {
  const given = (db.prepare("SELECT task FROM worker_orders WHERE worker = ? AND name = 'task-start' AND state = 'pending' AND sent_at IS NOT NULL").all(worker) as { task: string }[]).map((row) => row.task);
  const starting = leases(db).filter((held) => held.worker === worker && held.state === 'live' && at - Number(startedAt(db, held)) < START_STALL_SECONDS).map((held) => held.task);
  return [...new Set([...busyTasks(tableRows(db, 'tasks'), worker), ...[...given, ...starting].map((task) => task.slice(task.lastIndexOf('/', task.lastIndexOf('#')) + 1).replace(/#(?=[^#]*$)/, ' #'))])];
}

// The room of a machine (#1202), pure: free, full by the rule a stack waits on (stack_machine_full, with its reason), or none
// when nothing says it can take a task. AGENTS is the Core's count of the tasks it runs, starts in progress included.
const roomFrom = (machine: string, load: MachineLoad, agents: number): Room => ({
  machine,
  state: load.full ? 'full' : 'free',
  why: load.full ? load.why || 'the machine is full' : '',
  availableMb: typeof load.memoryMb === 'number' ? load.memoryMb : null,
  totalMb: typeof load.totalMb === 'number' ? load.totalMb : null,
  agents,
});
const noRoom = (machine: string, why: string, agents: number): Room => ({ machine, state: 'none', why, availableMb: null, totalMb: null, agents });

// This server's room, from its health (packages/base/core/health.ts, which reads omac worker load).
export function roomHere(load: MachineLoad | null | undefined, agents: number): Room {
  return load ? roomFrom(HERE, load, agents) : noRoom(HERE, 'the load of this server could not be read', agents);
}

// A worker's room, from its last heartbeat: none when it never connected, is not online, cannot take a task (versionRefusal) or
// carries no load, or one read more than LOAD_FRESH_SECONDS ago (its age at the poll plus the time since).
export function roomOfWorker(worker: { name: string; seenAt: number; inventory: Inventory }, at: number, here: OmacVersion, agents: number, silent = silentAfter()): Room {
  const { name, seenAt, inventory } = worker;
  if (!seenAt) return noRoom(name, otherProtocol(name, inventory) || `${name} never connected`, agents);
  if (at - seenAt >= silent) return noRoom(name, `${name} is not online: last heard ${Math.round(at - seenAt)} s ago`, agents);
  const refusal = versionRefusal(name, inventory, here);
  if (refusal) return noRoom(name, refusal, agents);
  const load = inventory.load;
  if (!load || typeof load.ageSeconds !== 'number') return noRoom(name, `${name} does not say its load: Update it from the Machines view`, agents);
  const age = Math.round(load.ageSeconds + at - seenAt);
  if (age > LOAD_FRESH_SECONDS) return noRoom(name, `the load of ${name} was read ${age} s ago`, agents);
  return roomFrom(name, load, agents);
}

// The machines a launch may name (#1904), the one list the Start, the launch of a free session and the companion's task card
// read: this server first (always ready), then the workers by name, each ready, offline (no heartbeat for SILENT seconds),
// stale (versionRefusal) or never connected, with why in a sentence. Pure.
export type LaunchState = 'ready' | 'offline' | 'stale' | 'never';
export type LaunchChoice = { name: string; here: boolean; online: boolean; state: LaunchState; why: string };
export function launchChoices(workers: { name: string; seenAt: number; inventory: Inventory }[], at: number, here: OmacVersion, silent = silentAfter()): LaunchChoice[] {
  const ofWorker = ({ name, seenAt, inventory }: (typeof workers)[number]): LaunchChoice => {
    const online = seenAt > 0 && at - seenAt < silent;
    if (!seenAt) return { name, here: false, online, state: 'never', why: `${name} never connected` };
    if (!online) return { name, here: false, online, state: 'offline', why: `${name} is not online: last heard ${Math.round(at - seenAt)} s ago` };
    const refusal = versionRefusal(name, inventory, here);
    return refusal ? { name, here: false, online, state: 'stale', why: refusal } : { name, here: false, online, state: 'ready', why: '' };
  };
  return [{ name: HERE, here: true, online: true, state: 'ready', why: '' }, ...[...workers].sort((a, b) => a.name.localeCompare(b.name)).map(ofWorker)];
}

// The tasks each worker holds or is starting, the Core's count rather than the worker's sessions (dev windows are not tasks).
export function leasedAgents(db: DatabaseSync): Map<string, number> {
  const rows = db.prepare("SELECT worker, count(*) AS n FROM task_leases WHERE state IN ('waiting', 'live', 'silent', 'lost', 'waited') GROUP BY worker").all() as { worker: string; n: number }[];
  return new Map(rows.map((row) => [row.worker, row.n]));
}

// The room of every machine, this server first, each with its limit of agents (#1203: this server's is OMAC_MAX_AGENTS, LOCAL_LIMIT).
export function machineRooms(db: DatabaseSync, at: number, here: OmacVersion, local: { load: MachineLoad | null | undefined; agents: number; limit?: number | null }): Room[] {
  const agents = leasedAgents(db);
  const limits = workerLimits(db);
  return [{ ...roomHere(local.load, local.agents), limit: local.limit ?? null }, ...workerList(db, at).map((worker) => ({ ...roomOfWorker(worker, at, here, agents.get(worker.name) ?? 0), limit: limits.get(worker.name) ?? null }))];
}

export type Placement = { machine: string; why: string };

const underLimit = (room: Room) => !(room.limit && room.limit > 0 && room.agents >= room.limit);
const gigabytes = (mb: number) => {
  const gb = mb / 1024;
  return `${gb < 10 ? Number(gb.toFixed(1)) : Math.round(gb)} GB`;
};
const placementWhy = (room: Room) => {
  const name = room.machine === HERE ? 'this server' : room.machine;
  const agents = room.limit ? `${room.agents}/${room.limit} agents` : `${room.agents} agent${room.agents === 1 ? '' : 's'}`;
  return `${name}: ${[room.availableMb === null ? '' : `${gigabytes(room.availableMb)} free`, agents].filter(Boolean).join(', ')}`;
};

// The machine omac places a task on when nothing names one (#1204, docs/WORKERS.md § 7), pure. ROOMS: this server first, each
// with its agents and limit. This server while it is not full nor at its limit (its load unread does not send work away);
// else, of the workers online, not full and under their limit (state free), the one with the most free
// memory, then the fewest agents, then by name. Null when none has room: the caller keeps this server, the loop waits for it.
export function pickMachine(rooms: Room[]): Placement | null {
  const [here, ...workers] = rooms;
  if (here && here.state !== 'full' && underLimit(here)) return { machine: here.machine, why: placementWhy(here) };
  const best = workers.filter((room) => room.state === 'free' && underLimit(room))
    .sort((a, b) => (b.availableMb ?? -1) - (a.availableMb ?? -1) || a.agents - b.agents || a.machine.localeCompare(b.machine))[0];
  return best ? { machine: best.machine, why: placementWhy(best) } : null;
}

// The limit of agents of each worker that has one (#1203): the loop starts a task there only below it.
export function workerLimits(db: DatabaseSync): Map<string, number> {
  const rows = db.prepare('SELECT name, max_agents FROM workers WHERE max_agents IS NOT NULL AND max_agents > 0').all() as { name: string; max_agents: number }[];
  return new Map(rows.map((row) => [row.name, row.max_agents]));
}

// A worker's limit of agents set from the Machines view, null or 0 for none; refused for a worker that never connected.
export function setWorkerLimit(db: DatabaseSync, worker: string, limit: number | null): number | null {
  if (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > MAX_AGENTS_BOUND)) throw new Refused(`the limit of agents is a number from 0 to ${MAX_AGENTS_BOUND}`);
  const kept = limit ? limit : null;
  if (db.prepare('UPDATE workers SET max_agents = ? WHERE name = ?').run(kept, worker).changes === 0) throw new Refused(`${worker} is not a paired worker that connected`);
  return kept;
}

export function inventoryOf(db: DatabaseSync, worker: string): Inventory | null {
  const row = db.prepare('SELECT inventory FROM workers WHERE name = ?').get(worker) as { inventory: string } | undefined;
  return row ? (JSON.parse(row.inventory) as Inventory) : null;
}

// The worker's heartbeat: its inventory is kept and its leases renewed. A silent or lost lease, or one the user chose to wait
// for, is live again; a waiting one stays so until its task-start comes back. True when a lease came back to live.
// A heartbeat of another protocol is refused, its inventory kept so that the Machines view says why (#1182).
export function heartbeat(db: DatabaseSync, worker: string, inventory: Inventory, at: number): boolean {
  if (inventory.protocol !== undefined && inventory.protocol !== PROTOCOL) {
    db.prepare('INSERT INTO workers (name, seen_at, inventory) VALUES (?, 0, ?) ON CONFLICT(name) DO UPDATE SET inventory = excluded.inventory').run(worker, JSON.stringify(inventory));
    throw new Refused(`protocol ${String(inventory.protocol)} is not ${PROTOCOL}: omac update on the worker`);
  }
  return transaction(db, () => {
    const revived = (db.prepare("SELECT count(*) AS n FROM task_leases WHERE worker = ? AND state IN ('silent', 'lost', 'waited')").get(worker) as { n: number }).n > 0;
    db.prepare('INSERT INTO workers (name, seen_at, inventory) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET seen_at = excluded.seen_at, inventory = excluded.inventory').run(worker, at, JSON.stringify(inventory));
    db.prepare("UPDATE task_leases SET renewed_at = ?, state = 'live' WHERE worker = ? AND state != 'waiting'").run(at, worker);
    return revived;
  });
}

// A task's lease ends once its worktree is gone on its worker or its PR is merged or closed: released under HERE at the next
// epoch, its orders still pending closed (superseded, answered as a refused primitive). The ids of the orders closed.
function releaseLease(db: DatabaseSync, task: string, at: number, why = 'the task ended'): string[] {
  const closed = (db.prepare("SELECT id FROM worker_orders WHERE task = ? AND state = 'pending'").all(task) as { id: string }[]).map((row) => row.id);
  db.prepare("UPDATE worker_orders SET state = 'done', code = 2, out = ?, done_at = ? WHERE task = ? AND state = 'pending'").run(superseded(why), at, task);
  db.prepare("UPDATE task_leases SET worker = ?, epoch = epoch + 1, renewed_at = ?, state = 'released', path = '', session = '', seq = 0, git = '{}' WHERE task = ?").run(HERE, at, task);
  return closed;
}

const SUPERSEDED = 'superseded: ';
const superseded = (reason: string): string => JSON.stringify({ ok: false, error: `${SUPERSEDED}${reason}` });

const worktreeRemoving = (db: DatabaseSync, held: Lease): boolean =>
  !!db.prepare("SELECT 1 FROM worker_orders WHERE task = ? AND epoch = ? AND name = 'worktree-remove' AND state = 'pending'").get(held.task, held.epoch);

const worktreeRemoved = (db: DatabaseSync, held: Lease): boolean =>
  !!db.prepare("SELECT 1 FROM worker_orders WHERE task = ? AND epoch = ? AND name = 'worktree-remove' AND state = 'done' AND code = 0").get(held.task, held.epoch);

// How the last PR of the task's branch ended: merged, closed, '' while it is open or unknown.
const prEnd = (db: DatabaseSync, held: Lease): string => {
  if (!held.branch) return '';
  const latest = db.prepare('SELECT state FROM prs WHERE root = ? AND branch = ? ORDER BY number DESC LIMIT 1').get(held.task.slice(0, held.task.lastIndexOf('#')), held.branch) as { state: string } | undefined;
  return latest?.state === 'merged' || latest?.state === 'closed' ? latest.state : '';
};

// The open issues of the repo at ROOT were all read after AT and none of the task's is among them (its own, or one of the group
// or batch it leads): its issue was closed elsewhere. A session without an issue never ends so.
function issueClosed(db: DatabaseSync, task: string, at: number): boolean {
  const cut = task.lastIndexOf('#');
  const [root, number] = [task.slice(0, cut), task.slice(cut + 1)];
  if (!/^[0-9]+$/.test(number)) return false;
  const read = db.prepare('SELECT issues_at FROM repos WHERE root = ?').get(root) as { issues_at: number | null } | undefined;
  if (!(Number(read?.issues_at ?? 0) > at)) return false;
  return !db.prepare('SELECT 1 FROM issues WHERE root = ? AND (number = ? OR number IN (SELECT CAST(number AS INTEGER) FROM issue_groups WHERE root = ? AND primary_number = ?)) LIMIT 1').get(root, Number(number), root, number);
}

// The starts not made yet (#1964): the leases still waiting whose task-start their worker has not answered, oldest first, with
// when each was asked, its title (a free session's, else its issue's) and whether its worker was given it (sent, #1999).
export type PendingStart = { task: string; worker: string; at: number; title: string; sent: boolean };
export const pendingStarts = (db: DatabaseSync): PendingStart[] =>
  (db.prepare("SELECT l.task, l.worker, l.title, MAX(o.at) AS at, MAX(o.sent_at) AS sent_at FROM task_leases l JOIN worker_orders o ON o.task = l.task AND o.epoch = l.epoch WHERE l.state = 'waiting' AND o.name = 'task-start' AND o.state = 'pending' GROUP BY l.task ORDER BY at, l.task").all() as (Omit<PendingStart, 'sent'> & { sent_at: number | null })[])
    .map((row) => ({ task: row.task, worker: row.worker, at: row.at, title: row.title || issueTitle(db, row.task), sent: row.sent_at !== null }));

const issueTitle = (db: DatabaseSync, task: string): string => {
  const cut = task.lastIndexOf('#');
  return (db.prepare('SELECT title FROM issues WHERE root = ? AND number = ?').get(task.slice(0, cut), Number(task.slice(cut + 1)) || 0) as { title: string } | undefined)?.title ?? '';
};

// A start not made yet cancelled, by the user or because its issue is closed (ageLeases): its lease is released, its order
// closed. A worker that was already making it answers later: its agent is then stopped (complete). The branch is kept.
export function cancelStart(db: DatabaseSync, task: string, at: number): PendingStart {
  const start = pendingStarts(db).find((one) => one.task === task);
  if (!start) throw new Refused(`no start of ${task} waits: it started, or was cancelled already`);
  for (const id of transaction(db, () => releaseLease(db, task, at, START_CANCELLED))) EVENTS.emit(id);
  return start;
}
const START_CANCELLED = 'the start was cancelled';

// What time did to the leases: live → silent after DEFAULT_SILENT_SECONDS without heartbeat, silent → lost after DEFAULT_LOST_SECONDS.
// A task that ended is released instead: its worktree removed on the worker (a lease kept from before complete released it),
// or its PR closed once its worker is quiet (while it answers, its Clean up removes the worktree and releases it),
// unless a worktree-remove of its epoch still waits for the worker: that one releases it once done. A task whose PR is merged
// stays silent, never lost nor asked about, until its worker is back and omac cleans it up (#2046); released when that worker
// is no longer paired (PAIRED, null when unknown). A start not made yet whose
// issue was closed since it was asked is cancelled (#1964). The tasks that changed.
export function ageLeases(db: DatabaseSync, at: number, silent = silentAfter(), lost = lostAfter(), paired: Set<string> | null = null): Lease[] {
  const changed: Lease[] = [];
  const closed: string[] = [];
  for (const start of pendingStarts(db)) {
    if (!issueClosed(db, start.task, start.at)) continue;
    cancelStart(db, start.task, at);
    changed.push({ ...leaseOf(db, start.task)!, worker: start.worker });
  }
  for (const kept of leases(db)) {
    if (kept.worker === HERE || kept.state === 'waiting') continue;
    const quiet = at - kept.renewedAt;
    const away = kept.state !== 'live' || quiet >= silent;
    const end = away ? prEnd(db, kept) : '';
    if (worktreeRemoved(db, kept) || (end === 'closed' && !worktreeRemoving(db, kept)) || (end === 'merged' && paired !== null && !paired.has(kept.worker))) {
      closed.push(...transaction(db, () => releaseLease(db, kept.task, at)));
      changed.push({ ...kept, state: 'released' });
      continue;
    }
    if (kept.state !== 'live' && kept.state !== 'silent' && end !== 'merged') continue;
    const state: LeaseState = end === 'merged' ? 'silent' : quiet >= lost ? 'lost' : quiet >= silent ? 'silent' : 'live';
    if (state === kept.state) continue;
    db.prepare('UPDATE task_leases SET state = ? WHERE task = ?').run(state, kept.task);
    changed.push({ ...kept, state });
  }
  for (const id of closed) EVENTS.emit(id);
  return changed;
}

// The user waits for a lost task's worker: no more Needs you, and the task goes on by itself at the worker's next heartbeat.
export function waitLease(db: DatabaseSync, task: string): Lease {
  const kept = leaseOf(db, task);
  if (!kept || kept.worker === HERE || kept.state !== 'lost') throw new Refused(`the worker of ${task} is not lost`);
  db.prepare("UPDATE task_leases SET state = 'waited' WHERE task = ?").run(task);
  return leaseOf(db, task)!;
}

// The user moves a task whose worker is lost (or waited for) to TO: another worker (its lease waits for the task-start that
// resumes it there), HERE (the task resumes on this machine) or null (abandoned). The epoch grows, so whatever the worker
// that lost it still says of it is refused; its orders still pending are closed, and it is sent one more, of its own epoch,
// to stop the task's agent when it comes back (its worktree stays). The branch is kept: the task resumes from it.
export function moveLease(db: DatabaseSync, task: string, to: string | null, at: number): Lease {
  const kept = leaseOf(db, task);
  if (!kept || kept.worker === HERE) throw new Refused(`no worker runs ${task}`);
  if (kept.state !== 'lost' && kept.state !== 'waited') throw new Refused(`the worker of ${task} is ${kept.state}: only a lost task moves`);
  if (to === kept.worker) throw new Refused(`${task} already belongs to ${to}`);
  const closed = (db.prepare("SELECT id FROM worker_orders WHERE task = ? AND state = 'pending'").all(task) as { id: string }[]).map((row) => row.id);
  transaction(db, () => {
    db.prepare("UPDATE worker_orders SET state = 'done', code = 2, out = ?, done_at = ? WHERE task = ? AND state = 'pending'").run(superseded('the task moved'), at, task);
    if (kept.session) enqueue(db, `fence-${task}-${kept.epoch}`, kept, 'agent-stop', [kept.session], at);
    const state: LeaseState = to === null ? 'abandoned' : to === HERE ? 'moved' : 'waiting';
    db.prepare("UPDATE task_leases SET worker = ?, epoch = epoch + 1, renewed_at = ?, state = ?, path = '', session = '', seq = 0, git = '{}' WHERE task = ?").run(to ?? HERE, at, state, task);
  });
  for (const id of closed) EVENTS.emit(id);
  queued.emit(kept.worker);
  return leaseOf(db, task)!;
}

// The Claude account of this VPS's pool the task runs on (#1188): its id (packages/agents/core/tokens.ts workerPick), never its token.
// The title of a lease's task when it has no issue to take it from: a free session's first line of its prompt (#1904).
export function leaseTitle(db: DatabaseSync, task: string, title: string): void {
  db.prepare('UPDATE task_leases SET title = ? WHERE task = ?').run(title.replace(/[\t\n\r]+/g, ' ').trim(), task);
}

export function leaseAccount(db: DatabaseSync, task: string, account: string, agent = 'claude'): void {
  db.prepare('UPDATE task_leases SET account = ?, agent = ? WHERE task = ? AND worker != ?').run(agent === 'codex' ? '' : account, agent, task, HERE);
}

// The account whose setup-token WORKER may have for TASK (POST /api/worker/token, #1188): only the worker that holds the
// lease, at its epoch, while the lease is taken (waiting, the agent starting) or live. Refused otherwise, with the reason.
export function tokenAccount(db: DatabaseSync, worker: string, task: string, epoch: number): string {
  const held = heldLease(db, worker, task, epoch);
  if (held.agent === 'codex') {
    const next = db.prepare("SELECT args FROM worker_orders WHERE task = ? AND worker = ? AND epoch = ? AND state = 'pending' AND name = 'agent-switch' ORDER BY rowid DESC LIMIT 1").get(task, worker, epoch) as { args: string } | undefined;
    const args = next && JSON.parse(next.args);
    if (args?.[1] === 'claude' && args[4]) return args[4];
    throw new Refused('Codex uses a worker-local login');
  }
  if (!held.account) throw new Refused(`no account of the pool was picked for ${task}`);
  return held.account;
}

// The lease of TASK when WORKER holds it at EPOCH and it is taken (waiting) or live; refused otherwise, with the reason.
export function heldLease(db: DatabaseSync, worker: string, task: string, epoch: number): Lease {
  const held = leaseOf(db, task);
  if (!held || held.worker !== worker) throw new Refused(`${task} is not a task of ${worker}`);
  if (held.epoch !== epoch) throw new Refused(`epoch ${epoch} of ${task} is past: it is ${held.epoch}`);
  if (held.state !== 'live' && held.state !== 'waiting') throw new Refused(`the lease of ${task} is ${held.state}`);
  return held;
}

// What the decision reads on the worker and only there (packages/agents/lib/supervise.sh supervise_worker_facts): the worktree guard's
// reason, a Read of a file git tracks, its test scripts or package.json changed, where omac and the agents' TMPDIRs are, a
// disk that ignores case, a QA agent.
export type SuperviseFacts = { guard: string; tracked: boolean; testsEdited: boolean; packageEdited: boolean; nocase: boolean; home: string; homeReal: string; tmp: string; qa: boolean };
export type SuperviseRequest = { task: string; epoch: number; event: string; tool: string; cwd: string; subject: string; facts: SuperviseFacts; seconds: number };

// A permission request of an agent on a worker (POST /api/worker/supervise, #1189): only for the lease that worker holds, at
// its epoch, while it is taken or live; decided here by DECIDE (the primitive supervise-decide: this omac's settings, rules
// and judge, the decision written to its supervise.tsv) with the worker's facts and nothing else it says, a little before
// the hook stops waiting. The hook's answer, empty when Claude Code asks as usual.
export async function supervise(db: DatabaseSync, worker: string, request: SuperviseRequest, decide: (args: string[], seconds: number) => Promise<PrimAnswer>): Promise<string> {
  heldLease(db, worker, request.task, request.epoch);
  const { guard, tracked, testsEdited, packageEdited, nocase, home, homeReal, tmp, qa } = request.facts;
  const facts = JSON.stringify({ guard, tracked, testsEdited, packageEdited, nocase, home, homeReal, tmp, qa });
  const decided = await decide([request.event, request.tool, request.cwd, request.subject, facts], Math.max(1, request.seconds - 3));
  if (decided.outcome !== 'done' || typeof decided.result.answer !== 'string') throw new Refused(decided.error || 'the Supervisor did not decide');
  return decided.result.answer;
}

const orderOf = (db: DatabaseSync, id: string): WorkerOrder | null => order(db.prepare('SELECT * FROM worker_orders WHERE id = ?').get(id) as OrderRow | undefined);

// The id of a primitive's order: one per primitive of an action (deliver sends deliver-prepare then push in the same job), the
// same when the action is replayed; without an action, the primitive and its arguments.
export const orderId = (action: string | undefined, name: string, args: string[]): string => (action ? `${action}:${name}` : `${name}:${args.join('\t')}`);

const attemptId = (id: string, attempt: number): string => (attempt === 1 ? id : `${id}#${attempt}`);
const retried = (kept: WorkerOrder, held: Pick<Lease, 'worker' | 'epoch'>): boolean =>
  kept.state === 'done' && kept.code !== 0 && kept.worker === held.worker && kept.epoch === held.epoch;

// An order for the lease's worker, kept under its action id: sent again, it is the same order, still pending or answered
// with success (a replayed job never runs it twice). One that failed on that worker at that epoch is sent again as a new
// attempt (ID#2, ID#3…): the step that retries it runs it on the worker instead of reading its kept failure (#1208).
export function enqueue(db: DatabaseSync, id: string, held: Pick<Lease, 'worker' | 'task' | 'epoch'>, name: string, args: string[], at: number): WorkerOrder {
  if (!(ORDERS as readonly string[]).includes(name)) throw new Refused(`${name} is not an order a worker runs`);
  for (let attempt = 1; ; attempt++) {
    const sentId = attemptId(id, attempt);
    const kept = orderOf(db, sentId);
    if (kept && retried(kept, held)) continue;
    if (kept) return kept;
    db.prepare('INSERT INTO worker_orders (id, worker, task, name, args, epoch, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(sentId, held.worker, held.task, name, JSON.stringify(args), held.epoch, at);
    return orderOf(db, sentId)!;
  }
}

const lastOrder = (db: DatabaseSync, worker: string, name: string): WorkerOrder | null =>
  order(db.prepare('SELECT * FROM worker_orders WHERE worker = ? AND name = ? ORDER BY at DESC, rowid DESC LIMIT 1').get(worker, name) as OrderRow | undefined);
const answeredAt = (db: DatabaseSync, id: string): number =>
  (db.prepare('SELECT done_at FROM worker_orders WHERE id = ?').get(id) as { done_at: number | null } | undefined)?.done_at ?? 0;
export const lastUpdate = (db: DatabaseSync, worker: string): WorkerOrder | null => lastOrder(db, worker, 'update');

// Align, from the Machines view (#1813): the worker aligns its pool of Claude plugins and skills on this server's again (omac
// worker pool, docs/WORKERS.md § 8). Not refused while its agents work: a plugin or a skill added does not stop them. One
// still waiting is given back rather than sent twice.
export function askPoolAlign(db: DatabaseSync, worker: string, at: number): WorkerOrder {
  if (!seenAt(db, worker)) throw new Refused(`the worker ${worker} never connected with this protocol`);
  const last = lastOrder(db, worker, 'pool-align');
  if (last?.state === 'pending') return last;
  const sent = enqueue(db, `pool-align-${worker}-${at}`, { worker, task: '', epoch: 0 }, 'pool-align', [], at);
  queued.emit(worker);
  return sent;
}

// An order of no task sent to a worker, by the brick that knows what it is for; its answer goes to the one registered for its
// name (registerOrderAnswer, relay.ts).
export function askMachine(db: DatabaseSync, worker: string, id: string, name: Order, args: string[], at: number): WorkerOrder {
  if (!TASKLESS_ORDERS.has(name)) throw new Refused(`${name} is an order of a task`);
  if (!seenAt(db, worker)) throw new Refused(`the worker ${worker} never connected with this protocol`);
  const sent = enqueue(db, id, { worker, task: '', epoch: 0 }, name, args, at);
  queued.emit(worker);
  return sent;
}

// The order ID of no task that WORKER is running now, about the project ROOT (its first argument): what lets it ask for that
// project's .env files without a lease (#2059). Refused once answered, to another worker and for another project.
export function machineOrder(db: DatabaseSync, worker: string, id: string, root: string): WorkerOrder {
  const asked = orderOf(db, id);
  if (!asked || asked.worker !== worker || asked.state !== 'pending' || asked.name !== 'env-prove' || !root || asked.args[0] !== root) throw new Refused(`${id} is not an order ${worker} is running for this project`);
  return asked;
}

// The user updates a worker's omac from the Machines view (#1182): an order of no task, which its next poll runs (omac update
// to TARGET, this Core's commit (#1186), then the daemon restarts on the new version). Refused while an agent works or starts there
// (BUSY: busyOn); one still waiting is given back rather than sent twice, and so is the last one (#1210) when the worker
// already runs TARGET by its inventory, or when it answered it to TARGET a moment ago (silentAfter) and has not been heard since,
// restarting on it.
export function askUpdate(db: DatabaseSync, worker: string, busy: string[], at: number, target = ''): WorkerOrder {
  const seen = seenAt(db, worker);
  if (!seen) throw new Refused(`the worker ${worker} never connected with this protocol`);
  if (busy.length) throw new Refused(`an agent works on ${worker}: ${busy.join(', ')}`);
  const last = lastUpdate(db, worker);
  if (last?.state === 'pending') return last;
  if (last && target && inventoryOf(db, worker)?.omac?.commit === target) return last;
  if (last && last.code === 0 && (last.args[0] ?? '') === target) {
    const done = answeredAt(db, last.id);
    if (seen <= done && at - done < silentAfter()) return last;
  }
  const sent = enqueue(db, `update-${worker}-${at}`, { worker, task: '', epoch: 0 }, 'update', target ? [target] : [], at);
  queued.emit(worker);
  return sent;
}

// Update all, from the Machines view (#1292): every worker that connected is to follow this server's omac once it has
// restarted on its new commit. The workers asked.
export function wantUpdateAll(db: DatabaseSync, at: number): string[] {
  db.prepare('UPDATE workers SET update_wanted = ? WHERE seen_at > 0').run(at);
  return (db.prepare('SELECT name FROM workers WHERE update_wanted = ? ORDER BY name').all(at) as { name: string }[]).map((row) => row.name);
}

export const updateWanted = (db: DatabaseSync, worker: string): number =>
  (db.prepare('SELECT update_wanted FROM workers WHERE name = ?').get(worker) as { update_wanted: number } | undefined)?.update_wanted ?? 0;

// The tasks whose task-start WORKER was not given yet.
export const startsWaiting = (db: DatabaseSync, worker: string): string[] =>
  (db.prepare("SELECT task FROM worker_orders WHERE worker = ? AND name = 'task-start' AND state = 'pending' AND sent_at IS NULL ORDER BY at, rowid").all(worker) as { task: string }[]).map((row) => row.task);

// Whether the last update of WORKER was sent to COMMIT: omac sends it there once by itself, then only the user does.
const updateTried = (db: DatabaseSync, worker: string, commit: string): boolean => {
  const last = lastUpdate(db, worker);
  return last !== null && (last.args[0] ?? '') === commit;
};

// Whether a start not given yet to WORKER waits for its omac's update (#1474, #1999), the one rule: while an update is asked or
// the worker restarts on it, and while a worker behind HERE, this Core's omac, is free to be updated first. One that is busy
// (busyOn), or whose update to this commit failed or changed nothing, takes the task with the omac it has.
export function startHeld(db: DatabaseSync, worker: string, at: number, here: OmacVersion): boolean {
  const last = lastUpdate(db, worker);
  if (last?.state === 'pending') return true;
  if (!behind(inventoryOf(db, worker), here)) return false;
  if (last && updateTried(db, worker, here.commit!)) return last.code === 0 && at - answeredAt(db, last.id) < silentAfter();
  return !busyOn(db, worker, at).length;
}

// At a worker's poll (#1474): the update a start waits for, sent unless it was already. The order sent, null when none is.
export function updateForStarts(db: DatabaseSync, worker: string, at: number, here: OmacVersion): WorkerOrder | null {
  if (!startsWaiting(db, worker).length || !startHeld(db, worker, at, here)) return null;
  if (lastUpdate(db, worker)?.state === 'pending' || updateTried(db, worker, here.commit!)) return null;
  return askUpdate(db, worker, [], at, here.commit);
}

// At a worker's poll (#1292): an update all asked before this Core started (BOOTED_AT) becomes the order update to TARGET, this
// Core's commit, once no agent works there (BUSY): a task going on is never cut, and a worker that was off gets it at its next
// contact, before any start. Asked after this Core started, it waits for the restart of the server's own update. The order
// sent (or a pending one given back), null while it waits or when the worker already runs TARGET. A start that went to a busy
// worker behind this server wants it the same way (sendOrders, #1999), with no restart to wait for.
export function followWantedUpdate(db: DatabaseSync, worker: string, busy: string[], at: number, bootedAt: number, target: string): WorkerOrder | null {
  const wanted = updateWanted(db, worker);
  if (!wanted || wanted >= bootedAt || busy.length || !target) return null;
  const sent = inventoryOf(db, worker)?.omac?.commit === target ? null : askUpdate(db, worker, [], at, target);
  db.prepare('UPDATE workers SET update_wanted = 0 WHERE name = ?').run(worker);
  return sent;
}

// The orders of a worker with no result yet, oldest first. Sent again until answered: the worker answers a known id from memory.
export const pending = (db: DatabaseSync, worker: string): WorkerOrder[] =>
  (db.prepare("SELECT * FROM worker_orders WHERE worker = ? AND state = 'pending' ORDER BY at, rowid").all(worker) as OrderRow[]).map((row) => order(row)!);

// The orders WORKER is given at its poll: the pending ones, but the starts that wait for its update (startHeld). A start given is
// marked so, and is given again until answered. One given to a worker behind HERE, because it is busy, leaves its update wanted:
// followWantedUpdate sends it once the worker is free (#1999).
export function sendOrders(db: DatabaseSync, worker: string, at: number, here: OmacVersion): WorkerOrder[] {
  const waiting = new Set(startsWaiting(db, worker));
  if (!waiting.size) return pending(db, worker);
  if (startHeld(db, worker, at, here)) return pending(db, worker).filter((kept) => kept.name !== 'task-start' || !waiting.has(kept.task));
  transaction(db, () => {
    db.prepare("UPDATE worker_orders SET sent_at = ? WHERE worker = ? AND name = 'task-start' AND state = 'pending' AND sent_at IS NULL").run(at, worker);
    if (behind(inventoryOf(db, worker), here) && !updateTried(db, worker, here.commit!)) db.prepare('UPDATE workers SET update_wanted = 1 WHERE name = ? AND update_wanted = 0').run(worker);
  });
  return pending(db, worker);
}

// A batch of state files the worker relays for a task (POST /api/worker/events): applied when it is of the lease's worker and
// epoch and numbered past the last one applied; a batch of an older epoch is stale, one numbered no higher a duplicate. The
// worker's last word on the worktree's git is kept with it.
export function acceptBatch(db: DatabaseSync, worker: string, task: string, epoch: number, seq: number, git?: GitFacts): Batch {
  const held = leaseOf(db, task);
  if (!held || held.worker !== worker || held.epoch !== epoch || !held.path) return 'stale';
  if (seq <= held.seq) return 'duplicate';
  db.prepare('UPDATE task_leases SET seq = ?, git = ? WHERE task = ?').run(seq, JSON.stringify(git ?? held.git), task);
  return 'applied';
}

const fact = (value: unknown) => (value === undefined || value === null || value === '' ? '-' : String(value));

// The domain remote-tasks (docs/WORKERS.md § 3.4): one row per task a worker runs, the task's path on that machine, the root
// of its project here, its branch and issue, the lease and the worker's last word on its git, on the address of its front
// on the tailnet (#1158) and on the state of its dev window (up, down, none), and the hold of its Start on its environment
// (#1208), the port of its front on that machine and why it is not published on the tailnet (#1290), its title and since, when
// the worker answered its last task-start order of this epoch while no turn of its agent was heard yet ('-' once one was:
// #1935, how long its agent has been starting; 'waiting' until the worker answers: #1971), and its agent's
// process (AgentSeen, #1964). state_tasks merges it.
export function remoteTaskRows(db: DatabaseSync): Row[] {
  return leases(db).filter((held) => held.path && held.worker !== HERE).map((held) => {
    const cut = held.task.lastIndexOf('#');
    return {
      path: held.path, root: held.task.slice(0, cut), branch: held.branch || '-', issue: held.task.slice(cut + 1), worker: held.worker,
      epoch: String(held.epoch), lease: held.state, session: held.session || '-',
      ahead: fact(held.git.ahead), added: fact(held.git.added), removed: fact(held.git.removed), dirty: fact(held.git.dirty),
      unpushed: fact(held.git.unpushed), upstream: fact(held.git.upstream), head: fact(held.git.head), front: fact(held.git.front), dev: fact(held.git.dev),
      stack: stackHeld(db, held), port: fact(held.git.port), unpublished: fact(held.git.unpublished?.replace(/[\t\n\r]+/g, ' ').trim()), title: fact(held.title),
      since: fact(startedAt(db, held)), agent: fact(held.git.agent),
    };
  });
}

export const turnHeard = (db: DatabaseSync, held: Pick<Lease, 'task' | 'epoch'>): boolean =>
  db.prepare("SELECT 1 FROM worker_events WHERE task = ? AND epoch = ? AND kind = 'fact' AND type = 'turn' LIMIT 1").get(held.task, held.epoch) !== undefined;

function startedAt(db: DatabaseSync, held: Lease): number | 'waiting' | undefined {
  if (turnHeard(db, held)) return undefined;
  const last = db.prepare("SELECT done_at FROM worker_orders WHERE task = ? AND epoch = ? AND name = 'task-start' ORDER BY at DESC LIMIT 1").get(held.task, held.epoch) as { done_at: number | null } | undefined;
  return last && (last.done_at ?? 'waiting');
}

// The hold of the task's Start on its environment as the worker last said it (the fact `stack`, #1208), as stack_held_list
// names a local one: stack-failed:REASON once it waits on the user, stack:REASON while held or coming up, else '-'.
function stackHeld(db: DatabaseSync, held: Lease): string {
  const row = db.prepare("SELECT data FROM worker_events WHERE task = ? AND epoch = ? AND kind = 'fact' AND type = 'stack' ORDER BY received DESC, rowid DESC LIMIT 1")
    .get(held.task, held.epoch) as { data: string } | undefined;
  const said = row ? JSON.parse(row.data) as { state?: unknown; reason?: unknown } : {};
  if (typeof said.state !== 'string' || !said.state) return '-';
  const reason = String(said.reason ?? '').replace(/[\t\n\r]+/g, ' ').trim();
  return `${said.state === 'failed' ? 'stack-failed' : 'stack'}:${reason}`;
}

export function projectRemoteTasks(db: DatabaseSync, dir: string, action: string | null = null): void {
  applyRows(db, 'remote-tasks', remoteTaskRows(db), Date.now() / 1000, 'worker', action);
}

// The red CI and the conflicts of the PRs of the tasks workers run, given back to their agents (#1158): what watch_prs
// (packages/code/lib/watch.sh) does for a task of this machine, decided here because only the Core reaches a worker. A task of a live lease
// (no held), out of the loop (it sends its own), its agent neither blocked nor asking: a red CI at most twice per PR (FIXES,
// the domain ci-fixes, key root#pr as watch_ci_fixes keeps it, cleared when the CI passes), and once per failing head (SENT,
// the head each PR was last sent for); a conflict once (key root#pr:conflicts, cleared once resolved). The sends due, and
// the counts of ci-fixes as they are once sent (null when unchanged).
export type RemoteFix = { path: string; need: 'ci' | 'conflicts' };
export function remoteFixes(tasks: Row[], fixes: Row[], looped: Set<string>, sent: Map<string, string>): { sends: RemoteFix[]; fixes: Row[] | null } {
  const counts = new Map(fixes.map((row) => [row.key, Number(row.count) || 0]));
  const before = JSON.stringify([...counts]);
  const sends: RemoteFix[] = [];
  const set = (value: string | undefined) => !!value && value !== '-';
  for (const task of tasks) {
    if (!set(task.worker) || !set(task.pr) || !set(task.root)) continue;
    const key = `${task.root}#${task.pr}`;
    const conflict = `${key}:conflicts`;
    if (task.ci === 'pass') counts.delete(key);
    if (task.mergeable !== 'conflicting') counts.delete(conflict);
    const free = !set(task.held) && !looped.has(`${task.root}#${task.issue}`) && task.agent_status !== 'blocked' && !set(task.asks);
    if (!free) continue;
    if (task.mergeable === 'conflicting') {
      if ((counts.get(conflict) ?? 0) >= 1) continue;
      counts.set(conflict, 1);
      sends.push({ path: task.path, need: 'conflicts' });
    } else if (task.ci === 'fail') {
      const head = set(task.pr_head) ? task.pr_head : '';
      if ((counts.get(key) ?? 0) >= 2 || sent.get(key) === head) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      sent.set(key, head);
      sends.push({ path: task.path, need: 'ci' });
    }
  }
  const after = [...counts].map(([key, count]) => ({ key, count: String(count) }));
  return { sends, fixes: JSON.stringify([...counts]) === before ? null : after };
}

// The orders that start the task's agent or take over from it: an agent gone while one runs did not die by itself.
export const AGENT_ORDERS = new Set<string>(['task-start', 'agent-switch', 'agent-send', 'agent-stop', 'worktree-remove']);

// The agent of the task HELD ended (#1964), the one place that says how: gone, or died when it was in its turn (MIDTURN) and no
// order was stopping or starting it. Died stays so until an agent runs there again or the user stops it.
export function agentEnded(db: DatabaseSync, held: Lease, midTurn: boolean): AgentSeen {
  const ordered = (db.prepare("SELECT name FROM worker_orders WHERE task = ? AND epoch = ? AND state = 'pending'").all(held.task, held.epoch) as { name: string }[]).some((row) => AGENT_ORDERS.has(row.name));
  const agent: AgentSeen = held.git.agent === 'died' || (midTurn && !ordered) ? 'died' : 'gone';
  sayAgent(db, held.task, agent);
  return agent;
}

function sayAgent(db: DatabaseSync, task: string, agent: AgentSeen): void {
  db.prepare("UPDATE task_leases SET git = json_set(git, '$.agent', ?) WHERE task = ?").run(agent, task);
}

const EVENTS = new EventEmitter();
EVENTS.setMaxListeners(0);

// The worker's answer to an order. Refused (false) when the order is not this worker's, is answered already, or is of an
// older epoch than its task's lease, but for the stop moveLease sent it. A task-start that worked makes its lease live, with
// the path and the session it gives; a worktree-remove that worked releases it. An agent-stop answered ends its agent, whatever
// it found to stop (#1964); an order that started one says it is up. A start cancelled meanwhile that the worker made all the
// same has its agent stopped, its worktree left there.
export function complete(db: DatabaseSync, id: string, worker: string, epoch: number, code: number, out: string, at: number): boolean {
  const asked = orderOf(db, id);
  if (!asked || asked.worker !== worker || asked.epoch !== epoch) return false;
  const held = leaseOf(db, asked.task);
  if (asked.state !== 'pending') {
    const { session } = startResult(out);
    if (asked.name === 'task-start' && code === 0 && session && asked.out === superseded(START_CANCELLED) && held && held.worker !== worker) {
      enqueue(db, `fence-${asked.task}-${epoch}`, asked, 'agent-stop', [session], at);
      queued.emit(worker);
    }
    return false;
  }
  if ((asked.name === 'agent-stop' && held && held.epoch > asked.epoch) || asked.name === 'update' || TASKLESS_ORDERS.has(asked.name) || asked.name.startsWith('computer-use-')) {
    db.prepare("UPDATE worker_orders SET state = 'done', code = ?, out = ?, done_at = ? WHERE id = ?").run(code, out, at, id);
    EVENTS.emit(id);
    return true;
  }
  if (!held || held.worker !== worker || held.epoch !== epoch) return false;
  const closed = transaction(db, () => {
    db.prepare("UPDATE worker_orders SET state = 'done', code = ?, out = ?, done_at = ? WHERE id = ?").run(code, out, at, id);
    if (asked.name === 'worktree-remove' && code === 0) return releaseLease(db, asked.task, at);
    if (code === 0 && asked.name === 'agent-stop') sayAgent(db, asked.task, 'gone');
    else if (code === 0 && AGENT_ORDERS.has(asked.name)) sayAgent(db, asked.task, 'up');
    if (asked.name === 'agent-switch' && code === 0) leaseAccount(db, asked.task, asked.args[4] ?? '', asked.args[1]);
    if (asked.name === 'task-start' && code === 0) {
      const result = startResult(out);
      db.prepare("UPDATE task_leases SET state = 'live', renewed_at = ?, path = ?, session = ?, branch = ? WHERE task = ?").run(at, result.path, result.session, asked.args[2] ?? '', asked.task);
    } else if (asked.name === 'task-start') {
      db.prepare("DELETE FROM task_leases WHERE task = ? AND state = 'waiting'").run(asked.task);
    }
    return [];
  });
  for (const other of closed) EVENTS.emit(other);
  EVENTS.emit(id);
  return true;
}

function startResult(out: string): { path: string; session: string } {
  try {
    const answer = JSON.parse(out.trim().split('\n').at(-1) ?? '') as { result?: { path?: unknown; session?: unknown } };
    return { path: String(answer.result?.path ?? ''), session: String(answer.result?.session ?? '') };
  } catch {
    return { path: '', session: '' };
  }
}

// What became of the start the order ID asked (#2119): pending while its worker has not answered, cancelled when it was called
// off (superseded), else started, or failed with why. Null for an order omac does not know.
export type StartOutcome = { state: 'pending' | 'started' | 'cancelled' | 'failed'; why: string };
export function startOutcome(db: DatabaseSync, id: string): StartOutcome | null {
  const asked = orderOf(db, id);
  if (!asked) return null;
  if (asked.state === 'pending') return { state: 'pending', why: '' };
  if (asked.code === 0) return { state: 'started', why: '' };
  let why = '';
  try {
    why = String((JSON.parse(asked.out.trim().split('\n').at(-1) ?? '') as { error?: unknown }).error ?? '');
  } catch {}
  return why.startsWith(SUPERSEDED) ? { state: 'cancelled', why: why.slice(SUPERSEDED.length) } : { state: 'failed', why: why || `${asked.worker} gave no reason (code ${asked.code})` };
}

// Whether TASK still waits for its worker to start it: given to one that is offline, updating, or making it.
export const startWaits = (db: DatabaseSync, task: string): boolean => pendingStarts(db).some((one) => one.task === task);

export function awaitAnswer(db: DatabaseSync, id: string, milliseconds: number): Promise<WorkerOrder | null> {
  const done = orderOf(db, id);
  if (done?.state === 'done') return Promise.resolve(done);
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      EVENTS.off(id, finish);
      resolve(orderOf(db, id)?.state === 'done' ? orderOf(db, id) : null);
    };
    const timer = setTimeout(finish, milliseconds);
    EVENTS.on(id, finish);
  });
}

// Woken when something is queued for a worker, so its long poll answers at once.
export const queued = new EventEmitter();
queued.setMaxListeners(0);

// What an order reads on its stdin (#1804: the value of env-set, a secret), by order id: kept in this process only, never
// in an order's arguments nor in omac.db, given once to the worker of the order (takeInput) and dropped with its answer.
const orderInputs = new Map<string, string>();

// The input of the order ID for WORKER, while it holds the order's task at EPOCH and the order waits for its answer; given
// once. Refused otherwise, or when this server no longer has it (restarted since: the user sets it again).
export function takeInput(db: DatabaseSync, worker: string, task: string, epoch: number, id: string): string {
  heldLease(db, worker, task, epoch);
  const asked = orderOf(db, id);
  if (!asked || asked.worker !== worker || asked.task !== task || asked.epoch !== epoch || asked.state !== 'pending') throw new Refused(`${id} is not an order of ${worker} waiting for its answer`);
  const input = orderInputs.get(id);
  if (input === undefined) throw new Refused(`the input of ${id} is gone: set it again`);
  orderInputs.delete(id);
  return input;
}

// `prim()`'s side of a worker: null when the primitive is not the worker's (no lease, not on the list: it runs here), else
// the answer. A worker that is not online makes task-start wait (held: worker-offline, the order stays queued and goes at its
// first heartbeat) and fails the others, which are not queued for later. A worker that updates first makes it wait for that
// (startHeld; held: worker-update, #1474). INPUT, the order's stdin, waits here for the worker to ask it (takeInput).
export async function route(db: DatabaseSync, id: string, name: string, args: string[], at: number, milliseconds: number, parse: (code: number, out: string) => PrimAnswer, here: () => OmacVersion = omacVersion, input?: string): Promise<PrimAnswer | null> {
  if (!enabled() || !(ORDERS as readonly string[]).includes(name)) return null;
  const held = leaseFor(db, name, args);
  if (!held) return null;
  const connected = online(db, held.worker, at);
  if (!connected && name !== 'task-start') return { outcome: 'failed', result: {}, error: `the worker ${held.worker} is offline: try again when it is back` };
  const sent = enqueue(db, id, held, name, args, at);
  if (input !== undefined && sent.state === 'pending') orderInputs.set(sent.id, input);
  try {
    return await routed(db, held, sent, at, milliseconds, parse, here, connected);
  } finally {
    orderInputs.delete(sent.id);
  }
}

// The daily purge (#1846): an order answered more than ORDERS_KEPT_DAYS ago, but those of the current epoch of a lease not
// released (worktreeRemoved reads them). The rows removed.
export const ORDERS_KEPT_DAYS = 30;
export const pruneOrders = (db: DatabaseSync, at: number): number =>
  Number(db.prepare(`DELETE FROM worker_orders WHERE state = 'done' AND done_at < ? AND NOT EXISTS (
    SELECT 1 FROM task_leases WHERE task_leases.task = worker_orders.task AND task_leases.epoch = worker_orders.epoch AND task_leases.state != 'released')`)
    .run(at - ORDERS_KEPT_DAYS * 86400).changes);

async function routed(db: DatabaseSync, held: Lease, sent: WorkerOrder, at: number, milliseconds: number, parse: (code: number, out: string) => PrimAnswer, here: () => OmacVersion, connected: boolean): Promise<PrimAnswer> {
  queued.emit(held.worker);
  if (!connected) return { outcome: 'done', result: { held: 'worker-offline', worker: held.worker }, error: '' };
  if (sent.name === 'task-start' && sent.state === 'pending' && startsWaiting(db, held.worker).includes(held.task) && startHeld(db, held.worker, at, here())) return { outcome: 'done', result: { held: 'worker-update', worker: held.worker }, error: '' };
  const answered = sent.state === 'done' ? sent : await awaitAnswer(db, sent.id, milliseconds);
  if (READ_ORDERS.has(sent.name)) db.prepare('DELETE FROM worker_orders WHERE id = ?').run(sent.id);
  if (!answered || answered.code === null) return { outcome: 'failed', result: {}, error: `the worker ${held.worker} did not answer in time`, timedOut: true };
  return parse(answered.code, answered.out);
}
