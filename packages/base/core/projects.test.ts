import { tempDir } from './tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { saveProject } from './projectSettings.ts';
import { resourcesOf } from './projectResources.ts';
import { knownProject, projectRows, projectWorker, PROJECT_COLUMNS, registerProjectField } from './projects.ts';

registerProjectField('test_detected', (row) => (row.test ? '' : `proposed for ${row.label}`));

function setup() {
  const home = tempDir('omac-projects-');
  const dev = path.join(home, 'Dev');
  for (const name of ['shop', 'blog']) fs.mkdirSync(path.join(dev, name, '.git'), { recursive: true });
  fs.mkdirSync(path.join(home, 'elsewhere'));
  fs.writeFileSync(path.join(home, 'config.sh'), '');
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    if (args[0] === 'config') return { code: 0, out: `OMAC_PROJECTS_DIR\t${path.join(home, 'Projets')}\nOMAC_DEV_DIR\t${dev}` };
    return { code: 0, out: args.slice(2).map((folder) => [folder, '', '', '', '', path.basename(folder) === 'shop' ? 'main' : '', 'main', '', '', `https://github.com/acme/${path.basename(folder)}.git`].join('\t')).join('\n') };
  };
  const reads = () => calls.filter((args) => args[0] === 'dashboard').map((args) => args.slice(2).map((folder) => path.basename(folder)));
  const configs = () => calls.filter((args) => args[0] === 'config').length;
  return { home, dev, db: openDatabase(':memory:'), run, reads, configs };
}

test('the repos found under the projects dir are listed after the declared ones, with what git says of them', async () => {
  const { db, run, home, reads } = setup();
  saveProject(db, { label: 'far', root: path.join(home, 'elsewhere'), settings: { PROJECT_WORKER: 'mac', PROJECT_CHECKS: 'npm test' } });
  const rows = await projectRows(db, run, home);
  assert.deepEqual(rows.map((row) => [row.label, row.kind, row.file]), [['far', 'declared', 'far'], ['blog', 'found', ''], ['shop', 'found', '']]);
  assert.deepEqual(Object.keys(rows[0]), [...PROJECT_COLUMNS, 'test_detected']);
  assert.equal(rows[0].worker, 'mac');
  assert.deepEqual(rows.map((row) => row.repo), ['', '1', '1']);
  assert.equal(rows[1].test_detected, 'proposed for blog');
  assert.equal(rows[2].base, 'main');
  assert.deepEqual(reads(), [['elsewhere', 'blog', 'shop']]);
  assert.equal(projectWorker(db, path.join(home, 'elsewhere')), 'mac');
  assert.ok(knownProject(db, path.join(home, 'Dev', 'shop')));
  assert.ok(!knownProject(db, path.join(home, 'nowhere')));
});

test('a settings change reads no repo again; an edited .omac reads that repo only', async () => {
  const { db, run, home, dev, reads, configs } = setup();
  await projectRows(db, run, home);
  saveProject(db, { label: 'shop', root: path.join(dev, 'shop'), settings: { PROJECT_DEV: 'npm start' } });
  const rows = await projectRows(db, run, home);
  assert.deepEqual(rows.map((row) => [row.label, row.dev]), [['shop', 'npm start'], ['blog', '']]);
  fs.writeFileSync(path.join(dev, 'blog', '.omac'), 'dev=npm start\n');
  await projectRows(db, run, home);
  assert.deepEqual(reads(), [['blog', 'shop'], ['blog']]);
  assert.equal(configs(), 1);
});

test('a declared folder that is gone is not listed, and a repo that appears is read alone', async () => {
  const { db, run, home, dev, reads } = setup();
  saveProject(db, { label: 'gone', root: path.join(home, 'missing') });
  await projectRows(db, run, home);
  fs.mkdirSync(path.join(dev, 'new', '.git'), { recursive: true });
  const rows = await projectRows(db, run, home);
  assert.deepEqual(rows.map((row) => row.label), ['blog', 'new', 'shop']);
  assert.deepEqual(reads(), [['blog', 'shop'], ['new']]);
});

test('the folders under ~/Projets are projects, listed with their repos in dev/ and their roles, beside the repos of ~/Dev', async () => {
  const { db, run, home, dev } = setup();
  const projets = path.join(home, 'Projets');
  for (const role of ['landing', 'framework']) fs.mkdirSync(path.join(projets, 'wp-motor', 'dev', role, '.git'), { recursive: true });
  fs.mkdirSync(path.join(projets, 'wp-motor', 'dev', 'notes'), { recursive: true });
  fs.mkdirSync(path.join(projets, 'agence', 'files'), { recursive: true });
  fs.mkdirSync(path.join(projets, 'site', '.git'), { recursive: true });
  fs.mkdirSync(path.join(projets, '.hidden'));
  const rows = await projectRows(db, run, home);
  assert.deepEqual(rows.map((row) => [row.label, row.kind, row.repo]), [['agence', 'found', ''], ['blog', 'found', '1'], ['shop', 'found', '1'], ['site', 'found', '1'], ['wp-motor', 'found', '']]);
  const motor = rows.find((row) => row.label === 'wp-motor')!;
  assert.deepEqual(JSON.parse(motor.resources).map((repo: { ref: string; role: string; main: boolean }) => [path.relative(projets, repo.ref), repo.role, repo.main]),
    [['wp-motor/dev/framework', 'framework', true], ['wp-motor/dev/landing', 'landing', false]]);
  assert.deepEqual(JSON.parse(motor.resources).map((repo: { remote: string }) => repo.remote), ['https://github.com/acme/framework.git', 'https://github.com/acme/landing.git']);
  assert.equal(rows.find((row) => row.label === 'shop')!.remote, 'https://github.com/acme/shop.git');
  assert.equal(JSON.parse(rows.find((row) => row.label === 'agence')!.resources).length, 0);
  assert.ok(knownProject(db, path.join(projets, 'agence')));

  saveProject(db, { label: 'WP Motor', root: path.join(projets, 'wp-motor') });
  assert.deepEqual(resourcesOf(db, path.join(projets, 'wp-motor')).map((resource) => [resource.kind, path.basename(resource.ref), resource.role, resource.main]),
    [['repo', 'framework', 'framework', true], ['repo', 'landing', 'landing', false]]);
  const declared = (await projectRows(db, run, home)).find((row) => row.label === 'WP Motor')!;
  assert.deepEqual(JSON.parse(declared.resources).map((repo: { role: string; remote: string }) => [repo.role, repo.remote]),
    [['framework', 'https://github.com/acme/framework.git'], ['landing', 'https://github.com/acme/landing.git']]);
  assert.ok(fs.existsSync(path.join(dev, 'shop')));
});

test('a projects dir that is the dev dir keeps only its git repos', async () => {
  const { db, home, dev } = setup();
  fs.mkdirSync(path.join(dev, 'scratch'));
  const run = async (args: string[]) => (args[0] === 'config'
    ? { code: 0, out: `OMAC_PROJECTS_DIR\t${dev}\nOMAC_DEV_DIR\t${dev}` }
    : { code: 0, out: '' });
  assert.deepEqual((await projectRows(db, run, home)).map((row) => row.label), ['blog', 'shop']);
});
