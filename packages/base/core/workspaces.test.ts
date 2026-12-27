import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './db.ts';
import { effectiveSettings, projectionText, projectWorkspaces, saveProject, setProject } from './projectSettings.ts';
import { inheritedDefaults, listWorkspaces, removeWorkspace, saveWorkspace, setWorkspaceConnectors, withWorkspaceDefaults, workspaceOfRoots, WorkspaceRefused } from './workspaces.ts';

const fresh = () => openDatabase(':memory:');

test('a project that names no workspace is in Travail, as one naming a workspace removed since', () => {
  const db = fresh();
  saveProject(db, { label: 'shop', root: '/dev/shop' });
  const perso = saveWorkspace(db, { name: 'Perso' });
  saveProject(db, { label: 'blog', root: '/dev/blog', settings: { PROJECT_WORKSPACE: perso.id } });
  assert.deepEqual(projectWorkspaces(db), { '/dev/shop': 'work', '/dev/blog': 'perso' });
  removeWorkspace(db, { id: perso.id });
  assert.deepEqual(projectWorkspaces(db), { '/dev/shop': 'work', '/dev/blog': 'work' });
  assert.deepEqual(listWorkspaces(db).map((one) => one.name), ['Travail']);
});

test("a workspace's defaults apply to a project that has not its own, never the other way", () => {
  const defaults = { settings: { PROJECT_CLAUDE_CONFIG_DIR: '/h/.claude-perso', PROJECT_WORKER: 'perso-vps' } };
  assert.deepEqual(withWorkspaceDefaults({ PROJECT_WORKER: 'mac' }, defaults), { PROJECT_CLAUDE_CONFIG_DIR: '/h/.claude-perso', PROJECT_WORKER: 'mac' });
  assert.deepEqual(inheritedDefaults({ PROJECT_WORKER: 'mac' }, defaults), { PROJECT_CLAUDE_CONFIG_DIR: '/h/.claude-perso' });
  const db = fresh();
  const perso = saveWorkspace(db, { name: 'Perso', settings: defaults.settings });
  saveProject(db, { label: 'blog', root: '/dev/blog', settings: { PROJECT_WORKSPACE: perso.id, PROJECT_WORKER: 'mac' } });
  saveProject(db, { label: 'shop', root: '/dev/shop', settings: { PROJECT_GH_USER: 'agency' } });
  assert.equal(effectiveSettings(db, '/dev/blog').PROJECT_WORKER, 'mac');
  assert.equal(effectiveSettings(db, '/dev/blog').PROJECT_CLAUDE_CONFIG_DIR, '/h/.claude-perso');
  assert.equal(effectiveSettings(db, '/dev/shop').PROJECT_CLAUDE_CONFIG_DIR, undefined);
  saveWorkspace(db, { id: 'work', settings: { PROJECT_GH_USER: 'someone-else', PROJECT_WORKER: 'ax' } });
  assert.equal(effectiveSettings(db, '/dev/shop').PROJECT_GH_USER, 'agency');
  assert.equal(effectiveSettings(db, '/dev/shop').PROJECT_WORKER, 'ax');
});

test("a workspace's Claude account is the one a task of its project takes: the projection the shell reads names it", () => {
  const db = fresh();
  const perso = saveWorkspace(db, { name: 'Perso', settings: { PROJECT_CLAUDE_CONFIG_DIR: '/h/.claude-perso' } });
  saveProject(db, { label: 'blog', root: '/dev/blog' });
  assert.ok(!projectionText(db).includes('PROJECT_CLAUDE_CONFIG_DIR'));
  setProject(db, { label: 'blog', settings: { PROJECT_WORKSPACE: perso.id } });
  assert.match(projectionText(db), /^\/dev\/blog\tblog\tPROJECT_CLAUDE_CONFIG_DIR\t\/h\/\.claude-perso$/m);
  setProject(db, { label: 'blog', settings: { PROJECT_CLAUDE_CONFIG_DIR: '/h/.claude-blog' } });
  assert.equal(projectionText(db).match(/PROJECT_CLAUDE_CONFIG_DIR\t(.*)/g)?.join(), 'PROJECT_CLAUDE_CONFIG_DIR\t/h/.claude-blog');
});

test('a repo of a project is in its workspace unless it names its own', () => {
  const projects = [
    { root: '/p/acme', settings: { PROJECT_WORKSPACE: 'perso' }, repos: ['/p/acme', '/p/acme/dev/api', '/p/acme/dev/web'] },
    { root: '/p/acme/dev/web', settings: {}, repos: [] },
    { root: '/p/acme/dev/api', settings: { PROJECT_WORKSPACE: 'work' }, repos: [] },
  ];
  assert.deepEqual(workspaceOfRoots(projects, ['work', 'perso']), { '/p/acme': 'perso', '/p/acme/dev/web': 'perso', '/p/acme/dev/api': 'work' });
});

test('a workspace is refused without a name, with a taken one, an unknown key or colour; Travail stays', () => {
  const db = fresh();
  assert.throws(() => saveWorkspace(db, { name: ' ' }), WorkspaceRefused);
  assert.throws(() => saveWorkspace(db, { name: 'travail' }), /already named/);
  assert.throws(() => saveWorkspace(db, { name: 'Perso', settings: { PROJECT_TEST: 'x' } }), /Not a default/);
  assert.throws(() => saveWorkspace(db, { name: 'Perso', color: 15 }), /colour/);
  assert.throws(() => removeWorkspace(db, { id: 'work' }), /stays/);
  const one = saveWorkspace(db, { name: 'École', phone: false });
  assert.equal(one.id, 'ecole');
  assert.equal(one.phone, false);
  assert.equal(saveWorkspace(db, { id: one.id, settings: { PROJECT_WORKER: 'x' } }).phone, false);
  assert.deepEqual(saveWorkspace(db, { id: one.id, settings: { PROJECT_WORKER: '' } }).settings, {});
});

test('a base not migrated yet (a preview reads omac.db as it is) has Travail alone', () => {
  assert.deepEqual(listWorkspaces(new DatabaseSync(':memory:')).map((one) => one.id), ['work']);
});

test("a workspace's connectors of a metier: kept per metier, both lists cleaned, an empty change removed, a bad one refused", () => {
  const db = fresh();
  const perso = saveWorkspace(db, { name: 'Perso' });
  setWorkspaceConnectors(db, { id: perso.id, name: 'seo', add: ['Drive', 'drive', 'Ahrefs'], remove: ['HubSpot', 'ahrefs'] });
  setWorkspaceConnectors(db, { id: perso.id, name: 'code', add: ['Figma'], remove: [] });
  assert.deepEqual(listWorkspaces(db).find((one) => one.id === perso.id)?.connectors, { code: { add: ['Figma'], remove: [] }, seo: { add: ['Drive'], remove: ['HubSpot', 'ahrefs'] } });
  setWorkspaceConnectors(db, { id: perso.id, name: 'code', add: [], remove: [] });
  assert.deepEqual(Object.keys(listWorkspaces(db).find((one) => one.id === perso.id)?.connectors ?? {}), ['seo']);
  assert.deepEqual(listWorkspaces(db).find((one) => one.id === 'work')?.connectors, {});
  assert.throws(() => setWorkspaceConnectors(db, { id: 'nope', name: 'seo', add: [] }), WorkspaceRefused);
  assert.throws(() => setWorkspaceConnectors(db, { id: perso.id, name: '../x', add: [] }), /Not a metier name/);
  assert.throws(() => setWorkspaceConnectors(db, { id: perso.id, name: 'seo', add: ['two words'] }), /one word/);
});
