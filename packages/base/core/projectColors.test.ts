import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROJECT_SLOTS, assignSlots, hashedSlot } from './projectColors.ts';

test('a new project takes a slot no project holds, the lowest first', () => {
  const known = { a: 0, b: 2, c: 1 };
  assert.equal(assignSlots(['a', 'b', 'c', 'new'], known, false).new, 3);
});

test('once every slot is held, the next projects start again from slot 0', () => {
  const names = Array.from({ length: PROJECT_SLOTS }, (_, i) => `p${i}`);
  const known = Object.fromEntries(names.map((name, i) => [name, i]));
  const slots = assignSlots([...names, 'x', 'y'], known, false);
  assert.equal(slots.x, 0);
  assert.equal(slots.y, 1);
});

test('a project keeps its slot, and a slot left by a removed project is free again', () => {
  const slots = assignSlots(['b', 'new'], { a: 0, b: 1 }, false);
  assert.deepEqual(slots, { b: 1, new: 0 });
});

test('the first time, a project keeps the slot its name hashed to when no other holds it', () => {
  const name = 'omac';
  const clash = Array.from({ length: 500 }, (_, i) => `n${i}`).find((other) => hashedSlot(other) === hashedSlot(name))!;
  const slots = assignSlots([name, clash], {}, true);
  assert.equal(slots[name], hashedSlot(name));
  assert.notEqual(slots[clash], slots[name]);
});

test('a project that shared its slot before the palette grew takes a free one', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { projectColors } = await import('./projectColors.ts');
  const db = new DatabaseSync(':memory:');
  const sql = (n: string) => fs.readFileSync(path.join(import.meta.dirname, '..', 'migrations', n), 'utf8');
  db.exec(sql('068.sql'));
  db.exec("INSERT INTO project_colors VALUES ('a', 0), ('b', 0), ('c', 1)");
  db.exec(sql('069.sql'));
  assert.deepEqual(projectColors(db, ['a', 'b', 'c'].map((label) => ({ label, root: `/dev/${label}` }))), { a: 0, b: 2, c: 1 });
  db.close();
});

test('each project gets an icon of its own, kept whatever comes before it, and the least held once all are taken', async (t) => {
  const { openDatabase } = await import('./db.ts');
  const { projectColors, projectIcons, setProjectIcon } = await import('./projectColors.ts');
  const { PROJECT_ICONS } = await import('./projectIcons.ts');
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const project = (name: string) => ({ label: name, root: `/dev/${name}` });
  const all = PROJECT_ICONS.map((_, i) => project(`p${i}`));
  const colours = projectColors(db, all);
  const given = projectIcons(db, all);
  assert.equal(new Set(Object.values(given)).size, PROJECT_ICONS.length);
  assert.deepEqual(projectIcons(db, [...all].reverse()), given);
  assert.equal(projectIcons(db, [project('new'), ...all]).new, PROJECT_ICONS[0]);
  assert.equal(setProjectIcon(db, '/dev/p3', 'sprout'), true);
  assert.equal(setProjectIcon(db, '/dev/p3', 'nope'), false);
  assert.equal(setProjectIcon(db, '/nowhere', 'sun'), false);
  assert.equal(projectIcons(db, all).p3, 'sprout');
  assert.deepEqual(projectColors(db, all), colours);
});

test('a base not migrated yet has no icon, and keeps its colours', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { projectColors, projectColorsStamp, projectIcons } = await import('./projectColors.ts');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("CREATE TABLE project_colors (project TEXT PRIMARY KEY, slot INTEGER NOT NULL); INSERT INTO project_colors VALUES ('/dev/a', 4)");
  assert.deepEqual(projectIcons(db, [{ label: 'a', root: '/dev/a' }]), {});
  assert.deepEqual(projectColors(db, [{ label: 'a', root: '/dev/a' }]), { a: 4 });
  assert.ok(projectColorsStamp(db));
});
