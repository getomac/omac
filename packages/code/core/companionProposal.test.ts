import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { saveProject } from '@omac/base/projectSettings.ts';
import { applyRows } from '@omac/base/store.ts';
import { holdMessage } from '@omac/agents/held.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { answerProposal, getProposal, propose, quietAnswer, registerProposalKind, settleInterrupted } from '@omac/conversation/agentProposals.ts';
import type { CompanionHands } from './companionProposal.ts';

const dir = tempDir('omac-companion-proposal-');
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = path.join(dir, 'state');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(dir, 'token');
const { companionKind } = await import('./companionProposal.ts');

const TEMPLATE = fs.readFileSync(new URL('../../../prompts/companion-handoff.md', import.meta.url), 'utf8').replace(/\n+$/, '');
const told: [string, string][] = [];
let database: DatabaseSync;
const hands: CompanionHands = {
  db: () => database,
  tasks: async () => [{ path: '/p/docs', root: '/p/docs', orchestrator: '1' }],
  template: async () => TEMPLATE,
  tell: async (target, text) => {
    await new Promise((resolve) => setImmediate(resolve));
    told.push([target, text]);
  },
};
registerProposalKind('companion', companionKind(hands));

const fresh = () => {
  database = openDatabase(':memory:');
  saveProject(database, { label: 'Agence', root: '/p/agence' });
  saveProject(database, { label: 'Acme Docs', root: '/p/docs' });
  saveProject(database, { label: 'Shop', root: '/p/shop' });
  applyRows(database, 'tasks', [{ path: '/p/docs', root: '/p/docs', project: 'Acme Docs', orchestrator: '1' }], 1);
  told.length = 0;
};

const SOURCE = 'https://acme.slack.com/archives/D0EXAMPLE01/p1700000000000100';
const REQUEST = 'Remplir meta title et meta description des URL de l\'onglet « Basile » (jamais Carole) ; désindexer les 4 pages listées.';

test('a companion card names only a declared project with a companion, kept as its root and label', () => {
  fresh();
  const id = propose(database, { kind: 'companion', root: '/p/agence', why: 'Le compagnon Acme Docs a accès au site et à Drive.', fields: { project: 'acme docs', request: REQUEST, source: SOURCE }, itemId: null }, 10);
  assert.deepEqual(getProposal(database, id)!.fields, { label: 'Acme Docs', project: '/p/docs', request: REQUEST, source: SOURCE });
  assert.throws(() => propose(database, { kind: 'companion', root: '/p/agence', why: 'x', fields: { project: 'Shop', request: 'y' } }, 10), /projects with a companion, Acme Docs, not Shop/);
  assert.throws(() => propose(database, { kind: 'companion', root: '/p/agence', why: 'x', fields: { project: 'Acme Docs' } }, 10), /needs request/);
});

test('accepting it hands the request to the right companion once, a double click included, and tells the proposer quietly', async () => {
  fresh();
  const id = propose(database, { kind: 'companion', root: '/p/agence', why: 'Le compagnon Acme Docs a accès au site et à Drive.', fields: { project: 'Acme Docs', request: REQUEST, source: SOURCE } }, 10);
  const answers = await Promise.allSettled([answerProposal(database, id, { decision: 'accept' }, 20), answerProposal(database, id, { decision: 'accept' }, 20)]);
  assert.deepEqual(answers.map((one) => one.status).sort(), ['fulfilled', 'rejected']);
  assert.match(String((answers.find((one) => one.status === 'rejected') as PromiseRejectedResult).reason), /already answered/);
  assert.equal(told.length, 1);
  const [target, text] = told[0];
  assert.equal(target, '/p/docs');
  assert.match(text, /^\[omac\] Request from the companion of Agence:\n\nWork for Acme Docs, handed to you by the companion of Agence/);
  assert.ok(text.includes(REQUEST) && text.includes(SOURCE));
  const done = getProposal(database, id)!;
  assert.deepEqual([done.state, done.result], ['done', 'handed to the companion of Acme Docs']);
  assert.equal(quietAnswer(done), true, 'the proposer has nothing left to do');
});

test('a request a stop of omac cut (#1988) is handed when the companion holds it, else the user looks: never sent twice', async () => {
  fresh();
  const cut = (request: string) => {
    const id = propose(database, { kind: 'companion', root: '/p/agence', why: 'w', fields: { project: 'Acme Docs', request } }, 10);
    database.prepare("UPDATE agent_proposals SET state = 'accepted', answered = 20, progress = '{\"began\":20}' WHERE id = ?").run(id);
    return id;
  };
  const [handed, lost] = [cut(REQUEST), cut('Another request')];
  holdMessage(database, '/p/docs', `[omac] Request from the companion of Agence:\n\n${REQUEST}`, 21);
  await settleInterrupted(database, 30, async () => undefined);
  assert.deepEqual([handed, lost].map((id) => [getProposal(database, id)!.state, getProposal(database, id)!.undecided]), [['done', false], ['failed', true]]);
  assert.equal(told.length, 0);
});
