import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { answerProposal, getProposal, proposalKind, propose } from './agentProposals.ts';
import { installedSkills, skillName } from './skillProposal.ts';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-skill-'));
process.env.OMAC_CLAUDE_DEFAULT_DIR = path.join(home, 'account');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const project = (name: string) => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const root = path.join(home, name);
  fs.mkdirSync(root);
  return { db, root, file: (skill: string) => path.join(root, '.claude', 'skills', skill, 'SKILL.md') };
};
const fields = { name: 'resume-client', description: 'Quand on demande : un résumé client', body: 'Cinq lignes.', request: 'le résumé client' };
const written = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

test('an accepted skill is written as the user left it, and is then one of the project', async () => {
  const { db, root, file } = project('accepted');
  const id = propose(db, { kind: 'skill', fields, why: 'Trois fois.', root }, 1);
  assert.ok(!fs.existsSync(path.join(root, '.claude')), 'nothing before the answer');
  const done = await answerProposal(db, id, { decision: 'accept', fields: { name: 'Fiche Été', body: '---\nname: other\n---\nDix lignes.' } }, 2);
  assert.deepEqual([done.state, done.result], ['done', 'skill fiche-ete created: .claude/skills/fiche-ete/SKILL.md']);
  assert.equal(fs.readFileSync(file('fiche-ete'), 'utf8'), '---\nname: fiche-ete\ndescription: "Quand on demande : un résumé client"\n---\n\nDix lignes.\n');
  assert.deepEqual(installedSkills(db, root), [{ name: 'fiche-ete', description: 'Quand on demande : un résumé client' }]);
});

test('a skill of that name is never written over: the card waits for another name, a late one fails the run', async () => {
  const { db, root, file } = project('taken');
  const id = propose(db, { kind: 'skill', fields, why: 'Trois fois.', root }, 1);
  written(file('resume-client'), 'mine');
  await assert.rejects(answerProposal(db, id, { decision: 'accept', fields: { body: 'Autre texte.' } }, 2), /a skill resume-client already exists/);
  assert.equal(getProposal(db, id)!.state, 'pending');
  written(path.join(home, 'account', 'skills', 'common', 'SKILL.md'), 'account');
  await assert.rejects(answerProposal(db, id, { decision: 'accept', fields: { name: 'common' } }, 2), /a skill common already exists/, "the account's would hide it");
  await assert.rejects(answerProposal(db, id, { decision: 'accept' }, 3), /already exists/);
  const late = await proposalKind('skill')!.run(fields, { root, path: '', db });
  assert.deepEqual([late.ok, late.result], [false, 'name: a skill resume-client already exists, choose another name']);
  assert.equal(fs.readFileSync(file('resume-client'), 'utf8'), 'mine');
  assert.throws(() => propose(db, { kind: 'skill', fields: { ...fields, request: 'x' }, why: 'y', root }, 4), /already exists/);
});

test('a name never leaves the skills folder', () => {
  assert.deepEqual(['../../x', '/etc/passwd', '..', 'Résumé du  pipeline !', 'a'.repeat(80)].map(skillName), ['x', 'etc-passwd', '', 'resume-du-pipeline', 'a'.repeat(64)]);
});
