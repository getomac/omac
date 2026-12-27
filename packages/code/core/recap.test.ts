import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { buildRecap, keepRecap, listRecaps, markSeen, purgeRecaps, recapMarkdown, recapShot, transcriptFigures, writeRecap } from './recap.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const verdict = JSON.stringify({ summary: 'fixed', criteria: [{ criterion: 'it saves', status: 'ok', proof: 'saved' }, { criterion: 'it warns', status: 'ko', proof: '' }] });
const full = { report: { summary: 'Added the button', tests: { command: 'npm test', ok: true } }, qa: { route: 'pass', verdict }, pr: '7', base: 'main', branch: '1-x', commit: 'abc123', fixes: '1', notified: 'review-back-1,qa-back', shots: ['a.png'] };

test('a recap holds what the artifacts say', () => {
  const recap = buildRecap(full);
  assert.equal(recap.summary, 'Added the button');
  assert.deepEqual(recap.tests, { command: 'npm test', ok: true });
  assert.deepEqual(recap.qa?.criteria.map((one) => one.status), ['ok', 'ko']);
  assert.deepEqual(recap.sentBack, { review: 1, qa: 1, ci: 1 });
  assert.match(recapMarkdown(1, recap), /#7 into `main`.*\n- \*\*Report\*\*: Added the button\n- \*\*Tests\*\*: `npm test` passed/);
});

test('a missing artifact is not reported, never invented', () => {
  const recap = buildRecap({ report: null, qa: null, pr: '-', base: '', branch: '-', commit: '', fixes: '-', notified: '', shots: [] });
  assert.deepEqual(recap, { pr: null, base: null, branch: null, commit: null, summary: null, tests: null, qa: null, sentBack: { review: 0, qa: 0, ci: 0 }, shots: [] });
  const markdown = recapMarkdown(1, recap);
  assert.match(markdown, /Report\*\*: not reported/);
  assert.match(markdown, /Tests\*\*: not reported/);
  assert.match(markdown, /QA verdict\*\*: not reported/);
  const partial = buildRecap({ ...full, report: { tests: { ok: null } }, qa: { route: 'pass', verdict: 'garbage' } });
  assert.equal(partial.summary, null);
  assert.deepEqual(partial.qa, { route: 'pass', summary: null, criteria: [] });
  assert.match(recapMarkdown(1, partial), /result not reported/);
});

test('the recap is written with its screenshots and read back after the proof folder is gone', () => {
  const state = tempDir('omac-recap-');
  const worktree = path.join(state, 'w', '1-x');
  const proof = path.join(state, 'proof', 'w-1-x');
  fs.mkdirSync(worktree, { recursive: true });
  fs.mkdirSync(proof, { recursive: true });
  fs.writeFileSync(path.join(proof, 'report.json'), JSON.stringify(full.report));
  fs.writeFileSync(path.join(proof, 'qa-1.png'), 'png');
  fs.writeFileSync(path.join(proof, 'notes.txt'), 'no');
  const real = fs.realpathSync(worktree);
  const db = openDatabase(`${state}/omac.db`);
  db.prepare('INSERT INTO qa_verdicts (root, number, path, head, verdict, route, reason, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('/p', 1, real, 'h', verdict, 'pass', '', 10);
  db.close();
  const markdown = writeRecap(state, { root: '/p', number: 1, project: 'p', worktree, proofDir: proof, pr: '7', base: 'main', branch: '1-x', commit: 'abc', fixes: '0', notified: '' }, 20);
  fs.rmSync(proof, { recursive: true });
  assert.match(markdown, /Screenshots\*\*: 1/);
  const after = openDatabase(`${state}/omac.db`);
  const [row] = listRecaps(after, '/p');
  after.close();
  assert.equal(row.recap.qa?.criteria.length, 2);
  assert.deepEqual(row.recap.shots, ['qa-1.png']);
  assert.equal(fs.readFileSync(path.join(state, 'recaps', 'p-1', 'qa-1.png'), 'utf8'), 'png');
  const served = openDatabase(`${state}/omac.db`);
  assert.equal(recapShot(served, state, '/p', 1, 'qa-1.png')?.toString(), 'png');
  assert.equal(recapShot(served, state, '/p', 1, 'other.png'), null);
  assert.equal(recapShot(served, state, '/p', 2, 'qa-1.png'), null);
  assert.equal(recapShot(served, state, '/q', 1, 'qa-1.png'), null);
  assert.equal(recapShot(served, state, '/p', 1, '../../omac.db'), null);
  served.close();
});

const line = (entry: object) => JSON.stringify(entry) + '\n';

function cleaned(outcome: '' | 'discarded' = '') {
  const state = tempDir('omac-keep-');
  const worktree = path.join(state, 'w', '5-x');
  const proof = path.join(state, 'proof');
  fs.mkdirSync(worktree, { recursive: true });
  fs.mkdirSync(proof, { recursive: true });
  fs.writeFileSync(path.join(proof, 'report.json'), JSON.stringify(full.report));
  const transcript = path.join(state, 'session.jsonl');
  fs.writeFileSync(transcript, line({ type: 'user', timestamp: '2026-01-01T10:00:00Z' }) + line({ type: 'assistant', timestamp: '2026-01-01T10:05:00Z', message: { id: 'a', usage: { input_tokens: 10, output_tokens: 5 } } })
    + line({ type: 'assistant', timestamp: '2026-01-01T10:06:00Z', message: { id: 'a', usage: { input_tokens: 10, output_tokens: 9 } } }));
  const db = openDatabase(`${state}/omac.db`);
  db.prepare('INSERT INTO repos (root, slug, label, repo) VALUES (?, ?, ?, ?)').run('/p', 'p', 'p', 'o/p');
  db.prepare('INSERT INTO issues (root, number, title) VALUES (?, ?, ?)').run('/p', 5, 'Add it');
  if (!outcome) db.prepare("INSERT INTO prs (root, number, state, branch, url, seen_at) VALUES (?, ?, 'merged', ?, ?, 0)").run('/p', 9, '5-x', 'https://github.com/o/p/pull/9');
  db.close();
  const input = { root: '/p', number: 5, project: 'p', worktree, proofDir: proof, branch: '5-x', outcome, transcriptKind: 'claude', transcriptFile: transcript };
  return { state, input, proof, transcript };
}

test('a task cleaned by hand gets its recap, unseen, with its transcript kept after the originals are gone', () => {
  const { state, input, proof, transcript } = cleaned();
  keepRecap(state, input, Date.parse('2026-01-01T11:00:00Z') / 1000);
  fs.rmSync(proof, { recursive: true });
  fs.rmSync(transcript);
  const db = openDatabase(`${state}/omac.db`);
  const [row] = listRecaps(db, '/p');
  assert.equal(row.seen, false);
  assert.equal(row.recap.outcome, 'merged');
  assert.equal(row.recap.summary, 'Added the button');
  assert.equal(row.recap.prUrl, 'https://github.com/o/p/pull/9');
  assert.deepEqual(row.recap.issue, { number: 5, title: 'Add it', url: 'https://github.com/o/p/issues/5' });
  assert.equal(row.recap.seconds, 3600);
  assert.deepEqual(row.recap.usage, { input: 10, output: 9, cacheRead: 0, cacheWrite: 0, costUsd: null });
  assert.equal(transcriptFigures(path.join(state, 'recaps', 'p-5', 'transcript.jsonl')).usage?.output, 9);
  db.close();
});

test('a discarded task without a PR has its recap, marked discarded', () => {
  const { state, input } = cleaned('discarded');
  keepRecap(state, input, 100);
  const db = openDatabase(`${state}/omac.db`);
  const [row] = listRecaps(db);
  assert.equal(row.recap.outcome, 'discarded');
  assert.equal(row.recap.prUrl, null);
  assert.equal(row.recap.pr, null);
  db.close();
});

test('the recap the autopilot wrote is completed, not replaced', () => {
  const { state, input } = cleaned();
  writeRecap(state, { root: '/p', number: 5, project: 'p', worktree: input.worktree, proofDir: input.proofDir, pr: '9', base: 'main', branch: '5-x', commit: 'abc', fixes: '0', notified: 'qa-back' }, 10);
  keepRecap(state, input, 20);
  const db = openDatabase(`${state}/omac.db`);
  const rows = listRecaps(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].recap.commit, 'abc');
  assert.equal(rows[0].recap.sentBack.qa, 1);
  assert.equal(rows[0].recap.transcript?.kind, 'claude');
  db.close();
});

test('a recap already there takes the captures come since and the merge time; the one of an earlier PR of the issue is replaced (#2046)', () => {
  const { state, input, proof } = cleaned();
  const first = { root: '/p', number: 5, project: 'p', worktree: input.worktree, proofDir: proof, base: 'main', branch: '5-x', commit: 'abc', fixes: '0', notified: '' };
  const merged = '2026-01-01T10:30:00Z';
  fs.writeFileSync(path.join(proof, 'before.png'), 'png');
  writeRecap(state, { ...first, pr: '9' }, 10);
  fs.writeFileSync(path.join(proof, 'after.png'), 'png');
  const db = openDatabase(`${state}/omac.db`);
  db.prepare('UPDATE prs SET merged_at = ? WHERE number = 9').run(merged);
  keepRecap(state, input, 20);
  const same = listRecaps(db)[0].recap;
  assert.deepEqual([same.commit, same.shots, same.mergedAt], ['abc', ['after.png', 'before.png'], Date.parse(merged) / 1000]);
  assert.equal(String(recapShot(db, state, '/p', 5, 'after.png')), 'png');
  fs.rmSync(path.join(proof, 'before.png'));
  writeRecap(state, { ...first, pr: '4' }, 30);
  keepRecap(state, input, 40);
  const [row] = listRecaps(db);
  assert.deepEqual([row.pr, row.recap.pr, row.recap.commit, row.recap.shots], ['9', '9', null, ['after.png']]);
  db.close();
});

test('a session without an issue has its recap under the number of its merged PR, none without one (#2046)', () => {
  const { state, input } = cleaned();
  keepRecap(state, { ...input, number: 0 }, 20);
  keepRecap(state, { ...input, number: 0, branch: 'free-other' }, 20);
  const db = openDatabase(`${state}/omac.db`);
  assert.deepEqual(listRecaps(db).map((row) => [row.number, row.recap.outcome, row.recap.transcript?.kind]), [[9, 'merged', 'claude']]);
  db.close();
});

test('a title missing when the recap was written is read from the caches, and the placeholder of omac is not a report', () => {
  const { state, input } = cleaned();
  keepRecap(state, { ...input, number: 6 }, 100);
  const db = openDatabase(`${state}/omac.db`);
  const stored = JSON.parse((db.prepare('SELECT recap FROM recaps WHERE number = 6').get() as { recap: string }).recap);
  db.prepare('UPDATE recaps SET recap = ? WHERE number = 6').run(JSON.stringify({ ...stored, summary: 'Work delivered', issue: { ...stored.issue, title: '' } }));
  db.prepare("INSERT INTO issues (root, number, title) VALUES ('/p', 6, 'Keep the filters')").run();
  const [row] = listRecaps(db, '/p').filter((one) => one.number === 6);
  assert.equal(row.recap.issue?.title, 'Keep the filters');
  assert.equal(row.recap.summary, null);
  assert.equal(buildRecap({ ...full, report: { summary: 'Work delivered' } }).summary, null);
  db.close();
});

test('seen survives a reopen, marks one or all, and only the seen are purged after N days', () => {
  const { state, input } = cleaned();
  keepRecap(state, input, 100);
  keepRecap(state, { ...input, number: 6 }, 100);
  let db = openDatabase(`${state}/omac.db`);
  assert.equal(markSeen(db, 200, '/p', 5), 1);
  db.close();
  db = openDatabase(`${state}/omac.db`);
  assert.deepEqual(listRecaps(db).map((row) => [row.number, row.seen]).sort(), [[5, true], [6, false]]);
  assert.equal(purgeRecaps(db, state, 30, 200 + 29 * 86400), 0);
  assert.equal(purgeRecaps(db, state, 30, 200 + 31 * 86400), 1);
  assert.deepEqual(listRecaps(db).map((row) => row.number), [6]);
  assert.equal(fs.existsSync(path.join(state, 'recaps', 'p-5')), false);
  assert.equal(markSeen(db, 300), 1);
  assert.equal(listRecaps(db).every((row) => row.seen), true);
  db.close();
});
