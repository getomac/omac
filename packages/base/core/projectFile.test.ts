import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { openDatabase } from './db.ts';
import { commitFolders, setFolderCommitter } from './folderGit.ts';
import { INVALID_COPY, PROJECT_FILE, hasRepo, parseProjectFile, syncProjectFiles } from './projectFile.ts';
import { addResource, briefLines, removeResource, resourcesOf } from './projectResources.ts';
import { declaredProjects, saveProject, setProject } from './projectSettings.ts';
import { tempDir } from './tempdir.ts';

function projectFolder() {
  const dir = tempDir('omac-project-file-');
  const root = path.join(dir, 'hooli');
  fs.mkdirSync(root);
  const repo = (name: string) => {
    fs.mkdirSync(path.join(dir, name, '.git'), { recursive: true });
    return path.join(dir, name);
  };
  const file = path.join(root, PROJECT_FILE);
  return { dir, root, repo, file, read: () => fs.readFileSync(file, 'utf8') };
}

const settingsOf = (db: ReturnType<typeof openDatabase>, root: string) => declaredProjects(db).find((project) => project.root === root)?.settings;

test("a project folder's settings and resources are written to its project.yml; a repo's root gets no file", () => {
  const db = openDatabase(':memory:');
  const { root, repo, file, read } = projectFolder();
  saveProject(db, { label: 'Hooli', root, settings: { PROJECT_BOT_METIER: 'seo', PROJECT_METIER_CONNECTORS: '{"seo":{"add":["asana"]}}' } });
  const site = repo('site-web');
  addResource(db, { root, kind: 'repo', ref: site });
  addResource(db, { root, kind: 'asana', ref: '1203', label: 'Site', repo: site });
  assert.deepEqual(parse(read()), {
    name: 'Hooli',
    settings: { PROJECT_BOT_METIER: 'seo', PROJECT_METIER_CONNECTORS: { seo: { add: ['asana'] } } },
    resources: [{ kind: 'repo', ref: site }, { kind: 'asana', ref: '1203', label: 'Site', repo: site }],
  });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.match(briefLines(db, root), /gid `1203`, for the repo `site-web` only/);
  const other = repo('safe-gate');
  saveProject(db, { label: 'check', root: other, settings: { PROJECT_TEST: 'npm test' } });
  assert.equal(fs.existsSync(path.join(other, PROJECT_FILE)), false);
});

test('an edit by hand is read again on its fingerprint, and a write from the cockpit keeps its comments', () => {
  const db = openDatabase(':memory:');
  const { root, repo, read, file } = projectFolder();
  saveProject(db, { label: 'Hooli', root, settings: { PROJECT_TEST: 'npm test' } });
  const site = repo('site-web');
  fs.writeFileSync(file, [
    '# Hooli, kept by hand',
    'settings:',
    '  # the tests of the site',
    '  PROJECT_TEST: pnpm test',
    '  PROJECT_PORT: 3000',
    'resources:',
    '  # the site',
    `  - kind: repo`,
    `    ref: ${site}`,
    '',
  ].join('\n'));
  assert.deepEqual(syncProjectFiles(db), { read: true, invalid: [] });
  assert.deepEqual(syncProjectFiles(db), { read: false, invalid: [] });
  assert.deepEqual(settingsOf(db, root), { PROJECT_PORT: '3000', PROJECT_TEST: 'pnpm test' });
  assert.deepEqual(resourcesOf(db, root).map((resource) => [resource.kind, resource.ref]), [['repo', site]]);
  const id = addResource(db, { root, kind: 'asana', ref: '77', repo: site }).id;
  setProject(db, { label: 'Hooli', settings: { PROJECT_PORT: '', PROJECT_BOT_METIER: 'seo' } });
  const text = read();
  for (const comment of ['# Hooli, kept by hand', '# the tests of the site', '# the site']) assert.ok(text.includes(comment), `${comment} in\n${text}`);
  assert.deepEqual(parse(text).settings, { PROJECT_TEST: 'pnpm test', PROJECT_BOT_METIER: 'seo' });
  removeResource(db, { root, id });
  assert.deepEqual(parse(read()).resources, [{ kind: 'repo', ref: site }]);
  assert.deepEqual(syncProjectFiles(db).invalid, []);
  assert.deepEqual(settingsOf(db, root), { PROJECT_BOT_METIER: 'seo', PROJECT_TEST: 'pnpm test' });
});

test('an edit by hand not yet read is not lost by a write from the cockpit', () => {
  const db = openDatabase(':memory:');
  const { root, file, read } = projectFolder();
  saveProject(db, { label: 'Agence', root, settings: { PROJECT_TEST: 'a' } });
  fs.writeFileSync(file, read().replace('PROJECT_TEST: a', 'PROJECT_TEST: b\n  PROJECT_DEV: c'));
  setProject(db, { label: 'Agence', settings: { PROJECT_CI: 'off' } });
  assert.deepEqual(parse(read()).settings, { PROJECT_TEST: 'b', PROJECT_DEV: 'c', PROJECT_CI: 'off' });
});

test('an invalid file keeps the last valid values and is told once; a write from the cockpit keeps it aside', () => {
  const db = openDatabase(':memory:');
  const { root, file, read } = projectFolder();
  saveProject(db, { label: 'Agence', root, settings: { PROJECT_TEST: 'npm test' } });
  for (const broken of ['settings: [unclosed', 'settings:\n  PATH: /bin\n', 'resources:\n  - kind: asana\n    ref: abc\n', 'other: 1\n']) {
    fs.writeFileSync(file, broken);
    const told = syncProjectFiles(db).invalid;
    assert.equal(told.length, 1, broken);
    assert.equal(told[0].label, 'Agence');
    assert.deepEqual(settingsOf(db, root), { PROJECT_TEST: 'npm test' });
    assert.deepEqual(syncProjectFiles(db).invalid, []);
  }
  setProject(db, { label: 'Agence', settings: { PROJECT_CI: 'off' } });
  assert.deepEqual(parse(read()).settings, { PROJECT_CI: 'off', PROJECT_TEST: 'npm test' });
  assert.equal(fs.readFileSync(path.join(root, INVALID_COPY), 'utf8'), 'other: 1\n');
});

test('a project declared in a folder that has a project.yml takes its values; a missing file is written from omac.db', () => {
  const db = openDatabase(':memory:');
  const { root, file, read } = projectFolder();
  fs.writeFileSync(file, 'settings:\n  PROJECT_TEST: make test\n');
  saveProject(db, { label: 'Agence', root, settings: { PROJECT_CI: 'off' } });
  assert.deepEqual(settingsOf(db, root), { PROJECT_CI: 'off', PROJECT_TEST: 'make test' });
  fs.rmSync(file);
  assert.deepEqual(syncProjectFiles(db).invalid, []);
  assert.deepEqual(parse(read()).settings, { PROJECT_CI: 'off', PROJECT_TEST: 'make test' });
});

test('a resource of a repo names a repo of the project', () => {
  assert.throws(() => parseProjectFile('resources:\n  - {kind: asana, ref: "1", repo: /nowhere}\n'), /not a repo of the project/);
  assert.throws(() => parseProjectFile('resources:\n  - {kind: url, ref: "https://a.b"}\n  - {kind: url, ref: "https://a.b"}\n'), /twice/);
  assert.deepEqual(parseProjectFile('resources:\n  - {kind: asana, ref: 1203}\n').resources, [{ kind: 'asana', ref: '1203', label: '', repo: '', settings: {} }]);
  assert.deepEqual(parseProjectFile('resources:\n  - {kind: repo, ref: /p/dev/landing, settings: {PROJECT_DEV: npm run dev, PROJECT_PORT: 3001}}\n').resources,
    [{ kind: 'repo', ref: '/p/dev/landing', label: '', repo: '', settings: { PROJECT_DEV: 'npm run dev', PROJECT_PORT: '3001' } }]);
  assert.throws(() => parseProjectFile('resources:\n  - {kind: url, ref: "https://a.example", settings: {PROJECT_DEV: x}}\n'), /Only a repo has settings/);
  const db = openDatabase(':memory:');
  const { root } = projectFolder();
  saveProject(db, { label: 'Agence', root });
  assert.throws(() => addResource(db, { root, kind: 'asana', ref: '9', repo: '/elsewhere' }), /not a repo of the project/);
});

test("each write of a project folder's project.yml is committed with what it did; a folder with omac's git stays one, a repo is not", async (t) => {
  const db = openDatabase(':memory:');
  const { root, repo } = projectFolder();
  const commits: string[] = [];
  setFolderCommitter(async (folder, message, paths) => {
    commits.push(`${path.basename(folder)}: ${message} [${paths.join(' ')}]`);
  });
  t.after(() => setFolderCommitter(null));
  saveProject(db, { label: 'Hooli', root });
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'omac-folder'), '');
  assert.equal(hasRepo(root), false);
  setProject(db, { label: 'Hooli', settings: { PROJECT_TEST: 'npm test' } });
  setProject(db, { label: 'Hooli', settings: { PROJECT_TEST: 'npm test' } });
  const site = repo('site-web');
  addResource(db, { root, kind: 'repo', ref: site });
  saveProject(db, { label: 'site', root: site });
  await commitFolders([root]);
  assert.deepEqual(commits, [
    'hooli: Write project.yml from omac.db [project.yml]',
    'hooli: Set PROJECT_TEST [project.yml]',
    `hooli: Add the repo ${site} [project.yml]`,
    'hooli:  []',
  ]);
});

const labelOf = (db: ReturnType<typeof openDatabase>, root: string) => declaredProjects(db).find((project) => project.root === root)?.label;

test("a project folder's name: is its label, a name another project has is refused, and a rename writes it", () => {
  const db = openDatabase(':memory:');
  const { dir, root, file, read } = projectFolder();
  saveProject(db, { label: 'lbe', root });
  const other = path.join(dir, 'agence');
  fs.mkdirSync(other);
  saveProject(db, { label: 'Agence', root: other });
  assert.equal(read().split('\n').find((line) => line && !line.startsWith('#')), 'name: lbe');
  fs.writeFileSync(file, read().replace('name: lbe', 'name: La Boutique Éphémère'));
  assert.deepEqual(syncProjectFiles(db), { read: true, invalid: [] });
  assert.equal(labelOf(db, root), 'La Boutique Éphémère');
  fs.writeFileSync(file, read().replace('name: La Boutique Éphémère', 'name: agence'));
  const told = syncProjectFiles(db).invalid;
  assert.equal(told.length, 1);
  assert.match(told[0].error, /already named Agence/);
  assert.equal(labelOf(db, root), 'La Boutique Éphémère');
  saveProject(db, { old: 'La Boutique Éphémère', label: 'LBE', root });
  assert.equal(parse(read()).name, 'LBE');
  assert.equal(labelOf(db, root), 'LBE');
  assert.equal(fs.readFileSync(path.join(root, INVALID_COPY), 'utf8').includes('name: agence'), true);
  saveProject(db, { old: 'Agence', label: 'Agence SEO', root: other });
  assert.equal(parse(fs.readFileSync(path.join(other, PROJECT_FILE), 'utf8')).name, 'Agence SEO');
});

test('a project folder without name: keeps the label of omac.db and gets it written on the first pass', () => {
  const db = openDatabase(':memory:');
  const { root, file, read } = projectFolder();
  saveProject(db, { label: 'Agence', root, settings: { PROJECT_TEST: 'a' } });
  fs.writeFileSync(file, '# kept by hand\nsettings:\n  PROJECT_TEST: b\n');
  assert.deepEqual(syncProjectFiles(db), { read: true, invalid: [] });
  assert.equal(labelOf(db, root), 'Agence');
  assert.deepEqual(parse(read()), { name: 'Agence', settings: { PROJECT_TEST: 'b' }, resources: [] });
  assert.ok(read().includes('# kept by hand'));
  assert.deepEqual(syncProjectFiles(db), { read: false, invalid: [] });
  const known = 'settings:\n  PROJECT_TEST: c\n';
  fs.writeFileSync(file, known);
  db.prepare('UPDATE project_files SET sha = ? WHERE root = ?').run(createHash('sha256').update(known).digest('hex'), root);
  assert.deepEqual(syncProjectFiles(db), { read: false, invalid: [] });
  assert.equal(parse(read()).name, 'Agence');
  assert.equal(labelOf(db, root), 'Agence');
});

test('a folder declared with a project.yml that names it takes that name', () => {
  const db = openDatabase(':memory:');
  const { root, file } = projectFolder();
  fs.writeFileSync(file, 'name: La Boutique Éphémère\nsettings:\n  PROJECT_TEST: make test\n');
  saveProject(db, { label: 'lbe', root, settings: { PROJECT_CI: 'off' } });
  assert.equal(labelOf(db, root), 'La Boutique Éphémère');
  assert.deepEqual(settingsOf(db, root), { PROJECT_CI: 'off', PROJECT_TEST: 'make test' });
  assert.throws(() => parseProjectFile('name: a/b\n'), /name: /);
});
