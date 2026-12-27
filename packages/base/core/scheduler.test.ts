import { tempDir } from './tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const state = tempDir('omac-scheduler-');
const bin = path.join(state, 'omac');
const calls = path.join(state, 'calls');
// The fake omac notes each tick when it starts and when it ends, and takes its time or fails when
// asked to (SLEEP_<worker> seconds, EXIT_<worker> code).
const ends = path.join(state, 'ends');
fs.writeFileSync(bin, `#!/bin/sh
echo "$*" >> "${calls}"
eval "[ -z \\\${CHILD_$2:-} ]" || { echo "output of $2"; sleep 30 & echo $! > "${state}/child.pid"; }
[ "$2" != observe ] || [ -z "\${OMAC_OBSERVE_FACTS:-}" ] || { printf '%b' "\${FACTS:-}" > "\$OMAC_OBSERVE_FACTS"; echo "seq \$OMAC_COLLECT_SEQ" >> "${calls}"; }
eval "sleep \\\${SLEEP_$2:-0}"
echo "$2" >> "${ends}"
eval "exit \\\${EXIT_$2:-0}"
`, { mode: 0o755 });
process.env.OMAC_SERVE_BIN = bin;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { Scheduler, registerPass } = await import('./scheduler.ts');
const { db } = await import('./state.ts');
const { put } = await import('./put.ts');
const { tableRows } = await import('./store.ts');

const ticks = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf-8').trim().split('\n').filter(Boolean) : []);
const realSetTimeout = setTimeout;
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 200 && !check(); tries++) await new Promise((resolve) => realSetTimeout(resolve, 25));
  assert.ok(check());
};
const parts = (every = 3600) => [
  { name: 'agents', every, timeout: 10, lane: 'agents' as const, then: ['loop'], args: () => ['tick', 'agents', '1'] },
  { name: 'loop', every, timeout: 10, lane: 'agents' as const, atStart: false as const, args: () => ['tick', 'loop'] },
  { name: 'quotas', every, timeout: 10, args: () => ['tick', 'quotas'] },
  { name: 'maintenance', every, timeout: 1, args: () => ['tick', 'maintenance'] },
  { name: 'relay', every: 0, timeout: 10, args: () => ['tick', 'net', 'relay'] },
];
const row = (name: string) => ({ ...(db().prepare('SELECT runs, last_trigger, last_code FROM scheduler_tasks WHERE name = ?').get(name) as Record<string, unknown>) });
fs.mkdirSync(path.join(state, 'agents'), { recursive: true });
const reset = () => {
  for (const file of [calls, ends, path.join(state, 'scheduler.beat'), path.join(state, 'scheduler-timeouts.tsv')]) fs.rmSync(file, { force: true });
  db().prepare('DELETE FROM scheduler_tasks').run();
};
const ended = () => (fs.existsSync(ends) ? fs.readFileSync(ends, 'utf-8').trim().split('\n').filter(Boolean) : []);

test('the agents worker starts at once, the loop follows it, the beat and the rows kept', async () => {
  reset();
  const scheduler = new Scheduler(parts());
  scheduler.start();
  await until(() => fs.existsSync(path.join(state, 'scheduler.beat')) && ended().includes('loop'));
  await scheduler.idle();
  scheduler.stop();
  assert.deepEqual(ticks().filter((tick) => tick !== 'tick quotas' && tick !== 'tick maintenance'), ['tick agents 1', 'tick loop']);
  assert.deepEqual(row('agents'), { runs: 1, last_trigger: 'start', last_code: 0 });
  assert.deepEqual(row('loop'), { runs: 1, last_trigger: 'agents', last_code: 0 });
});

test('a worker asked while it runs runs once more after, never twice at once', async () => {
  reset();
  process.env.SLEEP_agents = '0.3';
  const scheduler = new Scheduler(parts());
  for (let i = 0; i < 5; i++) scheduler.trigger('agents', 'test');
  await until(() => ticks().includes('tick agents 1'));
  for (let i = 0; i < 5; i++) scheduler.trigger('agents', 'test');
  await until(() => ticks().filter((tick) => tick === 'tick agents 1').length === 2);
  await scheduler.idle();
  delete process.env.SLEEP_agents;
  assert.deepEqual(ticks().filter((tick) => tick === 'tick agents 1'), ['tick agents 1', 'tick agents 1']);
  assert.equal(ended().filter((name) => name === 'agents').length, 2);
});

test('an agent event is recorded and the loop ran before slow quotas and maintenance end', async () => {
  reset();
  process.env.SLEEP_quotas = '1.5';
  process.env.SLEEP_maintenance = '1.5';
  const scheduler = new Scheduler(parts());
  scheduler.trigger('quotas', 'test');
  scheduler.trigger('maintenance', 'test');
  await until(() => ticks().includes('tick quotas') && ticks().includes('tick maintenance'));
  scheduler.trigger('agents', 'hook');
  await until(() => ended().includes('agents') && ended().includes('loop'));
  assert.ok(!ended().includes('quotas'));
  assert.ok(!ended().includes('maintenance'));
  assert.ok(ended().indexOf('agents') < ended().indexOf('loop'));
  await scheduler.idle();
  scheduler.stop();
  delete process.env.SLEEP_quotas;
  delete process.env.SLEEP_maintenance;
});

test('a failing or hanging worker is observable and stops neither the others nor its next run', async () => {
  reset();
  process.env.EXIT_quotas = '3';
  process.env.SLEEP_maintenance = '5';
  const scheduler = new Scheduler(parts());
  scheduler.start();
  scheduler.trigger('quotas', 'test');
  await until(() => ended().includes('loop') && ended().includes('quotas'));
  await until(() => row('maintenance').last_code === 124);
  assert.equal(row('quotas').last_code, 3);
  assert.match(fs.readFileSync(path.join(state, 'scheduler-timeouts.tsv'), 'utf-8'), /^\d+\tmaintenance\t1\t(\d+|-)\t\d+\.\d\d\t\S.*\n$/);
  assert.equal(row('agents').last_code, 0);
  delete process.env.EXIT_quotas;
  delete process.env.SLEEP_maintenance;
  scheduler.trigger('quotas', 'again');
  await until(() => row('quotas').last_code === 0);
  scheduler.trigger('maintenance', 'again');
  await until(() => row('maintenance').runs === 2);
  assert.equal(row('maintenance').last_code, 0);
  scheduler.stop();
});

test('the beat is kept from the first agents pass on, whatever it returns, and the loop is not asked after a failure', async () => {
  reset();
  process.env.EXIT_agents = '1';
  const scheduler = new Scheduler(parts());
  scheduler.start();
  await until(() => fs.existsSync(path.join(state, 'scheduler.beat')));
  await scheduler.idle();
  scheduler.stop();
  delete process.env.EXIT_agents;
  assert.equal(row('agents').last_code, 1);
  assert.ok(!ticks().includes('tick loop'));
});

test('a beat that cannot be written stops neither the process nor the next worker', async () => {
  reset();
  const beat = path.join(state, 'scheduler.beat');
  fs.mkdirSync(beat);
  const scheduler = new Scheduler(parts());
  scheduler.start();
  await until(() => ended().includes('loop'));
  scheduler.stop();
  fs.rmSync(beat, { recursive: true });
});

test('a GitHub sync and an agent hook each trigger their worker', async () => {
  reset();
  const scheduler = new Scheduler(parts());
  scheduler.start();
  await until(() => ended().includes('loop'));
  await scheduler.idle();
  fs.rmSync(calls, { force: true });
  fs.writeFileSync(path.join(state, 'github.synced'), '');
  await until(() => ticks().includes('tick net relay'));
  fs.writeFileSync(path.join(state, 'agents', 'shop-12'), 'blocked 1700000000\n');
  await until(() => ticks().includes('tick agents 1') && ticks().includes('tick loop'));
  scheduler.stop();
});

test('the safety net runs a worker at its cadence', async () => {
  reset();
  db().prepare("INSERT INTO scheduler_tasks (name, every_seconds) VALUES ('quotas', 1)").run();
  const scheduler = new Scheduler(parts(1));
  scheduler.start();
  await until(() => ticks().filter((tick) => tick === 'tick quotas').length >= 2);
  scheduler.stop();
});

test("a cadence left by an older omac gives way to the task's, its counts started again", () => {
  reset();
  db().prepare("INSERT INTO scheduler_tasks (name, every_seconds, runs, skips, procs, since) VALUES ('quotas', 15, 900, 3, 60000, 1), ('agents', 3600, 7, 0, 70, 1)").run();
  const scheduler = new Scheduler(parts());
  scheduler.start();
  scheduler.stop();
  const cadence = (name: string) => db().prepare('SELECT every_seconds, runs, skips, procs, since FROM scheduler_tasks WHERE name = ?').get(name) as Record<string, number | null>;
  const quotas = cadence('quotas');
  assert.deepEqual([quotas.every_seconds, quotas.runs, quotas.skips, quotas.procs], [3600, 0, 0, null]);
  assert.ok(Number(quotas.since) > 1);
  assert.deepEqual({ ...cadence('agents') }, { every_seconds: 3600, runs: 7, skips: 0, procs: 70, since: 1 });
});

test('a worker killed by its timeout keeps its output and leaves no child behind', async () => {
  reset();
  fs.rmSync(path.join(state, 'child.pid'), { force: true });
  process.env.CHILD_maintenance = '1';
  process.env.SLEEP_maintenance = '5';
  const scheduler = new Scheduler(parts());
  scheduler.start();
  await until(() => row('maintenance').last_code === 124);
  scheduler.stop();
  delete process.env.CHILD_maintenance;
  delete process.env.SLEEP_maintenance;
  assert.match(fs.readFileSync(path.join(state, 'scheduler', 'maintenance.timeout.log'), 'utf-8'), /output of maintenance/);
  const childPid = Number(fs.readFileSync(path.join(state, 'child.pid'), 'utf-8'));
  await until(() => {
    try {
      process.kill(childPid, 0);
      return false;
    } catch {
      return true;
    }
  });
});

test('a loop stuck in a merge or a pull holds neither the agents nor the state observed', async () => {
  reset();
  process.env.SLEEP_loop = '5';
  const scheduler = new Scheduler([
    { name: 'agents', every: 3600, timeout: 10, lane: 'agents' as const, then: ['observe'], args: () => ['tick', 'agents', '1'] },
    { name: 'observe', every: 3600, timeout: 10, lane: 'agents' as const, atStart: false as const, then: ['loop'], args: () => ['tick', 'observe'] },
    { name: 'loop', every: 3600, timeout: 10, lane: 'loop' as const, atStart: false as const, args: () => ['tick', 'loop'] },
  ]);
  scheduler.start();
  await until(() => ticks().includes('tick loop'));
  scheduler.trigger('agents', 'hook');
  await until(() => ended().filter((name) => name === 'observe').length === 2);
  assert.deepEqual(ended().filter((name) => name === 'loop'), []);
  scheduler.stop();
  delete process.env.SLEEP_loop;
});

test('a tick is skipped only while its input has not changed, its pass is young, and no event forces it', async () => {
  reset();
  let fingerprint = 'a';
  let age = 3600;
  const scheduler = new Scheduler([{ name: 'observe', every: 3600, timeout: 10, args: () => ['tick', 'observe'], input: () => fingerprint, maxAge: () => age }]);
  scheduler.start();
  await scheduler.idle();
  assert.equal(ticks().filter((tick) => tick === 'tick observe').length, 1);
  scheduler.trigger('observe', 'every');
  await scheduler.idle();
  assert.equal(ticks().filter((tick) => tick === 'tick observe').length, 1, 'same input, young pass: skipped');
  assert.equal(Number(db().prepare("SELECT skips FROM scheduler_tasks WHERE name = 'observe'").get()?.skips), 1);
  fingerprint = 'b';
  scheduler.trigger('observe', 'every');
  await scheduler.idle();
  assert.equal(ticks().filter((tick) => tick === 'tick observe').length, 2, 'input changed: run');
  age = 0;
  scheduler.trigger('observe', 'every');
  await scheduler.idle();
  assert.equal(ticks().filter((tick) => tick === 'tick observe').length, 3, 'pass older than its max age: run');
  age = 3600;
  scheduler.trigger('observe', 'hook');
  await scheduler.idle();
  assert.equal(ticks().filter((tick) => tick === 'tick observe').length, 4, 'a hook always runs it');
  scheduler.stop();
});

test('a failed pass is not remembered, so the next trigger runs again', async () => {
  reset();
  process.env.EXIT_observe = '1';
  const scheduler = new Scheduler([{ name: 'observe', every: 3600, timeout: 10, args: () => ['tick', 'observe'], input: () => 'a', maxAge: () => 3600 }]);
  scheduler.trigger('observe', 'start');
  await scheduler.idle();
  scheduler.trigger('observe', 'every');
  await scheduler.idle();
  delete process.env.EXIT_observe;
  assert.equal(ticks().filter((tick) => tick === 'tick observe').length, 2);
});

test('a worker with a cooldown that its predecessor asks for again rests, unless an agent said something new', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const scheduler = new Scheduler([
    { name: 'agents', every: 3600, timeout: 10, lane: 'agents' as const, then: ['observe'], args: () => ['tick', 'agents', '1'] },
    { name: 'observe', every: 3600, timeout: 10, lane: 'agents' as const, atStart: false as const, cooldown: 15, args: () => ['tick', 'observe'] },
  ]);
  const observed = () => ended().filter((name) => name === 'observe').length;
  const pass = async (why: string, urgent = false) => {
    const before = ended().filter((name) => name === 'agents').length;
    scheduler.trigger('agents', why, urgent);
    await until(() => ended().filter((name) => name === 'agents').length === before + 1);
    await scheduler.idle();
  };
  await pass('every');
  assert.equal(observed(), 1);
  await pass('every');
  await pass('every');
  assert.equal(observed(), 1);
  t.mock.timers.tick(14_000);
  await scheduler.idle();
  assert.equal(observed(), 1);
  t.mock.timers.tick(1_000);
  await until(() => observed() === 2);
  await scheduler.idle();
  await pass('every');
  assert.equal(observed(), 2);
  await pass('hook', true);
  assert.equal(observed(), 3);
  t.mock.timers.tick(15_000);
  await scheduler.idle();
  assert.equal(observed(), 3);
  t.mock.timers.tick(15_000);
  scheduler.trigger('observe', 'every');
  await until(() => observed() === 4);
  await scheduler.idle();
  scheduler.stop();
});

test('an agent hook is urgent when its status word changes or it asks, not when it only writes again', async () => {
  reset();
  const scheduler = new Scheduler(parts());
  const asked: [string, string, boolean][] = [];
  scheduler.trigger = (name: string, why: string, urgent = false) => void asked.push([name, why, urgent]);
  scheduler.start();
  const agents = path.join(state, 'agents');
  const heard = async (file: string, text: string) => {
    asked.length = 0;
    fs.writeFileSync(path.join(agents, file), text);
    await until(() => asked.some(([name]) => name === 'agents'));
    return asked.filter(([name]) => name === 'agents').some(([, , urgent]) => urgent);
  };
  assert.equal(await heard('shop-7', 'working 1700000000 s 1 1 hook\n'), true);
  assert.equal(await heard('shop-7', 'working 1700000001 s 1 2 hook\n'), false);
  assert.equal(await heard('shop-7.prompt', '1700000002\n'), false);
  assert.equal(await heard('shop-7', 'blocked 1700000003 s 1 3 hook\n'), true);
  assert.equal(await heard('shop-7.ask', 'question\tWhich one?\n'), true);
  scheduler.stop();
  for (const file of ['shop-7', 'shop-7.prompt', 'shop-7.ask']) fs.rmSync(path.join(agents, file), { force: true });
});

test('a task branch that moves rebuilds the state at once, and asks GitHub again when it moved there', () => {
  reset();
  const repo = path.join(state, 'repo');
  const checkout = path.join(state, 'shop-7');
  const common = path.join(repo, '.git');
  fs.mkdirSync(path.join(common, 'worktrees', 'shop-7'), { recursive: true });
  fs.mkdirSync(path.join(common, 'refs', 'heads'), { recursive: true });
  fs.mkdirSync(path.join(common, 'refs', 'remotes', 'origin'), { recursive: true });
  fs.writeFileSync(path.join(common, 'worktrees', 'shop-7', 'commondir'), '../..\n');
  fs.mkdirSync(checkout, { recursive: true });
  fs.writeFileSync(path.join(checkout, '.git'), `gitdir: ${path.join(common, 'worktrees', 'shop-7')}\n`);
  fs.writeFileSync(path.join(common, 'refs', 'heads', 'fix-7'), 'a\n');
  const request = path.join(state, 'github.request');
  put(state, 'tasks', `stage\tproject\troot\tpath\tbranch\nship\tshop\t${repo}\t${checkout}\tfix-7\n`, 100);
  fs.rmSync(request, { force: true });
  const scheduler = new Scheduler(parts());
  const asked: [string, string, boolean][] = [];
  scheduler.trigger = (name: string, why: string, urgent = false) => void asked.push([name, why, urgent]);
  const moved = (scheduler as unknown as { branchesMoved: () => void }).branchesMoved.bind(scheduler);
  const bump = (file: string, text: string, at: number) => {
    fs.writeFileSync(file, text);
    fs.utimesSync(file, at, at);
  };
  try {
    moved();
    moved();
    assert.deepEqual(asked, [], 'nothing moved since the first look');
    bump(path.join(common, 'refs', 'heads', 'fix-7'), 'b\n', 1_800_000_000);
    moved();
    assert.deepEqual(asked, [['observe', 'git', true]]);
    assert.equal(fs.existsSync(request), false, 'a commit is not news for GitHub');
    bump(path.join(common, 'refs', 'remotes', 'origin', 'fix-7'), 'b\n', 1_800_000_001);
    moved();
    assert.deepEqual(asked.at(-1), ['observe', 'git', true]);
    assert.equal(fs.existsSync(request), true, 'a push asks GitHub for the PR again');
  } finally {
    put(state, 'tasks', '', 100);
    fs.rmSync(request, { force: true });
  }
});

test('a pass another brick registers runs in the process: the worker itself, the facts its tick wrote, an agent\'s file', async () => {
  reset();
  const seen: string[] = [];
  registerPass('mine', { run: async () => (seen.push('run'), 0) });
  registerPass('facts', { facts: (text) => void seen.push(`facts ${text.trim()}`) });
  registerPass('agents', { agentFile: (name) => void seen.push(`agent ${name}`) });
  process.env.FACTS = 'one\\n';
  const scheduler = new Scheduler([
    { name: 'mine', every: 3600, timeout: 10, args: () => [] },
    { name: 'facts', every: 3600, timeout: 10, args: () => ['tick', 'observe'], observe: true as const },
    { name: 'agents', every: 3600, timeout: 10, lane: 'agents' as const, args: () => ['tick', 'agents', '1'] },
  ]);
  scheduler.start();
  await until(() => seen.includes('run') && seen.includes('facts one') && ended().includes('agents'));
  fs.writeFileSync(path.join(state, 'agents', 'shop-c'), 'working 1700000000\n');
  await until(() => seen.includes('agent shop-c'));
  scheduler.stop();
  delete process.env.FACTS;
  await scheduler.idle();
  assert.ok(!ticks().includes('tick mine'), 'a registered worker runs in the process, not as a tick');
});

test('a worker run in the process and killed by its timeout leaves its last step in <name>.timeout.log (#1418)', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let stepped = false;
  registerPass('inproc', { run: (step) => (step('/w/shop #7: projects'), step('/w/shop #7: review'), (stepped = true), new Promise<number>(() => {})) });
  const scheduler = new Scheduler([{ name: 'inproc', every: 3600, timeout: 120, args: () => [] }]);
  scheduler.start();
  await until(() => stepped);
  t.mock.timers.tick(120_000);
  await until(() => row('inproc').last_code === 124);
  scheduler.stop();
  assert.equal(fs.readFileSync(path.join(state, 'scheduler', 'inproc.timeout.log'), 'utf-8'), '/w/shop #7: review\n');
});
