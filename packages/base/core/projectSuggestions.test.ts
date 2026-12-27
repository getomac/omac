import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { agencyClients, clientOfAsana, clientsFromText, NO_OMAP, pickerClients, readOmap, resembles, suggestions, type ProjectFacts } from './projectSuggestions.ts';
import { tempDir } from './tempdir.ts';

function seededOmap() {
  const file = path.join(tempDir('omac-omap-'), 'omap.db');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE projects (gid TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, workspace_gid TEXT NOT NULL, synced_at TEXT NOT NULL);
    CREATE TABLE project_clients (project_gid TEXT PRIMARY KEY, client TEXT NOT NULL);
    CREATE TABLE omac_projects (asana_project TEXT PRIMARY KEY, root TEXT NOT NULL);
    INSERT INTO projects VALUES ('11', '— Acme – Site & acquisition', '', 'w', 'x'), ('12', 'Acme – Black Friday', '', 'w', 'x'),
      ('21', 'Globex : refonte', '', 'w', 'x'), ('31', 'Interne agence', '', 'w', 'x');
    INSERT INTO project_clients VALUES ('11', 'acme'), ('12', 'acme'), ('21', 'globex');
    INSERT INTO omac_projects VALUES ('21', '/dev/globex-app');`);
  db.close();
  return file;
}

const project = (facts: Partial<ProjectFacts>): ProjectFacts => ({ label: 'x', root: '/dev/x', resources: [], ignored: '', taken: [], ...facts });

test('OMAP is read only when its base is there: absent, no link and no error', () => {
  assert.deepEqual(readOmap(path.join(tempDir('omac-omap-'), 'omap.db')), NO_OMAP);
  const omap = readOmap(seededOmap());
  assert.deepEqual(omap.projects.map((asana) => [asana.gid, asana.client]), [['12', 'acme'], ['21', 'globex'], ['31', ''], ['11', 'acme']]);
  assert.deepEqual(omap.roots, { 21: '/dev/globex-app' });
});

test('a project named like a client gets its Asana projects, the client and a readable name', () => {
  const omap = readOmap(seededOmap());
  const found = suggestions(project({ label: 'acme-v2', root: '/dev/acme-v2' }), omap, ['acme', 'globex']);
  assert.deepEqual(found.map((one) => [one.kind, one.ref, one.why]), [
    ['asana', '12', 'omap-client'], ['asana', '11', 'omap-client'], ['client', 'acme', 'omap'], ['label', 'Acme', 'client'],
  ]);
});

test("OMAP's link to the project's root comes first, and its client with it", () => {
  const found = suggestions(project({ label: 'web', root: '/dev/globex-app' }), readOmap(seededOmap()), ['globex']);
  assert.deepEqual(found.map((one) => [one.kind, one.ref, one.why]), [['asana', '21', 'omap-root'], ['client', 'globex', 'omap'], ['label', 'Globex', 'client']]);
});

test('without OMAP, a client comes from the agency connectors alone; without either, nothing', () => {
  assert.deepEqual(suggestions(project({ label: 'shop-ops', root: '/dev/shop-ops' }), NO_OMAP, ['shop', 'acme']).map((one) => [one.kind, one.ref, one.why]), [
    ['client', 'shop', 'connectors'], ['label', 'Shop', 'client'],
  ]);
  assert.deepEqual(suggestions(project({ label: 'acme-v2', root: '/dev/acme-v2' }), NO_OMAP, []), []);
});

test('what the project has, what the user ignored and a name taken are not suggested again', () => {
  const omap = readOmap(seededOmap());
  const had = project({ label: 'acme-v2', root: '/dev/acme-v2', resources: [{ kind: 'asana', ref: '12' }, { kind: 'client', ref: 'acme' }] });
  assert.deepEqual(suggestions(had, omap, ['acme']).map((one) => one.key), ['label:acme']);
  assert.deepEqual(suggestions({ ...had, taken: ['Acme'] }, omap, ['acme']), []);
  assert.deepEqual(suggestions(project({ label: 'acme-v2', root: '/dev/acme-v2', ignored: 'asana:11 label:acme' }), omap, ['acme']).map((one) => one.key), ['asana:12', 'client:acme']);
  assert.deepEqual(suggestions(project({ label: 'ACME', root: '/dev/acme' }), omap, ['acme']).map((one) => one.kind), ['asana', 'asana', 'client']);
});

test("an OMAP client the agency has no connector for is not suggested: an Asana project named like the project is", () => {
  assert.deepEqual(suggestions(project({ label: 'acme', root: '/dev/acme' }), readOmap(seededOmap()), ['globex']).map((one) => [one.kind, one.why]), [['asana', 'name']]);
});

test('a name resembles a client by its letters, one of its words or a common start', () => {
  assert.ok(resembles('mobile-v2', 'mobile'));
  assert.ok(resembles('vandelay-platform', 'vandelay'));
  assert.ok(resembles('Maison Cobalt', 'maisoncobalt'));
  assert.ok(!resembles('omac', 'acme'));
  assert.ok(!resembles('ed', 'edo'));
});

test("the agency's clients are the connectors' tools the transcripts list, kept once found", () => {
  assert.deepEqual(clientsFromText('{"addedNames":["mcp__claude_ai_MCP_Google_agence__google_acme_read","mcp__claude_ai_MCP_x__hubspot_pierre_et_co_read","google_<client>_read"]}'), ['acme', 'pierre_et_co']);
  const home = tempDir('omac-claude-');
  const state = tempDir('omac-state-');
  fs.mkdirSync(path.join(home, 'projects', 'a'), { recursive: true });
  fs.writeFileSync(path.join(home, 'projects', 'a', 's.jsonl'), '{"attachment":{"addedNames":["mcp__claude_ai_G__google_globex_read"]}}\n');
  assert.deepEqual(agencyClients(state, [home]), ['globex']);
  fs.rmSync(path.join(home, 'projects'), { recursive: true });
  assert.deepEqual(agencyClients(state, [home]), ['globex']);
});

test('without OMAP, the Asana project picked names the client: an agency client it says, else its start before a dash', () => {
  const cases: [string, string[], string][] = [
    ['Acme – Site & acquisition', [], 'acme'], ['— Groupe Client : refonte', [], 'groupe_client'], ['Refonte du site', [], ''],
    ['Refonte Globex 2027', ['globex', 'acme'], 'globex'],
  ];
  for (const [name, clients, expected] of cases) assert.equal(clientOfAsana(name, clients), expected, name);
  const picked = project({ label: 'site-web', root: '/dev/site-web', resources: [{ kind: 'asana', ref: '11', label: 'Acme – Site' }] });
  assert.deepEqual(suggestions(picked, NO_OMAP, []).map((one) => [one.kind, one.ref, one.why]), [['client', 'acme', 'asana'], ['label', 'Acme', 'client']]);
});

test("the client pickers list the agency's clients and those the projects already have, once each", () => {
  assert.deepEqual(pickerClients(['shop'], ['Acme', 'shop', 'Groupe Client']), ['acme', 'groupe_client', 'shop']);
});
