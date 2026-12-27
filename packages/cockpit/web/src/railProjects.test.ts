import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectCardTasks, railProjects, railStatus } from './railProjects.ts';

const project = (name: string, waiting = 0, working = false) => ({ name, waiting, working });

test('a project waits on you before it works: the citron dot when an agent waits, at work without one, else quiet', () => {
  assert.equal(railStatus({ waiting: 2, working: true }), 'warn');
  assert.equal(railStatus({ waiting: 0, working: true }), 'accent');
  assert.equal(railStatus({ waiting: 0, working: false }), '');
});

test('the four projects opened last are the tiles, the others follow, most recent first', () => {
  const all = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => project(name));
  const opened = { a: 1, b: 6, c: 3, d: 5, e: 4, f: 2 };
  const { tiles, others } = railProjects(all, opened);
  assert.deepEqual(tiles.map((one) => one.name), ['b', 'd', 'e', 'c']);
  assert.deepEqual(others.map((one) => one.name), ['f', 'a']);
  assert.equal(tiles[0].opened, 6);
});

test('a project never opened comes after the opened ones, those with something going on first, then by name', () => {
  const all = [project('zed'), project('busy', 0, true), project('asks', 1), project('alpha'), project('seen')];
  const { tiles, others } = railProjects(all, { seen: 10 });
  assert.deepEqual(tiles.map((one) => one.name), ['seen', 'asks', 'busy', 'alpha']);
  assert.deepEqual(others.map((one) => one.name), ['zed']);
  assert.equal(others[0].opened, 0);
});

test('the project open stays among the tiles even when four others were opened after it', () => {
  const all = ['a', 'b', 'c', 'd', 'e'].map((name) => project(name));
  const { tiles, others } = railProjects(all, { a: 1, b: 2, c: 3, d: 4, e: 5 }, 'a');
  assert.deepEqual(tiles.map((one) => one.name), ['e', 'd', 'c', 'a']);
  assert.deepEqual(others.map((one) => one.name), ['b']);
});

test('the pinned projects lead the rail in their order, the places left go to the last opened, the rest after', () => {
  const all = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => project(name));
  const opened = { a: 1, b: 6, c: 3, d: 5, e: 4, f: 2 };
  const cases: { name: string; pinned: string[]; current?: string; tiles: string[]; others: string[]; marked: string[] }[] = [
    { name: 'none pinned', pinned: [], tiles: ['b', 'd', 'e', 'c'], others: ['f', 'a'], marked: [] },
    { name: 'two pinned, one opened lately: no duplicate', pinned: ['a', 'd'], tiles: ['a', 'd', 'b', 'e'], others: ['c', 'f'], marked: ['a', 'd'] },
    { name: 'five pinned: five tiles', pinned: ['f', 'e', 'd', 'c', 'a'], tiles: ['f', 'e', 'd', 'c', 'a'], others: ['b'], marked: ['f', 'e', 'd', 'c', 'a'] },
    { name: 'five pinned, another open: added after them', pinned: ['f', 'e', 'd', 'c', 'a'], current: 'b', tiles: ['f', 'e', 'd', 'c', 'a', 'b'], others: [], marked: ['f', 'e', 'd', 'c', 'a'] },
    { name: 'four pinned, another open: added after them', pinned: ['f', 'e', 'c', 'a'], current: 'd', tiles: ['f', 'e', 'c', 'a', 'd'], others: ['b'], marked: ['f', 'e', 'c', 'a'] },
    { name: 'five pinned, one of them open: it stays in its place', pinned: ['f', 'e', 'd', 'c', 'a'], current: 'a', tiles: ['f', 'e', 'd', 'c', 'a'], others: ['b'], marked: ['f', 'e', 'd', 'c', 'a'] },
    { name: 'a pin of a project gone is left out', pinned: ['gone', 'a'], tiles: ['a', 'b', 'd', 'e'], others: ['c', 'f'], marked: ['a'] },
    { name: 'under four pinned, the project open takes the last tile', pinned: ['a', 'd'], current: 'f', tiles: ['a', 'd', 'b', 'f'], others: ['e', 'c'], marked: ['a', 'd'] },
  ];
  for (const one of cases) {
    const { tiles, others } = railProjects(all, opened, one.current, one.pinned);
    assert.deepEqual(tiles.map((row) => row.name), one.tiles, one.name);
    assert.deepEqual(others.map((row) => row.name), one.others, one.name);
    assert.deepEqual([...tiles, ...others].filter((row) => row.pinned).map((row) => row.name), one.marked, one.name);
  }
});

test('fewer than four projects: all tiles, no other', () => {
  const { tiles, others } = railProjects([project('a'), project('b')], {});
  assert.equal(tiles.length, 2);
  assert.equal(others.length, 0);
});

test('a project card lists what waits on you, then what works, then the PRs ready, 4 at most and the rest counted', () => {
  const state = (path: string, { project = 'Atelier', waits = false, kind = '', stage = 'working', since = '0', companion = '0' } = {}) =>
    ({ task: { path, project, stage, since, companion }, waitsOnYou: waits, kind });
  const states = [
    state('ready', { waits: true, kind: 'merge', stage: 'merge', since: '50' }),
    state('old-work', { since: '10' }),
    state('asks', { waits: true, kind: 'question', stage: 'toi', since: '5' }),
    state('new-work', { since: '40' }),
    state('ship', { waits: true, kind: 'ship', stage: 'ship', since: '20' }),
    state('other', { project: 'Agence' }),
    state('companion', { companion: '1' }),
    state('gone', { stage: 'cleanup' }),
    state('done', { stage: 'done' }),
  ];
  const card = projectCardTasks(states, 'Atelier');
  assert.deepEqual(card.lines.map((line) => [line.state.task.path, line.tone]), [['asks', 'warn'], ['new-work', 'accent'], ['old-work', 'accent'], ['ready', 'good']]);
  assert.equal(card.total, 5);
  assert.equal(card.more, 1);
  assert.deepEqual(projectCardTasks(states, 'Acme Docs'), { lines: [], total: 0, more: 0 });
});
