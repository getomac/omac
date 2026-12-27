import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.OMAC_SERVE_BIN ??= '/bin/false';
process.env.OMAC_SERVE_STATE ??= os.tmpdir();
process.env.OMAC_SERVE_TOKEN_FILE ??= path.join(os.tmpdir(), 'omac-test-token');
const { activityPiece, conversationSince, fileChanges, proofFolder, reportSelection, withShell } = await import('./chat.ts');

test('proofFolder names a worktree like packages/code/lib/proof.sh', () => {
  assert.match(proofFolder('/Users/me/.omac/worktrees/omac/1-x'), /\/proof\/Users-me-\.omac-worktrees-omac-1-x$/);
});

test('a report.json written after the watch starts is told once, an untouched one never', () => {
  const file = path.join(tempDir('report-'), 'report.json');
  fs.writeFileSync(file, '{}');
  const changed = fileChanges(file);
  assert.equal(changed(), false);
  fs.writeFileSync(file, '{"status":"done"}');
  assert.equal(changed(), true);
  assert.equal(changed(), false);
});

test('a report.json created after the watch starts is told', () => {
  const file = path.join(tempDir('report-'), 'report.json');
  const changed = fileChanges(file);
  assert.equal(changed(), false);
  fs.writeFileSync(file, '{}');
  assert.equal(changed(), true);
});

test('the conversation shown begins at its first message or at its agent\'s pin, whichever came first', () => {
  assert.equal(conversationSince([], null), null);
  assert.equal(conversationSince([{ time: 500 }, { time: 900 }], null), 500);
  assert.equal(conversationSince([], 700), 700);
  assert.equal(conversationSince([{ time: 500 }, { time: 900 }], 700), 500);
  assert.equal(conversationSince([{ time: 800 }], 700), 700);
  assert.equal(conversationSince([{ time: null }, {}], 700), 700);
});

test('the report shown is the agent\'s unless you asked something since, or it predates the conversation shown', () => {
  const said = (time: number) => ({ role: 'user', time });
  const history = [{ at: 10, status: 'done' }, { at: 50, status: 'blocked' }, { at: 100, status: 'done' }];
  const current = { at: 100, status: 'done', summary: 'shipped' };
  assert.deepEqual(reportSelection([said(90)], null, current, history), { report: current, reports: history.slice(0, 2) });
  assert.deepEqual(reportSelection([said(90), said(120)], null, current, history), { report: null, reports: history });
  assert.deepEqual(reportSelection([{ role: 'assistant', time: 120 }], null, current, history), { report: current, reports: history.slice(0, 2) });
  assert.deepEqual(reportSelection([said(90), { role: 'user', time: 120, shell: true }], null, current, history), { report: current, reports: history.slice(0, 2) });
  assert.deepEqual(reportSelection([{ role: 'user', time: null }], null, current, history).report, current);
  assert.deepEqual(reportSelection([], 40, current, history), { report: current, reports: [history[1]] });
  assert.deepEqual(reportSelection([], 200, current, history), { report: null, reports: [] });
  assert.deepEqual(reportSelection([], null, null, history), { report: null, reports: history });
});

test('a report without files or pages shows those of the last report before it in the conversation that had some, none in an orchestrator\'s', () => {
  const shots = [{ file: 'file-1-0-a.png', name: 'a.png', size: 3, type: 'image/png' }];
  const history = [{ at: 10, files: shots, pages: ['/x'] }, { at: 50, status: 'done' }];
  const current = { at: 50, status: 'done' };
  assert.deepEqual(reportSelection([], null, current, history).report, { ...current, files: shots, pages: ['/x'] });
  assert.deepEqual(reportSelection([{ role: 'user', time: 90 }], null, current, history).reports.at(-1), { ...current, files: shots, pages: ['/x'] });
  const own = [{ file: 'file-2-0-b.png', name: 'b.png', size: 3, type: 'image/png' }];
  assert.deepEqual(reportSelection([], null, { ...current, files: own }, [history[0], { ...current, files: own }]).report, { ...current, files: own, pages: ['/x'] });
  assert.deepEqual(reportSelection([], 5, current, history).report, { ...current, files: shots, pages: ['/x'] });
  assert.deepEqual(reportSelection([], 40, current, history).report, current);
  assert.deepEqual(reportSelection([{ role: 'user', time: 90 }], 40, current, history).reports.at(-1), current);
  assert.deepEqual(reportSelection([], null, current, history, true).report, current);
  assert.deepEqual(reportSelection([{ role: 'user', time: 90 }], null, current, history, true).reports.at(-1), current);
});

test('a shell command sits before the first message written after it, and a message without a time stays in place', () => {
  const at = (id: string, time?: number | null) => ({ id, time });
  const thread = [at('a', 10), at('untimed', null), at('b', 20), at('c', 30)];
  const merged = withShell(thread, [at('late', 40), at('cmd', 15), at('same', 20)]);
  assert.deepEqual(merged.map((message) => message.id), ['a', 'untimed', 'cmd', 'b', 'same', 'c', 'late']);
  assert.deepEqual(withShell([], [at('cmd', 15)]).map((message) => message.id), ['cmd']);
});

test('a streamed text goes on the stream as what it adds to the one sent, anything else whole', () => {
  const first = activityPiece({ kind: 'text', text: 'Hello', since: 10, age: 0 }, null);
  assert.deepEqual(first.now, { kind: 'text', text: 'Hello', since: 10, age: 0 });
  const next = activityPiece({ kind: 'text', text: 'Hello there', since: 10, age: 1 }, first.sent);
  assert.deepEqual(next.now, { kind: 'text', since: 10, age: 1, from: 5, append: ' there' });
  assert.deepEqual(next.sent, { since: 10, text: 'Hello there' });
  assert.equal(activityPiece({ kind: 'text', text: 'ello there!', since: 10, age: 2 }, next.sent).now.text, 'ello there!', 'its head cut: whole');
  assert.equal(activityPiece({ kind: 'text', text: 'Hi', since: 11, age: 0 }, next.sent).now.text, 'Hi', 'another text: whole');
  const tool = activityPiece({ kind: 'tool', tool: 'Bash', text: 'Hello there', since: 12, age: 0 }, next.sent);
  assert.equal(tool.now.text, 'Hello there');
  assert.equal(tool.sent, null);
  assert.deepEqual(activityPiece(null, next.sent), { now: null, sent: null });
});
