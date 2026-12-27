import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { declaredProjects, exportConfig, importConfig, importProjects, projectionText, removeProject, run, saveProject, setProject, Refused } from './projectSettings.ts';
import { resourcesOf } from './projectResources.ts';
import { tempDir } from './tempdir.ts';

const fresh = () => openDatabase(':memory:');

test('a save declares a project, keeps the keys it does not name and unsets the emptied ones', () => {
  const db = fresh();
  saveProject(db, { label: 'shop', root: '/dev/shop', settings: { PROJECT_DEV: 'pnpm dev', PROJECT_CHECKS: 'npm test' } });
  saveProject(db, { old: 'shop', label: 'shop', root: '/dev/shop', settings: { PROJECT_DEV: '', PROJECT_TEST: 'pnpm test' } });
  assert.deepEqual(declaredProjects(db), [{ label: 'shop', root: '/dev/shop', settings: { PROJECT_CHECKS: 'npm test', PROJECT_TEST: 'pnpm test' } }]);
});

test("a project's name changed from its page: its folder, its settings and its resources kept; an empty name is its folder's", () => {
  const db = fresh();
  saveProject(db, { label: 'lbe', root: '/dev/lbe', settings: { PROJECT_BOT_METIER: 'code' } });
  const before = resourcesOf(db, '/dev/lbe');
  saveProject(db, { old: 'lbe', label: '  La Boutique Éphémère ', root: '/dev/lbe' });
  assert.deepEqual(declaredProjects(db), [{ label: 'La Boutique Éphémère', root: '/dev/lbe', settings: { PROJECT_BOT_METIER: 'code' } }]);
  assert.deepEqual(resourcesOf(db, '/dev/lbe'), before);
  assert.equal(projectionText(db).split('\n')[0], '/dev/lbe\tLa Boutique Éphémère');
  saveProject(db, { old: 'La Boutique Éphémère', label: ' ', root: '/dev/lbe' });
  assert.deepEqual(declaredProjects(db).map((p) => [p.label, p.root]), [['lbe', '/dev/lbe']]);
  assert.throws(() => saveProject(db, { label: '', root: '/dev/new' }), Refused);
});

test('a rename keeps the place and the settings; a name or a folder of another project is refused', () => {
  const db = fresh();
  saveProject(db, { label: 'a', root: '/dev/a', settings: { PROJECT_CI: 'off' } });
  saveProject(db, { label: 'b', root: '/dev/b' });
  saveProject(db, { old: 'a', label: 'alpha', root: '/dev/a' });
  assert.deepEqual(declaredProjects(db).map((p) => [p.label, p.settings]), [['alpha', { PROJECT_CI: 'off' }], ['b', {}]]);
  assert.throws(() => saveProject(db, { old: 'b', label: 'ALPHA', root: '/dev/b' }), Refused);
  assert.throws(() => saveProject(db, { label: 'c', root: '/dev/b' }), /already declares/);
  assert.throws(() => saveProject(db, { old: 'gone', label: 'x', root: '/dev/x' }), /any more/);
  assert.throws(() => saveProject(db, { label: 'd', root: '/dev/d', settings: { PATH: '/bin' } }), /Not a project setting/);
  assert.throws(() => saveProject(db, { label: 'd/e', root: '/dev/d' }), Refused);
  saveProject(db, { old: 'alpha', label: 'Alpha', root: '/dev/a' });
  assert.equal(declaredProjects(db)[0].label, 'Alpha');
});

test('set declares a folder once and keeps only the keys it is told to', () => {
  const db = fresh();
  setProject(db, { root: '/w/shop', settings: { PROJECT_GH_USER: 'me', PROJECT_TEST: 'x' } });
  setProject(db, { root: '/w/shop', settings: { PROJECT_CLAUDE_CONFIG_DIR: '/h/.claude-w' }, only: ['PROJECT_GH_USER', 'PROJECT_CLAUDE_CONFIG_DIR'] });
  assert.deepEqual(declaredProjects(db), [{ label: 'shop', root: '/w/shop', settings: { PROJECT_CLAUDE_CONFIG_DIR: '/h/.claude-w', PROJECT_GH_USER: 'me' } }]);
  setProject(db, { label: 'shop', settings: { OMAC_CI: 'off' } });
  assert.equal(declaredProjects(db)[0].settings.OMAC_CI, 'off');
  assert.throws(() => setProject(db, { label: 'nope', settings: {} }), /No project/);
  assert.throws(() => setProject(db, { root: '/other/shop' }), /already named shop/);
  removeProject(db, { label: 'shop' });
  assert.deepEqual(declaredProjects(db), []);
  assert.throws(() => removeProject(db, { label: 'shop' }), /No project/);
});

test('an import skips what is already declared and drops what is no setting, so it can run again', () => {
  const db = fresh();
  saveProject(db, { label: 'omac', root: '/dev/omac', settings: { PROJECT_DEV: 'kept' } });
  const done = importProjects(db, { projects: [
    { label: 'omac', root: '/dev/omac', settings: { PROJECT_DEV: 'from the file' } },
    { label: 'shop', root: '/dev/shop', settings: { PROJECT_AUTOPILOT: '1', PROJECT_CHECKS: 'a\nb', PROJECT_DOCKER: '', OMAC_CONCISE_CHAT: 'on', HOME: '/x' } },
  ] });
  assert.deepEqual(done, { imported: ['shop'], skipped: ['omac'] });
  assert.deepEqual(declaredProjects(db).map((p) => p.settings), [{ PROJECT_DEV: 'kept' }, { OMAC_CONCISE_CHAT: 'on', PROJECT_CHECKS: 'a\nb' }]);
  assert.deepEqual(importProjects(db, { projects: [{ label: 'shop', root: '/dev/shop', settings: {} }] }), { imported: [], skipped: ['shop'] });
});

test("a project's config exported here and imported on another installation gives the same settings, this machine's own kept apart", () => {
  const here = fresh();
  saveProject(here, { label: 'shop', root: '/home/me/Dev/shop', settings: { PROJECT_DEV: 'npm run dev', PROJECT_TEST: 'npm test', PROJECT_WORKER: 'mac', PROJECT_CLAUDE_CONFIG_DIR: '/home/me/.claude-w' } });
  const config = JSON.parse(JSON.stringify(exportConfig(here, { root: '/home/me/Dev/shop' })));
  assert.deepEqual(config, { format: 'omac-project-config', version: 1, label: 'shop', settings: { PROJECT_DEV: 'npm run dev', PROJECT_TEST: 'npm test' } });
  const there = fresh();
  setProject(there, { root: '/home/you/Dev/shop', settings: { PROJECT_WORKER: 'pc', PROJECT_TEST: 'old' } });
  assert.deepEqual(importConfig(there, { root: '/home/you/Dev/shop', config: { ...config, settings: { ...config.settings, PROJECT_WORKER: 'mac' } } }), { label: 'shop', settings: ['PROJECT_DEV', 'PROJECT_TEST'] });
  assert.deepEqual(declaredProjects(there)[0].settings, { PROJECT_DEV: 'npm run dev', PROJECT_TEST: 'npm test', PROJECT_WORKER: 'pc' });
  importConfig(fresh(), { root: '/elsewhere/shop', config });
  assert.throws(() => importConfig(there, { root: '/home/you/Dev/shop', config: { settings: {} } }), /Not a project config/);
  assert.throws(() => importConfig(there, { root: '/home/you/Dev/shop', config: { ...config, version: 2 } }), /version 2/);
  assert.throws(() => importConfig(there, { root: '/home/you/Dev/shop', config: { ...config, settings: { PATH: '/bin' } } }), /Not a project setting/);
});

test('the projection escapes what would break a line or a field, in the projects order', () => {
  const db = fresh();
  saveProject(db, { label: 'b', root: '/dev/b', settings: { PROJECT_PR_QA_TEXT: 'tab\there\\n', PROJECT_CHECKS: 'one\ntwo\r' } });
  saveProject(db, { label: 'a', root: '/dev/a' });
  assert.equal(projectionText(db), [
    '/dev/b\tb',
    '/dev/b\tb\tPROJECT_CHECKS\tone\\ntwo\\r',
    '/dev/b\tb\tPROJECT_PR_QA_TEXT\ttab\\there\\\\n',
    '/dev/a\ta',
    '',
  ].join('\n'));
});

test('the command writes omac.db and the projection beside it', (t) => {
  const dir = tempDir('omac-project-settings-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  run(dir, 'save', { label: 'shop', root: '/dev/shop', settings: { PROJECT_WORKER: 'mac' } });
  assert.equal(fs.readFileSync(path.join(dir, 'project-settings.tsv'), 'utf8'), '/dev/shop\tshop\n/dev/shop\tshop\tPROJECT_WORKER\tmac\n');
  assert.throws(() => run(dir, 'remove', { label: 'blog' }), Refused);
});
