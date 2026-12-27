import assert from 'node:assert/strict';
import { test } from 'node:test';
import { machineMatches, launchMachines, machineOptions, machinesIn, typedMachine, typedMention } from './machineMention.ts';

test('the mention being typed at the caret: from its @ at the start or after a blank', () => {
  assert.deepEqual(typedMention('hi @co', 6), { from: 3, query: 'co' });
  assert.deepEqual(typedMention('@', 1), { from: 0, query: '' });
  assert.equal(typedMention('a@b', 3), null);
});

const workers = [{ name: 'mac-mini', online: false }, { name: 'ax-perso', online: true }];

test('the machines of @ (#1746): this server first, the workers by name, the project\'s own marked as its default', () => {
  const rows = (projectWorker: string) => machineOptions(workers, 'acme-hub', projectWorker).map((one) => `${one.name}${one.here ? ' here' : ''}${one.online ? ' on' : ' off'}${one.isDefault ? ' default' : ''}`);
  const cases: [string, string[]][] = [
    ['ax-perso', ['acme-hub here on', 'ax-perso on default', 'mac-mini off']],
    ['vps', ['acme-hub here on default', 'ax-perso on', 'mac-mini off']],
    ['', ['acme-hub here on', 'ax-perso on', 'mac-mini off']],
  ];
  for (const [projectWorker, expected] of cases) assert.deepEqual(rows(projectWorker), expected, projectWorker || '(none)');
});

test('a typed @ proposes the machines that start with it, then those that contain it; the known ones are drawn', () => {
  const options = machineOptions(workers, 'vps', '');
  assert.deepEqual(machineMatches(options, 'm').map((one) => one.name), ['mac-mini']);
  assert.deepEqual(machineMatches(options, 'p').map((one) => one.name), ['vps', 'ax-perso']);
  assert.deepEqual(typedMachine('sur @ax', 7, options), { from: 4, items: [options[1]] });
  assert.equal(typedMachine('sur ax', 6, options), null);
  assert.deepEqual(machinesIn('Lance sur @AX-perso et @inconnu, puis @vps.', options).map(({ at, length, machine }) => [at, length, machine.name]), [[10, 9, 'ax-perso'], [38, 4, 'vps']]);
});

test('the machine field of a launch (#1904): none without a worker; Automatic, this server, then each worker, one not ready kept off with why', () => {
  const choices = [
    { name: 'omac-worker', online: true, state: 'ready' as const, why: '' },
    { name: 'mac-atelier', online: true, state: 'ready' as const, why: '' },
    { name: 'mini', online: false, state: 'offline' as const, why: 'mini is not online: last heard 900 s ago' },
    { name: 'old', online: true, state: 'stale' as const, why: 'old runs omac fff0000, this server abc1234: Update it from the Machines view' },
  ];
  const rows = (workers: typeof choices, preselected: string) => launchMachines(machineOptions(workers, 'vps', ''), preselected)
    .map((one) => `${one.name}${one.selected ? ' *' : ''}${one.off ? ` off:${one.off} (${one.why})` : ''}`);
  assert.deepEqual(rows([], 'vps'), [], 'this server alone: nothing to choose');
  assert.deepEqual(rows(choices, 'vps'), ['auto', 'vps *', 'mac-atelier', 'mini off:offline (mini is not online: last heard 900 s ago)', 'old off:stale (old runs omac fff0000, this server abc1234: Update it from the Machines view)', 'omac-worker']);
  assert.deepEqual(rows(choices, 'mac-atelier').filter((one) => one.endsWith('*')), ['mac-atelier *'], 'a Mac worker online is chosen');
  assert.deepEqual(rows(choices, 'mini').filter((one) => one.endsWith('*')), ['auto *'], 'a worker offline is never the one chosen first');
});
