process.env.TZ = 'Europe/Paris';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { moveProject } from '@omac/base/projectMove.ts';
import { answerProposal, closeOutdated, listProposals } from '@omac/conversation/agentProposals.ts';
import { addLine, checklistRoots, checklistStamp, checklistView, editLine, getLine, handLine, handOutside, isProject, leaveOpen, lineBack, lineDone, lineLive, lineStarting, openLines, outsideClosed, outsideHeld, outsideReopened, pruneChecklist, removeLine, restoreLine, takeLine, tickLine } from './checklist.ts';
import { reminderCard } from './reminderProposal.ts';
import { listWatches, watchesPass } from './watches.ts';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-checklist-'));
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-checklist-state-'));
after(() => [ROOT, STATE].forEach((one) => fs.rmSync(one, { recursive: true, force: true })));
const AT = Date.parse('2026-12-26T15:00:00+01:00') / 1000;
const NINE = (day: string) => Date.parse(`${day}T09:00:00+01:00`) / 1000;

const opened = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.prepare("INSERT INTO project_settings (label, root, settings, position) VALUES ('Acme', ?, '{}', 0)").run(ROOT);
  return db;
};
const reminders = (db: DatabaseSync) => listWatches(db, ROOT).filter((one) => one.state === 'active').map((one) => [one.line, one.dueAt]);
const card = (db: DatabaseSync, at: number) => watchesPass(db, [], at, { card: (fired) => reminderCard(db, fired, '', at) }).reminders.map((one) => one.card!);

test('one reminder per dated line, at 9:00 of its day, and it follows the line', () => {
  const db = opened();
  const [first, second] = ['Call Paul', 'Send the quote'].map((title) => addLine(db, { root: ROOT, title, due: '2026-12-29' }, AT));
  assert.deepEqual(reminders(db).sort(), [[first.id, NINE('2026-12-29')], [second.id, NINE('2026-12-29')]], 'two lines of the same day keep their own');
  editLine(db, first.id, { due: '2026-12-30' }, AT);
  assert.deepEqual(reminders(db).filter(([line]) => line === first.id), [[first.id, NINE('2026-12-30')]], 'a date changed: one reminder, at the new one');
  tickLine(db, first.id, true, AT);
  handLine(db, second.id, 'agent', AT);
  assert.deepEqual(reminders(db), [], 'done or handed: none');
  takeLine(db, second.id, AT);
  tickLine(db, first.id, false, AT);
  assert.equal(reminders(db).length, 2, 'to do again: reminded again');
  removeLine(db, first.id, AT);
  assert.equal(reminders(db).length, 1);
  restoreLine(db, first.id, AT);
  assert.equal(reminders(db).length, 2);
  editLine(db, first.id, { due: '' }, AT);
  assert.equal(reminders(db).length, 1);
  assert.equal(addLine(db, { root: ROOT, title: 'Today', due: '2026-12-26' }, AT).remindAt, null, 'its hour is past');
  assert.throws(() => addLine(db, { root: ROOT, title: 'x', due: '2026-02-30' }, AT), /no such day/);
});

test('a reminder rings once, without any task; its card ticks the line, moves it, or closes with it', async () => {
  const db = opened();
  const line = addLine(db, { root: ROOT, title: 'Call Paul', due: '2026-12-29' }, AT);
  const at = NINE('2026-12-29') + 5;
  const [id] = card(db, at);
  assert.deepEqual(card(db, at + 60), []);
  editLine(db, line.id, { title: 'Call Paul back' }, at);
  assert.deepEqual(reminders(db), [], 'a title changed after it rang sets no other');
  assert.deepEqual(closeOutdated(db, at), []);
  await answerProposal(db, id, { decision: 'accept', fields: { choice: 'later', later: String(at + 8 * 3600) } }, at);
  assert.deepEqual([getLine(db, line.id)!.due, reminders(db)], ['2026-12-29', [[line.id, at + 8 * 3600]]]);
  const [second] = card(db, at + 8 * 3600 + 1);
  await answerProposal(db, second, { decision: 'accept', fields: { choice: 'done' } }, at);
  assert.equal(getLine(db, line.id)!.state, 'done');

  const other = addLine(db, { root: ROOT, title: 'Send the quote', due: '2026-12-30' }, AT);
  const [waiting] = card(db, NINE('2026-12-30') + 1);
  handLine(db, other.id, 'user', at);
  assert.deepEqual(closeOutdated(db, at), [waiting]);
  assert.equal(listProposals(db).find((one) => one.id === waiting)?.state, 'replaced');
});

test('a line moves only from the state it is in, and a run only by who still has it', () => {
  const db = opened();
  const line = addLine(db, { root: ROOT, title: '  Compare\nthree carriers ' }, AT);
  assert.equal(line.title, 'Compare three carriers');
  const handed = handLine(db, line.id, 'agent', AT + 1);
  assert.throws(() => handLine(db, line.id, 'agent', AT + 1), /someone has it/, 'a double click hands it once');
  assert.throws(() => tickLine(db, line.id, true, AT + 1), /someone has it/);
  assert.throws(() => removeLine(db, line.id, AT + 1), /under way/);
  assert.ok(lineStarting(db, handed, AT + 1));
  assert.equal(lineStarting(db, handed, AT + 1), null, 'launched once');
  takeLine(db, line.id, AT + 2);
  assert.equal(lineLive(db, handed, { session: '/s/1' }, AT + 3), null, 'taken back while it started');
  const again = handLine(db, line.id, 'agent', AT + 4);
  assert.equal(lineDone(db, handed, 'done', null, AT + 5), null, 'the word of a former run');
  assert.equal(lineBack(db, again, 'failed', 'No access', null, AT + 6)!.backText, 'No access');
  handLine(db, line.id, 'companion', AT + 7);
  const done = lineDone(db, getLine(db, line.id)!, 'Compared', 4, AT + 8)!;
  assert.deepEqual([done.state, done.hands, done.artifact, done.back], ['done', 'companion', 4, '']);
  assert.throws(() => addLine(db, { root: ROOT, title: ' ' }, AT), /title/);
  assert.throws(() => addLine(db, { root: ROOT, title: 'x'.repeat(301) }, AT), /at most 300/);
  assert.throws(() => editLine(db, 99, { title: 'x' }, AT), /no line 99/);
});

test('any project may have lines; its own page shows without a repo, or while it holds one; it moves and goes with its project', () => {
  const db = opened();
  assert.deepEqual(checklistRoots(db), [ROOT]);
  db.prepare("INSERT INTO project_resources (root, kind, ref, position) VALUES (?, 'repo', '/w/site', 0)").run(ROOT);
  assert.deepEqual([checklistRoots(db), isProject(db, ROOT), isProject(db, '/w/other')], [[], true, false]);
  const line = addLine(db, { root: ROOT, title: 'Call Paul', due: '2026-12-29' }, AT);
  const before = checklistStamp(db);
  assert.deepEqual(checklistView(db).lines.map((one) => one.id), [line.id]);
  assert.deepEqual(Object.keys(checklistView(db)).sort(), ['done', 'lines', 'projects', 'removed', 'roots'], 'no session to leave out of the panel: an agent given a line is listed there as any other');
  removeLine(db, line.id, AT);
  assert.notEqual(checklistStamp(db), before);
  assert.deepEqual([checklistRoots(db), pruneChecklist(db, AT + 86400)], [[], 0]);
  restoreLine(db, line.id, AT);
  moveProject(db, STATE, ROOT, '/w/moved');
  assert.deepEqual([getLine(db, line.id)!.root, listWatches(db, '/w/moved').length], ['/w/moved', 1]);
  db.prepare('DELETE FROM project_settings').run();
  assert.deepEqual([getLine(db, line.id), listWatches(db)], [null, []]);
});

test('a task of Asana is handed once at a time; done by an agent it waits to be closed, and omac changes nothing of it', () => {
  const db = opened();
  const task = { source: 'asana', id: '77', link: 'https://app.asana.com/0/1/77', title: 'Compare carriers', note: 'Under 2 kg', due: '2026-12-29', root: ROOT };
  assert.throws(() => handOutside(db, { ...task, root: '' }, 'agent', AT), /root/);
  const line = handOutside(db, task, 'agent', AT);
  assert.deepEqual([line.state, line.step, line.note, line.due, reminders(db)], ['running', 'asked', 'Under 2 kg', '2026-12-29', []]);
  assert.throws(() => handOutside(db, task, 'companion', AT), /already handed/, 'a double click hands it once');
  assert.match(outsideHeld(db, 'asana', '77'), /agent/);
  assert.equal(outsideClosed(db, 'asana', '77', AT), null, 'closed there meanwhile: its agent keeps it');
  assert.deepEqual([openLines(db, ROOT), checklistView(db).done, checklistView(db).lines.map((one) => one.outsideId)], [[], {}, ['77']], 'no line of the project');

  const done = lineDone(db, line, 'Compared', 4, AT + 1)!;
  assert.deepEqual([done.state, done.closedAt, done.artifact], ['done', null, 4]);
  for (const change of [() => tickLine(db, line.id, false, AT), () => editLine(db, line.id, { title: 'x' }, AT), () => removeLine(db, line.id, AT), () => handLine(db, line.id, 'agent', AT)]) assert.throws(change, /propose a card/);
  assert.throws(() => handOutside(db, task, 'agent', AT + 2), /whether to close it/);
  const left = leaveOpen(db, line.id, AT + 2);
  assert.deepEqual([left.state, left.artifact, reminders(db)], ['todo', 4, []]);
  assert.throws(() => leaveOpen(db, line.id, AT + 2), /does not wait/);

  assert.equal(outsideClosed(db, 'asana', '77', AT + 3)!.closedAt, AT + 3);
  assert.equal(outsideReopened(db, 'asana', '77', AT + 4)!.state, 'todo');
  assert.equal(handOutside(db, { ...task, root: '' }, 'user', AT + 5).id, line.id, 'its line taken again');
  outsideClosed(db, 'asana', '77', AT + 6);
  assert.notEqual(handOutside(db, task, 'agent', AT + 7).id, line.id, 'closed, then open again there: another work');
  assert.equal(checklistView(db).lines.length, 1);
  assert.equal(outsideClosed(db, 'asana', '78', AT), null, 'never handed: no line');
});

test('a project with a repo shows its page while a task of Asana is under way in it', () => {
  const db = opened();
  db.prepare("INSERT INTO project_resources (root, kind, ref, position) VALUES (?, 'repo', '/w/site', 0)").run(ROOT);
  const line = handOutside(db, { source: 'asana', id: '9', link: '', title: 'x', note: '', due: '', root: ROOT }, 'agent', AT);
  assert.deepEqual(checklistRoots(db), [ROOT]);
  lineDone(db, line, '', null, AT);
  outsideClosed(db, 'asana', '9', AT);
  assert.deepEqual(checklistRoots(db), []);
});
