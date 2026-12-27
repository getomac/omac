import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { activityOf, pageOf, pagesOf, parseGit, pendingQuestion, transcriptRuns } from './activity.ts';
import { TranscriptReader } from './conversation/transcript.ts';

const FIXTURES = new URL('../../../tests/fixtures/transcript/', import.meta.url).pathname;
const folders: string[] = [];
after(() => folders.forEach((folder) => fs.rmSync(folder, { recursive: true, force: true })));

async function messagesOf(name: string, lines?: number) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'activity-'));
  folders.push(folder);
  const file = path.join(folder, 'session.jsonl');
  const all = fs.readFileSync(path.join(FIXTURES, name), 'utf8').split('\n').filter(Boolean);
  fs.writeFileSync(file, all.slice(0, lines).join('\n') + '\n');
  const { data } = await new TranscriptReader(file, name.split('.').at(-2)!, '/work/project').read();
  return data.messages;
}

const none = { commits: [], files: [], previews: [], dirty: [] };

test('a Claude transcript gives every test and lint run, failed ones with their output, stale after an edit', async () => {
  const runs = transcriptRuns(await messagesOf('activity-tests.claude.jsonl'));
  assert.deepEqual(runs.map((run) => [run.kind, run.command, run.ok, run.stale]), [
    ['tests', 'pnpm test -- parser', false, true],
    ['lint', 'npx eslint src', true, true],
    ['tests', 'npm test', true, true],
  ]);
  assert.match(runs[0].output ?? '', /expected 3, received 4/);
});

test('a run is fresh while no edit follows it', async () => {
  const runs = transcriptRuns(await messagesOf('activity-tests.claude.jsonl', 11));
  assert.deepEqual(runs.map((run) => [run.command, run.ok, run.stale]), [['pnpm test -- parser', false, false], ['npx eslint src', true, true], ['npm test', true, true]]);
});

test('the project test command is a test even when no regex knows it', () => {
  const messages = [{ role: 'tool', text: 'Bash', detail: './scripts/check-all.sh', failed: false, time: 1 }];
  assert.equal(transcriptRuns(messages).length, 0);
  assert.equal(transcriptRuns(messages, './scripts/check-all.sh')[0].kind, 'tests');
});

test('a question is pending until answered, then only the report asks', async () => {
  const pending = pendingQuestion(await messagesOf('activity-question.claude.jsonl'), '-');
  assert.deepEqual(pending, { text: 'Add an index?', options: ['Yes', 'No'], source: 'transcript' });
  const answered = await messagesOf('activity-question.claude.jsonl', 3);
  assert.equal(pendingQuestion(answered, '-'), null);
  assert.deepEqual(pendingQuestion(answered, 'Merge now?'), { text: 'Merge now?', options: [], source: 'report' });
});

test('git lines, pages from changed files and reported pages', () => {
  const git = parseGit('commit\tabc123\t1700000000\tAdd page\nfile\t10\t2\tapp/produits/page.tsx\nfile\t1\t0\tREADME.md\npreview\tmock/index.html\ndirty\t M a.ts\n');
  assert.deepEqual(git.commits, [{ sha: 'abc123', time: 1700000000, subject: 'Add page' }]);
  assert.deepEqual(git.files[0], { path: 'app/produits/page.tsx', added: 10, removed: 2 });
  assert.deepEqual(pagesOf(git.files.map((file) => file.path), '/a,/b'), ['/a', '/b', '/produits']);
});

test('pageOf reads the routes of the usual frameworks', () => {
  const routes: Record<string, string | null> = {
    'app/(shop)/produits/[id]/page.tsx': '/produits/[id]', 'src/app/page.tsx': '/', 'pages/about.vue': '/about', 'src/pages/index.astro': '/',
    'pages/api/x.ts': null, 'pages/_app.tsx': null, 'src/routes/blog/+page.svelte': '/blog', 'app/routes/a.b.tsx': '/a/b', 'app/routes/_index.tsx': '/',
    'src/lib/util.ts': null,
  };
  for (const [file, page] of Object.entries(routes)) assert.equal(pageOf(file), page, file);
});

test('activityOf: no report needed, the click-run of omac decides for the same commit', async () => {
  const messages = await messagesOf('activity-tests.claude.jsonl', 5);
  const base = { messages, git: none, task: { ci: 'pass', checks: '3/3', asks: '-' }, projectTest: '' };
  const alone = activityOf({ ...base, testRun: null });
  assert.equal(alone.tests.verdict, 'passed');
  assert.equal(alone.ci.state, 'pass');
  const red = { command: 'npm test', passed: false, running: false, stale: false, seconds: 3, started: 5, output: 'boom', error: '' };
  const clicked = activityOf({ ...base, testRun: red });
  assert.equal(clicked.tests.verdict, 'failed');
  assert.equal(clicked.tests.runs[0].by, 'omac');
  assert.equal(activityOf({ ...base, testRun: { ...red, stale: true } }).tests.verdict, 'passed');
  assert.equal(activityOf({ messages: [], git: none, task: {}, testRun: null, projectTest: '' }).tests.verdict, 'none');
});
