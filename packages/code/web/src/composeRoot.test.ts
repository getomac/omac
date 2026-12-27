import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composeRoot, homeChoice } from './composeRoot.ts';

const projects = [{ root: '/a' }, { root: '/b' }];

test('a fresh cockpit or a root no longer listed composes on the first project, where the form writes the draft', () => {
  assert.equal(composeRoot(projects, ''), '/a');
  assert.equal(composeRoot(projects, '/gone'), '/a');
});

test('a listed root stays the composer root', () => {
  assert.equal(composeRoot(projects, '/b'), '/b');
});

test('an issue of a repo of a project folder stays in the home, on its repo, named after its project (#1660)', () => {
  const known = [{ root: '/shop', project: 'shop' }];
  const rows = [{ kind: 'found', root: '/lbe', project: 'lbe' }, { kind: 'repo', root: '/lbe/dev/site-web', project: 'lbe', role: '' }];
  const issue = { root: '/lbe/dev/site-web', number: '824', title: 'Log the ERP requests' };
  const home = homeChoice(known, '/shop', issue, rows);
  assert.equal(home.root, '/lbe/dev/site-web');
  assert.equal(home.issue?.number, '824');
  assert.deepEqual(home.projects, [...known, { root: '/lbe/dev/site-web', project: 'lbe · site-web' }]);
});

test('an issue of a listed project shows once that project is picked; none held leaves the projects as they are', () => {
  const known = [{ root: '/shop', project: 'shop' }, { root: '/blog', project: 'blog' }];
  const issue = { root: '/blog', number: '3' };
  assert.equal(homeChoice(known, '/shop', issue).issue, null);
  assert.equal(homeChoice(known, '/blog', issue).issue?.number, '3');
  assert.deepEqual(homeChoice(known, '/blog', null), { projects: known, root: '/blog', outside: false, issue: null });
});
