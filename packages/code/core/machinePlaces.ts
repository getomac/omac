// omac — the room of each machine for the loop (#1203, docs/WORKERS.md § 7): how many agents it runs, its limit and whether
// it is full by the memory rule (#1202). placesOf is pure; machinePlaces reads them for a pass of the loop
// (packages/code/core/loopPass.ts), which gives them to decide (packages/code/core/loop.ts).
//
// An agent of a machine is a task there (its `worker`, '-' for this server) as the queue counts it (buildQueue,
// packages/code/core/observe.ts): not a main checkout nor parked, waiting on you, at work or with a live agent. A row of the
// loop started but whose task is not seen yet is counted on its machine, and a worker has at least the tasks of its leases
// (waiting ones included): a start in progress takes its place. Routines and companions are not tasks: they never count.

import type { DatabaseSync } from 'node:sqlite';
import type { MachineLoad } from '@omac/base/health.ts';
import { HERE, enabled as workersEnabled, leasedAgents, machineRooms, omacVersion, workerLimits, type Room } from '@omac/workers/workers.ts';
import type { Place } from './loop.ts';

export type Counted = {
  tasks: Record<string, string>[];
  starting: string[];
  leased: Map<string, number>;
  limits: Map<string, number>;
  localLimit: number | null;
  full: Map<string, string>;
};

const machineOfTask = (task: Record<string, string>) => (task.worker && task.worker !== '-' ? task.worker : HERE);
export const countsAsAgent = (task: Record<string, string>) =>
  task.main !== '1' && task.stage !== 'parked' && (task.stage === 'toi' || task.stage === 'working' || (!!task.agent && task.agent !== '-'));

export function placesOf({ tasks, starting, leased, limits, localLimit, full }: Counted): Record<string, Place> {
  const agents = new Map<string, number>();
  const add = (machine: string) => agents.set(machine, (agents.get(machine) ?? 0) + 1);
  for (const task of tasks) if (countsAsAgent(task)) add(machineOfTask(task));
  for (const machine of starting) add(machine);
  for (const [worker, held] of leased) if (worker !== HERE && held > (agents.get(worker) ?? 0)) agents.set(worker, held);
  const machines = new Set([HERE, ...agents.keys(), ...limits.keys(), ...full.keys()]);
  return Object.fromEntries([...machines].map((machine) => {
    const limit = machine === HERE ? localLimit : limits.get(machine) ?? null;
    return [machine, { agents: agents.get(machine) ?? 0, limit: limit && limit > 0 ? limit : null, full: full.has(machine), why: full.get(machine) ?? '' }];
  }));
}

type ReadLoad = () => Promise<MachineLoad | null>;
let readLocalLoad: ReadLoad = async () => (await (await import('@omac/base/healthRoute.ts')).currentHealth()).load;
// Tests say whether this server is full themselves (tests/loop-core.ts).
export const localLoadWith = (read: ReadLoad) => {
  readLocalLoad = read;
};

type ReadRooms = (db: DatabaseSync, at: number, load: MachineLoad | null) => Room[];
let readRooms: ReadRooms = (db, at, load) => machineRooms(db, at, omacVersion(), { load, agents: 0 });
// Tests give the rooms of the machines themselves (tests/loop-core.ts: world LOOP_TEST_WORKERS).
export const roomsWith = (read: ReadRooms) => {
  readRooms = read;
};

// The rooms with the places of the pass (#1204): each machine's agents and limit as the loop counts them, this server full
// when its load says so. Pure: the loop merges them again after each start it decides.
export const roomsWithPlaces = (rooms: Room[], places: Record<string, Place>): Room[] => rooms.map((room) => {
  const place = places[room.machine];
  if (!place) return room;
  return { ...room, agents: place.agents, limit: place.limit, ...(place.full ? { state: 'full' as const, why: place.why } : {}) };
});

// The places of a pass: TASKS the tasks the pass read, STARTING the machines of the rows started whose task is not seen yet.
// With workers on, the rooms of every machine too, this server first: null without a paired worker (nothing to place on).
export async function placesAndRooms(db: DatabaseSync, at: number, tasks: Record<string, string>[], starting: string[], localLimit: number | null): Promise<{ places: Record<string, Place>; rooms: Room[] | null }> {
  const load = await readLocalLoad().catch(() => null);
  const full = new Map<string, string>();
  if (load?.full) full.set(HERE, load.why || 'the machine is full');
  let leased = new Map<string, number>();
  let limits = new Map<string, number>();
  let rooms: Room[] | null = null;
  if (workersEnabled()) {
    leased = leasedAgents(db);
    limits = workerLimits(db);
    const all = readRooms(db, at, load);
    for (const room of all.slice(1)) if (room.state === 'full') full.set(room.machine, room.why);
    if (all.length > 1) rooms = all;
  }
  return { places: placesOf({ tasks, starting, leased, limits, localLimit, full }), rooms };
}

export async function machinePlaces(db: DatabaseSync, at: number, tasks: Record<string, string>[], starting: string[], localLimit: number | null): Promise<Record<string, Place>> {
  return (await placesAndRooms(db, at, tasks, starting, localLimit)).places;
}
