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
import { addLine, checklistRoots, checklistStamp, checklistView, editLine, getLine, handLine, lineBack, lineDone, lineLive, lineStarting, pruneChecklist, removeLine, restoreLine, takeLine, tickLine } from './checklist.ts';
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

test('a project without a repo has a checklist, one with a repo keeps it while it holds lines; it moves and goes with its project', () => {
  const db = opened();
  assert.deepEqual(checklistRoots(db), [ROOT]);
  db.prepare("INSERT INTO project_resources (root, kind, ref, position) VALUES (?, 'repo', '/w/site', 0)").run(ROOT);
  assert.deepEqual(checklistRoots(db), []);
  const line = addLine(db, { root: ROOT, title: 'Call Paul', due: '2026-12-29' }, AT);
  const before = checklistStamp(db);
  assert.deepEqual(checklistView(db).lines.map((one) => one.id), [line.id]);
  removeLine(db, line.id, AT);
  assert.notEqual(checklistStamp(db), before);
  assert.deepEqual([checklistRoots(db), pruneChecklist(db, AT + 86400)], [[], 0]);
  restoreLine(db, line.id, AT);
  moveProject(db, STATE, ROOT, '/w/moved');
  assert.deepEqual([getLine(db, line.id)!.root, listWatches(db, '/w/moved').length], ['/w/moved', 1]);
  db.prepare('DELETE FROM project_settings').run();
  assert.deepEqual([getLine(db, line.id), listWatches(db)], [null, []]);
});
