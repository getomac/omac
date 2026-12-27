// The scheduler's passes that the code brick registers (packages/code/core/register.ts): an agent's word on its row (packages/agents/core/lane.ts),
// the state observed (packages/code/core/observe.ts).
import { tempDir } from '@omac/base/tempdir.ts';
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
const { Scheduler } = await import('@omac/base/scheduler.ts');
const { db } = await import('@omac/base/state.ts');
const { put } = await import('@omac/base/put.ts');
const { tableRows } = await import('@omac/base/store.ts');
await import('./register.ts');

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


test('a question on one task reaches its row while the loop is stuck, before any rebuild ran', async () => {
  reset();
  process.env.SLEEP_loop = '5';
  put(state, 'tasks', 'stage\tpath\tagent\tpane\tagent_status\tasks\tsource\theld\nworking\t/w/shop/b\tshop-b\tshop-b\tworking\t-\t-\t-\n', 100);
  const scheduler = new Scheduler(parts());
  scheduler.start();
  await until(() => ended().includes('agents') || ticks().includes('tick loop'));
  fs.writeFileSync(path.join(state, 'agents', 'shop-b.ask'), 'question\tWhich coupon?\n');
  fs.writeFileSync(path.join(state, 'agents', 'shop-b'), 'blocked 1700000000\n');
  await until(() => tableRows(db(), 'tasks').some((row) => row.stage === 'toi' && row.asks === 'Which coupon?'));
  assert.ok(!ended().includes('loop'), 'the loop had not ended');
  scheduler.stop();
  delete process.env.SLEEP_loop;
  await scheduler.idle();
});


test('the state observed: the bash reads the facts, the Core writes tasks, checkouts and queue into omac.db, then the bash tells what follows (#1378)', async () => {
  reset();
  process.env.FACTS = 'agent\\tworking\\t%1\\t/w/7-fix\\tclaude\\t\\tshop-7\\n'
    + 'project\\tshop\\t/r\\talice\\t1\\t\\t\\t\\t\\t\\t\\n'
    + 'checkout\\tshop\\t/r\\tmain\\tmain\\t0\\t0\\t0\\tabc\\t-\\t-\\n'
    + 'wtpath\\t/w/7-fix\\n'
    + 'wt\\tshop\\t/r\\t/r\\tmain\\t0\\t0\\t0\\t0\\t0\\t-\\tmain\\t-\\t-\\t-\\t-\\t-\\tabc\\n'
    + 'wt\\tshop\\t/r\\t/w/7-fix\\t7-fix\\t1\\t3\\t0\\t0\\t0\\t-\\t-\\t-\\t-\\t-\\t-\\t-\\tdef\\n'
    + 'limit\\t2\\nblocked\\t-\\n';
  const scheduler = new Scheduler([{ name: 'observe', every: 3600, timeout: 10, args: () => ['tick', 'observe'], observe: true as const }]);
  scheduler.trigger('observe', 'start');
  await until(() => ended().includes('observed'));
  await scheduler.idle();
  delete process.env.FACTS;
  assert.deepEqual(ticks().filter((tick) => !tick.startsWith('seq')), ['tick observe', 'tick observed']);
  assert.match(ticks().find((tick) => tick.startsWith('seq')) ?? '', /^seq [0-9]+$/, 'the collection the Core opened');
  const tasks = tableRows(db(), 'tasks');
  assert.deepEqual(tasks.map((row) => [row.path, row.stage, row.agent, row.orchestrator]), [['/w/7-fix', 'working', 'shop-7', '-'], ['/r', 'main', '-', '1']]);
  assert.equal(fs.existsSync(path.join(state, 'tasks.tsv')), false, 'no projection: omac.db is the one copy');
  assert.deepEqual(tableRows(db(), 'checkouts').map((row) => [row.root, row.origin]), [['/r', 'abc']]);
  assert.deepEqual(tableRows(db(), 'queue').map((row) => [row.root, row.running, row.limit]), [['/r', '1', '2'], ['-', '1', '2']]);
});

// #1872, #1870: omac delivered 12 and 14 and read the PRs since; the next collection brings 12's PR, none for 14. The
// pass run on that collection, before any tick of the bus, tells 12 delivered and 14 finished, never 12 finished.
test('after a delivery and a PR read, the collection that follows judges the end: delivered with its PR, finished without', async () => {
  reset();
  const { passEvents } = await import('./passes.ts');
  const { lookedTasks } = await import('./taskLook.ts');
  const { storedEnding } = await import('./endings.ts');
  const wt = (name: string) => `wt\\tshop\\t/r\\t/w/${name}\\t${name}\\t1\\t3\\t0\\t0\\t0\\t0\\t-\\t-\\t-\\t-\\t-\\t-\\tabc\\n`;
  const agent = (name: string, pane: string) => `agent\\tdone\\t${pane}\\t/w/${name}\\tclaude\\t\\tshop-${name}\\nsince\\tshop-${name}\\t\\t${Math.floor(Date.now() / 1000) - 50}\\t\\n`;
  const base = 'project\\tshop\\t/r\\talice\\t1\\t\\t\\t\\t\\t\\t\\n' + `wtpath\\t/w/12-fix\\nwtpath\\t/w/14-doc\\n${wt('12-fix')}${wt('14-doc')}${agent('12-fix', '%1')}${agent('14-doc', '%2')}`;
  const pr = ['71', 'Fix', '12-fix', 'pass', '', 'mergeable', 'false', 'https://github.com/o/r/pull/71', 'alice', 'false', '', '', 'abc', '', '', 'open', 'o/r', '12-fix', ''].join('\\t');
  const collect = async (facts: string) => {
    fs.rmSync(ends, { force: true });
    process.env.FACTS = facts;
    const scheduler = new Scheduler([{ name: 'observe', every: 3600, timeout: 10, args: () => ['tick', 'observe'], observe: true as const }]);
    scheduler.trigger('observe', 'start');
    await until(() => ended().includes('observed'));
    await scheduler.idle();
    delete process.env.FACTS;
  };
  const readPrs = (at: number) => db().prepare("INSERT INTO sync_resources (resource, last_attempt, last_success) VALUES ('repo:/r', ?, ?) ON CONFLICT (resource) DO UPDATE SET last_success = excluded.last_success").run(at, at);
  const delivered = (id: string, worktree: string, finished: number) => db().prepare("INSERT INTO jobs (id, position, kind, key, title, short, said, state, started, finished, verb, args) VALUES (?, 0, 'action', ?, '', '', '', 'done', ?, ?, 'deliver', ?)")
    .run(id, worktree, finished - 5, finished, JSON.stringify([worktree]));
  const start = Date.now() / 1000;
  readPrs(start - 200);
  delivered('d12', '/w/12-fix', start - 100);
  delivered('d14', '/w/14-doc', start - 100);
  await collect(base);
  await passEvents(lookedTasks(db(), Date.now() / 1000));
  assert.deepEqual([storedEnding(db(), '/w/12-fix'), storedEnding(db(), '/w/14-doc')], [null, null], 'the PRs not read since the delivery');
  readPrs(Date.now() / 1000 - 1);
  await collect(base + `pr\\t${pr}\\n`);
  await until(() => !!storedEnding(db(), '/w/12-fix') && !!storedEnding(db(), '/w/14-doc'));
  assert.deepEqual([storedEnding(db(), '/w/12-fix')!.kind, storedEnding(db(), '/w/14-doc')!.kind], ['delivered', 'finished']);
});
