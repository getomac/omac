import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { tempDir } from './tempdir.ts';

const state = tempDir('omac-jobs-');
const bin = path.join(state, 'omac');
fs.writeFileSync(bin, '#!/bin/sh\necho drafted\n', { mode: 0o755 });
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_BIN = bin;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'token');
const { JOBS, storedJobs, registerDraft, registerJobKind, setReservations } = await import('./jobs.ts');
const { registerVerbs } = await import('./actions.ts');
const { db } = await import('./state.ts');

const over = async (id: string) => {
  for (let tries = 0; tries < 500; tries++) {
    const job = JOBS.jobs.find((one) => one.id === id);
    if (job && job.state !== 'running') return job;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return JOBS.jobs.find((one) => one.id === id);
};

test('a job whose journal cannot be written (#1844) still ends: its follow-ups run, its reservations are given back', async () => {
  const released: string[] = [];
  let followed = false;
  setReservations({ take: () => ({ ok: true }), release: (holder) => void released.push(holder), resourcesOf: () => [] });
  registerVerbs({ sync: ['number'] });
  registerJobKind({
    handles: (verb) => verb === 'sync',
    run: async () => {
      db().exec('DROP TABLE actions');
      return { code: 0, output: 'synced', reason: '' };
    },
    unsafeStep: () => null,
    follows: () => true,
    after: async () => void (followed = true),
    resume: async () => undefined,
  });
  const job = await JOBS.start('sync', ['7']);
  assert.equal((await over(job.id))?.state, 'done');
  for (let tries = 0; tries < 200 && !released.includes(job.id); tries++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(followed);
  assert.ok(released.includes(job.id));
});

test('a job whose scratch folder cannot be made (#1844) fails, never stays running', async (t) => {
  registerDraft('test', { command: ['draft'], title: () => 'Drafting', said: () => 'Drafted' });
  const tmp = process.env.TMPDIR;
  process.env.TMPDIR = path.join(state, 'gone');
  t.after(() => (tmp === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = tmp)));
  const job = await JOBS.startDraft('/w/shop', 'an idea', 'draft:test');
  const ended = await over(job.id);
  assert.equal(ended?.state, 'failed');
  assert.match(ended?.reason ?? '', /Could not run the action|Could not launch/);
});

// The jobs as the next server reads them, once this one was asked to stop.
const stored = () => db().prepare('SELECT key, state FROM jobs ORDER BY key').all().map((row) => ({ ...row }));
const settingJob = (key: string, work: Promise<unknown>) =>
  JOBS.startFollowed({ kind: 'settings', title: key, said: key, key, url: '', root: '' }, async () => {
    await work;
    return { state: 'done', reason: '' };
  });

test('a stop (#1950) waits for the action under way, whose end is kept, and takes no new one', async (t) => {
  t.after(() => void (JOBS.stopping = false));
  JOBS.jobs = [];
  const job = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  settingJob('settings:a', job.promise);
  void JOBS.during(() => answer.promise);
  let stopped = false;
  const stop = JOBS.stop(30).then(() => (stopped = true));
  assert.throws(() => settingJob('settings:b', Promise.resolve()), /OMAC is restarting/);
  await assert.rejects(JOBS.during(async () => undefined), /OMAC is restarting/);
  job.resolve();
  await over(JOBS.jobs[0].id);
  assert.equal(stopped, false, 'an answer to an agent is still on its way');
  answer.resolve();
  await stop;
  assert.deepEqual(stored(), [{ key: 'settings:a', state: 'done' }]);
});

test('a stop (#1950) waits neither for an update, which asks for it, nor for a workflow of GitHub, nor for a queued action', async (t) => {
  t.after(() => void (JOBS.stopping = false));
  const running = { title: '', short: '', said: '', state: 'running', started: 1, finished: null, reason: '', output: '' };
  JOBS.jobs = [
    { ...running, id: 'a', kind: 'update', key: 'omac-update' },
    { ...running, id: 'b', kind: 'workflow', key: 'workflow:x' },
    { ...running, id: 'c', kind: 'action', key: '/w/x', verb: 'clean', args: ['/w/x'], after: 'gone' },
  ];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await JOBS.stop(30);
  assert.equal(stored().length, 3);
});

test('an action longer than the bound of a stop (#1950) is left running, as when the server dies under it', async (t) => {
  t.after(() => void (JOBS.stopping = false));
  JOBS.jobs = [];
  settingJob('settings:long', new Promise(() => undefined));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stop = JOBS.stop(30);
  t.mock.timers.tick(30_000);
  await stop;
  assert.deepEqual(stored(), [{ key: 'settings:long', state: 'running' }]);
});

const unsafe = () => fs.readFileSync(path.join(state, 'flows-unsafe'), 'utf8');

test("a stop (#1988) waits for an accepted card's run, named in flows-unsafe so that omac update holds its restart", async (t) => {
  t.after(() => void (JOBS.stopping = false));
  JOBS.jobs = [];
  const run = Promise.withResolvers<string>();
  const card = JOBS.card(808, 'proposal 808 (omac task)', () => run.promise);
  assert.equal(unsafe(), 'card-808\tcard\tproposal 808 (omac task)\n');
  let stopped = false;
  const stop = JOBS.stop(30).then(() => (stopped = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, false);
  await assert.rejects(JOBS.card(809, 'proposal 809', async () => ''), /OMAC is restarting/);
  run.resolve('started');
  assert.equal(await card, 'started');
  await stop;
  assert.equal(unsafe(), '');
});

// omac update as the jobs run it: each call's arguments kept, ended when its line is given.
const updates = (t: { after: (fn: () => void) => void }) => {
  const log = path.join(state, 'updates');
  const gate = path.join(state, 'update-gate');
  fs.writeFileSync(log, '');
  fs.rmSync(gate, { force: true });
  fs.writeFileSync(bin, `#!/bin/sh\necho "$*" >> '${log}'\nwhile [ ! -e '${gate}' ]; do sleep 0.01; done\nexit "$(cat '${gate}')"\n`, { mode: 0o755 });
  t.after(() => {
    JOBS.jobs = [];
    JOBS.stopping = false;
    fs.writeFileSync(bin, '#!/bin/sh\necho drafted\n', { mode: 0o755 });
  });
  JOBS.jobs = [];
  return { end: (code: number) => fs.writeFileSync(gate, String(code)), ran: () => fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) };
};

for (const [name, code] of [['ended', 0], ['failed', 1]] as const) {
  test(`updates asked while a plain one runs (#1988) make a single one, with the restart one of them wanted, once it ${name}`, async (t) => {
    const omac = updates(t);
    const first = JOBS.startUpdate('pull');
    const second = JOBS.startUpdate('pull');
    const third = JOBS.startUpdate('update');
    const fourth = JOBS.startUpdate('pull');
    assert.deepEqual([first.queued, second.queued, third.id, fourth.id], [undefined, true, second.id, second.id]);
    assert.throws(() => JOBS.startUpdate('rollback'), /already updating/);
    omac.end(code);
    assert.equal((await over(first.id))?.state, code ? 'failed' : 'done');
    await over(second.id);
    assert.deepEqual(omac.ran(), ['update', 'update --restart']);
  });
}

test('an update asked while one that restarts the server runs (#1988) is kept for the next server, which runs it', async (t) => {
  const omac = updates(t);
  omac.end(0);
  const first = JOBS.startUpdate('update');
  const second = JOBS.startUpdate('pull');
  await over(first.id);
  assert.deepEqual([omac.ran(), JOBS.jobs.find((job) => job.id === second.id)?.state], [['update --restart'], 'running']);
  await JOBS.stop(30);
  JOBS.stopping = false;
  JOBS.jobs = storedJobs();
  assert.deepEqual(JOBS.jobs.map((job) => job.id), [second.id], 'the update that went through is the new server');
  JOBS.resumeFlows();
  assert.equal((await over(second.id))?.state, 'done');
  assert.deepEqual(omac.ran(), ['update --restart', 'update']);
});

test('an update asked while the server stops (#1988) waits for the next one instead of being refused', async (t) => {
  updates(t);
  JOBS.stopping = true;
  assert.equal(JOBS.startUpdate('update').queued, true);
  assert.throws(() => JOBS.startUpdate('rollback'), /OMAC is restarting/);
  await JOBS.stop(30);
  assert.deepEqual(storedJobs().map((job) => job.argv.at(-1)), ['--restart']);
});
