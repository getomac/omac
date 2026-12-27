import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { applyRows } from '@omac/base/store.ts';
import { artifactFile, artifactsStamp, deleteArtifact, kindOf, listArtifacts, purgeableCaptures, purgeCaptures, putArtifact, taskAliveIn } from './artifacts.ts';

function setup(t: test.TestContext) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-artifacts-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  return { db, state };
}

test('writing a name again adds a version and keeps the previous one', (t) => {
  const { db, state } = setup(t);
  const first = putArtifact(db, state, { root: '/shop', name: 'Plan', kind: 'html', content: '<h1>v1</h1>' }, 100);
  const stamp = artifactsStamp(db);
  const second = putArtifact(db, state, { root: '/shop', name: 'Plan', kind: 'html', content: '<h1>v2</h1>' }, 200);
  assert.deepEqual([first.version, second.version, second.id], [1, 2, first.id]);
  assert.notEqual(artifactsStamp(db), stamp);
  const [artifact] = listArtifacts(db, { root: '/shop' });
  assert.deepEqual(artifact.versions.map((version) => version.version), [1, 2]);
  assert.equal(artifact.updated, 200);
  assert.equal(fs.readFileSync(artifactFile(db, state, first.id, 1)!.file, 'utf8'), '<h1>v1</h1>');
  assert.equal(fs.readFileSync(artifactFile(db, state, first.id)!.file, 'utf8'), '<h1>v2</h1>');
  assert.equal(artifactFile(db, state, first.id, 3), null);
});

test('a file is copied, its kind read from its extension, and the list is the latest first', (t) => {
  const { db, state } = setup(t);
  const source = path.join(state, 'wide.png');
  fs.writeFileSync(source, 'png bytes');
  const shot = putArtifact(db, state, { root: '/shop', path: '/w/12', name: 'wide.png', file: source }, 100);
  putArtifact(db, state, { root: '/shop', name: 'Notes', kind: 'markdown', content: '# x' }, 50);
  fs.writeFileSync(source, 'changed');
  assert.equal(fs.readFileSync(artifactFile(db, state, shot.id)!.file, 'utf8'), 'png bytes');
  assert.equal(artifactFile(db, state, shot.id)!.kind, 'image');
  assert.deepEqual(listArtifacts(db, { root: '/shop' }).map((artifact) => artifact.name), ['wide.png', 'Notes']);
  assert.deepEqual(listArtifacts(db, { root: '/shop', path: '/w/12' }).map((artifact) => artifact.name), ['wide.png']);
  assert.equal(listArtifacts(db, { root: '/shop', path: '' }).length, 1);
  assert.deepEqual([kindOf(undefined, 'a.csv'), kindOf(undefined, 'a.zip'), kindOf('bogus', 'a.md')], ['csv', 'file', 'markdown']);
  assert.throws(() => putArtifact(db, state, { root: '/shop', name: ' ', content: 'x' }, 1));
  assert.throws(() => putArtifact(db, state, { root: '/shop', name: 'x' }, 1));
});

test('deleting an artifact removes its row, its versions and its files, and leaves the others', (t) => {
  const { db, state } = setup(t);
  const plan = putArtifact(db, state, { root: '/shop', name: 'Plan', kind: 'html', content: '<h1>v1</h1>' }, 100);
  putArtifact(db, state, { root: '/shop', name: 'Plan', kind: 'html', content: '<h1>v2</h1>' }, 200);
  const notes = putArtifact(db, state, { root: '/shop', name: 'Notes', kind: 'markdown', content: '# x' }, 300);
  assert.equal(deleteArtifact(db, state, plan.id), true);
  assert.deepEqual(listArtifacts(db, { root: '/shop' }).map((artifact) => artifact.name), ['Notes']);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM artifact_versions WHERE artifact = ?').get(plan.id) as { n: number }).n, 0);
  assert.equal(fs.existsSync(path.join(state, 'artifacts', String(plan.id))), false);
  assert.equal(artifactFile(db, state, plan.id), null);
  assert.ok(artifactFile(db, state, notes.id));
  assert.equal(deleteArtifact(db, state, plan.id), false);
  assert.equal(deleteArtifact(db, state, Number('x')), false);
});

test('the daily purge picks only the old images of finished tasks, and turns off at 0 days', () => {
  const day = 86400;
  const now = 100 * day;
  const old = now - 8 * day;
  const live = new Set(['/w/live']);
  const exists = (where: string) => live.has(where);
  const artifacts = [
    { id: 1, path: '/w/gone', kind: 'image', updated: old },
    { id: 2, path: '', kind: 'image', updated: old },
    { id: 3, path: '/w/gone', kind: 'html', updated: old },
    { id: 4, path: '/w/live', kind: 'image', updated: old },
    { id: 5, path: '/w/gone', kind: 'image', updated: now - 2 * day },
  ];
  assert.deepEqual(purgeableCaptures(artifacts, 7, now, exists), [1]);
  assert.deepEqual(purgeableCaptures(artifacts, 0, now, exists), []);
});

test('a task omac knows (a worker runs it, or it is set aside) keeps its captures though its worktree is not on this machine', (t) => {
  const { db } = setup(t);
  applyRows(db, 'tasks', [{ path: '/w/tasks', root: '/shop' }], 1);
  applyRows(db, 'remote-tasks', [{ path: '/w/worker', root: '/shop' }], 1);
  applyRows(db, 'parked', [{ path: '/w/parked', root: '/shop' }], 1);
  const alive = taskAliveIn(db);
  const day = 86400;
  const artifacts = ['/w/tasks', '/w/worker', '/w/parked', '/w/gone'].map((where, index) => ({ id: index + 1, path: where, kind: 'image', updated: day }));
  assert.deepEqual(purgeableCaptures(artifacts, 7, 20 * day, alive), [4]);
});

test('the purge removes the captures with all their versions and files, and says the bytes freed', (t) => {
  const { db, state } = setup(t);
  const day = 86400;
  const shot = putArtifact(db, state, { root: '/shop', path: '/w/gone', name: 'wide.png', kind: 'image', content: 'aaaa' }, day);
  putArtifact(db, state, { root: '/shop', path: '/w/gone', name: 'wide.png', kind: 'image', content: 'bbbbbb' }, 2 * day);
  const page = putArtifact(db, state, { root: '/shop', path: '/w/gone', name: 'Page', kind: 'html', content: '<p>x</p>' }, day);
  assert.deepEqual(purgeCaptures(db, state, 7, 20 * day, () => false), { count: 1, bytes: 10 });
  assert.equal(fs.existsSync(path.join(state, 'artifacts', String(shot.id))), false);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM artifact_versions WHERE artifact = ?').get(shot.id) as { n: number }).n, 0);
  assert.deepEqual(listArtifacts(db, { root: '/shop' }).map((artifact) => artifact.id), [page.id]);
});

test('a demo is checked before it is kept, and a new version of it replaces it with the previous one kept', (t) => {
  const { db, state } = setup(t);
  const declared = (name: string) => JSON.stringify({ axes: [{ name: 'density', options: ['compact', 'wide'] }], variants: [{ name, html: '<p>x</p>' }] });
  const first = putArtifact(db, state, { root: '/shop', name: 'Agent thread', kind: 'demo', content: declared('Lift tray') }, 100);
  const second = putArtifact(db, state, { root: '/shop', name: 'Agent thread', kind: 'demo', content: declared('Satellites') }, 200);
  assert.deepEqual([second.id, second.version], [first.id, 2]);
  const kept = artifactFile(db, state, first.id)!;
  assert.deepEqual([kept.kind, path.extname(kept.file)], ['demo', '.json']);
  assert.match(fs.readFileSync(artifactFile(db, state, first.id, 1)!.file, 'utf8'), /Lift tray/);
  assert.throws(() => putArtifact(db, state, { root: '/shop', name: 'Agent thread', kind: 'demo', content: '{"variants":[]}' }, 300), /variant/);
  assert.equal(listArtifacts(db, { root: '/shop' })[0].versions.length, 2);
});

test('a project lists the artifacts of its folder and of its repos together, the latest first, each once (#1728)', (t) => {
  const { db, state } = setup(t);
  putArtifact(db, state, { root: '/suite', name: 'Brief', kind: 'markdown', content: '# a' }, 100);
  putArtifact(db, state, { root: '/suite/dev/web', path: '/w/12-shop', name: 'Shop page', kind: 'html', content: '<p>x</p>' }, 300);
  putArtifact(db, state, { root: '/suite/dev/api', name: 'Endpoints', kind: 'csv', content: 'a,b' }, 200);
  putArtifact(db, state, { root: '/elsewhere', name: 'Other', kind: 'markdown', content: '# o' }, 400);
  putArtifact(db, state, { root: '/suite', name: 'Brief', kind: 'markdown', content: '# b' }, 250);
  const listed = listArtifacts(db, { roots: ['/suite', '/suite/dev/web', '/suite/dev/api', '/suite'] });
  assert.deepEqual(listed.map((artifact) => [artifact.name, artifact.versions.length]), [['Shop page', 1], ['Brief', 2], ['Endpoints', 1]]);
  assert.equal(listArtifacts(db, { roots: [] }).length, 0);
  assert.equal(listArtifacts(db, { roots: ['/suite', '/suite/dev/web'], limit: 1 }).length, 1);
});
