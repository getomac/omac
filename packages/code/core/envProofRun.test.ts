import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { tempDir } from '@omac/base/tempdir.ts';

const state = tempDir('omac-env-proof-run-');
delete process.env.OMAC_HOME;
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
process.env.OMAC_WORKERS = 'on';
const { STATE, db } = await import('@omac/base/state.ts');
const workers = await import('@omac/workers/workers.ts');
const { answerOrder, registerOrderAnswer } = await import('@omac/workers/relay.ts');
const { proofRow, proofState } = await import('./envProof.ts');
const { fingerprint, keep, validate } = await import('./envtrust.ts');
const { projectProof, proofAnswered, proofPass, startProof } = await import('./envProofRun.ts');
type Hands = import('./envProofRun.ts').ProofHands;
type Room = import('@omac/workers/workers.ts').Room;

const ROOT = '/srv/shop';
const DAY = 86400;
const text = { 'envproof.why.page_error': 'The page {page} answers an error {http}.', 'envproof.fix.page_error': 'Compare the variables.', 'envproof.note.full': '{machine} is short of memory', 'envproof.note.offline': '{machine} is offline', 'envproof.by_hand.service': 'Only when you ask: the shared database {name}.', 'envproof.by_hand.unknown': 'Only when you ask.', 'envproof.shot_why.timeout': 'the browser needed too long' };
let clock = 1_766_500_000;
let key = 'k1';
let shared: string | undefined = '';
let rooms: Room[] = [];
const prims: string[] = [];
const kept: Promise<void>[] = [];
const hands: Hands = {
  prim: async (name, args) => {
    prims.push(`${name} ${args[0]}`);
    return name === 'env-prove-brief' ? { outcome: 'done', result: { key, repo: 'acme/shop', base: 'origin/main', shared, settings: { PROJECT_DEV: 'vite' } }, error: '' }
      : { outcome: 'done', result: { ok: true, http: 200, page: '/' }, error: '' };
  },
  rooms: () => rooms, text: async () => text, clock: () => clock,
};
registerOrderAnswer('env-prove', (answer) => void kept.push(proofAnswered(answer, hands)));
const room = (machine: string, stateOf: Room['state'] = 'free'): Room => ({ machine, state: stateOf, why: '', availableMb: 8000, totalMb: 16000, agents: 0 });
const orders = () => (db().prepare("SELECT id, worker, args FROM worker_orders WHERE name = 'env-prove'").all() as { id: string; worker: string; args: string }[]);
const answer = async (result: unknown, code = 0) => {
  const [sent] = orders();
  const said = answerOrder(db(), STATE, sent.worker, { order: sent.id, epoch: 0, code, out: JSON.stringify(code === 0 ? { ok: true, result } : { ok: false, error: result }) }, clock);
  await Promise.all(kept.splice(0));
  return said;
};
const row = (machine = 'mac') => proofRow(db(), ROOT, machine)!;

beforeEach(() => {
  for (const table of ['env_proofs', 'worker_orders', 'task_leases', 'workers', 'project_settings']) db().prepare(`DELETE FROM ${table}`).run();
  db().prepare('INSERT INTO project_settings (root, label, settings, position) VALUES (?, ?, ?, 1)').run(ROOT, 'shop', '{}');
  for (const name of ['mac', 'tour']) workers.heartbeat(db(), name, { protocol: workers.PROTOCOL }, clock);
  db().prepare("INSERT INTO task_leases (task, worker, epoch, renewed_at, state) VALUES (?, 'local', 1, ?, 'released')").run(`${ROOT}#1`, clock - DAY);
  db().prepare("INSERT INTO worker_orders (id, worker, task, name, args, epoch, state, code, at, done_at) VALUES ('start-1', 'mac', ?, 'task-start', '[]', 1, 'done', 0, ?, ?)").run(`${ROOT}#1`, clock - DAY, clock - DAY);
  rooms = [room('mac'), room('tour')];
  prims.length = 0;
  key = 'k1';
  shared = '';
});

test('a project that had a task lately is tried by itself, once, on its worker; the capture reaches the disk, never omac.db', async () => {
  assert.equal(await proofPass(hands), `${ROOT} mac`);
  assert.deepEqual(orders().map((order) => [order.worker, JSON.parse(order.args)]), [['mac', [ROOT, 'acme/shop', 'origin/main', '{"PROJECT_DEV":"vite"}', '', '']]]);
  assert.equal(await proofPass(hands), '', 'one at a time');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  assert.equal(await answer({ ok: true, http: 200, page: '/', shot: png.toString('base64') }), true);
  assert.equal(proofState(row(), clock), 'ready');
  assert.deepEqual(fs.readFileSync(path.join(STATE, 'env-proof', 'shots', row().shot)), png);
  assert.deepEqual(orders(), []);
  assert.ok(!JSON.stringify(row()).includes(png.toString('base64')));
  clock += 2 * DAY;
  assert.equal(await proofPass(hands), '', 'nothing changed');
  key = 'k2';
  assert.equal(await proofPass(hands), `${ROOT} mac`, 'its environment changed');
});

test('a project at rest, a worker without room and the same day are left alone', async () => {
  rooms = [room('mac', 'full'), room('tour')];
  assert.equal(await proofPass(hands), '');
  rooms = [room('mac')];
  db().prepare("UPDATE worker_orders SET at = ? WHERE name = 'task-start'").run(clock - 20 * DAY);
  assert.equal(await proofPass(hands), '');
  db().prepare("UPDATE worker_orders SET at = ? WHERE name = 'task-start'").run(clock);
  await proofPass(hands);
  await answer({ ok: false, reason: 'page_error', http: 503, page: '/dashboard' });
  key = 'k2';
  clock += 3600;
  assert.equal(await proofPass(hands), '', 'tried today already');
});

test('asked for, a trial runs at once; its failure says why', async () => {
  await startProof(ROOT, 'mac', hands);
  await assert.rejects(startProof(ROOT, 'mac', hands), /under way/);
  await assert.rejects(startProof(ROOT, 'tour', hands), /do not run on tour/);
  await answer({ ok: false, reason: 'page_error', http: 503, page: '/dashboard' });
  const [view] = (await projectProof(ROOT, false, hands))!.machines;
  assert.deepEqual([view.state, view.why, view.fix], ['repair', 'The page /dashboard answers an error 503.', 'Compare the variables.']);
});

test('a .omac.yml nobody validated, or changed since, is said ignored; not one validated, nor beside an environment omac keeps', async () => {
  const dir = tempDir('omac-env-proof-yml-');
  db().prepare('INSERT INTO project_settings (root, label, settings, position) VALUES (?, ?, ?, 2)').run(dir, 'landing', '{}');
  const ignored = async () => (await projectProof(dir, false, hands))!.ignoredFile;
  const yml = path.join(dir, '.omac.yml');
  const FILE = 'version: 1\nprocesses: {web: {command: npm start}}\n';
  assert.equal(await ignored(), false, 'no file');
  fs.writeFileSync(yml, FILE);
  assert.equal(await ignored(), true, 'never validated');
  validate(db(), STATE, dir, FILE, fingerprint(FILE), clock);
  assert.equal(await ignored(), false, 'validated');
  fs.writeFileSync(yml, `${FILE}test: npm test\n`);
  assert.equal(await ignored(), true, 'changed since');
  keep(db(), STATE, dir, FILE, clock);
  assert.equal(await ignored(), false, 'omac keeps its own');
  db().prepare('DELETE FROM env_kept').run();
  fs.renameSync(yml, path.join(dir, 'elsewhere.yml'));
  fs.symlinkSync(path.join(dir, 'elsewhere.yml'), yml);
  assert.equal(await ignored(), false, 'a link is no file of the project');
});

test('a machine offline or short of memory keeps the last proof and says it', async () => {
  rooms = [room('mac', 'none')];
  await startProof(ROOT, 'mac', hands);
  assert.deepEqual(orders(), []);
  assert.equal((await projectProof(ROOT, false, hands))!.machines[0].note, 'mac is offline');
  rooms = [room('mac')];
  await startProof(ROOT, 'mac', hands);
  await answer({ held: 'full' });
  const [view] = (await projectProof(ROOT, false, hands))!.machines;
  assert.deepEqual([view.state, view.note], ['never', 'mac is short of memory']);
});

test('a worker too old for the order says so', async () => {
  await startProof(ROOT, 'mac', hands);
  await answer('refused: env-prove is not an order a worker runs', 2);
  assert.equal(JSON.parse(row().result).reason, 'omac_old');
});

test('a change just saved makes the proof old on the settings page', async () => {
  await startProof(ROOT, 'mac', hands);
  await answer({ ok: true });
  key = 'k2';
  assert.equal((await projectProof(ROOT, false, hands))!.machines[0].state, 'ready');
  assert.equal((await projectProof(ROOT, true, hands))!.machines[0].state, 'old');
});

test('without a worker this machine tries, when asked only; beside one, never', async () => {
  rooms = [];
  assert.equal(await proofPass(hands), '');
  await startProof(ROOT, 'local', hands);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(proofState(row('local'), clock), 'ready');
  rooms = [room('mac')];
  await assert.rejects(startProof(ROOT, 'local', hands), /do not run on local/);
});

test('the .env files are given to the worker that runs the order, for its project, until it answers', async () => {
  await startProof(ROOT, 'mac', hands);
  const [{ id }] = orders();
  assert.equal(workers.machineOrder(db(), 'mac', id, ROOT).args[0], ROOT);
  assert.throws(() => workers.machineOrder(db(), 'tour', id, ROOT), /not an order/);
  assert.throws(() => workers.machineOrder(db(), 'mac', id, '/srv/other'), /not an order/);
  await answer({ ok: true });
  assert.throws(() => workers.machineOrder(db(), 'mac', id, ROOT), /not an order/);
});

test('a setup that may write in a shared database leaves the trials to the user, who is told why; asked for, it runs', async () => {
  shared = 'service:db';
  assert.equal(await proofPass(hands), '');
  assert.deepEqual(orders(), []);
  const view = async () => (await projectProof(ROOT, false, hands))!.machines[0];
  assert.deepEqual([(await view()).state, (await view()).byHand], ['never', 'Only when you ask: the shared database db.']);
  await startProof(ROOT, 'mac', hands);
  assert.equal(orders().length, 1);
  await answer({ ok: false, reason: 'page_error', http: 503 });
  clock += 3 * DAY;
  key = 'k2';
  db().prepare("UPDATE worker_orders SET at = ? WHERE name = 'task-start'").run(clock);
  assert.equal(await proofPass(hands), '', 'neither changed nor failed starts it again');
  shared = undefined;
  assert.equal(await proofPass(hands), '', 'not said: in doubt');
  assert.equal((await view()).byHand, 'Only when you ask.');
  shared = '';
  assert.equal(await proofPass(hands), `${ROOT} mac`, 'its setup writes nowhere shared any more');
});

test('a page that answers is ready without its capture, which says why it is missing', async () => {
  await startProof(ROOT, 'mac', hands);
  await answer({ ok: true, http: 200, page: '/', shotWhy: 'timeout' });
  const [view] = (await projectProof(ROOT, false, hands))!.machines;
  assert.deepEqual([view.state, view.shot, view.shotWhy], ['ready', '', 'the browser needed too long']);
});
