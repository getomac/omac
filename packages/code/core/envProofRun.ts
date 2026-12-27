// omac — the trials of the projects' environments (#2059, docs/ENVIRONMENTS.md § 10): which machine tries, when, and what is done
// of its answer. A trial is asked by the user (startProof), or by the pass env-proof for a project that had a task lately
// (proofPass): one at a time, on a worker that has room, never when its setup may write in a database others use (sharedData.ts). It is an order of no task (env-prove): the pass never waits for it,
// and its answer is kept even when this server restarted meanwhile. Without any worker, this machine tries, when asked only.
// The state and its rules: envProof.ts.

import { randomBytes } from 'node:crypto';
import { parsePrim, prim, type PrimAnswer } from '@omac/base/prim.ts';
import { knownProject, projectWorker } from '@omac/base/projects.ts';
import { Refused, STATE, catalog, db, now } from '@omac/base/state.ts';
import type { OrderAnswer } from '@omac/workers/relay.ts';
import { HERE, PROVE_SECONDS, askMachine, enabled, machineRooms, omacVersion, type Room } from '@omac/workers/workers.ts';
import {
  anyRunning, beginProof, endLost, endProof, holdProof, machineLabel, proofDue, proofMachines, proofRow, proofRows, proofView, running, seeKey, startedLately,
  type ProofView,
} from './envProof.ts';
import { repoFileIgnored } from './envtrust.ts';

const DAY = 86400;

export type ProofHands = {
  prim: (name: 'env-prove' | 'env-prove-brief', args: string[], seconds: number) => Promise<PrimAnswer>;
  rooms: () => Room[];
  text: () => Promise<Record<string, string>>;
  clock: () => number;
};
const HANDS: ProofHands = {
  prim: (name, args, seconds) => prim(name, args, {}, seconds),
  rooms: () => (enabled() ? machineRooms(db(), now(), omacVersion(), { load: null, agents: 0 }).slice(1) : []),
  text: async () => (await catalog()).text,
  clock: now,
};

type Brief = { key: string; repo: string; base: string; shared?: string; settings: Record<string, string>; project?: string; role?: string };

// What its setup may write in that others use; not said, in doubt.
const sharedOf = (brief: Brief) => brief.shared ?? 'unsure:';

async function briefOf(root: string, hands: ProofHands): Promise<Brief> {
  const answer = await hands.prim('env-prove-brief', [root], 60);
  if (answer.outcome !== 'done' || typeof answer.result.key !== 'string') throw new Refused(answer.error || 'could not read the environment of the project');
  return answer.result as unknown as Brief;
}

// The machines ROOT is tried on now; the workers with the most free memory first.
function machinesOf(root: string, hands: ProofHands): string[] {
  const workers = [...hands.rooms()].sort((a, b) => Number(b.state === 'free') - Number(a.state === 'free') || (b.availableMb ?? -1) - (a.availableMb ?? -1) || a.machine.localeCompare(b.machine));
  return proofMachines({ imposed: projectWorker(db(), root), used: startedLately(db(), hands.clock()).filter((row) => row.root === root).map((row) => row.worker), workers: workers.map((room) => room.machine) });
}

async function launch(root: string, machine: string, brief: Brief, auto: boolean, hands: ProofHands) {
  const at = hands.clock();
  const order = `env-prove-${randomBytes(8).toString('hex')}`;
  const args = [root, brief.repo, brief.base, JSON.stringify(brief.settings), brief.project ?? '', brief.role ?? ''];
  seeKey(db(), root, [machine], brief.key, sharedOf(brief));
  beginProof(db(), root, machine, { key: brief.key, order, auto, now: at });
  if (machine !== HERE) return void askMachine(db(), machine, order, 'env-prove', args, at);
  void hands.prim('env-prove', args, PROVE_SECONDS + 30).then((answer) => keep(root, machine, order, answer, hands))
    .catch((error) => console.error(`omac: the trial of ${root} was not kept: ${(error as Error).message}`));
}

async function keep(root: string, machine: string, order: string, answer: PrimAnswer, hands: ProofHands) {
  if (answer.outcome === 'done' && answer.result.held === 'full') {
    if (proofRow(db(), root, machine)?.running_order === order) holdProof(db(), root, machine, 'full');
    return;
  }
  const { shot, ...result } = answer.result;
  const said = answer.outcome === 'done' ? result : { ok: false, reason: answer.outcome === 'refused' && /is not an order/.test(answer.error) ? 'omac_old' : 'failed' };
  endProof(db(), STATE, root, machine, order, said, typeof shot === 'string' ? Buffer.from(shot, 'base64') : null, hands.clock());
}

export const proofAnswered = (answer: OrderAnswer, hands: ProofHands = HANDS) =>
  keep(answer.args[0], answer.worker, answer.id, parsePrim(answer.code, answer.out), hands);

// The user asks for a trial of ROOT on MACHINE: refused while one runs there; a worker that is offline leaves its last proof
// and says so rather than keep the order for later.
export async function startProof(root: string, machine: string, hands: ProofHands = HANDS): Promise<void> {
  if (!knownProject(db(), root)) throw new Refused('no such project');
  if (!machinesOf(root, hands).includes(machine)) throw new Refused(`the tasks of this project do not run on ${machine}`);
  const row = proofRow(db(), root, machine);
  if (row && running(row, hands.clock())) throw new Refused('a try is under way');
  const room = hands.rooms().find((one) => one.machine === machine);
  if (room?.state === 'none') return holdProof(db(), root, machine, 'offline');
  if (room?.state === 'full') return holdProof(db(), root, machine, 'full');
  await launch(root, machine, await briefOf(root, hands), false, hands);
}

// What the cockpit shows of ROOT, a line per machine; FRESH reads its environment again first (the settings page), so that a
// change just saved makes the proof old at once.
// IGNOREDFILE: its .omac.yml waits for the user (repoFileIgnored), so a trial that fails did not use it.
export type ProjectProof = { root: string; machines: ProofView[]; here: boolean; ignoredFile: boolean };
export async function projectProof(root: string, fresh = false, hands: ProofHands = HANDS): Promise<ProjectProof | null> {
  if (!knownProject(db(), root)) return null;
  const machines = machinesOf(root, hands);
  if (fresh && machines.length) await briefOf(root, hands).then((brief) => seeKey(db(), root, machines, brief.key, sharedOf(brief)), () => undefined);
  const text = await hands.text();
  const views = proofRows(db(), root, machines).map((row) => proofView(row, text, hands.clock()))
    .map((view) => ({ ...view, note: view.note ? (text['envproof.note.' + view.note] ?? '').replaceAll('{machine}', view.label) : '' }));
  return { root, machines: views, here: !machines.length, ignoredFile: repoFileIgnored(db(), root) };
}

// The proof of ROOT on MACHINE for what an agent or a merge card is told; null when it was never tried.
export async function toldProof(root: string, machine: string, hands: ProofHands = HANDS): Promise<(ProofView & { label: string }) | null> {
  const row = proofRow(db(), root, machine);
  if (!row || row.at === null) return null;
  const text = await hands.text();
  return { ...proofView(row, text, hands.clock()), label: machineLabel(machine, text) };
}

const activeRoots = (at: number): string[] =>
  [...new Set(startedLately(db(), at).map((row) => row.root))].filter((root) => knownProject(db(), root));

// One trial at most by pass, none while one runs. A machine without room is asked again at a later pass.
export async function proofPass(hands: ProofHands = HANDS): Promise<string> {
  const at = hands.clock();
  endLost(db(), STATE, at);
  const rooms = hands.rooms();
  if (!rooms.length || anyRunning(db(), at)) return '';
  const free = new Set(rooms.filter((room) => room.state === 'free').map((room) => room.machine));
  for (const root of activeRoots(at)) {
    const machines = machinesOf(root, hands).filter((machine) => free.has(machine));
    const waiting = proofRows(db(), root, machines).filter((row) => row.auto_at === null || at - row.auto_at >= DAY);
    if (!waiting.length) continue;
    let brief: Brief;
    try {
      brief = await briefOf(root, hands);
    } catch {
      continue;
    }
    seeKey(db(), root, machines, brief.key, sharedOf(brief));
    const due = proofRows(db(), root, machines).find((row) => proofDue(row, at));
    if (!due) continue;
    await launch(root, due.machine, brief, true, hands);
    return `${root} ${due.machine}`;
  }
  return '';
}
