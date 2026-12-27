import assert from 'node:assert/strict';
import { test } from 'node:test';
import { elsewhere, inWorkspace, NO_WORKSPACES, shownRows, shownWorkspace, workspaceOfRoot, type Workspaces } from './workspace.ts';

const one = (id: string, name: string) => ({ id, name, color: 0, position: 0, settings: {}, phone: true });
const workspaces: Workspaces = { list: [one('work', 'Travail'), one('perso', 'Perso')], projects: { '/p/blog': 'perso', '/p/shop': 'work' } };

test('a project no workspace claims is in Travail', () => {
  assert.equal(workspaceOfRoot(workspaces, '/p/found'), 'work');
  assert.equal(workspaceOfRoot(workspaces, '/p/blog'), 'perso');
});

test('the workspace shown keeps only its projects rows, never one of the other, and what names no project', () => {
  const state = {
    tasks: [{ root: '/p/blog', path: 'a' }, { root: '/p/shop', path: 'b' }, { root: '/p/found', path: 'c' }],
    inbox: [{ root: '', title: 'omac' }, { root: '/p/shop', title: 'shop' }],
    agentProposals: { proposals: [{ root: '/p/blog', id: 1 }, { root: '/p/shop', id: 2 }], kinds: {} },
    update: { behind: 1 },
    workspaces,
  };
  const perso = inWorkspace(state, workspaces, 'perso');
  assert.deepEqual(perso.tasks.map((row) => row.path), ['a']);
  assert.deepEqual(perso.inbox.map((row) => row.title), ['omac']);
  assert.deepEqual(perso.agentProposals.proposals.map((row) => row.id), [1]);
  assert.equal(perso.update, state.update);
  const work = inWorkspace(state, workspaces, 'work');
  assert.deepEqual(work.tasks.map((row) => row.path), ['b', 'c']);
});

test('with one workspace, everything is shown as before', () => {
  const alone = { list: [one('work', 'Travail')], projects: { '/p/blog': 'perso' } };
  const state = { tasks: [{ root: '/p/blog' }] };
  assert.equal(inWorkspace(state, alone, 'work'), state);
});

test('a device that picked a workspace removed since shows Travail; the badge counts what waits elsewhere', () => {
  assert.equal(shownWorkspace(workspaces, 'gone'), 'work');
  assert.equal(shownWorkspace(workspaces, 'perso'), 'perso');
  assert.deepEqual(elsewhere([{ root: '/p/blog' }, { root: '/p/blog' }, { root: '/p/shop' }, { root: '' }], workspaces, 'work'), { perso: 2 });
});

test('a list read outside the state (the routines) shows nothing before the state, then only the workspace shown', () => {
  const routines = [{ root: '/p/blog', id: 1 }, { root: '/p/shop', id: 2 }, { root: '', id: 3 }];
  assert.deepEqual(shownRows(routines, NO_WORKSPACES, 'perso', false), []);
  assert.deepEqual(shownRows(routines, workspaces, 'perso', true).map((row) => row.id), [1, 3]);
  assert.deepEqual(shownRows(routines, workspaces, 'work', true).map((row) => row.id), [2, 3]);
  assert.equal(shownRows(routines, NO_WORKSPACES, 'work', true), routines);
});
