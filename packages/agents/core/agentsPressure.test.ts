import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fullAvg60, judge, readPressure, saturationMessage, saturationPass, type Episode, type PressureReading } from './agentsPressure.ts';

// #1870: the slice's memory.pressure as omac-core gave it just after the freeze of 16 December.
const PRESSURE = 'some avg10=71.20 avg60=69.85 avg300=62.11 total=2153402211\nfull avg10=60.02 avg60=58.40 avg300=51.77 total=1822340012\n';

test("the slice's full pressure over a minute, in %", () => {
  assert.equal(fullAvg60(PRESSURE), 58.4);
  assert.equal(fullAvg60('some avg10=0.00 avg60=0.00 avg300=0.00 total=0\n'), null);
  assert.equal(fullAvg60(null), null);
});

const reading = (full: number | null): PressureReading => ({
  full,
  sessions: [{ session: 'shop-12', path: '/w/shop-12', mb: 600 }, { session: 'omac-companion', path: '/w/omac', mb: 3100 }],
});

test('a saturation that lasts 3 minutes names the heaviest session, once per episode', () => {
  let episode: Episode = { since: null, told: false };
  const step = (at: number, full: number | null) => {
    const judged = judge(episode, reading(full), at);
    episode = judged.episode;
    return judged.tell;
  };
  assert.equal(step(0, 58), null);
  assert.equal(step(60, 40), null);
  assert.equal(step(120, 15), null); // under the threshold, over half of it: the episode goes on
  assert.deepEqual(step(180, 58), { session: 'omac-companion', path: '/w/omac', mb: 3100, full: 58, minutes: 3 });
  assert.equal(step(240, 60), null);
  assert.equal(step(300, 5), null); // it ended
  assert.equal(step(360, 58), null);
  assert.equal(step(540, 58)?.session, 'omac-companion');
});

test('a short spike, nothing read, or no session: nothing told', () => {
  assert.equal(judge({ since: null, told: false }, reading(90), 0).tell, null);
  assert.equal(judge({ since: 0, told: false }, null, 600).tell, null);
  assert.deepEqual(judge({ since: 0, told: false }, null, 600).episode, { since: null, told: false });
  assert.equal(judge({ since: 0, told: false }, { full: 90, sessions: [] }, 600).tell, null);
});

test('the message names the session, its weight, and where to stop it', () => {
  const message = saturationMessage({ session: 'omac-companion', path: '/w/omac', mb: 3100, full: 58.4, minutes: 4 }, 'omac-worker');
  assert.equal(message.title, 'Memory saturated on omac-worker: omac-companion weighs 3.0 GB');
  assert.match(message.body, /58 % of the time.*Stop/s);
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-pressure-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

test('read through the kernel: each bridge\'s scope, its weight and checkout; the slice\'s pressure', () => {
  const kernel = { cgroups: path.join(root, 'cgroup'), proc: path.join(root, 'proc') };
  const state = path.join(root, 'state');
  const slice = '/user.slice/user-1000.slice/user@1000.service/omac.slice/omac-agents.slice';
  fs.mkdirSync(path.join(kernel.cgroups, slice), { recursive: true });
  fs.writeFileSync(path.join(kernel.cgroups, slice, 'memory.pressure'), PRESSURE);
  for (const [session, pid, mb] of [['shop-12', 500, 600], ['omac-companion', 600, 3100]] as const) {
    fs.mkdirSync(path.join(state, 'stream', session), { recursive: true });
    fs.writeFileSync(path.join(state, 'stream', session, 'pid'), `${pid}\n`);
    fs.mkdirSync(path.join(kernel.proc, String(pid)), { recursive: true });
    fs.writeFileSync(path.join(kernel.proc, String(pid), 'cgroup'), `0::${slice}/run-${pid}.scope\n`);
    fs.symlinkSync(`/w/${session}`, path.join(kernel.proc, String(pid), 'cwd'));
    fs.mkdirSync(path.join(kernel.cgroups, slice, `run-${pid}.scope`));
    fs.writeFileSync(path.join(kernel.cgroups, slice, `run-${pid}.scope`, 'memory.current'), `${mb * 1024 * 1024}\n`);
  }
  fs.mkdirSync(path.join(state, 'stream', 'gone'));
  assert.deepEqual(readPressure(state, kernel), {
    full: 58.4,
    sessions: [{ session: 'omac-companion', path: '/w/omac-companion', mb: 3100 }, { session: 'shop-12', path: '/w/shop-12', mb: 600 }],
  });
  assert.equal(readPressure(path.join(root, 'none'), kernel), null);
});

// #1870: each machine judged on its own, the session's task found where the cockpit knows it.
test('a lasting saturation of one machine is told once, on the task of its heaviest session; the other one is left', () => {
  const episodes = new Map<string, Episode>();
  const heavy = { full: 58, sessions: [{ session: 'shop-12', path: '/home/w/shop-12', mb: 600 }, { session: 'shop-13', path: '/home/w/shop-13', mb: 3100 }] };
  const calm = { full: 2, sessions: [{ session: 'omac-companion', path: '/w/omac', mb: 400 }] };
  const pathOf = (machine: string, session: string, path: string) => (machine ? `/core/${session}` : path);
  for (const at of [0, 60, 120]) assert.deepEqual(saturationPass(episodes, [{ machine: '', reading: calm }, { machine: 'omac-worker', reading: heavy }], at, pathOf), []);
  const told = saturationPass(episodes, [{ machine: '', reading: calm }, { machine: 'omac-worker', reading: heavy }], 180, pathOf);
  assert.deepEqual(told.map(({ machine, session, path, title }) => ({ machine, session, path, title })), [
    { machine: 'omac-worker', session: 'shop-13', path: '/core/shop-13', title: 'Memory saturated on omac-worker: shop-13 weighs 3.0 GB' },
  ]);
  assert.deepEqual(saturationPass(episodes, [{ machine: 'omac-worker', reading: heavy }], 240, pathOf), []);
  assert.equal(saturationPass(episodes, [{ machine: '', reading: { ...heavy, full: 70 } }], 240, pathOf).length, 0);
  assert.equal(saturationPass(episodes, [{ machine: '', reading: { ...heavy, full: 70 } }], 420, pathOf)[0]?.path, '/home/w/shop-13');
});
