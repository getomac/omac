import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { answerProposal, closeOutdated, getProposal, propose as proposeCard } from './agentProposals.ts';
import { listMessages } from './inbox.ts';
import { DEFAULT_MAX_BYTES, acceptLesson, archiveLesson, injectLessons, lessonsBudget, listLessons, mergeLessons, projectLessons, proposeLesson, proposedLessons, refuseLesson, restoreLesson } from './lessons.ts';
import { tidyAsked, tidyDue, tidyText } from './lessonsProposal.ts';

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};
const propose = (db: DatabaseSync, text: string, root = '/shop') => proposeLesson(db, { root, text, source: 'review', path: '/w/1', number: 1 }, 100);

test('a proposal is proposed, never active, and shows in the inbox with its lesson', () => {
  const db = memory();
  const id = propose(db, 'Run the Core tests before pushing.')!;
  assert.deepEqual(listLessons(db, '/shop', ['proposed', 'active']).map((l) => l.state), ['proposed']);
  assert.equal(injectLessons(db, '/shop', 2000, 1), '');
  const [card] = listMessages(db);
  assert.deepEqual([card.lesson?.id, card.lesson?.state], [id, 'proposed']);
});

test('a duplicate, in other words or case, is dropped; a refused one is not proposed again', () => {
  const db = memory();
  const id = propose(db, 'Run the Core tests before pushing.')!;
  assert.equal(propose(db, 'run the core tests before pushing'), null);
  assert.equal(propose(db, 'Run the Core tests before pushing!!'), null);
  assert.notEqual(propose(db, 'Never edit migrations already applied.'), null);
  refuseLesson(db, id, 200);
  assert.equal(propose(db, 'Run the Core tests before pushing.'), null);
  assert.equal(propose(db, 'Run the Core tests before pushing.', '/other') === null, false);
});

test('accept, edit, archive and restore move a lesson and settle its card', () => {
  const db = memory();
  const id = propose(db, 'Run the Core tests before pushing.')!;
  assert.equal(acceptLesson(db, id, 200, 'Run the Core tests first.').text, 'Run the Core tests first.');
  assert.equal(listLessons(db, '/shop', ['active']).length, 1);
  assert.equal(listMessages(db).length, 0);
  assert.throws(() => refuseLesson(db, id, 300), /only a proposed/);
  archiveLesson(db, id, 300);
  assert.deepEqual(listLessons(db, '/shop', ['archived']).map((l) => l.id), [id]);
  restoreLesson(db, id, 400);
  assert.equal(listLessons(db, '/shop', ['active']).length, 1);
});

test('a refused lesson cannot be accepted, and one over 300 characters is not proposed', () => {
  const db = memory();
  const id = propose(db, 'Keep commits small.')!;
  refuseLesson(db, id, 200);
  assert.throws(() => acceptLesson(db, id, 300), /refused/);
  assert.throws(() => propose(db, 'x'.repeat(301)), /300/);
});

test('a secret is refused at the proposal and at the edit that accepts it', () => {
  const db = memory();
  assert.throws(() => propose(db, 'Use sk-ant-abcdefghijklmnop1234 for the API.'), /secret/);
  const id = propose(db, 'Keep commits small.')!;
  assert.throws(() => acceptLesson(db, id, 200, 'API_KEY=abcdef123456'), /secret/);
  assert.equal(listLessons(db, '/shop', ['active']).length, 0);
});

test('a lesson accepted past the budget enters the brief at once, however long ago it was proposed; the oldest leaves the brief and stays active', () => {
  const db = memory();
  const waited = proposeLesson(db, { root: '/shop', text: 'Totally different second sentence here.', source: 'review' }, 50)!;
  const first = propose(db, 'Alpha beta gamma delta lesson one.')!;
  acceptLesson(db, first, 200);
  assert.equal(injectLessons(db, '/shop', 50, 210), '- Alpha beta gamma delta lesson one.');
  assert.equal(acceptLesson(db, waited, 300).state, 'active');
  assert.equal(injectLessons(db, '/shop', 50, 310), '- Totally different second sentence here.');
  assert.deepEqual(listLessons(db, '/shop', ['active']).map((lesson) => lesson.id).sort(), [waited, first].sort());
  const { used, left } = lessonsBudget(db, '/shop', 50);
  assert.deepEqual([used, left], [79, [first]]);
  archiveLesson(db, waited, 400);
  archiveLesson(db, first, 410);
  restoreLesson(db, waited, 420);
  assert.equal(restoreLesson(db, first, 430).state, 'active');
  assert.equal(injectLessons(db, '/shop', 50, 440), '- Alpha beta gamma delta lesson one.');
});

test('a project keeps thirty lessons of 250 characters within the default budget', () => {
  const db = memory();
  for (let i = 0; i < 30; i++) {
    const text = Array.from({ length: 40 }, (_, j) => `l${i}w${j}`).join(' ').slice(0, 250);
    assert.equal(acceptLesson(db, propose(db, text)!, 200 + i).state, 'active', `lesson ${i + 1}`);
  }
  assert.equal(injectLessons(db, '/shop', DEFAULT_MAX_BYTES, 900).split('\n').length, 30);
});

test('the brief gets the active lessons of its project only, within the budget, and counts the injection', () => {
  const db = memory();
  for (const [text, root] of [['Lesson of the shop one.', '/shop'], ['Another shop lesson, different words.', '/shop'], ['Lesson of the blog.', '/blog']] as const) {
    acceptLesson(db, propose(db, text, root)!, 200);
  }
  propose(db, 'Still only proposed.');
  const all = injectLessons(db, '/shop', 2000, 500);
  assert.equal(all, '- Another shop lesson, different words.\n- Lesson of the shop one.');
  assert.ok(!all.includes('blog') && !all.includes('proposed'));
  assert.equal(injectLessons(db, '/shop', 45, 600), '- Another shop lesson, different words.');
  const counts = listLessons(db, '/shop', ['active']).map((l) => [l.injections, l.lastInjectedAt]);
  assert.deepEqual(counts.sort(), [[1, 600], [2, 500]].sort().map(([n, at]) => [n, n === 1 ? 500 : 600]).sort());
  assert.equal(injectLessons(db, '/none', 2000, 1), '');
});

test('a triage lesson goes to the triage brief alone, with its own budget; the scope is checked', () => {
  const db = memory();
  acceptLesson(db, propose(db, 'Run the Core tests before pushing.')!, 200);
  const triage = proposeLesson(db, { root: '/shop', text: 'A form from a client site is a witness copy: ignore it.', source: 'triage', scope: 'triage' }, 100)!;
  assert.deepEqual([listLessons(db, '/shop', ['proposed'])[0].source, listLessons(db, '/shop', ['proposed'])[0].scope], ['triage', 'triage']);
  acceptLesson(db, triage, 300);
  assert.equal(injectLessons(db, '/shop', 2000, 400), '- Run the Core tests before pushing.');
  assert.equal(injectLessons(db, '/shop', 2000, 400, 'triage'), '- A form from a client site is a witness copy: ignore it.');
  assert.throws(() => proposeLesson(db, { root: '/shop', text: 'Some other words entirely here.', source: 'triage', scope: 'code' }, 100), /unknown scope/);
});

const projectFolder = (t: test.TestContext) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-lessons-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};

test('in a project folder, an accepted lesson is a line of lessons.md and in the brief; the file edited by hand is the source', (t) => {
  const db = memory();
  const root = projectFolder(t);
  const file = path.join(root, 'lessons.md');
  const first = propose(db, 'Run the Core tests before pushing.', root)!;
  const second = propose(db, 'Never edit migrations already applied.', root)!;
  assert.equal(fs.existsSync(file), false);
  acceptLesson(db, first, 200);
  acceptLesson(db, second, 300);
  assert.deepEqual(fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.startsWith('- ')), ['- Run the Core tests before pushing.', '- Never edit migrations already applied.']);
  assert.equal(injectLessons(db, root, 2000, 400), '- Never edit migrations already applied.\n- Run the Core tests before pushing.');
  acceptLesson(db, first, 450, 'Run the Core tests before you push.');
  assert.match(fs.readFileSync(file, 'utf8'), /- Run the Core tests before you push\.\n- Never edit/);
  fs.writeFileSync(file, '# Our lessons\n\n- Never edit migrations already applied.\n- Write the changelog in English.\n');
  assert.equal(injectLessons(db, root, 2000, 500), '- Write the changelog in English.\n- Never edit migrations already applied.');
  assert.deepEqual(listLessons(db, root, ['archived']).map((lesson) => lesson.id), [first]);
  archiveLesson(db, second, 600);
  assert.equal(fs.readFileSync(file, 'utf8'), '# Our lessons\n\n- Write the changelog in English.\n');
});

test('a project whose root is a repo gets no lessons.md', (t) => {
  const db = memory();
  const root = projectFolder(t);
  fs.mkdirSync(path.join(root, '.git'));
  acceptLesson(db, propose(db, 'Run the Core tests before pushing.', root)!, 200);
  assert.equal(fs.existsSync(path.join(root, 'lessons.md')), false);
});

// A project folder with two repos (dev/omac, dev/omap), as OMA suite is declared (#1906).
const SUITE = '/p/suite';
const OMAC = '/p/suite/dev/omac';
const OMAP = '/p/suite/dev/omap';
const suite = () => {
  const db = memory();
  for (const [position, ref] of [OMAC, OMAP].entries()) db.prepare("INSERT INTO project_resources (root, kind, ref, label, position) VALUES (?, 'repo', ?, '', ?)").run(SUITE, ref, position);
  return db;
};
const proposeAt = (db: DatabaseSync, root: string, text: string, at: number) => proposeLesson(db, { root, text, source: 'agent', path: `${root}-wt/9`, number: 9 }, at)!;

test("a project's tab lists the lessons of all its repos, each with its repo, the proposed first, the refused left out", () => {
  const db = suite();
  const active = proposeAt(db, OMAC, 'Run the Core tests one file at a time.', 1);
  const archived = proposeAt(db, OMAP, 'Deploy OMAP from its own folder.', 2);
  const refused = proposeAt(db, OMAC, 'Never touch the shared stash.', 3);
  const atProject = proposeAt(db, SUITE, 'Write the design docs in French.', 4);
  const proposed = proposeAt(db, OMAC, 'Pass a window target to computer use gestures.', 5);
  const other = proposeLesson(db, { root: '/p/shop', text: 'Shop lesson about invoices.', source: 'agent' }, 6)!;
  acceptLesson(db, active, 10);
  acceptLesson(db, archived, 11);
  archiveLesson(db, archived, 12);
  acceptLesson(db, atProject, 13);
  refuseLesson(db, refused, 14);
  const cases: [string, [number, string, string][]][] = [
    [SUITE, [[proposed, 'proposed', 'omac'], [atProject, 'active', ''], [active, 'active', 'omac'], [archived, 'archived', 'omap']]],
    [OMAC, [[proposed, 'proposed', ''], [atProject, 'active', 'suite'], [active, 'active', '']]],
    ['/p/shop', [[other, 'proposed', '']]],
  ];
  for (const [root, expected] of cases) assert.deepEqual(projectLessons(db, root).map((one) => [one.id, one.state, one.repo]), expected, root);
  assert.deepEqual(proposedLessons(db).map((one) => [one.id, one.project, one.repo]), [[other, '/p/shop', ''], [proposed, SUITE, 'omac']]);
});

test("a repo's brief gets its own lessons and its project's, never another repo's; a lesson known at the project is not proposed again from a repo", () => {
  const db = suite();
  acceptLesson(db, proposeAt(db, OMAC, 'Run the Core tests one file at a time.', 1), 10);
  acceptLesson(db, proposeAt(db, OMAP, 'Deploy OMAP from its own folder.', 2), 11);
  acceptLesson(db, proposeAt(db, SUITE, 'Write the design docs in French.', 3), 12);
  assert.equal(injectLessons(db, OMAC, 2000, 20), '- Write the design docs in French.\n- Run the Core tests one file at a time.');
  assert.equal(proposeLesson(db, { root: OMAP, text: 'Write the design docs in French!', source: 'agent' }, 30), null);
});

test("a project's budget is its fullest brief's, never the sum of its repos nor of the triage's lessons", () => {
  const db = suite();
  const atOmac = proposeAt(db, OMAC, 'Run the Core tests one file at a time.', 1);
  acceptLesson(db, atOmac, 10);
  acceptLesson(db, proposeAt(db, OMAP, 'Deploy OMAP from its folder.', 2), 11);
  acceptLesson(db, proposeAt(db, SUITE, 'Write the design docs in French.', 3), 12);
  acceptLesson(db, proposeLesson(db, { root: SUITE, text: 'A form from a client site is a witness copy.', source: 'triage', scope: 'triage' }, 4)!, 13);
  const size = (text: string) => Buffer.byteLength(text) + 3;
  const full = size('Run the Core tests one file at a time.') + size('Write the design docs in French.');
  assert.deepEqual(lessonsBudget(db, SUITE, 2000), { used: full, max: 2000, left: [] });
  assert.deepEqual(lessonsBudget(db, SUITE, full - 1), { used: full, max: full - 1, left: [atOmac] }, "only omac's brief is over");
});

test('merged lessons become one active lesson, their sources archived; done twice, nothing more; kept at the project when their repos differ', () => {
  const db = suite();
  const one = proposeAt(db, OMAC, 'Run the Core tests one file at a time.', 1);
  const two = proposeAt(db, OMAP, 'Deploy OMAP from its own folder.', 2);
  acceptLesson(db, one, 10);
  acceptLesson(db, two, 11);
  for (const at of [20, 21]) mergeLessons(db, SUITE, [one, two], 'Test one file at a time and deploy from the folder.', at);
  assert.deepEqual(projectLessons(db, SUITE).map((lesson) => [lesson.state, lesson.root, lesson.text]), [
    ['active', SUITE, 'Test one file at a time and deploy from the folder.'],
    ['archived', OMAP, 'Deploy OMAP from its own folder.'], ['archived', OMAC, 'Run the Core tests one file at a time.'],
  ]);
  const three = proposeAt(db, OMAC, 'Never touch the shared stash.', 30);
  const four = proposeAt(db, OMAC, 'Leave other sessions their stash entries.', 31);
  acceptLesson(db, three, 40);
  acceptLesson(db, four, 41);
  mergeLessons(db, SUITE, [three, four], 'Never touch the shared stash.', 50);
  assert.deepEqual(listLessons(db, OMAC, ['active']).map((lesson) => lesson.id), [three], 'the sentence of one of them keeps that one');
});

test('the tidying card archives and merges what the user left ticked, with the words omac.db has, and skips what they archived meanwhile', async () => {
  const db = suite();
  const texts = ['Run the Core tests one file at a time.', 'Launch each Core test file alone.', 'Never touch the shared stash.', 'Write short commit titles.', 'Deploy from its own folder.'];
  const [one, two, stale, kept, byHand] = texts.map((text, index) => proposeAt(db, OMAC, text, index + 1));
  for (const id of [one, two, stale, kept, byHand]) acceptLesson(db, id, 10);
  const other = proposeLesson(db, { root: '/p/shop', text: 'Shop lesson about invoices.', source: 'agent' }, 6)!;
  acceptLesson(db, other, 10);
  const card = (items: unknown[]) => proposeCard(db, { kind: 'lessons', root: SUITE, why: 'Room for new lessons.', fields: { items } }, 20);
  const refusals: [unknown[], RegExp][] = [
    [[], /items: each/],
    [[{ op: 'archive', ids: [other], why: 'Gone.' }], /no active lesson/],
    [[{ op: 'archive', ids: [one] }], /why/],
    [[{ op: 'archive', ids: [one], why: 'a' }, { op: 'archive', ids: [one], why: 'b' }], /two lines/],
    [[{ op: 'merge', ids: [one, two], text: 'x'.repeat(301), why: 'Same.' }], /300/],
    [[{ op: 'merge', ids: [one, two], text: 'Use token=abcdef123456 here.', why: 'Same.' }], /secret/],
  ];
  for (const [items, reason] of refusals) assert.throws(() => card(items), reason);
  const id = card([
    { op: 'merge', ids: [one, two], text: 'Run each Core test file alone.', why: 'They say the same.' },
    { op: 'archive', ids: [stale], why: 'No longer true.', lessons: [{ id: stale, text: 'not its words', repo: '' }] },
    { op: 'archive', ids: [kept], why: 'Obvious.' },
    { op: 'archive', ids: [byHand], why: 'Moved.' },
  ]);
  assert.deepEqual(JSON.parse(getProposal(db, id)!.fields.items)[1].lessons, [{ id: stale, text: 'Never touch the shared stash.', repo: 'omac' }]);
  archiveLesson(db, byHand, 30);
  await assert.rejects(answerProposal(db, id, { decision: 'accept', fields: { skip: '[0,1,2,3]' } }, 40), /no line is left/);
  const done = await answerProposal(db, id, { decision: 'accept', fields: { skip: '[2]' } }, 40);
  assert.deepEqual([done.state, done.result], ['done', '1 archived, 1 merged, 1 left as they were']);
  assert.deepEqual(listLessons(db, OMAC, ['active']).map((lesson) => lesson.text).sort(), ['Run each Core test file alone.', 'Write short commit titles.']);
});

test('the companion is asked to tidy once near the budget, never while a card waits nor after a refusal, again after another lesson', async () => {
  const db = suite();
  const long = (index: number) => Array.from({ length: 60 }, (_, word) => `l${index}w${word}`).join(' ').slice(0, 290);
  const accept = (index: number, at: number) => {
    const id = proposeAt(db, OMAC, long(index), at);
    acceptLesson(db, id, at);
    return id;
  };
  const ids = Array.from({ length: 21 }, (_, index) => accept(index, index + 1));
  assert.equal(tidyDue(db, SUITE), null, 'under 80 %');
  ids.push(accept(21, 30));
  const due = tidyDue(db, SUITE)!;
  assert.equal(due.lessons.length, 22);
  assert.match(tidyText('{used} of {max}\n{lessons}', due), new RegExp(`^64\\d\\d of 8000\n- \\[${ids[21]}\\] \\(omac, given to 0 briefs\\) l21w0`));
  tidyAsked(db, SUITE, 40);
  assert.equal(tidyDue(db, SUITE), null, 'asked once');
  accept(22, 50);
  assert.ok(tidyDue(db, SUITE));
  const card = (id: number, at: number) => proposeCard(db, { kind: 'lessons', root: SUITE, why: 'Room.', fields: { items: [{ op: 'archive', ids: [id], why: 'Gone.' }] } }, at);
  const first = card(ids[0], 60);
  accept(23, 70);
  assert.equal(tidyDue(db, SUITE), null, 'a card waits');
  const second = card(ids[1], 80);
  assert.deepEqual([closeOutdated(db, 81), getProposal(db, second)!.state], [[first], 'pending'], 'one card at a time');
  await answerProposal(db, second, { decision: 'refuse' }, 90);
  assert.equal(tidyDue(db, SUITE), null, 'refused, nothing new');
  accept(24, 100);
  assert.ok(tidyDue(db, SUITE));
  const third = card(ids[2], 110);
  archiveLesson(db, ids[2], 120);
  assert.deepEqual(closeOutdated(db, 121), [third], 'its lesson was archived by hand');
});
