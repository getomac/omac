import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serverMemory, workspaceResources } from './resources.ts';
import type { Task } from './types.ts';
import type { Workspaces } from './workspace.ts';

const workspaces: Workspaces = {
  list: [
    { id: 'work', name: 'Travail', color: 0, position: 0, settings: {}, phone: true },
    { id: 'perso', name: 'Perso', color: 4, position: 1, settings: {}, phone: true },
  ],
  projects: { '/w/shop': 'work', '/w/blog': 'perso', '/w/wiki': 'perso' },
};
const task = (path: string, root: string, fields: Partial<Task> = {}): Task => ({ path, root, project: root.slice(3), stage: 'working', ...fields } as Task);
const tasks = [
  task('/w/shop', '/w/shop', { orchestrator: '1', companion: '1', agent: 'shop', account: 'claude' }),
  task('/w/shop-wt/7', '/w/shop', { agent: 'shop-7', account: 'claude' }),
  task('/w/shop-wt/8', '/w/shop', { agent: 'shop-8', worker: 'ax-perso', account: 'claude' }),
  task('/w/blog', '/w/blog', { orchestrator: '1', companion: '1', agent: 'blog', account: 'claude-perso' }),
  task('/w/wiki', '/w/wiki', { orchestrator: '1', companion: '1', paused: '1', held: 'asleep:1000', asleep_since: '1000' }),
  task('/w/wiki-wt/3', '/w/wiki', { agent: '-', worker: 'vps-annexe' }),
];

test('each workspace: its sessions on this server and their memory, its tasks by machine, its account, its companions asleep', () => {
  const sessions = [{ path: '/w/shop', mb: 400 }, { path: '/w/shop-wt/7', mb: 300 }, { path: '/w/blog', mb: 350 }, { path: '/w/blog/.omac/sessions/s1', mb: 50 }];
  assert.deepEqual(workspaceResources(sessions, tasks, workspaces), [
    { id: 'work', name: 'Travail', color: 0, sessions: 2, mb: 700, machines: [{ machine: '', tasks: 1 }, { machine: 'ax-perso', tasks: 1 }], account: 'claude', asleep: [] },
    { id: 'perso', name: 'Perso', color: 4, sessions: 2, mb: 400, machines: [{ machine: 'vps-annexe', tasks: 1 }], account: 'claude-perso', asleep: [{ project: 'wiki', since: '1000' }] },
  ]);
});

test('a session of no known project counts in omac but in no workspace; one workspace alone still says its own', () => {
  const lone: Workspaces = { list: [], projects: {} };
  const [only] = workspaceResources([{ path: '/w/shop', mb: 400 }, { path: '/elsewhere', mb: 10 }], tasks.slice(0, 2), lone);
  assert.deepEqual([only.id, only.sessions, only.mb], ['work', 1, 400]);
});

test('the server bar: each workspace its share of the memory used, scaled down when the processes share pages', () => {
  const GB = 1024 * 1024 * 1024;
  const used = { used: 6 * GB, total: 16 * GB, ratio: 0.375, level: 'ok' as const, availableMb: 10240 };
  assert.deepEqual(serverMemory(used, [{ mb: 2048 }, { mb: 1024 }]), { totalMb: 16384, usedMb: 6144, freeMb: 10240, shares: [2048, 1024], otherMb: 3072 });
  assert.deepEqual(serverMemory(used, [{ mb: 6144 }, { mb: 6144 }]), { totalMb: 16384, usedMb: 6144, freeMb: 10240, shares: [3072, 3072], otherMb: 0 });
  assert.equal(serverMemory(null, [{ mb: 10 }]), null);
});
