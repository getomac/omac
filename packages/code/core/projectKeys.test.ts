import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { projectColors, projectIcons, setProjectIcon } from '@omac/base/projectColors.ts';
import { declaredProjects, saveProject } from '@omac/base/projectSettings.ts';
import { migrateProjectKeys, stateSlug } from './projectKeys.ts';

const ROOT = '/dev/my-shop.v2';

const stateDir = (t: { after: (fn: () => void) => void }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-keys-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const write = (dir: string, name: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
};
const read = (dir: string, name: string) => fs.readFileSync(path.join(dir, name), 'utf8');

test("the slug is the bash's state_slug of the root", () => {
  const bash = spawnSync('bash', ['-c', `${fs.readFileSync(path.join(import.meta.dirname, '../../base/lib/state.sh'), 'utf8').match(/^state_slug\(\).*$/m)![0]}\nstate_slug "$1"`, '_', ROOT], { encoding: 'utf8' });
  assert.equal(stateSlug(ROOT), bash.stdout);
});

test("a project's label renamed keeps its notebook, its handoffs, its transcripts, its colour and its icon", (t) => {
  const dir = stateDir(t);
  const db = openDatabase(':memory:');
  saveProject(db, { label: 'shop', root: ROOT });
  write(dir, 'orchestrator-notes-shop.md', '# notebook\n');
  write(dir, 'orchestrator-handoff-shop.1.md', 'handoff\n');
  write(dir, 'orchestrator-shop.fresh', 'context');
  write(dir, 'routine-hooks-shop.json', '{}');
  write(dir, 'orchestrator-notes-shop_2.md', 'another project\n');
  write(dir, 'transcripts/shop', '/home/u/.claude/projects/x/conv.jsonl\n');
  db.exec("INSERT INTO project_colors (project, slot) VALUES ('shop', 4)");

  const [moved] = migrateProjectKeys(dir, declaredProjects(db));
  assert.deepEqual(moved.moved.sort(), ['orchestrator-handoff-shop.1.md', 'orchestrator-notes-shop.md', 'orchestrator-shop.fresh', 'routine-hooks-shop.json']);
  const slug = stateSlug(ROOT);
  assert.equal(read(dir, `orchestrator-notes-${slug}.md`), '# notebook\n');
  assert.equal(read(dir, `orchestrator-handoff-${slug}.1.md`), 'handoff\n');
  assert.equal(read(dir, 'orchestrator-notes-shop_2.md'), 'another project\n');
  assert.deepEqual(projectColors(db, [{ label: 'shop', root: ROOT }]), { shop: 4 });
  assert.deepEqual(db.prepare('SELECT project FROM project_colors WHERE slot = 4').all().map((row) => row.project), [ROOT]);

  assert.deepEqual(projectIcons(db, [{ label: 'shop', root: ROOT }]), { shop: 'orbit' });
  assert.equal(setProjectIcon(db, ROOT, 'sprout'), true);

  saveProject(db, { old: 'shop', label: 'Boutique', root: ROOT });
  assert.deepEqual(migrateProjectKeys(dir, declaredProjects(db)), []);
  assert.equal(read(dir, `orchestrator-notes-${slug}.md`), '# notebook\n');
  assert.equal(read(dir, `orchestrator-${slug}.fresh`), 'context');
  assert.equal(read(dir, 'transcripts/shop'), '/home/u/.claude/projects/x/conv.jsonl\n');
  assert.deepEqual(projectColors(db, [{ label: 'Boutique', root: ROOT }, { label: 'new', root: '/dev/new' }]), { Boutique: 4, new: 0 });
  assert.deepEqual(projectIcons(db, [{ label: 'Boutique', root: ROOT }, { label: 'new', root: '/dev/new' }]), { Boutique: 'sprout', new: 'orbit' });
  db.close();
});

test('a file already under the root is kept, the one under the label left as it is', (t) => {
  const dir = stateDir(t);
  const slug = stateSlug(ROOT);
  write(dir, 'orchestrator-notes-shop.md', 'old\n');
  write(dir, `orchestrator-notes-${slug}.md`, 'new\n');
  assert.deepEqual(migrateProjectKeys(dir, [{ label: 'shop', root: ROOT }]), [{ label: 'shop', moved: [], kept: ['orchestrator-notes-shop.md'] }]);
  assert.equal(read(dir, `orchestrator-notes-${slug}.md`), 'new\n');
  assert.equal(read(dir, 'orchestrator-notes-shop.md'), 'old\n');
});
