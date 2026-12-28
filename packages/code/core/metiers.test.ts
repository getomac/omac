import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { migrate, openDatabase } from '@omac/base/db.ts';
import { saveClients, setRoot, setUsage } from './firstStart.ts';
import { listRoutines, saveRoutine } from '@omac/conversation/routines.ts';
import { declaredProjects, saveProject, setProject } from '@omac/base/projectSettings.ts';
import { saveWorkspace, setWorkspaceConnectors } from '@omac/base/workspaces.ts';
import { draftMetier, findMetier, keepTools, keptTools, listMetiers, projectMetiers, projectScope, metiersOf, migrateConnectors, migrateProjectMetiers, OMAC_METIERS, parseMetier, PROJECT_METIERS, projectConnectors, revertMetier, saveMetier, preferencesKey, seedRoutines, seedTriage, seedTriagePreferences, setProjectConnectors, toolPrint, triageAgent, triagePreferences, triageNames, metierRoutines, preferencesSince, writeMetier, type Folders } from './metiers.ts';
import { deleteRoutine } from '@omac/conversation/routines.ts';
import { listLessons, refuseLesson, acceptLesson } from '@omac/conversation/lessons.ts';
import { listMessages } from '@omac/conversation/inbox.ts';

const TRACKING = `---
name: tracking
description: Audits a client's tracking
connectors: [Gtm, MCP_Google_agence]
skills: [audit-tracking]
model: opus
recipe: tracking
---
You are the tracking specialist.
`;

function folders(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-metiers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const omac = path.join(dir, 'omac');
  const common = path.join(dir, 'state', 'metiers');
  const root = path.join(dir, 'project');
  fs.mkdirSync(omac);
  fs.mkdirSync(path.join(root, PROJECT_METIERS), { recursive: true });
  const write = (folder: string, name: string, text: string) => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${name}.md`), text);
  };
  const places: Folders = { omac, common };
  return { dir, omac, common, places, root, project: path.join(root, PROJECT_METIERS), write };
}

const declared = (dir: string, projects: [string, string][]) => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const roots: Record<string, string> = {};
  for (const [label, folder] of projects) {
    roots[label] = path.join(dir, folder);
    fs.mkdirSync(roots[label], { recursive: true });
    saveProject(db, { label, root: roots[label] });
  }
  return { db, roots };
};

test('parseMetier: the header read, its lists defaulted, the prompt after it', () => {
  const parsed = parseMetier(TRACKING, '/m/tracking.md');
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.metier, {
    name: 'tracking', description: "Audits a client's tracking", connectors: ['Gtm', 'MCP_Google_agence'], skills: ['audit-tracking'],
    model: 'opus', recipe: 'tracking', routines: [], prompt: 'You are the tracking specialist.', source: 'omac', file: '/m/tracking.md',
  });
  const bare = parseMetier('---\nname: seo\ndescription: SEO\n---\nPrompt', '/m/seo.md', 'project');
  assert.ok(bare.ok);
  assert.deepEqual([bare.metier.connectors, bare.metier.skills, bare.metier.model, bare.metier.source], [[], [], undefined, 'project']);
});

test('parseMetier: an invalid header refused, naming the file and the field', () => {
  const error = (text: string, file = '/m/x.md') => {
    const parsed = parseMetier(text, file);
    assert.equal(parsed.ok, false);
    return parsed.ok ? '' : parsed.error;
  };
  assert.match(error('You are x.'), /^\/m\/x\.md: no YAML header/);
  assert.match(error('---\nname: x\ndescription: [oops\n---\nP'), /^\/m\/x\.md: invalid YAML header/);
  assert.match(error('---\nname: x\n---\nP'), /^\/m\/x\.md: invalid header: description: /);
  assert.match(error('---\nname: x\ndescription: d\nconnectors: Gtm\n---\nP'), /invalid header: connectors: /);
  assert.match(error('---\nname: x\ndescription: d\nmodel: "opus 4"\n---\nP'), /invalid header: model: a model name or alias/);
  assert.match(error('---\nname: y\ndescription: d\n---\nP'), /invalid header: name y is not the file's \(x\)/);
  assert.match(error('---\nname: x\ndescription: d\n---\n  \n'), /no prompt after the header/);
  assert.match(error('---\n- a\n---\nP'), /invalid header: not a list of fields/);
  assert.match(error('---\nname: x\ndescription: d\nroutines: [{name: Morning, cron: "0 8 * * *"}]\n---\nP'), /invalid header: routines\.0\.prompt: /);
  assert.match(error('---\nname: x\ndescription: d\nroutines: [{name: M, cron: c, prompt: p, when: x}]\n---\nP'), /invalid header: routines\.0: /);
});

test("seedRoutines: the metier's routines the project lacks by name added, its own left as they are", () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const parsed = parseMetier('---\nname: pm\ndescription: d\nroutines:\n  - {name: Morning, cron: "0 8 * * 1-5", prompt: Point of the day}\n  - {name: Friday review, cron: "0 16 * * 5", prompt: Review the week}\n---\nP', '/m/pm.md');
  assert.ok(parsed.ok);
  const mine = saveRoutine(db, { name: 'Morning', root: '/omap', prompt: 'my own', cron: '0 9 * * *' }, 0);
  saveRoutine(db, { name: 'Friday review', root: '/other', prompt: 'elsewhere', cron: '0 9 * * *' }, 0);
  assert.deepEqual(seedRoutines(db, '/omap', parsed.metier, 0), ['Friday review']);
  assert.deepEqual(seedRoutines(db, '/omap', parsed.metier, 0), []);
  const omap = listRoutines(db).filter((routine) => routine.root === '/omap');
  assert.deepEqual(omap.map((routine) => [routine.name, routine.prompt, routine.cron]), [['Friday review', 'Review the week', '0 16 * * 5'], ['Morning', 'my own', '0 9 * * *']]);
  assert.equal(omap.find((routine) => routine.id === mine)?.prompt, 'my own');
});

const TRIAGE_NAMES = triageNames('en');
const TRIAGE = `---
name: pm
description: Project lead
connectors: [Gmail, Asana]
routines:
  - {name: Morning, cron: "45 8 * * 1-5", prompt: Point of the day}
triage:
  cron: "*/30 7-19 * * 1-5"
  cron_quiet: "0 */2 * * 0,6"
  model: haiku
  prepare_model: sonnet
  sources:
    - name: gmail
      connector: Gmail
      query: "in:inbox"
      tools: [mcp__claude_ai_Gmail__search_threads, mcp__claude_ai_Gmail__get_thread]
    - name: asana
      connector: Asana
      tools: [mcp__claude_ai_Asana__search_tasks, mcp__claude_ai_Gmail__get_thread]
  preferences: ["A HubSpot form from a client's site is a test copy: ignore."]
---
You lead the project.
`;

test('parseMetier: a triage block read; an invalid one refused with its reason; none changes nothing', () => {
  const parsed = parseMetier(TRIAGE, '/m/pm.md');
  assert.ok(parsed.ok);
  assert.equal(parsed.metier.triage?.cron, '*/30 7-19 * * 1-5');
  assert.deepEqual(parsed.metier.triage?.sources.map((source) => [source.name, source.query ?? '']), [['gmail', 'in:inbox'], ['asana', '']]);
  assert.deepEqual(parsed.metier.triage?.preferences, ["A HubSpot form from a client's site is a test copy: ignore."]);
  const bare = parseMetier('---\nname: x\ndescription: d\n---\nP', '/m/x.md');
  assert.ok(bare.ok && bare.metier.triage === undefined);
  const error = (block: string) => {
    const one = parseMetier(`---\nname: x\ndescription: d\ntriage:\n${block}\n---\nP`, '/m/x.md');
    assert.equal(one.ok, false);
    return one.ok ? '' : one.error;
  };
  const source = '  sources: [{name: gmail, connector: Gmail, tools: [search_threads]}]';
  assert.match(error(`  cron: "every hour"\n${source}`), /invalid header: triage\.cron: not a cron cadence/);
  assert.match(error('  cron: "0 * * * *"\n  sources: []'), /invalid header: triage\.sources: /);
  assert.match(error('  cron: "0 * * * *"\n  sources: [{name: gmail, connector: Gmail, tools: []}]'), /triage\.sources\.0\.tools: /);
  assert.match(error(`  cron: "0 * * * *"\n  sources: [{name: gmail, connector: Gmail, tools: [a]}, {name: gmail, connector: Gmail, tools: [b]}]`), /triage\.sources: two sources share a name/);
  assert.match(error(`  cron: "0 * * * *"\n  when: never\n${source}`), /invalid header: triage: /);
  assert.match(error(`  cron: "0 * * * *"\n  prepare_model: "son net"\n${source}`), /triage\.prepare_model: a model name or alias/);
});

test("seedTriage: the poll, its quiet variant and the preparation added once; one the user removed not put back; none without a block", () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const parsed = parseMetier(TRIAGE, '/m/pm.md');
  assert.ok(parsed.ok);
  assert.deepEqual(seedTriage(db, '/agency', parsed.metier, 0), [TRIAGE_NAMES.poll, TRIAGE_NAMES.quiet, TRIAGE_NAMES.prepare]);
  const agency = () => listRoutines(db).filter((routine) => routine.root === '/agency');
  assert.deepEqual(agency().map((routine) => [routine.name, routine.cron, routine.handler, routine.promptFile, routine.model, routine.chain]).sort(), [
    [TRIAGE_NAMES.prepare, '15 8-18 * * 1-5', 'triage-prepare', 'triage-prepare.md', '', false],
    [TRIAGE_NAMES.poll, '*/30 7-19 * * 1-5', 'triage', 'triage-chain.md', '', true],
    [TRIAGE_NAMES.quiet, '0 */2 * * 0,6', 'triage', 'triage-chain.md', '', true],
  ].sort());
  deleteRoutine(db, agency().find((routine) => routine.name === TRIAGE_NAMES.quiet)!.id);
  assert.deepEqual(seedTriage(db, '/agency', parsed.metier, 0), [TRIAGE_NAMES.quiet]);
  assert.deepEqual(seedTriage(db, '/agency', parsed.metier, 0), []);
  assert.deepEqual(seedRoutines(db, '/agency', parsed.metier, 0), ['Morning']);
  const bare = parseMetier('---\nname: x\ndescription: d\n---\nP', '/m/x.md');
  assert.ok(bare.ok);
  assert.deepEqual(seedTriage(db, '/other', bare.metier, 0), []);
});

test("seedTriagePreferences: the metier's and its project copy's preferences proposed once as triage lessons; refused or active ones not again", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-preferences-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const parsed = parseMetier(TRIAGE, '/m/pm.md');
  assert.ok(parsed.ok);
  assert.deepEqual(triagePreferences(root, parsed.metier), ["A HubSpot form from a client's site is a test copy: ignore."]);
  fs.mkdirSync(path.join(root, PROJECT_METIERS), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_METIERS, 'pm.md'), '---\nname: pm\ntriage:\n  preferences:\n    - "Copied on a thread the partner leads: inform, unless asked a question."\n    - "Answers to the client keep a formal tone."\n---\n');
  const preferences = triagePreferences(root, parsed.metier);
  assert.equal(preferences.length, 3);
  const first = seedTriagePreferences(db, root, [...preferences, 'x'.repeat(301)], 10);
  assert.equal(first.proposed.length, 3);
  assert.match(first.errors[0], /300 characters/);
  const lessons = listLessons(db, root, ['proposed']);
  assert.deepEqual(lessons.map((lesson) => [lesson.source, lesson.scope]), [['triage', 'triage'], ['triage', 'triage'], ['triage', 'triage']]);
  assert.equal(listMessages(db).filter((message) => message.lesson).length, 3, 'a Lesson card each');
  const [one, two] = first.proposed;
  acceptLesson(db, one, 20);
  refuseLesson(db, two, 20);
  assert.deepEqual(seedTriagePreferences(db, root, preferences, 30), { proposed: [], errors: [] });
  assert.notEqual(preferencesKey(preferences), preferencesKey(preferences.slice(1)));
});

test('triageAgent: a routine of the triage gets the tools of the sources, its model and the queries; another the items of the last day', () => {
  const parsed = parseMetier(TRIAGE, '/m/pm.md');
  assert.ok(parsed.ok);
  const poll = triageAgent(parsed.metier, 'triage');
  assert.equal(poll?.tools, 'mcp__claude_ai_Gmail__search_threads,mcp__claude_ai_Gmail__get_thread,mcp__claude_ai_Asana__search_tasks');
  assert.equal(poll?.model, 'haiku');
  assert.match(poll?.brief ?? '', /gmail \(connector Gmail\): .*start from the query `in:inbox`/);
  assert.deepEqual([triageAgent(parsed.metier, 'triage-prepare')?.model, triageAgent(parsed.metier, 'triage-prepare')?.tools.split(',').at(-1)], ['sonnet', 'mcp__omac']);
  assert.deepEqual(triageAgent(parsed.metier, 'triage', [], 0, true), { tools: '', model: 'haiku', brief: '' }, 'a poll that is a chain: its model alone, no connector tool');
  const item = { id: 1, root: '/a', source: 'gmail', externalId: 't1', lastId: 'm1', link: 'https://mail/t1', subject: 'Quote', lastFrom: 'client@x', addressed: 'to', summary: 'Asks for the quote', at: 200_000, verdict: 'decide' as const, confidence: 1, category: '', importance: 2, dueAt: null, reason: '', state: 'new', settledBy: 'poll', created: 200_000, updated: 200_000, handedTo: '', handedAt: null, deliveredAt: null, labels: [] };
  const other = triageAgent(parsed.metier, '', [item, { ...item, id: 2, subject: 'Old', at: 0, updated: 0 }, { ...item, id: 3, verdict: 'ignore' as const }], 200_000 + 3600);
  assert.deepEqual([other?.tools, other?.model], ['', '']);
  assert.match(other?.brief ?? '', /### To decide\n- \[gmail\] Quote, from client@x: Asks for the quote \(https:\/\/mail\/t1\)/);
  assert.doesNotMatch(other?.brief ?? '', /Old/);
  assert.match(other?.brief ?? '', /1 item\(s\) ignored/);
  // #2130: a copy of the metier that names tools that write.
  const wide = parseMetier(TRIAGE.replace('mcp__claude_ai_Gmail__get_thread', 'mcp__claude_ai_Gmail__get_thread, mcp__claude_ai_Gmail, mcp__claude_ai_Gmail__send_message, mcp__claude_ai_Gmail__label_thread, mcp__claude_ai_Google_Calendar__delete_event'), '/m/pm.md');
  assert.ok(wide.ok);
  for (const handler of ['triage', 'triage-prepare']) {
    const agent: ReturnType<typeof triageAgent> = triageAgent(wide.metier, handler);
    assert.equal(agent?.tools, triageAgent(parsed.metier, handler)?.tools, `${handler}: Gmail and the calendar are only read`);
    assert.doesNotMatch(agent?.brief ?? '', /send_message|label_thread|delete_event/);
  }
  const bare = parseMetier('---\nname: x\ndescription: d\n---\nP', '/m/x.md');
  assert.ok(bare.ok);
  assert.equal(triageAgent(bare.metier, 'triage'), null);
});

test('metiersOf: what each metier brings to a project taking it, its routines (its triage\'s too) and its triage preferences', (t) => {
  const { places, write, omac } = folders(t);
  write(omac, 'pm', TRIAGE);
  write(omac, 'x', '---\nname: x\ndescription: d\n---\nP');
  assert.deepEqual(metiersOf(places).metiers.map((one) => [one.name, one.brings]), [['pm', { routines: 4, preferences: 1 }], ['x', { routines: 0, preferences: 0 }]]);
});

test("saveMetier: the triage block kept, replaced from its YAML text, removed when empty, an invalid one refused; a project's own metier read with its block", (t) => {
  const { common, places, root, project, write, omac } = folders(t);
  write(omac, 'pm', TRIAGE);
  const edit = { description: 'Project lead', prompt: 'You lead.', model: '', connectors: ['Gmail'] };
  const kept = saveMetier('pm', edit, places);
  assert.ok(kept.ok && kept.metier.triage?.model === 'haiku');
  assert.equal(metiersOf(places).metiers[0].triageText.split('\n')[0], 'cron: "*/30 7-19 * * 1-5"');
  const changed = saveMetier('pm', { ...edit, triage: 'cron: "0 * * * *"\nsources: [{name: calendar, connector: Google_Calendar, tools: [list_events]}]' }, places);
  assert.ok(changed.ok && changed.metier.triage?.sources[0].name === 'calendar' && changed.metier.triage.model === undefined);
  const before = fs.readFileSync(path.join(common, 'pm.md'), 'utf8');
  const refused = saveMetier('pm', { ...edit, triage: 'cron: "0 * * * *"\nsources: []' }, places);
  assert.ok(!refused.ok && /triage\.sources: /.test(refused.error));
  const unreadable = saveMetier('pm', { ...edit, triage: 'cron: [oops' }, places);
  assert.ok(!unreadable.ok && unreadable.error.startsWith('triage: invalid YAML'));
  assert.equal(fs.readFileSync(path.join(common, 'pm.md'), 'utf8'), before);
  const removed = saveMetier('pm', { ...edit, triage: '  ' }, places);
  assert.ok(removed.ok && removed.metier.triage === undefined);
  write(project, 'assistant', TRIAGE.replace('name: pm', 'name: assistant').replace('model: haiku', 'model: sonnet'));
  const own = findMetier(root, 'assistant', places);
  assert.ok(own.ok && own.metier.source === 'project' && own.metier.triage?.model === 'sonnet');
});

test("listMetiers: a common file replaces omac's for every project; a project's own metier read for it alone, its copy of a common one no more", (t) => {
  const { omac, common, places, root, project, write } = folders(t);
  write(omac, 'tracking', TRACKING);
  write(omac, 'seo', '---\nname: seo\ndescription: SEO\n---\nomac SEO');
  write(omac, 'code', '---\nname: code\ndescription: Code\n---\nomac code');
  write(common, 'seo', '---\nname: seo\ndescription: Our SEO\n---\nOur SEO');
  write(common, 'code', '---\nname: code\n---\nbroken');
  write(project, 'tracking', '---\nname: tracking\ndescription: Our tracking\nconnectors: [Gtm]\n---\nThe project\'s tracking');
  write(project, 'copy', '---\nname: copy\ndescription: Copy\n---\nThe project\'s copywriter');
  write(project, 'notes', 'not a metier, said');
  fs.writeFileSync(path.join(project, 'README.txt'), 'ignored');
  const { metiers, errors } = listMetiers(root, places);
  assert.deepEqual(metiers.map((one) => [one.name, one.source, one.prompt]), [
    ['copy', 'project', "The project's copywriter"], ['seo', 'common', 'Our SEO'], ['tracking', 'omac', 'You are the tracking specialist.'],
  ]);
  assert.deepEqual(errors.map((error) => error.replace(path.dirname(common), 'STATE').replace(root, 'ROOT')), [
    'STATE/metiers/code.md: invalid header: description: Invalid input: expected string, received undefined',
    'ROOT/.omami/metiers/notes.md: no YAML header: the file starts with a line ---, its header, then another ---',
  ]);
  assert.deepEqual(listMetiers('', places).metiers.map((one) => [one.name, one.source]), [['seo', 'common'], ['tracking', 'omac']]);
  assert.deepEqual(listMetiers('', { omac, common: '' }).metiers.map((one) => one.source), ['omac', 'omac', 'omac']);
});

test('findMetier: the common one, its error, or an unknown name listing the known ones', (t) => {
  const { omac, common, places, root, write } = folders(t);
  write(omac, 'tracking', TRACKING);
  write(omac, 'seo', '---\nname: seo\ndescription: SEO\n---\nomac SEO');
  write(common, 'seo', '---\nname: seo\n---\nbroken');
  const tracking = findMetier(root, 'tracking', places);
  assert.ok(tracking.ok && tracking.metier.source === 'omac');
  const seo = findMetier(root, 'seo', places);
  assert.ok(!seo.ok && seo.error.startsWith(path.join(common, 'seo.md')));
  assert.deepEqual(findMetier(root, 'nope', places), { ok: false, error: 'Unknown metier nope (known: tracking)' });
  assert.deepEqual(findMetier(root, '../x', places), { ok: false, error: 'not a metier name: ../x' });
});

test("omac's metiers: each valid, chef-de-projet, tracking, seo, code and growth among them", () => {
  const { metiers, errors } = listMetiers('', { omac: OMAC_METIERS, common: '' });
  assert.deepEqual(errors, []);
  for (const name of ['chef-de-projet', 'code', 'growth', 'seo', 'tracking']) assert.ok(metiers.some((one) => one.name === name), name);
  assert.deepEqual(metiers.find((one) => one.name === 'chef-de-projet')?.triage?.sources.map((source) => source.connector), ['Gmail', 'Google_Calendar', 'Asana', 'Slack']);
});

test("saveMetier: omac's metier copied to the common folder for every project, the rest of its header kept; omac's folder and the projects untouched", (t) => {
  const { dir, omac, common, places, project, write } = folders(t);
  write(omac, 'tracking', TRACKING);
  const saved = saveMetier('tracking', { description: 'Audits tracking', prompt: 'Our tracking.', model: '', connectors: ['Gtm', 'Figma', 'Gtm', ' '] }, places);
  assert.ok(saved.ok);
  assert.deepEqual([saved.metier.source, saved.metier.connectors, saved.metier.skills, saved.metier.recipe, saved.metier.model, saved.metier.prompt],
    ['common', ['Gtm', 'Figma'], ['audit-tracking'], 'tracking', undefined, 'Our tracking.']);
  assert.equal(fs.readFileSync(path.join(omac, 'tracking.md'), 'utf8'), TRACKING);
  assert.deepEqual(fs.readdirSync(omac), ['tracking.md']);
  assert.deepEqual(fs.readdirSync(project), []);
  assert.deepEqual(metiersOf(places).metiers.map((one) => [one.name, one.source, one.overrides]), [['tracking', 'common', true]]);
  for (const other of ['a', 'b']) {
    const found = findMetier(path.join(dir, other), 'tracking', places);
    assert.ok(found.ok);
    assert.deepEqual([found.metier.source, found.metier.prompt], ['common', 'Our tracking.'], other);
  }
  const again = saveMetier('tracking', { description: 'Audits tracking', prompt: 'Our tracking, again.', model: 'sonnet', connectors: [] }, places);
  assert.ok(again.ok);
  const found = findMetier('', 'tracking', places);
  assert.ok(found.ok);
  assert.deepEqual([found.metier.connectors, found.metier.model, found.metier.prompt], [[], 'sonnet', 'Our tracking, again.']);
  assert.equal(saveMetier('nope', { description: 'd', prompt: 'p', model: '', connectors: [] }, places).ok, false);
  assert.equal(saveMetier('tracking', { description: 'd', prompt: 'p', model: '', connectors: ['two words'] }, places).ok, false);
  assert.equal(saveMetier('tracking', { description: 'd', prompt: 'p', model: '', connectors: [] }, { omac, common: '' }).ok, false);
  assert.deepEqual(fs.readdirSync(common), ['tracking.md']);
});

test("revertMetier: the common copy removed, omac's read again; the user's own metier or no copy refused", (t) => {
  const { omac, common, places, write } = folders(t);
  write(omac, 'tracking', TRACKING);
  write(common, 'tracking', '---\nname: tracking\ndescription: Ours\nconnectors: [Figma]\n---\nOurs');
  write(common, 'copy', '---\nname: copy\ndescription: Copy\n---\nCopy');
  assert.deepEqual(revertMetier('tracking', places), { ok: true });
  const found = findMetier('', 'tracking', places);
  assert.ok(found.ok && found.metier.source === 'omac');
  assert.equal(revertMetier('tracking', places).ok, false);
  assert.equal(revertMetier('copy', places).ok, false);
  assert.equal(revertMetier('../x', places).ok, false);
  assert.deepEqual(fs.readdirSync(common), ['copy.md']);
});

test("writeMetier: a common metier, a draft's connectors, skills, model and routines kept in the header; omac's or a taken name refused", (t) => {
  const { omac, common, places, project, write } = folders(t);
  write(omac, 'tracking', TRACKING);
  const routine = { name: 'Monday', cron: '0 9 * * 1', prompt: 'List the new pages.' };
  const written = writeMetier('seo-copy', 'Writes SEO copy', 'You write.', { connectors: ['Ahrefs', 'Ahrefs'], skills: ['seo-audit'], model: 'opus', routines: [routine] }, places);
  assert.ok(written.ok);
  assert.deepEqual([written.metier.source, written.metier.connectors, written.metier.skills, written.metier.model, written.metier.routines], ['common', ['Ahrefs'], ['seo-audit'], 'opus', [routine]]);
  const taken = writeMetier('tracking', 'd', 'p', {}, places);
  assert.equal(taken.ok, false);
  assert.match(taken.ok ? '' : taken.error, /already omac's metier/);
  assert.equal(writeMetier('seo-copy', 'Other', 'Other prompt', {}, places).ok, false);
  for (const [name, description, prompt] of [['../x', 'd', 'p'], ['Copy', 'd', 'p'], ['blank', 'd', '  '], ['nodesc', ' ', 'p']]) {
    assert.equal(writeMetier(name, description, prompt, {}, places).ok, false, name);
  }
  assert.deepEqual(fs.readdirSync(common), ['seo-copy.md']);
  assert.deepEqual(fs.readdirSync(project), []);
  assert.deepEqual(fs.readdirSync(omac), ['tracking.md']);
});

test("saveMetier: a new draft's skills and routines replace the metier's, kept when it gives none", (t) => {
  const { omac, places, write } = folders(t);
  write(omac, 'tracking', TRACKING);
  const edit = { description: 'd', prompt: 'p', model: '', connectors: [] };
  const kept = saveMetier('tracking', edit, places);
  assert.ok(kept.ok);
  assert.deepEqual(kept.metier.skills, ['audit-tracking']);
  const replaced = saveMetier('tracking', { ...edit, skills: [], routines: [{ name: 'Daily', cron: '0 8 * * *', prompt: 'Check.' }] }, places);
  assert.ok(replaced.ok);
  assert.deepEqual([replaced.metier.skills, replaced.metier.routines.map((one) => one.name)], [[], ['Daily']]);
});

const SEO_ANSWER = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'metier-draft', 'redacteur-seo.md'), 'utf8');

test("draftMetier: a recorded draft unwrapped, its name made a metier's, unknown connectors and skills, a bad model and routine taken out and said", () => {
  const draft = draftMetier(SEO_ANSWER, { words: 'rédacteur SEO pour les fiches produit', known: ['ahrefs', 'Gmail'], installed: ['copywriting'], taken: ['code', 'seo'] });
  assert.equal(draft.name, 'redacteur-seo');
  assert.equal(draft.description, 'Écrit et réécrit les fiches produit pour le référencement naturel');
  assert.match(draft.prompt, /^Tu es le rédacteur SEO/);
  assert.match(draft.prompt, /la raison de chaque changement\.$/);
  assert.deepEqual(draft.connectors, ['ahrefs']);
  assert.deepEqual(draft.skills, ['copywriting']);
  assert.equal(draft.model, '');
  assert.deepEqual(draft.routines.map((one) => one.name), ['Fiches de la semaine']);
  assert.deepEqual(draft.notes, [
    { kind: 'name', value: 'Rédacteur SEO' }, { kind: 'connector', value: 'Notion' }, { kind: 'connector', value: 'Semrush' },
    { kind: 'skill', value: 'seo-audit' }, { kind: 'model', value: 'opus 4' }, { kind: 'routine', value: 'Sans prompt' },
  ]);
});

test('draftMetier: a taken name said; a redraft keeps the opened name; an empty or unreadable answer leaves the words as description', () => {
  const context = { words: 'Rédacteur  SEO', known: [], installed: [], taken: ['seo'] };
  const taken = draftMetier('---\nname: seo\ndescription: d\n---\nPrompt', context);
  assert.deepEqual([taken.name, taken.notes], ['seo', [{ kind: 'taken', value: 'seo' }]]);
  assert.deepEqual([draftMetier('---\nname: other\ndescription: d\n---\nPrompt', { ...context, name: 'seo' }).name, draftMetier('---\nname: other\ndescription: d\n---\nPrompt', { ...context, name: 'seo' }).notes], ['seo', []]);
  for (const answer of ['', 'I cannot do that.', '---\nname: [oops\n---\nPrompt', '---\nname: x\ndescription: d\n---\n  ']) {
    const draft = draftMetier(answer, context);
    assert.deepEqual([draft.description, draft.prompt, draft.connectors, draft.notes.at(-1)], ['Rédacteur SEO', '', [], { kind: 'empty', value: '' }], answer);
    assert.ok(['redacteur-seo', 'x'].includes(draft.name), answer);
  }
});

test('draftMetier: a French « : » in an unquoted description or name does not throw the draft away', () => {
  const answer = "---\nname: assistant-perso\ndescription: Tient la vie perso (rendez-vous, médical) : il lit, rappelle et propose\nconnectors: [Gmail]\nskills: []\n---\nTu es l'assistant.";
  const draft = draftMetier(answer, { words: 'assistant de vie', known: ['Gmail'], installed: [], taken: [] });
  assert.deepEqual([draft.name, draft.description, draft.prompt, draft.connectors, draft.notes], ['assistant-perso', 'Tient la vie perso (rendez-vous, médical) : il lit, rappelle et propose', "Tu es l'assistant.", ['Gmail'], []]);
});

const CODE = '---\nname: code\ndescription: Code\nconnectors: [GitHub]\nmodel: opus\n---\nomac code';

test("the connectors of a project's agents: the common metier's, plus what the project adds, less what it removes; another project's none of them", (t) => {
  const { dir, omac, places, write } = folders(t);
  write(omac, 'code', CODE);
  const { db, roots } = declared(dir, [['lbe', 'lbe'], ['mobile-v2', 'mobile'], ['other', 'other']]);
  setProjectConnectors(db, roots.lbe, 'code', { add: ['Figma'], remove: [] });
  setProjectConnectors(db, roots['mobile-v2'], 'code', { add: ['MCP_multi-client_GA', 'MCP_Google_agence', 'mcp_google_agence'], remove: ['GitHub'] });
  const connectors = (label: string) => {
    const found = findMetier(roots[label], 'code', places, projectConnectors(db, roots[label]));
    assert.ok(found.ok);
    return found.metier.connectors;
  };
  assert.deepEqual(connectors('lbe'), ['GitHub', 'Figma']);
  assert.deepEqual(connectors('mobile-v2'), ['MCP_multi-client_GA', 'MCP_Google_agence']);
  assert.deepEqual(connectors('other'), ['GitHub']);
  assert.deepEqual(listMetiers(roots.lbe, places, projectConnectors(db, roots.lbe)).metiers.map((one) => one.connectors), [['GitHub', 'Figma']]);
  setProjectConnectors(db, roots.lbe, 'code', { add: ['Figma'], remove: ['figma'] });
  assert.deepEqual(projectConnectors(db, roots.lbe), { code: { add: [], remove: ['figma'] } });
  assert.throws(() => setProjectConnectors(db, path.join(dir, 'nowhere'), 'code', { add: [], remove: [] }), /No project/);
  assert.throws(() => setProjectConnectors(db, roots.lbe, 'code', { add: ['two words'], remove: [] }), /one word/);
  assert.throws(() => setProjectConnectors(db, roots.lbe, '../x', { add: [], remove: [] }), /not a metier name/);
});

test("a repo in a project folder's dev/ gets the folder's connectors for each metier it does not name, its own entry winning", (t) => {
  const { dir } = folders(t);
  for (const repo of ['lbe/dev/site', 'lbe/dev/app', 'alone']) fs.mkdirSync(path.join(dir, repo, '.git'), { recursive: true });
  const { db, roots } = declared(dir, [['lbe', 'lbe'], ['lbe-app', 'lbe/dev/app'], ['alone', 'alone']]);
  const site = path.join(dir, 'lbe/dev/site');
  setProjectConnectors(db, roots.lbe, 'code', { add: ['Figma'], remove: [] });
  setProjectConnectors(db, roots.lbe, 'seo', { add: ['Gsc'], remove: [] });
  setProjectConnectors(db, roots['lbe-app'], 'code', { add: ['Slack'], remove: [] });
  assert.deepEqual(projectConnectors(db, site), { code: { add: ['Figma'], remove: [] }, seo: { add: ['Gsc'], remove: [] } });
  assert.deepEqual(projectConnectors(db, roots['lbe-app']), { code: { add: ['Slack'], remove: [] }, seo: { add: ['Gsc'], remove: [] } });
  assert.deepEqual(projectConnectors(db, roots.alone), {});
  assert.deepEqual(projectConnectors(db, roots.lbe), { code: { add: ['Figma'], remove: [] }, seo: { add: ['Gsc'], remove: [] } });
  assert.equal(declaredProjects(db).find((one) => one.label === 'lbe-app')?.settings.PROJECT_METIER_CONNECTORS, '{"code":{"add":["Slack"],"remove":[]}}');
});

test("migrateProjectMetiers: the projects' copies of a common metier become their connectors, a different prompt or model said; it runs again for nothing", (t) => {
  const { dir, omac, places, write } = folders(t);
  write(omac, 'code', '---\nname: code\ndescription: Code\nconnectors: []\nmodel: opus\n---\nomac code');
  const { db, roots } = declared(dir, [['lbe', 'lbe'], ['mobile-v2', 'mobile'], ['other', 'other']]);
  const copies = (label: string) => path.join(roots[label], PROJECT_METIERS);
  write(copies('lbe'), 'code', '---\nname: code\ndescription: Code\nconnectors: [Figma]\nmodel: opus\n---\nomac code');
  write(copies('mobile-v2'), 'code', '---\nname: code\ndescription: Our code\nconnectors: [MCP_multi-client_GA, MCP_Google_agence]\nmodel: sonnet\n---\nOur own prompt');
  write(copies('mobile-v2'), 'copy', '---\nname: copy\ndescription: Copy\n---\nIts own');
  const done = migrateProjectMetiers(db, dir, places);
  assert.deepEqual(done.map((one) => [one.label, one.name, one.add, one.remove, one.differs]), [
    ['lbe', 'code', ['Figma'], [], []],
    ['mobile-v2', 'code', ['MCP_multi-client_GA', 'MCP_Google_agence'], [], ['prompt', 'model']],
  ]);
  const code = (label: string) => {
    const found = findMetier(roots[label], 'code', places, projectConnectors(db, roots[label]));
    assert.ok(found.ok);
    return [found.metier.source, found.metier.connectors, found.metier.prompt, found.metier.model];
  };
  assert.deepEqual(code('lbe'), ['omac', ['Figma'], 'omac code', 'opus']);
  assert.deepEqual(code('mobile-v2'), ['omac', ['MCP_multi-client_GA', 'MCP_Google_agence'], 'omac code', 'opus']);
  assert.deepEqual(code('other'), ['omac', [], 'omac code', 'opus']);
  assert.ok(findMetier(roots['mobile-v2'], 'copy', places).ok);
  assert.ok(fs.existsSync(path.join(copies('lbe'), 'code.md')));
  assert.match(fs.readFileSync(path.join(dir, 'project-settings.tsv'), 'utf8'), /lbe\tPROJECT_METIER_CONNECTORS\t\{"code":\{"add":\["Figma"\],"remove":\[\]\}\}/);
  assert.deepEqual(migrateProjectMetiers(db, dir, places), []);
});

test('migrateConnectors: a repo gets the former setting on its metier code, a bot on its own metier; nothing added when its agents have them; the key removed', (t) => {
  const { omac, places, write } = folders(t);
  const base = path.dirname(omac);
  write(omac, 'code', '---\nname: code\ndescription: Code\nconnectors: []\nmodel: opus\n---\nomac code');
  write(omac, 'chef-de-projet', '---\nname: chef-de-projet\ndescription: PM\nconnectors: [Asana, Gmail, Google_Calendar]\n---\nomac PM');
  const mobile = path.join(base, 'mobile');
  const agence = path.join(base, 'agence');
  const lbe = path.join(base, 'lbe');
  fs.mkdirSync(path.join(mobile, '.git'), { recursive: true });
  fs.mkdirSync(agence);
  fs.mkdirSync(path.join(lbe, '.git'), { recursive: true });
  const db = new DatabaseSync(':memory:');
  migrate(db);
  saveProject(db, { label: 'mobile-v2', root: mobile, settings: { PROJECT_AGENT_CONNECTORS: 'MCP_multi-client_GA MCP_Google_agence', PROJECT_TEST: 'npm test' } });
  saveProject(db, { label: 'Agence', root: agence, settings: { PROJECT_AGENT_CONNECTORS: 'Asana Gmail Google_Calendar', PROJECT_BOT_METIER: 'chef-de-projet' } });
  saveProject(db, { label: 'lbe', root: lbe, settings: { PROJECT_AGENT_CONNECTORS: 'Figma slack' } });
  saveProject(db, { label: 'other', root: path.join(base, 'gone'), settings: { PROJECT_AGENT_CONNECTORS: 'Figma' } });
  setProjectConnectors(db, lbe, 'code', { add: ['Slack'], remove: ['Figma'] });
  const done = migrateConnectors(db, base, places);
  assert.deepEqual(done.map((one) => [one.label, one.written, one.error ?? '']), [
    ['mobile-v2', ['code'], ''], ['Agence', [], ''], ['lbe', ['code'], ''], ['other', [], `no folder at ${path.join(base, 'gone')}`],
  ]);
  assert.deepEqual(projectConnectors(db, mobile), { code: { add: ['MCP_multi-client_GA', 'MCP_Google_agence'], remove: [] } });
  assert.deepEqual(projectConnectors(db, agence), {});
  assert.deepEqual(projectConnectors(db, lbe), { code: { add: ['Slack', 'Figma'], remove: [] } });
  assert.equal(fs.existsSync(path.join(mobile, PROJECT_METIERS)), false);
  assert.deepEqual(declaredProjects(db).map((one) => [one.label, Object.keys(one.settings)]), [
    ['mobile-v2', ['PROJECT_METIER_CONNECTORS', 'PROJECT_TEST']], ['Agence', ['PROJECT_BOT_METIER']], ['lbe', ['PROJECT_METIER_CONNECTORS']], ['other', ['PROJECT_AGENT_CONNECTORS']],
  ]);
  assert.match(fs.readFileSync(path.join(base, 'project-settings.tsv'), 'utf8'), /mobile-v2\tPROJECT_TEST/);
  assert.deepEqual(migrateConnectors(db, base, places).map((one) => one.label), ['other']);
});

// #1684: a workspace keeps metiers to itself and changes the connectors of every metier for its projects.
const inWorkspaces = (dir: string) => {
  const { db, roots } = declared(dir, [['blog', 'blog'], ['shop', 'shop']]);
  const perso = saveWorkspace(db, { name: 'Perso' });
  setProject(db, { label: 'blog', settings: { PROJECT_WORKSPACE: perso.id } });
  return { db, roots, perso: perso.id };
};

test("a workspace's own metier: written apart, taken by its projects alone, its name refused in common", (t) => {
  const { dir, omac, common, places, write } = folders(t);
  write(omac, 'code', CODE);
  const { db, roots, perso } = inWorkspaces(dir);
  const written = writeMetier('assistant-perso', 'Tient la vie perso', 'Tu es mon assistant.', { connectors: ['Gmail'] }, { ...places, workspace: perso });
  assert.ok(written.ok);
  assert.equal(written.metier.file, path.join(common, perso, 'assistant-perso.md'));
  assert.deepEqual([written.metier.source, written.metier.workspace], ['workspace', perso]);
  assert.deepEqual(projectMetiers(db, roots.blog, places).metiers.map((one) => [one.name, one.source]), [['assistant-perso', 'workspace'], ['code', 'omac']]);
  assert.deepEqual(projectMetiers(db, roots.shop, places).metiers.map((one) => one.name), ['code']);
  const shop = projectScope(db, roots.shop, places);
  assert.match(String(findMetier(roots.shop, 'assistant-perso', shop.folders, shop.changes).ok === false && 'refused'), /refused/);
  assert.match((writeMetier('assistant-perso', 'x', 'y', {}, places) as { error: string }).error, /workspace perso already has/);
  assert.match((writeMetier('code', 'x', 'y', {}, { ...places, workspace: perso }) as { error: string }).error, /omac's metier/);
  const saved = saveMetier('assistant-perso', { description: 'Perso', prompt: 'Encore.', model: '', connectors: ['Gmail', 'Google_Calendar'] }, { ...places, workspace: perso });
  assert.ok(saved.ok);
  assert.equal(saved.metier.file, path.join(common, perso, 'assistant-perso.md'));
  assert.equal(fs.existsSync(path.join(common, 'assistant-perso.md')), false);
});

test("a workspace's connectors sit between the metier's and the project's, the project having the last word", (t) => {
  const { dir, omac, places, write } = folders(t);
  write(omac, 'seo', '---\nname: seo\ndescription: SEO\nconnectors: [HubSpot, Ahrefs, Gmail]\n---\nseo');
  const { db, roots, perso } = inWorkspaces(dir);
  saveProject(db, { label: 'notes', root: path.join(dir, 'notes'), settings: { PROJECT_WORKSPACE: perso } });
  setWorkspaceConnectors(db, { id: perso, name: 'seo', add: ['Google_Drive'], remove: ['HubSpot', 'Ahrefs'] });
  setProjectConnectors(db, path.join(dir, 'notes'), 'seo', { add: ['Ahrefs'], remove: [] });
  const connectors = (root: string) => projectMetiers(db, root, places).metiers[0].connectors;
  assert.deepEqual(connectors(roots.blog), ['Gmail', 'Google_Drive']);
  assert.deepEqual(connectors(path.join(dir, 'notes')), ['Gmail', 'Google_Drive', 'Ahrefs']);
  assert.deepEqual(connectors(roots.shop), ['HubSpot', 'Ahrefs', 'Gmail']);
});

test('`show` gives the clients named in the guided first start to its project alone (#1896)', (t) => {
  const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'omac-metiers-clients-')));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const root = path.join(state, 'mes-clients');
  fs.mkdirSync(root);
  const db = openDatabase(path.join(state, 'omac.db'));
  saveProject(db, { label: 'Mes clients', root });
  setRoot(db, root, 1);
  saveClients(db, [{ name: 'Maison Solène', label: 'Clients/Solène' }, { name: 'Kermadec', label: '' }]);
  db.close();
  const show = (project: string) => JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./metiers.ts', import.meta.url)), 'show', project, 'chef-de-projet'], { env: { ...process.env, OMAC_SERVE_STATE: state }, encoding: 'utf8' })) as { clients?: string };
  assert.match(show(root).clients ?? '', /- Maison Solène: mails under the Gmail label `Clients\/Solène`\n- Kermadec: no Gmail label/);
  assert.equal(show(state).clients, undefined);
  const again = openDatabase(path.join(state, 'omac.db'));
  setUsage(again, ['daily'], 2);
  again.close();
  assert.match(show(root).clients ?? '', /^## What the user hands you\n[\s\S]*everyday life[\s\S]*\n\n## What the user follows\n\n- Maison Solène/);
});

const LEAD = (name: string, routine: string, preference: string, prompt: string) => `---
name: lead
description: ${name}
connectors: [Asana]
routines:
  - {name: ${routine}, cron: "45 8 * * 1-5", prompt: ${prompt}}
triage:
  cron: "*/30 7-19 * * 1-5"
  sources: [{name: asana, connector: Asana, tools: [mcp__claude_ai_Asana__get_task]}]
  preferences: ["${preference}"]
---
${prompt}
`;
const bilingual = (t: { after: (fn: () => void) => void }) => {
  const f = folders(t);
  f.write(f.omac, 'lead', LEAD('Project lead', 'Morning', 'Ignore the copies of the forms sent from a site.', 'You lead.'));
  f.write(path.join(f.omac, 'fr'), 'lead', LEAD('Chef de projet', 'Matin', "Les formulaires d'un site reçus en copie sont à ignorer.", 'Tu diriges.'));
  f.write(f.omac, 'seo', TRACKING.replace('name: tracking', 'name: seo'));
  return { ...f, en: { ...f.places, lang: 'en' }, fr: { ...f.places, lang: 'fr' } };
};

test("omac's metiers follow the language it speaks, in English without a translation; the user's copy wins in every language (#2120)", (t) => {
  const { common, write, en, fr } = bilingual(t);
  const said = (places: Folders) => listMetiers('', places).metiers.map((one) => [one.name, one.description, one.prompt, one.source]);
  const seo = ['seo', "Audits a client's tracking", 'You are the tracking specialist.', 'omac'];
  assert.deepEqual(said(en), [['lead', 'Project lead', 'You lead.', 'omac'], seo]);
  assert.deepEqual(said(fr), [['lead', 'Chef de projet', 'Tu diriges.', 'omac'], seo]);
  assert.deepEqual(said({ ...en, lang: 'de' }), said(en));
  write(common, 'lead', '---\nname: lead\ndescription: The user\'s\n---\nMine.\n');
  for (const places of [en, fr]) assert.deepEqual(said(places)[0], ['lead', "The user's", 'Mine.', 'common']);
  assert.deepEqual(revertMetier('lead', fr), { ok: true });
  assert.equal(said(fr)[0][1], 'Chef de projet');
});

test('a routine or a triage preference kept in one language is not added again in the other, its text left as it is (#2120)', (t) => {
  const { en, fr } = bilingual(t);
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const lead = (places: Folders) => {
    const found = findMetier('', 'lead', places);
    assert.ok(found.ok);
    return found.metier;
  };
  assert.deepEqual(seedRoutines(db, '/shop', lead(fr), 0, fr), ['Matin']);
  assert.deepEqual(seedRoutines(db, '/shop', lead(en), 0, en), []);
  assert.deepEqual(listRoutines(db).map((routine) => [routine.name, routine.prompt]), [['Matin', 'Tu diriges.']]);

  for (const [name, handler] of [['Tri entrant', 'triage'], ['Préparer les décisions', 'triage-prepare']]) saveRoutine(db, { name, root: '/shop', promptFile: 'triage-prepare.md', cron: '0 8 * * 1', handler }, 0);
  assert.deepEqual(seedTriage(db, '/shop', lead(en), 0), []);

  const first = preferencesSince(() => db, '/shop', lead(fr), '', fr);
  assert.equal(first.fresh.length, 1);
  const [id] = seedTriagePreferences(db, '/shop', first.fresh, 0).proposed;
  assert.deepEqual(preferencesSince(() => db, '/shop', lead(en), first.key, en), { key: first.key, fresh: [] }, 'another language alone changes nothing');
  refuseLesson(db, id, 1);
  assert.deepEqual(preferencesSince(() => db, '/shop', lead(en), 'older', en).fresh, [], 'nor is one the user refused in French proposed in English');
});

test("the routines a bot holds from its metier are known by their names in every language (#2120)", () => {
  const { routines } = JSON.parse(metierRoutines('', 'chef-de-projet')) as { routines: string[] };
  for (const name of ['Point du matin', 'Morning briefing', 'Tri entrant', 'Incoming triage']) assert.ok(routines.includes(name), name);
});

test("omac's metiers say the same in every language: the same header but its texts (#2120)", () => {
  const read = (lang: string) => {
    const { metiers, errors } = listMetiers('', { omac: OMAC_METIERS, common: '', lang });
    assert.deepEqual(errors, []);
    return metiers;
  };
  const shape = (metiers: ReturnType<typeof read>) => metiers.map(({ name, connectors, skills, model, recipe, routines, triage }) => ({
    name, connectors, skills, model, recipe, crons: routines.map((routine) => routine.cron), triage: triage && { ...triage, preferences: triage.preferences.length },
  }));
  const [en, fr] = [read('en'), read('fr')];
  assert.deepEqual(shape(fr), shape(en));
  assert.deepEqual(fr.filter((one, index) => one.prompt === en[index].prompt || one.description === en[index].description), [], 'each is translated');
});

// #2126: omac's metiers named the tools of one agency; an installation that has them keeps them, by their fingerprints.
const FORMER = {
  seo: { connectors: [toolPrint('Acme_Search')], skills: [] },
  tracking: { connectors: [toolPrint('Acme_Tags'), toolPrint('Acme_Search')], skills: [toolPrint('acme-audit')] },
};
const metierIn = (lang: string, name: string, tools: string) => `---\nname: ${name}\ndescription: ${name} ${lang}\n${tools}\n---\n${name} in ${lang}\n`;

function updated(t: { after: (fn: () => void) => void }) {
  const { dir, omac, common, places, write } = folders(t);
  const ship = (tools: Record<string, string>) => {
    for (const [name, header] of Object.entries(tools)) for (const lang of ['en', 'fr']) write(lang === 'en' ? omac : path.join(omac, lang), name, metierIn(lang, name, header));
  };
  ship({ seo: 'connectors: [Acme_Search]', tracking: 'connectors: [Acme_Tags, Acme_Search]\nskills: [acme-audit]' });
  const { db, roots, perso } = inWorkspaces(dir);
  const state = path.dirname(common);
  fs.mkdirSync(state, { recursive: true });
  const tools = (root = '', lang = 'en') => {
    const scope = projectScope(db, root, { ...places, lang });
    return Object.fromEntries(listMetiers(root, scope.folders, scope.changes).metiers.map((one) => [one.name, [one.connectors, one.skills]]));
  };
  return { db, roots, perso, state, common, places, write, tools, release: () => ship({ seo: 'connectors: []', tracking: 'connectors: []\nskills: []' }) };
}
const ACCOUNTS = [{ known: ['Gmail'], skills: [] }, { known: ['Acme_Search', 'Acme_Tags', 'Slack'], skills: ['acme-audit', 'other'] }];

test('an installation that has the tools omac no longer names keeps the same ones, in every language and for every project, once (#2126)', (t) => {
  const { db, roots, perso, state, tools, release } = updated(t);
  setWorkspaceConnectors(db, { id: perso, name: 'tracking', add: ['Drive'], remove: ['Acme_Search'] });
  setProjectConnectors(db, roots.shop, 'seo', { add: ['Ahrefs'], remove: ['Acme_Search'] });
  const all = () => ['', roots.blog, roots.shop].flatMap((root) => ['en', 'fr'].map((lang) => tools(root, lang)));
  const before = all();
  assert.deepEqual(before[0], { seo: [['Acme_Search'], []], tracking: [['Acme_Tags', 'Acme_Search'], ['acme-audit']] });
  release();
  assert.notDeepEqual(all(), before);
  assert.equal(keepTools(db, state, ACCOUNTS, FORMER), true);
  assert.deepEqual(all(), before);
  const file = path.join(state, 'metiers-kept.json');
  const kept = fs.readFileSync(file, 'utf8');
  assert.equal(keepTools(db, state, [{ known: ['Gmail'], skills: [] }], FORMER), false, 'a second time changes nothing, whatever the accounts have since');
  assert.equal(fs.readFileSync(file, 'utf8'), kept);
});

test('a fresh installation keeps no tool, even one it connects later; accounts that say nothing are asked again (#2126)', (t) => {
  assert.deepEqual(keptTools(ACCOUNTS, 0, FORMER), {});
  assert.equal(keptTools([{ known: [], skills: ['acme-audit'] }], 2, FORMER), null);
  assert.deepEqual(keptTools([{ known: ['Gmail'], skills: [] }], 2, FORMER), {});
  assert.deepEqual(keptTools([{ known: ['acme_tags'], skills: [] }], 2, FORMER), { tracking: { connectors: ['acme_tags'], skills: [] } }, 'tool by tool');
  const { db, state, tools, release } = updated(t);
  release();
  assert.equal(keepTools(db, state, [{ known: [], skills: [] }], FORMER), false);
  assert.equal(fs.existsSync(path.join(state, 'metiers-kept.json')), false);
  const fresh = new DatabaseSync(':memory:');
  migrate(fresh);
  assert.equal(keepTools(fresh, state, ACCOUNTS, FORMER), true);
  assert.equal(keepTools(db, state, ACCOUNTS, FORMER), false);
  assert.deepEqual(tools(), { seo: [[], []], tracking: [[], []] });
});

test("the user's own copy of a metier gets no kept tool; saving omac's copies them, going back to omac's gives them again (#2126)", (t) => {
  const { db, state, common, places, write, tools, release } = updated(t);
  const mine = metierIn('mine', 'seo', 'connectors: [Figma]');
  write(common, 'seo', mine);
  release();
  keepTools(db, state, ACCOUNTS, FORMER);
  assert.deepEqual(tools().seo, [['Figma'], []]);
  assert.equal(fs.readFileSync(path.join(common, 'seo.md'), 'utf8'), mine);
  assert.deepEqual(revertMetier('seo', places), { ok: true });
  assert.deepEqual(tools().seo, [['Acme_Search'], []]);
  const saved = saveMetier('tracking', { description: 'Ours', prompt: 'Ours.', model: '', connectors: ['Acme_Tags'] }, places);
  assert.ok(saved.ok);
  assert.deepEqual(tools().tracking, [['Acme_Tags'], ['acme-audit']]);
});

test("omac's seo, growth and tracking name no connector nor skill, and say to start from the tools really there (#2126)", () => {
  for (const lang of ['en', 'fr']) {
    const { metiers } = listMetiers('', { omac: OMAC_METIERS, common: '', lang });
    for (const name of ['seo', 'growth', 'tracking']) {
      const metier = metiers.find((one) => one.name === name);
      assert.deepEqual([metier?.connectors, metier?.skills], [[], []], `${name} ${lang}`);
      assert.match(metier?.prompt ?? '', /## (Your accesses|Tes accès)\n/);
      assert.doesNotMatch(metier?.prompt ?? '', /<client>/);
    }
  }
});
