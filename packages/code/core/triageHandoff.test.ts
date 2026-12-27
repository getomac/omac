import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { saveProject } from '@omac/base/projectSettings.ts';
import { applyRows } from '@omac/base/store.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { ingest, listItems, readEnvelope, routeItems } from '@omac/conversation/triage.ts';

const dir = tempDir('omac-triage-handoff-');
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = path.join(dir, 'state');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(dir, 'token');
const { handoffPass } = await import('./triageHandoff.ts');

const TEMPLATE = fs.readFileSync(new URL('../../../prompts/triage-handoff.md', import.meta.url), 'utf8').replace(/\n+$/, '');
const AGENCE = '/p/agence';
const NOW = Date.parse('2026-12-17T09:00:00Z') / 1000;

function world(companions: string[]) {
  const database = openDatabase(':memory:');
  for (const [label, root] of [['Agence', AGENCE], ['Client', '/p/client'], ['Dentaire', '/p/dentaire']]) saveProject(database, { label, root });
  applyRows(database, 'tasks', companions.map((root) => ({ path: root, root, project: root, orchestrator: '1' })), 1);
  const resource = database.prepare("INSERT INTO project_resources (root, kind, ref, label, repo, settings, position) VALUES (?, 'gmail', ?, '', '', '{}', 0)");
  resource.run('/p/client', 'Clients/Client');
  resource.run('/p/dentaire', 'Clients/Dentaire');
  const read = (id: string, from: string, label: string) => ({ id: 0, readAt: NOW, source: 'gmail', externalId: id, lastId: `${id}-1`, link: '', subject: `Sujet ${id}`, lastFrom: from, addressed: 'to', at: NOW - 600, text: '', labels: [label] });
  const buffered = [read('a', 'lea@client.example', 'Clients/Client'), read('b', 'paul@client.example', 'Clients/Client'), read('c', 'monique@cabinet.example', 'Clients/Dentaire')];
  ingest(database, AGENCE, readEnvelope(JSON.stringify({ items: buffered.map((one) => ({ source: 'gmail', id: one.externalId, verdict: 'decide', confidence: 0.9 })) }), buffered), NOW);
  routeItems(database, AGENCE, NOW, 0.8);
  return database;
}

test('one message per project and pass, through the companion queue, each item once; a project without its companion keeps them', async () => {
  let database: DatabaseSync = world([AGENCE, '/p/client', '/p/dentaire']);
  const told: [string, string][] = [];
  const hands = {
    db: () => database,
    tasks: async () => [AGENCE, '/p/client'].map((root) => ({ path: root, root, orchestrator: '1' })),
    template: async () => TEMPLATE,
    tell: async (target: string, text: string) => void told.push([target, text]),
    now: () => NOW + 60,
  };
  assert.equal(await handoffPass(hands), 1);
  assert.deepEqual(told.map(([target]) => target), ['/p/client'], 'one message for two items of a project');
  assert.match(told[0][1], /^\[omac\] Incoming for Client, handed by the triage of Agence \(2\):\n\nThe incoming triage of the account/);
  assert.equal(told[0][1].match(/^<<<incoming$/gm)?.length, 2);
  assert.equal(await handoffPass(hands), 0, 'delivered once');
  const states = Object.fromEntries(listItems(database, AGENCE).map((item) => [item.externalId, [item.state, item.deliveredAt !== null]]));
  assert.deepEqual(states, { a: ['handed', true], b: ['handed', true], c: ['handed', false] }, 'the companion of Dentaire is gone: kept');

  database = world([AGENCE, '/p/client']);
  hands.now = () => NOW + 5 * 3600;
  told.length = 0;
  process.env.OMAC_HOME = dir;
  fs.writeFileSync(path.join(dir, 'config.sh'), 'OMAC_TRIAGE_HANDOFF_HOURS=4\n');
  assert.equal(await handoffPass(hands), 0, 'never delivered past the hours: signalled, not delivered late');
  assert.deepEqual(told, []);
  assert.deepEqual(listItems(database, AGENCE).map((item) => [item.externalId, item.state, item.handedTo]).sort(), [['a', 'back', '/p/client'], ['b', 'back', '/p/client'], ['c', 'new', '']]);
  delete process.env.OMAC_HOME;
});

test("a companion that cannot be told keeps its items undelivered and does not stop the others'", async () => {
  const database = world([AGENCE, '/p/client', '/p/dentaire']);
  const told: string[] = [];
  const errors: string[] = [];
  const logged = console.error;
  console.error = (line: string) => void errors.push(line);
  try {
    const sent = await handoffPass({
      db: () => database,
      tasks: async () => [AGENCE, '/p/client', '/p/dentaire'].map((root) => ({ path: root, root, orchestrator: '1' })),
      template: async () => TEMPLATE,
      tell: async (target: string) => {
        if (target === '/p/client') throw new Error('the companion could not be started');
        told.push(target);
      },
      now: () => NOW + 60,
    });
    assert.equal(sent, 1);
  } finally {
    console.error = logged;
  }
  assert.deepEqual(told, ['/p/dentaire']);
  assert.match(errors.join('\n'), /Client not told: the companion could not be started/);
  const delivered = Object.fromEntries(listItems(database, AGENCE).map((item) => [item.externalId, item.deliveredAt !== null]));
  assert.deepEqual(delivered, { a: false, b: false, c: true });
});
