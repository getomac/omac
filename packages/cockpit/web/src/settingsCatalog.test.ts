import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settingKeys } from '../../../base/core/settings.ts';
import { GROUP_IDS, type CatalogGroup, catalogKeys, folded, rowId, rowState, searchCatalog, settingsAddress, settingsCatalog, settingsPlace, toggleWrite, withPlaced } from './settingsCatalog.ts';

const SECRETS_KEPT_ELSEWHERE = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'];

test('every setting the Core knows lives in a group, once', () => {
  const keys = catalogKeys(settingsCatalog());
  const missing = settingKeys().filter((key) => !keys.includes(key));
  assert.deepEqual(missing, []);
  const twice = keys.filter((key, at) => keys.indexOf(key) !== at);
  assert.deepEqual(twice, []);
  for (const key of SECRETS_KEPT_ELSEWHERE) assert.ok(keys.includes(key), key);
});

test('the pool is the Claude accounts list, a body of its own', () => {
  const comptes = settingsCatalog().find((group) => group.id === 'comptes')!;
  assert.equal(comptes.sections[0].id, 'claude');
  assert.equal(comptes.sections[0].body, 'claude-accounts');
});

test('five groups in the order of the mockup, each with its sections', () => {
  const groups = settingsCatalog();
  assert.deepEqual(groups.map((group) => group.id), GROUP_IDS);
  assert.deepEqual(groups.map((group) => group.sections.map((section) => section.id)), [
    ['profil', 'apparence', 'ecoute', 'notifications', 'apps'],
    ['claude', 'github', 'services', 'secrets', 'appareils'],
    ['workspaces', 'projets', 'sources'],
    ['modeles', 'permissions', 'computer-use', 'merge', 'rythme', 'chat', 'usage'],
    ['serveur', 'poste', 'dimensionnement', 'maintenance'],
  ]);
});

test('a section the product places joins its group in order, or gives its body to the section of the same id', () => {
  const groups = withPlaced(settingsCatalog(), [
    { group: 'espaces', id: 'projets', tab: 'projects', title: 'Projets', order: 20, words: 'connecteurs' },
    { group: 'espaces', id: 'metiers', tab: 'metiers', title: 'Métiers', order: 40 },
  ]);
  const espaces = groups.find((group) => group.id === 'espaces')!;
  assert.deepEqual(espaces.sections.map((section) => section.id), ['workspaces', 'projets', 'sources', 'metiers']);
  const projets = espaces.sections[1];
  assert.equal(projets.body, 'tab:projects');
  assert.equal(espaces.sections[3].body, 'tab:metiers');
  assert.ok(projets.rows.some((row) => row.key === 'OMAC_PROJECTS_DIR'), 'its own rows stay');
  assert.match(projets.words ?? '', /connecteurs/);
});

test('a value is modified only when set and different from its default', () => {
  assert.deepEqual(rowState({ kind: 'text' }, '', 'Camille'), { modified: false, effective: 'Camille', fallback: 'Camille' });
  assert.equal(rowState({ kind: 'number' }, '80', '80').modified, false);
  assert.equal(rowState({ kind: 'number' }, '70', '80').modified, true);
  assert.equal(rowState({ kind: 'select' }, 'auto', '').modified, true);
});

test('a toggle compares what its values mean: 0 over a default off is no change', () => {
  const toggle = { kind: 'toggle', on: '1', off: '0' } as const;
  assert.equal(rowState(toggle, '0', '0').modified, false);
  assert.equal(rowState(toggle, '0', '').modified, false);
  assert.equal(rowState(toggle, '1', '').modified, true);
  assert.equal(rowState({ kind: 'toggle', on: 'on', off: 'off' }, 'off', 'on').modified, true);
});

test('a toggle switched back to its default is unset, else it writes its own on or off', () => {
  const toggle = { kind: 'toggle', on: '1', off: '0' } as const;
  assert.equal(toggleWrite(toggle, true, '1'), '');
  assert.equal(toggleWrite(toggle, false, '1'), '0');
  assert.equal(toggleWrite(toggle, true, '0'), '1');
  assert.equal(toggleWrite({ kind: 'toggle', on: 'on', off: 'off' }, false, 'on'), 'off');
});

const sample = (): CatalogGroup[] => [
  { id: 'toi', title: 'Toi', note: '', icon: 'you', sections: [
    { id: 'profil', title: 'Profil et langue', order: 10, rows: [
      { key: 'OMAC_USER_NAME', label: 'Prénom', hint: 'Comment tes agents t’appellent' },
      { key: 'OMAC_LANG', label: 'Langue' },
    ] },
  ] },
  { id: 'agents', title: 'Agents et travail', note: '', icon: 'agents', sections: [
    { id: 'modeles', title: 'Modèles', order: 10, rows: [
      { key: 'OMAC_CLAUDE_CODE_MODEL', label: 'Mode Code' },
      { key: 'OMAC_QA_MODEL', label: 'Modèle de la QA', advanced: true },
    ] },
    { id: 'merge', title: 'Merge et CI', order: 20, rows: [
      { key: 'OMAC_CI', label: 'Attendre la CI avant un merge' },
    ] },
  ] },
  { id: 'comptes', title: 'Comptes et accès', note: '', icon: 'access', sections: [
    { id: 'services', title: 'Services', body: 'services', words: 'slack gmail', order: 10, rows: [] },
  ] },
];

test('the search keeps the rows of every group at once, a section title keeps all its rows', () => {
  const found = searchCatalog(sample(), 'modele');
  assert.equal(found.total, 2);
  assert.deepEqual(found.groups.map((group) => [group.id, group.count]), [['agents', 2]]);
  assert.deepEqual(found.groups[0].sections, [{ id: 'modeles', rows: [0, 1], body: false, advanced: true }]);
});

test('the search finds a row by its help or its key, without accents or case', () => {
  assert.deepEqual(searchCatalog(sample(), 'APPELLENT').groups.map((group) => group.id), ['toi']);
  assert.equal(searchCatalog(sample(), 'omac_ci').total, 1);
  assert.equal(folded('Modèle'), 'modele');
});

test('advanced opens only when one of its rows is found', () => {
  const merge = searchCatalog(sample(), 'mode code').groups[0].sections[0];
  assert.equal(merge.advanced, false);
  assert.equal(searchCatalog(sample(), 'qa').groups[0].sections[0].advanced, true);
});

test('a list section is found by its words, counted once; nothing found is an empty result', () => {
  const found = searchCatalog(sample(), 'slack');
  assert.deepEqual(found.groups, [{ id: 'comptes', count: 1, sections: [{ id: 'services', rows: [], body: true, advanced: false }] }]);
  assert.deepEqual(searchCatalog(sample(), 'zzz'), { query: 'zzz', total: 0, groups: [] });
  assert.deepEqual(searchCatalog(sample(), '  '), { query: '', total: 0, groups: [] });
});

test('an address opens its group, its section, its row, the section an old page moved to, or a page out of the groups', () => {
  const placed = withPlaced(settingsCatalog(), [{ group: 'espaces', id: 'metiers', tab: 'metiers', title: 'Métiers', order: 40 }]);
  const cases: [string, ReturnType<typeof settingsPlace>][] = [
    ['agents', { group: 'agents', section: '', row: '' }],
    ['systeme', { group: 'systeme', section: '', row: '' }],
    ['comptes-github', { group: 'comptes', section: 'github', row: '' }],
    ['agents-computer-use', { group: 'agents', section: 'computer-use', row: '' }],
    ['agents-modeles-claude-coder-model', { group: 'agents', section: 'modeles', row: 'claude-coder-model' }],
    ['toi-ecoute-listen-phonon', { group: 'toi', section: 'ecoute', row: 'listen-phonon' }],
    ['toi-apparence-theme', { group: 'toi', section: 'apparence', row: 'theme' }],
    ['agents-modeles-nothing-here', { group: 'agents', section: 'modeles', row: '' }],
    ['agents-nowhere-theme', { group: 'agents', section: '', row: '' }],
    ['credentials', { group: 'comptes', section: 'services', row: '' }],
    ['workspaces-new', { group: 'espaces', section: 'workspaces', row: '' }],
    ['routines', { page: 'routines' }],
    ['rythme', { group: 'agents', section: 'rythme', row: '' }],
    ['nowhere', { group: 'toi', section: '', row: '' }],
  ];
  for (const [address, place] of cases) assert.deepEqual(settingsPlace(address), place, address);
  assert.deepEqual(settingsPlace('espaces-metiers', placed), { group: 'espaces', section: 'metiers', row: '' });
});

test('every row has an address of its own that opens it', () => {
  for (const group of settingsCatalog()) {
    for (const section of group.sections) {
      const ids = section.rows.map(rowId);
      assert.deepEqual(ids.filter((id, at) => !id || ids.indexOf(id) !== at), [], `${group.id}-${section.id}`);
      for (const id of ids) assert.deepEqual(settingsPlace(settingsAddress(group.id, section.id, id)), { group: group.id, section: section.id, row: id });
    }
  }
});
