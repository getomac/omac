import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectGroups, projectHolding, repoRole } from './projectGroups.ts';

const repo = (ref: string, extra: Record<string, unknown> = {}) => ({ id: 1, kind: 'repo', ref, label: '', role: ref.split('/').pop(), main: false, missing: false, ...extra });

test('a repo declared as a project of its own goes under the project folder it lives in, never as a line (#1663)', () => {
  const rows = [
    { label: 'omac', path: '/h/Dev/omac', repo: '1', remote: 'https://github.com/oma-suite/omac.git', resources: JSON.stringify([repo('/h/Dev/omac', { main: true })]) },
    { label: 'site-web', path: '/h/Projets/lbe/dev/site-web', repo: '1', remote: 'git@github.com:acme/lbe-site.git' },
    { label: 'mobile-site-web', path: '/h/Projets/mobile/dev/site-web', repo: '1' },
    { label: 'initech-hub', path: '/h/Projets/initech/dev/hub', repo: '1' },
    { label: 'lbe', path: '/h/Projets/lbe', repo: '', resources: JSON.stringify([repo('/h/Projets/lbe/dev/site-web', { main: true, remote: 'git@github.com:acme/lbe-site.git' })]) },
    { label: 'mobile', path: '/h/Projets/mobile', repo: '' },
    { label: 'initech', path: '/h/Projets/initech', repo: '' },
  ];
  const groups = projectGroups(rows);
  assert.deepEqual(groups.map((group) => group.project.label), ['omac', 'lbe', 'mobile', 'initech']);
  const lbe = groups.find((group) => group.project.label === 'lbe')!;
  assert.deepEqual(lbe.repos.map(({ role, path, main, label, github }) => ({ role, path, main, label, github })), [
    { role: 'site-web', path: '/h/Projets/lbe/dev/site-web', main: true, label: 'site-web', github: 'acme/lbe-site' },
  ]);
  assert.deepEqual(groups.find((group) => group.project.label === 'initech')!.repos.map((one) => [one.role, one.label]), [['hub', 'initech-hub']]);
  const omac = groups[0];
  assert.equal(omac.loneRepo, true);
  assert.deepEqual(omac.repos, []);
  assert.equal(lbe.loneRepo, false);
});

test("a folder's repos come from its resources too, the main one first, and one shown once", () => {
  const rows = [{
    label: 'shop', path: '/p/shop', repo: '',
    resources: JSON.stringify([repo('/p/shop/dev/api'), repo('/p/shop/dev/web', { main: true }), repo('/elsewhere/infra'), { id: 9, kind: 'url', ref: 'https://shop.example' }]),
  }, { label: 'shop-api', path: '/p/shop/dev/api', repo: '1' }];
  const [shop] = projectGroups(rows);
  assert.deepEqual(shop.repos.map((one) => [one.role, one.main, one.label]), [['web', true, ''], ['api', false, 'shop-api'], ['infra', false, '']]);
});

test('a repo another project names as its repo goes under that project even when it lives elsewhere', () => {
  const rows = [
    { label: 'infra', path: '/d/infra', repo: '1' },
    { label: 'shop', path: '/p/shop', repo: '', resources: JSON.stringify([repo('/d/infra')]) },
  ];
  assert.deepEqual(projectGroups(rows).map((group) => [group.project.label, group.repos.map((one) => one.label)]), [['shop', ['infra']]]);
});

test("a repo's role is proposed from its name: owner/repo, an https or ssh URL, .git dropped, in a folder's slug", () => {
  assert.equal(repoRole('acme/Site-Web'), 'site-web');
  assert.equal(repoRole('https://github.com/acme/hub.git'), 'hub');
  assert.equal(repoRole('git@github.com:acme/Mon Dépôt.git'), 'mon-depot');
  assert.equal(repoRole(''), '');
});

test('a folder and the repos it holds belong to the same project, any other path to none (#2010)', () => {
  const rows = [
    { label: 'shop', path: '/h/Projets/atelier/dev/shop', repo: '1' },
    { label: 'Atelier', path: '/h/Projets/atelier', repo: '', resources: JSON.stringify([repo('/h/Dev/site')]) },
  ];
  assert.deepEqual(['/h/Projets/atelier', '/h/Projets/atelier/', '/h/Projets/atelier/dev/shop', '/h/Dev/site', '/h/Dev/other', ''].map((path) => projectHolding(path, rows)?.label), ['Atelier', 'Atelier', 'Atelier', 'Atelier', undefined, undefined]);
});
