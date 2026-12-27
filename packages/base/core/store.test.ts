import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { CANONICAL, applyRows, beginCollect, generationOf, cleanRows, parseRawTable, parseTable, syncTable, tableRows, transition, transitionsOf } from './store.ts';

const FIXTURES = ['state', 'showcase/state'].map((folder) => path.join(import.meta.dirname, '..', '..', '..', 'tests', 'serve', folder));

test('the cockpit fixtures come back from the database exactly as their TSV files hold them', () => {
  for (const folder of FIXTURES) {
    const db = openDatabase(':memory:');
    for (const domain of CANONICAL) {
      const file = path.join(folder, domain + '.tsv');
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf-8');
      const rows = parseRawTable(text);
      syncTable(db, domain, rows, 100);
      assert.deepEqual(tableRows(db, domain), rows, `${folder}/${domain}.tsv`);
      assert.deepEqual(cleanRows(tableRows(db, domain)), parseTable(text), `${folder}/${domain}.tsv as /api/state reads it`);
      assert.deepEqual(rows.map((row) => Object.keys(row)), tableRows(db, domain).map((row) => Object.keys(row)), 'column order');
      assert.equal(syncTable(db, domain, rows, 200), 0, `${domain}: the same file again changes nothing`);
    }
  }
});

test('a stage that moves, a task that appears and one that goes are transitions', () => {
  const db = openDatabase(':memory:');
  const task = (path: string, stage: string, ci = '') => ({ stage, project: 'shop', path, ci, title: 'x' });
  syncTable(db, 'tasks', [task('/w/a', 'working'), task('/w/b', 'review')], 100);
  assert.equal(syncTable(db, 'tasks', [task('/w/b', 'merge', 'pass'), task('/w/c', 'working')], 110), 4);
  assert.deepEqual(tableRows(db, 'tasks').map((row) => row.path), ['/w/b', '/w/c']);
  assert.deepEqual(transitionsOf(db, 'tasks', '/w/b').map(({ field, before, after, reason }) => [field, before, after, reason]),
    [['', null, 'review', 'import'], ['stage', 'review', 'merge', 'import'], ['ci', '', 'pass', 'import']]);
  assert.deepEqual(transitionsOf(db, 'tasks', '/w/a').map(({ field, before, after }) => [field, before, after]), [['', null, 'working'], ['', 'working', null]]);
  assert.deepEqual(transitionsOf(db, 'tasks', '/w/c').map(({ field, after, at }) => [field, after, at]), [['', 'working', 110]]);
});

test('a field the Core changes itself is written with its transition, and nothing for a row it does not have', () => {
  const db = openDatabase(':memory:');
  syncTable(db, 'loop', [{ project: 'shop', root: '/w', number: '7', step: 'checks' }], 100);
  assert.equal(transition(db, 'loop', '/w#7', 'step', 'review', 'checks passed', 'a1b2c3', 120), true);
  assert.equal(tableRows(db, 'loop')[0].step, 'review');
  assert.deepEqual(transitionsOf(db, 'loop', '/w#7').at(-1), { field: 'step', before: 'checks', after: 'review', reason: 'checks passed', action: 'a1b2c3', at: 120 });
  assert.equal(transition(db, 'loop', '/w#8', 'step', 'review', 'x', null, 130), false);
  assert.equal(transitionsOf(db, 'loop', '/w#8').length, 0);
});

test('two rows with the same key are both kept, in their order', () => {
  const db = openDatabase(':memory:');
  const rows = [{ root: '/w', number: '1', title: 'a' }, { root: '/w', number: '1', title: 'b' }];
  syncTable(db, 'backlog', rows, 100);
  assert.deepEqual(tableRows(db, 'backlog'), rows);
});

test('"-" and an empty field are the same state: no transition between them', () => {
  const db = openDatabase(':memory:');
  syncTable(db, 'reviews', [{ root: '/w', number: '3', ci: '' }], 100);
  assert.equal(syncTable(db, 'reviews', [{ root: '/w', number: '3', ci: '-' }], 110), 0);
  assert.deepEqual(tableRows(db, 'reviews'), [{ root: '/w', number: '3', ci: '-' }]);
});

test('transitions older than 30 days are dropped', () => {
  const db = openDatabase(':memory:');
  syncTable(db, 'queue', [{ project: 'shop', root: '/w', running: '1' }], 100);
  syncTable(db, 'queue', [{ project: 'shop', root: '/w', running: '2' }], 100 + 31 * 86400);
  assert.deepEqual(transitionsOf(db, 'queue', '/w').map(({ field }) => field), ['running']);
});

test('two collections applied in the reverse order: the older never wins', () => {
  const db = openDatabase(':memory:');
  const older = beginCollect(db, 'tasks');
  const newer = beginCollect(db, 'tasks');
  const task = (stage: string, ci: string) => [{ stage, path: '/w/a', root: '/w', ci }];
  assert.equal(applyRows(db, 'tasks', task('cleanup', 'pass'), 100, 'watch', null, { seq: newer }).stale, false);
  assert.equal(applyRows(db, 'tasks', task('toi', 'pending'), 101, 'watch', null, { seq: older }).stale, true);
  assert.deepEqual(tableRows(db, 'tasks'), task('cleanup', 'pass'));
  assert.equal(transitionsOf(db, 'tasks', '/w/a').length, 1);
  assert.equal(applyRows(db, 'tasks', task('merge', 'pass'), 102, 'watch', null, { seq: beginCollect(db, 'tasks') }).stale, false);
});

test('a task has a generation that counts its changes', () => {
  const db = openDatabase(':memory:');
  syncTable(db, 'tasks', [{ stage: 'working', path: '/w/a' }], 100);
  assert.equal(generationOf(db, 'tasks', '/w/a'), 1);
  syncTable(db, 'tasks', [{ stage: 'review', path: '/w/a' }], 110);
  syncTable(db, 'tasks', [{ stage: 'review', path: '/w/a' }], 120);
  assert.equal(generationOf(db, 'tasks', '/w/a'), 2);
  assert.equal(generationOf(db, 'tasks', '/w/none'), 0);
});

test('a project whose collection failed keeps its tasks, stale, and the others are replaced', () => {
  const db = openDatabase(':memory:');
  const task = (root: string, path: string, stage: string) => ({ stage, root, path });
  syncTable(db, 'tasks', [task('/a', '/a/w1', 'review'), task('/b', '/b/w1', 'merge'), task('/b', '/b/w2', 'working')], 100);
  const applied = applyRows(db, 'tasks', [task('/b', '/b/w1', 'cleanup')], 110, 'watch', null, { keepRoots: ['/a'] });
  assert.equal(applied.stale, false);
  assert.deepEqual(tableRows(db, 'tasks'), [{ ...task('/a', '/a/w1', 'review'), stale: '1' }, task('/b', '/b/w1', 'cleanup')]);
  assert.equal(transitionsOf(db, 'tasks', '/a/w1').length, 1);
  applyRows(db, 'tasks', [task('/a', '/a/w1', 'review'), task('/b', '/b/w1', 'cleanup')], 120);
  assert.deepEqual(tableRows(db, 'tasks')[0], task('/a', '/a/w1', 'review'));
});
