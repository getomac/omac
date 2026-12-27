import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { MIGRATIONS, migrate, openDatabase } from './db.ts';
import { addResource, briefLines, clientConnectors, inProject, projectOf, projectRepos, Refused, removeResource, repoCheckout, repoIdSuffix, resourcesOf, setRepoSettings } from './projectResources.ts';
import { effectiveSettings, projectionText, removeProject, saveProject } from './projectSettings.ts';
import { declaredSetting, projectSetting } from './projects.ts';
import { tempDir } from './tempdir.ts';

const fresh = () => openDatabase(':memory:');

function folders() {
  const dir = tempDir('omac-project-resources-');
  const repo = (name: string) => {
    fs.mkdirSync(path.join(dir, name, '.git'), { recursive: true });
    return path.join(dir, name);
  };
  const folder = (name: string) => {
    fs.mkdirSync(path.join(dir, name), { recursive: true });
    return path.join(dir, name);
  };
  return { dir, repo, folder };
}

test('the migration gives every project declared until then its repo as its resource repo, and changes nothing else', () => {
  const before = tempDir('omac-migrations-');
  for (const name of fs.readdirSync(MIGRATIONS).filter((file) => file < '078.sql')) fs.copyFileSync(path.join(MIGRATIONS, name), path.join(before, name));
  const db = new DatabaseSync(':memory:');
  migrate(db, before);
  db.exec(`INSERT INTO project_settings (label, root, position, settings) VALUES
    ('shop', '/dev/shop', 0, '{"PROJECT_DEV":"pnpm dev"}'), ('blog', '/dev/blog', 1, '{}')`);
  const settings = () => db.prepare('SELECT label, root, position, settings FROM project_settings ORDER BY position').all();
  const kept = JSON.stringify(settings());
  migrate(db);
  assert.equal(JSON.stringify(settings()), kept);
  assert.deepEqual(db.prepare('SELECT root, kind, ref, label FROM project_resources ORDER BY root').all().map((row) => ({ ...row })), [
    { root: '/dev/blog', kind: 'repo', ref: '/dev/blog', label: '' },
    { root: '/dev/shop', kind: 'repo', ref: '/dev/shop', label: '' },
  ]);
});

test('a project declared on a git checkout gets it as its main repo, a folder without one gets none', () => {
  const db = fresh();
  const { repo, folder } = folders();
  const shop = repo('shop');
  const notes = folder('notes');
  saveProject(db, { label: 'shop', root: shop });
  saveProject(db, { label: 'notes', root: notes });
  assert.deepEqual(resourcesOf(db, shop).map((r) => [r.kind, r.ref, r.main, r.missing]), [['repo', shop, true, false]]);
  assert.deepEqual(resourcesOf(db, notes), []);
});

test('resources are added and removed, checked by kind, and follow the project when it is renamed, moved or removed', () => {
  const db = fresh();
  const { repo, folder } = folders();
  const shop = repo('shop');
  const front = repo('front');
  const drive = folder('drive');
  saveProject(db, { label: 'shop', root: shop });
  addResource(db, { root: shop, kind: 'repo', ref: front + '/', label: 'Front' });
  addResource(db, { root: shop, kind: 'asana', ref: '1201234567890', label: 'Roadmap' });
  const client = addResource(db, { root: shop, kind: 'client', ref: 'Acme Corp' });
  addResource(db, { root: shop, kind: 'files', ref: drive });
  assert.throws(() => addResource(db, { root: shop, kind: 'asana', ref: '1201234567890' }), /already has/);
  assert.throws(() => addResource(db, { root: shop, kind: 'asana', ref: 'abc' }), /gid/);
  assert.throws(() => addResource(db, { root: shop, kind: 'repo', ref: drive }), /not a git checkout/);
  assert.throws(() => addResource(db, { root: shop, kind: 'files', ref: 'relative' }), /absolute path/);
  assert.throws(() => addResource(db, { root: shop, kind: 'slack', ref: 'x' }), Refused);
  assert.throws(() => addResource(db, { root: shop, kind: 'gmail', ref: 'Clients/\nAcme' }), /Gmail label/);
  assert.throws(() => addResource(db, { root: shop, kind: 'gmail', ref: ' ' }), Refused);
  const label = addResource(db, { root: shop, kind: 'gmail', ref: 'Clients/Acme Corp' });
  const channel = addResource(db, { root: shop, kind: 'slack', ref: 'C0123ABCD', label: '#acme' });
  assert.deepEqual(resourcesOf(db, shop).slice(-2).map((r) => [r.kind, r.ref]), [['gmail', 'Clients/Acme Corp'], ['slack', 'C0123ABCD']]);
  removeResource(db, { root: shop, id: label.id });
  removeResource(db, { root: shop, id: channel.id });
  assert.throws(() => addResource(db, { root: '/dev/unknown', kind: 'url', ref: 'https://x.dev' }), /declare it first/);
  assert.deepEqual(resourcesOf(db, shop).map((r) => [r.kind, r.ref, r.label]), [
    ['repo', shop, ''], ['repo', front, 'Front'], ['asana', '1201234567890', 'Roadmap'], ['client', 'Acme Corp', ''], ['files', drive, ''],
  ]);
  removeResource(db, { root: shop, id: client.id });
  assert.throws(() => removeResource(db, { root: shop, id: client.id }), /No resource/);
  const moved = repo('shop-moved');
  saveProject(db, { old: 'shop', label: 'boutique', root: moved });
  assert.deepEqual(resourcesOf(db, shop), []);
  assert.deepEqual(resourcesOf(db, moved).map((r) => [r.kind, r.ref, r.main]), [
    ['repo', moved, true], ['repo', front, false], ['asana', '1201234567890', false], ['files', drive, false],
  ]);
  removeProject(db, { label: 'boutique' });
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM project_resources').get() as { n: number }).n, 0);
});

test('the brief tells every resource and its tool, and nothing for a project with its main repo alone', () => {
  const db = fresh();
  const { repo, folder } = folders();
  const shop = repo('shop');
  const front = repo('front');
  const drive = folder('drive');
  saveProject(db, { label: 'shop', root: shop });
  assert.equal(briefLines(db, shop), '');
  addResource(db, { root: shop, kind: 'repo', ref: front });
  addResource(db, { root: shop, kind: 'asana', ref: '1201234567890', label: 'Roadmap' });
  addResource(db, { root: shop, kind: 'client', ref: 'Acme Corp', label: 'the shop owner' });
  addResource(db, { root: shop, kind: 'files', ref: drive, label: 'Drive' });
  addResource(db, { root: shop, kind: 'url', ref: 'https://shop.example', label: 'Production' });
  fs.rmSync(drive, { recursive: true });
  assert.deepEqual(clientConnectors('Acme Corp'), ['google_acme_corp_read', 'hubspot_acme_corp_read']);
  assert.equal(briefLines(db, shop), [
    `- repo \`shop\`: \`${shop}\`, the project's main git checkout (role \`shop\`); omac runs its issues, PRs and worktrees, and starts there when no repo is named`,
    `- repo \`front\`: \`${front}\`, another git checkout of the project (role \`front\`); omac runs its issues, PRs and worktrees too: a change to it is a task of its own, and a tool that takes repo starts there with repo=\`front\``,
    '- asana `Roadmap`: the Asana project gid `1201234567890`; read it with the Asana MCP tools',
    '- client `Acme Corp` (the shop owner): its connectors are the MCP servers `google_acme_corp_read` (Google Analytics 4, Search Console, Ads) and `hubspot_acme_corp_read` (HubSpot)',
    '- url `Production`: https://shop.example',
  ].join('\n'));
});

test("a repo placed in a project's dev/ gives that project, a repo of its own or unknown gives itself", () => {
  const db = fresh();
  const { repo, folder } = folders();
  const agency = folder('agency');
  const site = repo('agency/dev/site');
  const shop = repo('shop');
  saveProject(db, { label: 'agency', root: agency });
  saveProject(db, { label: 'shop', root: shop });
  addResource(db, { root: agency, kind: 'repo', ref: shop });
  assert.equal(projectOf(db, site), agency);
  assert.equal(projectOf(db, `${site}/`), agency);
  assert.equal(projectOf(db, shop), shop);
  assert.equal(projectOf(db, '/nowhere/alone'), '/nowhere/alone');
  assert.equal(projectOf(db, ''), '');  assert.ok(inProject(db, { project: 'agency', root: site }, agency), "a task of the project's other repo is the project's");
  assert.ok(inProject(db, { project: 'agency', root: site }, 'agency'));
  assert.ok(!inProject(db, { project: 'shop', root: shop }, agency));
});

test("every repo of a project runs: its main one at the root, else its first, the others named by their role (#1526)", () => {
  const db = fresh();
  const { repo, folder } = folders();
  const motor = folder('wp-motor');
  const framework = repo('wp-motor/dev/framework');
  const landing = repo('wp-motor/dev/Landing Page');
  const otherLanding = repo('elsewhere/landing-page');
  saveProject(db, { label: 'WP Motor', root: motor });
  addResource(db, { root: motor, kind: 'repo', ref: otherLanding });
  const repos = projectRepos(db, motor);
  assert.deepEqual(repos.map((one) => [one.checkout, one.role, one.main, repoIdSuffix(one)]), [
    [framework, 'framework', true, ''],
    [landing, 'landing-page', false, '-landing-page'],
    [otherLanding, 'landing-page-2', false, '-landing-page-2'],
  ]);
  const shop = repo('shop');
  const front = repo('front');
  saveProject(db, { label: 'shop', root: shop });
  addResource(db, { root: shop, kind: 'repo', ref: front });
  assert.deepEqual(projectRepos(db, shop).map((one) => [one.role, one.main, repoIdSuffix(one)]), [['shop', true, ''], ['front', false, '-front']]);
  assert.match(briefLines(db, motor), /main git checkout \(role `framework`\)/);
});

test('a start without an issue goes to the repo its role names, else the main repo, else the folder', () => {
  const db = fresh();
  const { repo, folder } = folders();
  const motor = folder('wp-motor');
  const notes = folder('notes');
  saveProject(db, { label: 'WP Motor', root: motor });
  saveProject(db, { label: 'notes', root: notes });
  assert.equal(repoCheckout(db, motor), motor);
  const framework = repo('wp-motor/dev/framework');
  const landing = repo('wp-motor/dev/landing');
  addResource(db, { root: motor, kind: 'repo', ref: framework });
  addResource(db, { root: motor, kind: 'repo', ref: landing });
  assert.equal(repoCheckout(db, motor), framework);
  assert.equal(repoCheckout(db, motor, 'landing'), landing);
  assert.equal(repoCheckout(db, `${motor}/`, 'framework'), framework);
  assert.equal(repoCheckout(db, landing), landing);
  assert.equal(repoCheckout(db, landing, 'framework'), framework);
  assert.throws(() => repoCheckout(db, motor, 'blog'), (error) => error instanceof Refused && /No repo blog in the project: framework, landing/.test(error.message));
  assert.throws(() => repoCheckout(db, notes, 'site'), /it has none/);
  assert.equal(repoCheckout(db, notes), notes);
  const shop = repo('shop');
  saveProject(db, { label: 'shop', root: shop });
  assert.equal(repoCheckout(db, shop), shop);
});

test("a repo's own settings are kept on its resource and projected after the project's, never on the repo at the root", () => {
  const db = fresh();
  const { repo, folder } = folders();
  const motor = folder('wp-motor');
  const framework = repo('wp-motor/dev/framework');
  const landing = repo('wp-motor/dev/landing');
  saveProject(db, { label: 'WP Motor', root: motor, settings: { PROJECT_TEST: 'npm test' } });
  const { id } = resourcesOf(db, motor).find((resource) => resource.ref === landing)!;
  setRepoSettings(db, { root: motor, id, settings: { PROJECT_DEV: 'pnpm dev', PROJECT_TEST: 'pnpm test' } });
  setRepoSettings(db, { root: motor, id, settings: { PROJECT_TEST: '' } });
  assert.deepEqual(projectRepos(db, motor).find((one) => one.checkout === landing)?.settings, { PROJECT_DEV: 'pnpm dev' });
  assert.throws(() => setRepoSettings(db, { root: motor, id, settings: { HOME: '/' } }), /Not a project setting/);
  assert.equal(projectionText(db), [
    `${motor}\tWP Motor`,
    `${motor}\tWP Motor\tPROJECT_TEST\tnpm test`,
    `@repo\t${motor}\t${framework}\tframework\t`,
    `@repo\t${motor}\t${landing}\tlanding\t-landing`,
    `${landing}\tWP Motor\tPROJECT_DEV\tpnpm dev`,
  ].map((line) => `${line}\n`).join(''));
  const shop = repo('shop');
  saveProject(db, { label: 'shop', root: shop });
  const main = resourcesOf(db, shop)[0];
  assert.throws(() => setRepoSettings(db, { root: shop, id: main.id, settings: { PROJECT_DEV: 'x' } }), /take the project's settings|takes the project's settings/);
});

test("a repo of a project folder reads the folder's settings, its own winning; a repo in no folder reads its own", () => {
  const db = fresh();
  const { repo, folder } = folders();
  const site = repo('lbe/dev/site');
  const app = repo('lbe/dev/app');
  const lbe = folder('lbe');
  const alone = repo('alone');
  saveProject(db, { label: 'lbe', root: lbe, settings: { PROJECT_ASANA: '42', PROJECT_TEST: 'npm test' } });
  saveProject(db, { label: 'lbe-app', root: app, settings: { PROJECT_TEST: 'pnpm test' } });
  saveProject(db, { label: 'alone', root: alone, settings: { PROJECT_TEST: 'make' } });
  const siteId = resourcesOf(db, lbe).find((one) => one.ref === site)!.id;
  setRepoSettings(db, { root: lbe, id: siteId, settings: { PROJECT_DEV: 'pnpm dev' } });
  assert.deepEqual(effectiveSettings(db, site), { PROJECT_ASANA: '42', PROJECT_DEV: 'pnpm dev', PROJECT_TEST: 'npm test' });
  assert.deepEqual(effectiveSettings(db, app), { PROJECT_ASANA: '42', PROJECT_TEST: 'pnpm test' });
  assert.equal(projectSetting(db, app, 'PROJECT_ASANA'), '42');
  assert.equal(declaredSetting(db, app, 'PROJECT_ASANA'), '');
  assert.deepEqual(effectiveSettings(db, alone), { PROJECT_TEST: 'make' });
  assert.deepEqual(effectiveSettings(db, lbe), { PROJECT_ASANA: '42', PROJECT_TEST: 'npm test' });
});
