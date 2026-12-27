process.env.TZ = 'Europe/Paris';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { answerProposal, getProposal, listProposals } from './agentProposals.ts';
import { finishRun, getRoutine, listRoutines, saveRoutine, startRun } from './routines.ts';
import { BRIEF_MAX, briefedSaid, proposeRepeated, rhythmBrief, rhythmOf, seedRhythmWatch, tallySaid, WATCH_NAME, type Said } from './rhythm.ts';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-rhythm-'));
process.env.OMAC_CLAUDE_DEFAULT_DIR = path.join(home, 'account');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const at = (local: string) => new Date(local).getTime() / 1000;
const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};
const said = (db: DatabaseSync, root: string, local: string, text: string) =>
  Number(db.prepare('INSERT INTO companion_said (root, at, text, sig) VALUES (?, ?, ?, ?)').run(root, at(local), text, '').lastInsertRowid);

test('three requests on three Mondays around the same time make a weekly rhythm; two, or scattered hours, none', () => {
  const mondays = ['2026-11-09T09:05:00', '2026-11-16T09:20:00', '2026-11-23T08:52:00'].map(at);
  const rhythm = rhythmOf(mondays)!;
  assert.deepEqual([rhythm.every, rhythm.cron, rhythm.label, rhythm.times.length], ['week', '45 8 * * 1', 'mon 08:45', 3]);
  assert.equal(rhythmOf(mondays.slice(0, 2)), null);
  assert.equal(rhythmOf(['2026-11-09T08:00:00', '2026-11-16T13:00:00', '2026-11-23T18:00:00'].map(at)), null);
  assert.equal(rhythmOf(['2026-10-05T09:00:00', '2026-10-26T09:00:00', '2026-11-16T09:00:00'].map(at)), null, 'three weeks apart is no rhythm');
  assert.equal(rhythmOf(['2026-11-09T09:00:00', '2026-11-17T09:00:00', '2026-11-25T09:00:00'].map(at)), null, 'other weekdays');
});

test('following days make a daily rhythm, weekdays only when the weekends are skipped, an odd time left out', () => {
  const workdays = rhythmOf(['2026-11-19T07:40:00', '2026-11-20T07:55:00', '2026-11-23T07:35:00', '2026-11-24T16:00:00'].map(at))!;
  assert.deepEqual([workdays.every, workdays.cron, workdays.times.length], ['workday', '30 7 * * 1-5', 3]);
  const daily = rhythmOf(['2026-11-21T18:00:00', '2026-11-22T18:10:00', '2026-11-23T18:20:00'].map(at))!;
  assert.deepEqual([daily.every, daily.cron], ['day', '0 18 * * *']);
});

const proposed = (db: DatabaseSync, root: string, answer: string, now: number) => proposeRepeated(db, root, answer, now).made;
const kinds = (db: DatabaseSync) => listProposals(db).map((one) => one.kind);
const END = at('2026-11-29T20:30:00');

test('the brief keeps what may ask for something, at any hour: no go-ahead, no message of a word or two unless it comes back', () => {
  const db = memory();
  said(db, '/shop', '2026-11-09T07:12:00', 'Résume le pipeline');
  said(db, '/shop', '2026-11-12T22:40:00', 'refais-moi le résumé du pipeline');
  for (const day of ['16', '18', '20']) said(db, '/shop', `2026-11-${day}T11:00:00`, 'Point leads ?');
  for (const text of ['oui', 'go', 'ok fusionne la 12', 'Vas-y, lance', 'la bleue', '👍']) for (const day of ['16', '17', '18']) if (text !== 'la bleue' || day === '16') said(db, '/shop', `2026-11-${day}T15:00:00`, text);
  said(db, '/other', '2026-11-24T09:00:00', 'Un autre projet encore');
  const lines = rhythmBrief(db, '/shop', END).split('\n').slice(1);
  assert.deepEqual(lines, [
    '#1 mon 2026-11-09 07:12 Résume le pipeline', '#2 thu 2026-11-12 22:40 refais-moi le résumé du pipeline',
    '#3 mon 2026-11-16 11:00 Point leads ?', '#4 wed 2026-11-18 11:00 Point leads ?', '#5 fri 2026-11-20 11:00 Point leads ?',
  ]);
});

test('a very active project: hundreds of recent messages do not hide a request made three Mondays in a row', () => {
  const db = memory();
  const mondays = ['02', '09', '16'].map((day) => said(db, '/shop', `2026-11-${day}T09:05:00`, 'Fais-moi le résumé du pipeline commercial'));
  for (let index = 0; index < 700; index++) {
    said(db, '/shop', `2026-11-${20 + (index % 9)}T${String(8 + (index % 12)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}:00`, `Regarde le point ${index} du chantier ${'et détaille la suite '.repeat(12)}`);
  }
  const brief = rhythmBrief(db, '/shop', END);
  assert.ok(brief.length <= BRIEF_MAX + 200, `${brief.length} characters`);
  for (const id of mondays) assert.match(brief, new RegExp(`^#${id} mon .* Fais-moi le résumé du pipeline commercial$`, 'm'));
  const tally = proposeRepeated(db, '/shop', JSON.stringify([{ ids: mondays, name: 'Pipeline', request: 'le résumé du pipeline', prompt: 'Résume le pipeline.' }]), END);
  assert.ok(tally.read > 650);
  assert.deepEqual([tally.total, tally.made.length], [703, 1]);
  assert.deepEqual(listProposals(db).map((one) => [one.kind, one.fields.cron]), [['routine', '0 9 * * 1']]);
});

test('a brief too long cuts the texts first, then gives each day its share, the oldest included', () => {
  const many = (count: number, days: number): Said[] => Array.from({ length: count }, (_, index) => ({ id: index + 1, at: at('2026-11-01T08:00:00') + Math.floor((index * days) / count) * 86_400 + (index % 600), text: `Demande ${index} ${'mot '.repeat(150)}` }));
  const size = (said: Said[]) => said.reduce((sum, one) => sum + `#${one.id} mon 2026-11-01 08:00 ${one.text}\n`.length, 0);
  const cut = briefedSaid(many(60, 20), 20_000);
  assert.deepEqual([cut.said.length, cut.total, cut.said[0].text.length], [60, 60, 280]);
  const spread = briefedSaid(many(400, 20), 20_000);
  assert.ok(size(spread.said) <= 20_000 && spread.said.length > 100);
  assert.equal(spread.total, 400);
  const days = new Map<number, number>();
  for (const one of spread.said) days.set(Math.floor((one.at - at('2026-11-01T00:00:00')) / 86_400), (days.get(Math.floor((one.at - at('2026-11-01T00:00:00')) / 86_400)) ?? 0) + 1);
  assert.equal(days.size, 20, 'every day is read');
  assert.ok(Math.max(...days.values()) - Math.min(...days.values()) <= 1);
  assert.match(tallySaid({ read: spread.said.length, total: 400, since: spread.said[0].at, found: 0, known: 0, made: [] }, END).map((one) => one.key).join(' '), /^routine\.said\.read_of routine\.said\.since routine\.said\.none$/);
});

const scattered = ['2026-11-03T09:10:00', '2026-11-12T17:45:00', '2026-11-20T13:05:00'];
const skillGroup = (ids: number[], extra: object = {}) => ({ ids, name: 'Résumé client', skill: 'resume-client', when: 'Quand on demande un résumé client.', request: 'le résumé client', why: 'Trois fois ce mois-ci.', prompt: 'Écris le résumé en cinq lignes.', ...extra });

test('the same request at other hours on other days is a skill card, once; refused, it stays refused in other words', async () => {
  const db = memory();
  const ids = [said(db, '/shop', scattered[0], 'Résume-moi le client'), said(db, '/shop', scattered[1], 'il me faut un topo sur ce client'), said(db, '/shop', scattered[2], 'fais le résumé client, en cinq lignes')];
  const sameDay = [said(db, '/shop', '2026-11-20T14:00:00', 'relis mon texte'), said(db, '/shop', '2026-11-20T15:00:00', 'relis ce texte'), said(db, '/shop', '2026-11-20T16:00:00', 'relis encore le texte')];
  const none = proposeRepeated(db, '/shop', JSON.stringify([skillGroup(ids.slice(0, 2)), skillGroup(sameDay)]), END);
  assert.deepEqual([none.found, none.made], [0, []], 'two days, or three times in one day: nothing');
  const [id] = proposed(db, '/shop', JSON.stringify([skillGroup(ids)]), END);
  const card = getProposal(db, id)!;
  assert.deepEqual([card.kind, card.fields], ['skill', { name: 'resume-client', description: 'Quand on demande un résumé client.', body: 'Écris le résumé en cinq lignes.', request: 'le résumé client' }]);
  assert.deepEqual(card.say, { key: 'proposal.say.skill', params: { request: 'le résumé client' } });
  assert.equal(card.source.split('\n')[1], 'thu 2026-11-12 17:45 il me faut un topo sur ce client');
  await answerProposal(db, id, { decision: 'refuse' }, END + 60);
  const later = said(db, '/shop', '2026-12-01T10:00:00', 'une fiche sur le client');
  const again = proposeRepeated(db, '/shop', JSON.stringify([skillGroup([...ids, later], { name: 'Fiche', skill: 'fiche', request: 'une fiche de synthèse' })]), at('2026-12-06T20:30:00'));
  assert.deepEqual([again.known, again.made], [1, []], 'its messages are on the refused card');
  const months = ['2027-03-02T09:00:00', '2027-03-11T15:00:00', '2027-03-19T18:00:00'].map((when) => said(db, '/shop', when, 'le résumé du client'));
  assert.deepEqual(proposed(db, '/shop', JSON.stringify([skillGroup(months, { request: 'le résumé client', skill: 'autre' })]), at('2027-03-28T20:30:00')), [], 'months later, by its words');
});

test('a chance rhythm in a request made at any hour does not make it a routine', () => {
  const db = memory();
  const ids = ['02T09:00', '09T09:10', '16T09:05', '03T14:00', '05T18:30', '11T11:45', '13T16:20', '19T21:00'].map((when) => said(db, '/shop', `2026-11-${when}:00`, 'Résume-moi le client'));
  proposed(db, '/shop', JSON.stringify([skillGroup(ids)]), END);
  assert.deepEqual(kinds(db), ['skill']);
});

test('two cards at most, the most frequent first; what a skill, a routine or a lesson does is told to the agent and not offered', () => {
  const root = path.join(home, 'shop');
  fs.mkdirSync(path.join(root, '.claude', 'skills', 'verify'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'skills', 'verify', 'SKILL.md'), '---\nname: verify\ndescription: Vérifie une page\n---\nVérifie.\n');
  const db = memory();
  saveRoutine(db, { name: 'Digest', root: '/repo', prompt: 'Le point du matin', cron: '0 8 * * *' }, END);
  const group = (days: number, name: string) => skillGroup(Array.from({ length: days }, (_, index) => said(db, root, `2026-11-${String(2 + index * 3).padStart(2, '0')}T${String(8 + index * 2).padStart(2, '0')}:${10 + name.length}:00`, `demande ${name} encore`)), { skill: name, name, request: `${name} ${name}s` });
  const groups = [group(3, 'trois'), group(5, 'cinq'), group(4, 'quatre'), { ids: group(3, 'page').ids, covered_by: 'skill verify' }];
  assert.match(rhythmBrief(db, root, END), /^Already in place:\n- skill verify: Vérifie une page\n/);
  said(db, '/repo', '2026-11-20T09:00:00', 'Fais le point du matin');
  assert.match(rhythmBrief(db, '/repo', END), /- routine Digest: Le point du matin/);
  const tally = proposeRepeated(db, root, JSON.stringify(groups), END);
  assert.deepEqual(tally.made.map((id) => getProposal(db, id)!.fields.name), ['cinq', 'quatre']);
  assert.deepEqual([tally.found, tally.known], [4, 1]);
  assert.deepEqual(tallySaid(tally, END).map((one) => one.key), ['routine.said.read', 'routine.said.since', 'routine.said.found', 'routine.said.offered', 'routine.said.known_one', 'routine.said.left_one']);
  const taken = proposeRepeated(db, root, JSON.stringify([{ ...groups[0], skill: 'verify' }]), END);
  assert.deepEqual(taken.made, [], 'a name already taken is not offered');
});

test('a token never reaches the agent nor the card', () => {
  const db = memory();
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const ids = scattered.map((when) => said(db, '/shop', when, `Résume le client avec ${token} stp`));
  said(db, '/shop', '2026-11-21T09:00:00', 'le password: hunter2hunter2 pour le serveur');
  assert.doesNotMatch(rhythmBrief(db, '/shop', END), /ghp_|hunter2/);
  const [id] = proposed(db, '/shop', JSON.stringify([skillGroup(ids, { prompt: `Appelle avec ${token}, puis résume.` })]), END);
  assert.doesNotMatch(JSON.stringify(getProposal(db, id)), /ghp_/);
});

test('the line of a run says the days it read when they are fewer than the window', () => {
  const recent = { read: 84, total: 84, since: at('2026-12-03T10:00:00'), found: 0, known: 0, made: [] };
  assert.deepEqual(tallySaid(recent, at('2026-12-20T20:30:00')), [{ key: 'routine.said.read', params: { n: '84' } }, { key: 'routine.said.since', params: { date: '2026-12-03' } }, { key: 'routine.said.none', params: {} }]);
  assert.deepEqual(tallySaid({ ...recent, since: at('2026-11-10T10:00:00') }, at('2026-12-20T20:30:00')).map((one) => one.key), ['routine.said.read', 'routine.said.none']);
  assert.deepEqual(tallySaid({ ...recent, read: 0, total: 0, since: null }, END), [{ key: 'routine.said.nothing', params: {} }]);
});

test('a group with a rhythm becomes a routine proposal once; refused, it is not proposed again; accepted, the routine is saved', async () => {
  const db = memory();
  const ids = ['09', '16', '23'].map((day) => said(db, '/shop', `2026-11-${day}T09:00:00`, 'Fais-moi le résumé du pipeline'));
  const odd = said(db, '/shop', '2026-11-24T15:00:00', 'Le résumé du pipeline encore');
  const group = (extra: object = {}) => JSON.stringify([{ ids: [...ids, odd, 999], name: 'Pipeline summary', request: 'le résumé du pipeline', why: 'Trois lundis de suite.', prompt: 'Summarise the sales pipeline.', ...extra }]);
  const now = at('2026-11-29T20:30:00');
  assert.deepEqual(proposed(db, '/shop', `Voici :\n\`\`\`json\n${JSON.stringify([{ ids: ids.slice(0, 2), name: 'Two', prompt: 'x' }])}\n\`\`\``, now), []);
  const [id] = proposed(db, '/shop', group(), now);
  const proposal = getProposal(db, id)!;
  assert.deepEqual(proposal.fields, { agent: 'claude', cron: '0 9 * * 1', model: 'sonnet', name: 'Pipeline summary', prompt: 'Summarise the sales pipeline.', request: 'le résumé du pipeline', rhythm: 'mon 09:00' });
  assert.deepEqual(proposal.say, { key: 'proposal.say.routine_mon', params: { request: 'le résumé du pipeline', time: '09:00' } });
  assert.equal(proposal.source.split('\n').length, 3);
  assert.deepEqual(proposed(db, '/shop', group({ name: 'Other words' }), now), [], 'waiting: not again');
  await answerProposal(db, id, { decision: 'refuse' }, now + 60);
  said(db, '/shop', '2026-11-30T09:30:00', 'Le résumé du pipeline stp');
  assert.deepEqual(proposed(db, '/shop', group(), at('2026-12-06T20:30:00')), [], 'refused: not again for this request');

  const other = memory();
  const days = ['09', '16', '23'].map((day) => said(other, '/shop', `2026-11-${day}T09:00:00`, 'Pipeline summary please'));
  const [second] = proposed(other, '/shop', JSON.stringify([{ ids: days, name: 'Pipeline', request: 'the pipeline summary', prompt: 'Summarise.' }]), now);
  await assert.rejects(answerProposal(other, second, { decision: 'accept', fields: { cron: 'every monday' } }, now), /not a cron cadence/);
  const done = await answerProposal(other, second, { decision: 'accept', fields: { cron: '30 8 * * 1', name: 'Monday pipeline' } }, now);
  assert.equal(done.state, 'done');
  const routine = listRoutines(other)[0];
  assert.deepEqual([routine.name, routine.root, routine.cron, routine.model, routine.prompt, routine.handler], ['Monday pipeline', '/shop', '30 8 * * 1', 'sonnet', 'Summarise.', '']);
});

test('a project whose user writes to its companion gets its watch once, deleted it is not put back, and its run proposes', () => {
  const db = memory();
  const ids = ['09', '16', '23'].map((day) => said(db, '/shop', `2026-11-${day}T09:00:00`, 'Résumé du pipeline'));
  said(db, '/quiet', '2026-11-23T09:00:00', 'Bonjour');
  ['09', '16', '23'].forEach((day) => said(db, '/moved-away', `2026-11-${day}T09:00:00`, 'Résumé du pipeline'));
  db.prepare("INSERT INTO project_settings (label, root, position, settings) VALUES ('shop', '/shop', 1, '{}')").run();
  const now = at('2026-11-29T20:00:00');
  const [watch, ...others] = seedRhythmWatch(db, now);
  assert.deepEqual(others, [], 'a path that is no declared project (moved away) gets no watch');
  assert.deepEqual(seedRhythmWatch(db, now + 60), []);
  const routine = getRoutine(db, watch)!;
  assert.deepEqual([routine.name, routine.root, routine.handler, routine.model, routine.promptFile], [WATCH_NAME, '/shop', 'rhythm', 'haiku', 'rhythm-watch.md']);
  const run = startRun(db, watch, 'manual', now);
  assert.equal(finishRun(db, run, { ok: true, text: JSON.stringify([{ ids, name: 'Pipeline', request: 'le pipeline', prompt: 'Résume le pipeline.' }]) }, now), null);
  assert.deepEqual(listRoutines(db)[0].runs[0].said.map((one) => one.key), ['routine.said.read', 'routine.said.since', 'routine.said.found_one', 'routine.said.offered_one']);
  assert.deepEqual(listProposals(db).map((one) => [one.kind, one.fields.cron]), [['routine', '0 9 * * 1']]);
  db.prepare('DELETE FROM routines').run();
  assert.deepEqual(seedRhythmWatch(db, now + 120), []);
});
