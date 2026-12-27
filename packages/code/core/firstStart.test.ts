import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { resourcesOf } from '@omac/base/projectResources.ts';
import { saveProject } from '@omac/base/projectSettings.ts';
import {
  askRepos, askTriage, begin, clientNames, clientsBlock, finish, firstStartOf, firstStartShown, goTo, leave, projectSlug, proposeLabels, repoEnded, saveClients, setName, setRoot, setUsage, skip, usageBlock,
} from './firstStart.ts';

const opened = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

test('the screen shows on a fresh install only, again at her step until she reaches her home', () => {
  const db = opened();
  assert.equal(firstStartShown(firstStartOf(db), []), true, 'no project, no row: a fresh install');
  assert.equal(firstStartShown(firstStartOf(db), ['/home/camille/Dev/site']), false, 'an install that has a project never sees it');
  setName(db, ' Camille ', 10);
  setRoot(db, '/home/camille/Projets/mes-clients', 11);
  setUsage(db, ['projects'], 12);
  leave(db, 13);
  const left = firstStartOf(db)!;
  assert.equal(firstStartShown(left, ['/home/camille/Projets/mes-clients']), true, 'left unfinished, its own project made: it shows again');
  assert.equal(firstStartShown(left, ['/home/camille/Projets/mes-clients', '/home/camille/Dev/site']), false, 'left, then a project added in the settings: no longer');
  assert.deepEqual([left.step, left.name, left.leftAt], ['google', 'Camille', 13]);
  finish(db, 20);
  assert.equal(firstStartShown(firstStartOf(db), []), false, 'done: never again');
  finish(db, 30);
  assert.equal(firstStartOf(db)!.doneAt, 20);
});

test('the repositories she adds here keep the screen open, during their clone and after; another project closes it', () => {
  const db = opened();
  const hers = '/home/camille/Projets/mes-clients';
  assert.throws(() => askRepos(db, ['acme/shop'], 1), /connect Claude first/);
  setRoot(db, hers, 1);
  for (const names of [[], ['acme'], ['acme/shop; rm'], ['../shop']]) assert.throws(() => askRepos(db, names, 2), /owner\/name/);
  askRepos(db, ['acme/shop', 'acme/docs'], 2);
  const shown = (...roots: string[]) => firstStartShown(firstStartOf(db), [hers, ...roots]);
  assert.equal(shown('/home/camille/Dev/shop'), true, 'its folder shows as a project before its clone ends');
  repoEnded(db, 'acme/shop', { root: '/home/camille/Dev/shop' });
  repoEnded(db, 'acme/docs', { error: 'fatal: no network' });
  assert.deepEqual([shown('/home/camille/Dev/shop'), shown('/home/camille/Dev/shop', '/home/camille/Dev/site')], [true, false]);
  assert.equal(shown('/elsewhere/shop'), false, 'done: its own folder only');
  askRepos(db, ['acme/shop', 'acme/docs'], 3);
  assert.deepEqual(firstStartOf(db)!.repos.map((one) => [one.repo, one.state, one.error]), [['acme/shop', 'done', ''], ['acme/docs', 'cloning', '']], 'the one that failed is tried again');
  goTo(db, 'phone', 4);
  assert.equal(shown('/home/camille/Dev/shop'), true, 'the last step too');
});

test('no step past the welcome before her assistant is there, nor a step or a service it does not know', () => {
  const db = opened();
  begin(db, 1);
  assert.throws(() => goTo(db, 'accounts', 2), /connect Claude first/);
  assert.throws(() => goTo(db, 'nowhere', 2), /no step nowhere/);
  assert.throws(() => setName(db, '', 2), /first name/);
  assert.throws(() => setName(db, 'a\nb', 2), /first name/);
  assert.throws(() => skip(db, 'github', 2), /no service github/);
  skip(db, 'slack', 3);
  skip(db, 'slack', 4);
  assert.deepEqual(firstStartOf(db)!.skipped, ['slack']);
  assert.equal(firstStartOf(db)!.step, 'welcome');
});

test('her project folder is named from its label', () => {
  assert.equal(projectSlug('Mes clients'), 'mes-clients');
  assert.equal(projectSlug('Équipe à Lyon'), 'equipe-a-lyon');
  assert.equal(projectSlug('!!!'), 'omac');
});

test('the clients a sentence names: commas, lines, the last « et », accents kept, an article dropped, each once', () => {
  assert.deepEqual(clientNames('Maison Solène, Atelier Brume, Vertige Escalade et le Cabinet Kermadec'), ['Maison Solène', 'Atelier Brume', 'Vertige Escalade', 'Cabinet Kermadec']);
  assert.deepEqual(clientNames('- Dupont et Fils\n- La Redoute\n\n- dupont et fils.'), ['Dupont et Fils', 'La Redoute']);
  assert.deepEqual(clientNames('Dupont et Fils'), ['Dupont et Fils']);
  assert.deepEqual(clientNames("l'Atelier ; les Halles"), ['Atelier', 'Halles']);
  assert.deepEqual(clientNames(' , \n'), []);
});

test('each client is proposed the label named like it, a label once, none when nothing is close', () => {
  const labels = ['Clients/Atelier Brume', 'Clients/Maison Solène', 'Interne', 'Newsletters', 'Vertige'];
  assert.deepEqual(proposeLabels(['Maison Solene', 'Atelier Brume', 'Vertige Escalade', 'Cabinet Kermadec'], labels), [
    { name: 'Maison Solene', label: 'Clients/Maison Solène' }, { name: 'Atelier Brume', label: 'Clients/Atelier Brume' },
    { name: 'Vertige Escalade', label: 'Vertige' }, { name: 'Cabinet Kermadec', label: '' },
  ]);
  assert.deepEqual(proposeLabels(['Vertige Escalade', 'Vertige'], ['Vertige']).map((one) => one.label), ['', 'Vertige'], 'the exact name wins');
  assert.deepEqual(proposeLabels(['Acme'], []), [{ name: 'Acme', label: '' }]);
});

const withProject = (t: TestContext) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'omac-first-start-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = opened();
  saveProject(db, { label: 'Mes clients', root });
  setRoot(db, root, 1);
  return { db, root, labels: () => resourcesOf(db, root).filter((one) => one.kind === 'gmail').map((one) => [one.ref, one.label]) };
};

test('her confirmed clients are kept, their labels resources of her project; a correction replaces them', (t) => {
  const { db, root, labels } = withProject(t);
  saveClients(db, [{ name: ' Maison Solène ', label: 'Clients/Maison Solène' }, { name: 'Kermadec', label: '' }, { name: 'Brume', label: 'Vertige' }]);
  assert.deepEqual(firstStartOf(db)!.clients.map((one) => one.name), ['Maison Solène', 'Kermadec', 'Brume']);
  assert.deepEqual(labels(), [['Clients/Maison Solène', 'Maison Solène'], ['Vertige', 'Brume']]);
  assert.match(clientsBlock(db, root), /- Kermadec: no Gmail label, known by its messages/);
  assert.equal(clientsBlock(db, '/another'), '', 'another project is told nothing');
  saveClients(db, [{ name: 'Maison Solène', label: 'Clients' }, { name: 'Brume', label: 'Clients' }]);
  assert.deepEqual(labels(), [['Clients', 'Maison Solène, Brume']]);
});

test('clients that cannot be kept write nothing', (t) => {
  const { db, labels } = withProject(t);
  for (const clients of [[{ name: '', label: '' }], [{ name: 'a\nb', label: '' }], [{ name: 'Acme', label: 'A' }, { name: 'acme', label: '' }], [{ name: 'Acme', label: 'A' }, { name: 'B', label: 'x\ny' }]]) {
    assert.throws(() => saveClients(db, clients));
  }
  assert.deepEqual([firstStartOf(db)!.clients, labels()], [[], []]);
  const fresh = opened();
  assert.throws(() => askTriage(fresh, 2), /connect Claude first/);
  assert.equal(firstStartOf(fresh)!.triageAt, null);
});

test('what she hands to omac gives her next step, again after a reload, and can be changed without losing anything', () => {
  const db = opened();
  begin(db, 1);
  assert.throws(() => setUsage(db, ['code'], 1), /connect Claude first/);
  setRoot(db, '/home/camille/Projets/mon-assistant', 2);
  goTo(db, 'usage', 3);
  assert.deepEqual([firstStartOf(db)!.step, firstStartOf(db)!.usage], ['usage', null]);
  for (const usage of [[], ['work'], ['code', 'work']]) assert.throws(() => setUsage(db, usage, 4), /one at least/);
  setUsage(db, ['daily', 'code'], 5);
  assert.deepEqual([firstStartOf(db)!.step, firstStartOf(db)!.usage], ['code', ['code', 'daily']]);
  askRepos(db, ['acme/shop'], 6);
  skip(db, 'google', 7);
  goTo(db, 'usage', 8);
  assert.deepEqual(firstStartOf(db)!.usage, ['code', 'daily'], 'back on the question: her answer is still ticked');
  const state = setUsage(db, ['projects'], 9);
  assert.deepEqual([state.step, state.usage, state.skipped, state.repos.length], ['google', ['projects'], ['google'], 1]);
});

test('a first start under way at the update goes on: the question for the accounts, her own step past them', () => {
  for (const [step, repos, now, usage] of [
    ['welcome', '[]', 'welcome', []], ['accounts', '[]', 'usage', []],
    ['clients', '[]', 'clients', ['projects']], ['triage', '[]', 'triage', ['projects']],
    ['phone', '[{"repo":"acme/shop","state":"done","root":"/dev/shop","error":""}]', 'phone', ['code', 'projects']],
  ] as const) {
    const db = opened();
    setRoot(db, '/home/camille/Projets/mes-clients', 1);
    db.prepare('UPDATE first_start SET step = ?, repos = ?, skipped = ?, name = ? WHERE id = 1').run(step, repos, '["slack"]', 'Camille');
    const state = firstStartOf(db)!;
    assert.equal(state.usage, null, `${step}: never asked`);
    assert.deepEqual([state.step, state.uses, state.name, state.skipped, state.repos.length], [now, usage, 'Camille', ['slack'], JSON.parse(repos).length], step);
    assert.equal(firstStartShown(state, [state.root, '/dev/shop'].slice(0, 1 + state.repos.length)), true);
  }
});

test('her assistant reads what she hands it, in the words that fit; nothing for another project nor before the question', () => {
  const db = opened();
  const root = '/home/camille/Projets/mon-assistant';
  setRoot(db, root, 1);
  assert.equal(usageBlock(db, root), '');
  setUsage(db, ['daily'], 2);
  assert.match(usageBlock(db, root), /everyday life/);
  assert.match(usageBlock(db, root), /Never use words like repository/);
  assert.match(usageBlock(db, root), /Do not speak of clients/);
  assert.equal(usageBlock(db, '/another'), '');
  setUsage(db, ['code', 'projects'], 3);
  assert.doesNotMatch(usageBlock(db, root), /Never use words|Do not speak/);
});

test('an answer never given is never told to her assistant: a first start of before the question, done or under way', () => {
  for (const [step, repos, done] of [['triage', '[]', 20], ['triage', '[]', null], ['phone', '[{"repo":"acme/shop","state":"done","root":"/dev/shop","error":""}]', null]] as const) {
    const db = opened();
    const root = '/home/camille/Projets/mes-clients';
    setRoot(db, root, 1);
    db.prepare('UPDATE first_start SET step = ?, repos = ?, done_at = ? WHERE id = 1').run(step, repos, done);
    assert.equal(usageBlock(db, root), '', `${step}, ${done ? 'done' : 'under way'}`);
  }
});
