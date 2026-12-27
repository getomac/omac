import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyState, launchProjects, workspacePick } from './data.ts';

test("a project with nothing yet but its companion is one an agent starts in, a repo of a project or a found repo is not", () => {
  applyState({
    projects: [
      { kind: 'declared', root: '/p/assistant', project: 'Assistant', repo: '1', role: '' },
      { kind: 'declared', root: '/p/notes', project: 'notes', repo: '', role: '' },
      { kind: 'repo', root: '/p/assistant/dev/site', project: 'Assistant', repo: '1', role: 'site' },
      { kind: 'found', root: '/p/old', project: 'old', repo: '1', role: '' },
    ],
  } as never);
  assert.deepEqual(launchProjects().map((one) => one.project), ['Assistant', 'notes']);
});

test('in Perso an agent starts only in a Perso project, never one of Travail', () => {
  const one = (id: string, name: string) => ({ id, name, color: 0, position: 0, settings: {}, phone: true });
  const state = {
    projects: [
      { kind: 'declared', root: '/p/assistant', project: 'Assistant', repo: '1', role: '' },
      { kind: 'declared', root: '/p/shop', project: 'shop', repo: '1', role: '' },
    ],
    tasks: [{ path: '/p/shop-12', root: '/p/shop', project: 'shop', stage: 'working' }],
    workspaces: { list: [one('work', 'Travail'), one('perso', 'Perso')], projects: { '/p/assistant': 'perso', '/p/shop': 'work' } },
  };
  workspacePick.set({ picked: 'perso' });
  applyState(state as never);
  assert.deepEqual(launchProjects().map((one) => one.project), ['Assistant']);
  workspacePick.set({ picked: 'work' });
  applyState(state as never);
  assert.deepEqual(launchProjects().map((one) => one.project), ['shop']);
});
