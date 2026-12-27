// omac — the trial cockpit (tests/serve/trial.sh): it answers, reaches no outside service, and leaves nothing behind, a
// start that failed included. In a checkout of links whose front build is a stand-in: no Vite.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const real = path.resolve(import.meta.dirname, '..');
const checkout = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'omac-trial-test-')));
const trial = (...args) => spawnSync(path.join(checkout, 'tests/serve/trial.sh'), args, { encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'] });
const folders = () => fs.readdirSync('/tmp').filter((name) => name.startsWith('omac-trial.')).map((name) => path.join('/tmp', name))
  .filter((folder) => { try { return fs.readFileSync(path.join(folder, 'checkout'), 'utf8').trim() === checkout; } catch { return false; } });
const marked = (folder) => spawnSync('bash', ['-c', '. "$1"; isolated_pids "$2"', 'test', path.join(real, 'tests/serve/isolated.sh'), folder], { encoding: 'utf8' }).stdout.trim();
const buildWith = (script) => fs.writeFileSync(path.join(checkout, 'web/build.sh'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });

before(() => {
  for (const folder of ['web/dist', 'tests/serve']) fs.mkdirSync(path.join(checkout, folder), { recursive: true });
  const link = (from, into, but) => {
    for (const entry of fs.readdirSync(path.join(real, from))) if (!but.includes(entry)) fs.symlinkSync(path.join(real, from, entry), path.join(checkout, into, entry));
  };
  link('.', '.', ['web', 'tests', 'config.sh', 'projects', 'agents.env']);
  link('web', 'web', ['build.sh', 'dist', 'node_modules']);
  link('tests', 'tests', ['serve']);
  link('tests/serve', 'tests/serve', []);
  fs.writeFileSync(path.join(checkout, 'web/dist/index.html'), '<title>front</title>');
});
after(() => {
  trial('stop');
  fs.rmSync(checkout, { recursive: true, force: true });
});

test('a trial answers, cut off from outside services, and stop leaves no process and no folder', async () => {
  buildWith('exit 0');
  // What a start killed outright left: no address, never taken for an open trial.
  const dead = fs.mkdtempSync('/tmp/omac-trial.');
  fs.writeFileSync(path.join(dead, 'checkout'), `${checkout}\n`);
  const started = trial('start');
  assert.equal(started.status, 0, started.stderr);
  assert.equal(fs.existsSync(dead), false);
  const [folder] = folders();
  // A neighbour that names the trial's folder without having been started in it.
  const neighbour = spawn('sleep', ['60'], { env: { ...process.env, NEAR: `TRIAL_COCKPIT=${folder}`, SEEN: folder } });
  try {
    const address = new URL(started.stdout.trim());
    const state = () => fetch(new URL('/api/state', address), { headers: { Authorization: `Bearer ${address.hash.slice('#token='.length)}` } }).then((answer) => answer.json());
    const stages = async () => (await state()).tasks.map((task) => task.stage);
    assert.deepEqual([...new Set(await stages())].sort(), ['main', 'merge', 'review', 'ship', 'toi', 'working']);
    assert.match(trial('run', 'gh', 'pr', 'list').stderr, /gh: not in an isolated cockpit/);
    assert.notEqual(trial('run', 'curl', '-s', 'https://example.com').status, 0);
    assert.equal(trial('run', 'sh', '-c', 'command -v claude; echo $HOME').stdout, `${folder}/bin/claude\n${folder}/home\n`);

    assert.equal(trial('down').status, 0);
    await assert.rejects(state());
    assert.equal(trial('up').status, 0);
    assert.ok((await stages()).includes('merge'));

    assert.notEqual(marked(folder), '');
    assert.equal(trial('stop').status, 0);
    assert.equal(marked(folder), '');
    assert.equal(fs.existsSync(folder), false);
    assert.equal(neighbour.exitCode ?? neighbour.signalCode, null);
  } finally {
    neighbour.kill();
  }
});

test('a trial filled with Acme shows its tasks, its merge card and its live browser, and stop leaves nothing', async () => {
  buildWith('exit 0');
  const started = trial('start', '--acme');
  assert.equal(started.status, 0, started.stderr);
  const [folder] = folders();
  const address = new URL(started.stdout.trim());
  const read = (route) => fetch(new URL(route, address), { headers: { Authorization: `Bearer ${address.hash.slice('#token='.length)}` } }).then((answer) => answer.json());
  const { tasks } = await read('/api/state');
  assert.deepEqual([...new Set(tasks.map((task) => task.project))].sort(), ['Acme Docs', 'Acme Mobile', 'Acme Shop']);
  const { proposal } = await read('/api/agent-proposals/1');
  assert.deepEqual([proposal.kind, proposal.state], ['merge', 'pending']);
  const { browser } = await read(`/api/task-browser?path=${encodeURIComponent(tasks.find((task) => task.issue === '134').path)}`);
  assert.equal(browser.state.live, 'open');
  assert.equal(trial('stop').status, 0);
  assert.equal(marked(folder), '');
  assert.equal(fs.existsSync(folder), false);
});

test('a shell that carries the mark never takes its own commands for the trial\'s', () => {
  const folder = path.join('/tmp', 'omac-trial.nothing-runs-here');
  const found = spawnSync('bash', ['-c', '. "$1"; export TRIAL_COCKPIT="$2"; for _ in 1 2 3 4 5 6 7 8 9 10; do isolated_pids "$2"; done', 'test', path.join(real, 'tests/serve/isolated.sh'), folder], { encoding: 'utf8' });
  assert.equal(found.stderr, '');
  assert.equal(found.stdout, '');
});

test('a front that does not build says why and leaves nothing', () => {
  buildWith('echo "src/App.tsx: Unexpected token"; exit 1');
  const started = trial('start');
  assert.equal(started.status, 1);
  assert.match(started.stderr, /src\/App\.tsx: Unexpected token/);
  assert.deepEqual(folders(), []);
});

test('a server that does not start says why and leaves nothing', () => {
  buildWith('exit 0');
  const server = path.join(checkout, 'bin');
  fs.rmSync(server);
  fs.mkdirSync(server);
  fs.writeFileSync(path.join(server, 'omac'), '#!/bin/sh\nmkdir -p "$XDG_STATE_HOME/omac"\necho "SyntaxError in server.ts" >> "$XDG_STATE_HOME/omac/serve.log"\nsleep 300 >/dev/null 2>&1 &\nexit 1\n', { mode: 0o755 });
  const before = new Set(fs.readdirSync('/tmp'));
  const started = trial('start');
  assert.equal(started.status, 1);
  assert.match(started.stderr, /SyntaxError in server\.ts/);
  assert.deepEqual(folders(), []);
  assert.deepEqual(fs.readdirSync('/tmp').filter((name) => name.startsWith('omac-trial.') && !before.has(name)), []);
});
