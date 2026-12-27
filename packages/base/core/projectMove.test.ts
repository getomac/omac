import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { moveProject, movedPath, movedTask, type MoveModule } from './projectMove.ts';
import { tempDir } from './tempdir.ts';

const OLD = '/home/u/Dev/shop';
const NEW = '/home/u/Projets/shop';

function seeded() {
  const state = tempDir('omac-project-move-');
  const db = openDatabase(path.join(state, 'omac.db'));
  db.exec(`
    INSERT INTO project_settings (label, root, position, settings) VALUES ('shop', '${OLD}', 0, '{}'), ('shopping', '${OLD}ping', 1, '{}');
    INSERT INTO project_resources (root, kind, ref, label, position) VALUES
      ('${OLD}', 'repo', '${OLD}', '', 0), ('${OLD}', 'repo', '${OLD}/dev/api', '', 1), ('${OLD}', 'asana', '123', '', 2),
      ('${OLD}ping', 'repo', '${OLD}ping', '', 0);
    INSERT INTO inbox_messages (at, author_kind, author, root, path, title) VALUES (1, 'agent', 'a', '${OLD}', '/wt/shop-1', 'hi');
    INSERT INTO lessons (root, text, source, state, at) VALUES ('${OLD}', 'a lesson', 'agent', 'active', 1);
    INSERT INTO transitions (domain, key, field, before, after, reason, at, root) VALUES ('tasks', '/wt/shop-1', 'stage', 'a', 'b', 'r', 1, '${OLD}');
    INSERT INTO state_rows (domain, key, position, data) VALUES
      ('tasks', '/wt/shop-1', 0, '{"path":"/wt/shop-1","root":"${OLD}","title":"x"}'),
      ('loop', '${OLD}#12', 0, '{"root":"${OLD}","number":"12"}');
    CREATE TABLE brick_rows (root TEXT, task TEXT);
    INSERT INTO brick_rows VALUES ('${OLD}/dev/api', '${OLD}#7'), ('${OLD}ping', '${OLD}ping#7');
  `);
  return { state, db };
}

const BRICK: MoveModule = { columns: [{ table: 'brick_rows', column: 'root', kind: 'path' }, { table: 'brick_rows', column: 'task', kind: 'task' }] };

const snapshot = (db: ReturnType<typeof openDatabase>) =>
  JSON.stringify(['project_settings', 'project_resources', 'inbox_messages', 'lessons', 'transitions', 'state_rows', 'brick_rows']
    .map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));

test('a path moves when it is OLD or under it, never a sibling that only starts like it', () => {
  assert.equal(movedPath(OLD, OLD, NEW), NEW);
  assert.equal(movedPath(`${OLD}/dev/api`, OLD, NEW), `${NEW}/dev/api`);
  assert.equal(movedPath(`${OLD}ping`, OLD, NEW), `${OLD}ping`);
  assert.equal(movedTask(`${OLD}#12`, OLD, NEW), `${NEW}#12`);
  assert.equal(movedTask(`${OLD}ping#12`, OLD, NEW), `${OLD}ping#12`);
});

test('a move rewrites the project, its repos and its rows, keeps the journal, and moving back gives the rows they had', () => {
  const { state, db } = seeded();
  const before = snapshot(db);
  const moved = moveProject(db, state, OLD, NEW, [BRICK], new Date('2026-12-01T10:00:00Z'));
  assert.ok(fs.existsSync(moved.backup) && moved.backup.startsWith(path.join(state, 'backups')));
  assert.deepEqual(db.prepare('SELECT root, kind, ref FROM project_resources ORDER BY id').all().map((row) => ({ ...row })), [
    { root: NEW, kind: 'repo', ref: NEW }, { root: NEW, kind: 'repo', ref: `${NEW}/dev/api` }, { root: NEW, kind: 'asana', ref: '123' },
    { root: `${OLD}ping`, kind: 'repo', ref: `${OLD}ping` },
  ]);
  assert.deepEqual(db.prepare('SELECT root FROM project_settings ORDER BY position').all().map((row) => row.root), [NEW, `${OLD}ping`]);
  assert.equal(db.prepare('SELECT root FROM lessons').get()?.root, NEW);
  assert.equal(db.prepare('SELECT root FROM transitions').get()?.root, OLD);
  assert.deepEqual(db.prepare('SELECT key, data FROM state_rows ORDER BY position, domain').all().map((row) => [row.key, JSON.parse(String(row.data)).root]), [
    [`${NEW}#12`, NEW], ['/wt/shop-1', NEW],
  ]);
  assert.deepEqual(db.prepare('SELECT root, task FROM brick_rows ORDER BY rowid').all().map((row) => ({ ...row })), [
    { root: `${NEW}/dev/api`, task: `${NEW}#7` }, { root: `${OLD}ping`, task: `${OLD}ping#7` },
  ]);
  assert.match(fs.readFileSync(path.join(state, 'project-settings.tsv'), 'utf8'), new RegExp(`\t${NEW}`));
  moveProject(db, state, NEW, OLD, [BRICK], new Date('2026-12-01T10:00:01Z'));
  assert.equal(snapshot(db).replaceAll(/"gen":[0-9]+,?/g, ''), before.replaceAll(/"gen":[0-9]+,?/g, ''));
  db.close();
});

test('a move into itself, or a relative path, is refused and changes nothing', () => {
  const { state, db } = seeded();
  const before = snapshot(db);
  assert.throws(() => moveProject(db, state, OLD, `${OLD}/inner`), /cannot move/);
  assert.throws(() => moveProject(db, state, OLD, 'shop'), /absolute/);
  assert.equal(snapshot(db), before);
  db.close();
});
