// omac — what an agent did, rebuilt from the facts (#1047): its transcript (the messages core/conversation/transcript.ts
// reads), the branch's git (the lines of `omac board activity`), the task's row of tasks.tsv and the runs of the Test
// button (packages/code/core/testRuns.ts). Pure, no model, no I/O: the route of the server gathers the inputs. What counts as a test,
// a lint or an edit is defined once, in proofPatterns.json (packages/code/lib/proof.sh reads it too).

import fs from 'node:fs';
import type { Message } from './conversation/transcript.ts';

type Patterns = { tests: string; lint: string; edits: string[] };
const PATTERNS = JSON.parse(fs.readFileSync(new URL('./proofPatterns.json', import.meta.url), 'utf8')) as Patterns;
const TESTS = new RegExp(PATTERNS.tests);
const LINT = new RegExp(PATTERNS.lint);

export type Run = {
  kind: 'tests' | 'lint'; command: string; ok: boolean; stale: boolean; time: number | null; by: 'agent' | 'omac';
  output?: string; seconds?: number | null;
};
export type Commit = { sha: string; time: number; subject: string };
export type ChangedFile = { path: string; added: number; removed: number };
export type Git = { commits: Commit[]; files: ChangedFile[]; previews: string[]; dirty: string[] };
export type TestRunRow = {
  command: string; passed: boolean; running: boolean; stale: boolean; seconds: number | null; started: number; output: string; error: string;
} | null;
export type Question = { text: string; options: string[]; source: 'transcript' | 'report' };
export type Activity = {
  tests: { verdict: 'passed' | 'failed' | 'stale' | 'none'; runs: Run[] };
  lint: { runs: Run[] };
  files: ChangedFile[]; commits: Commit[]; dirty: string[];
  pages: string[]; previews: string[];
  ci: { state: 'pass' | 'fail' | 'pending' | 'none'; checks: string };
  question: Question | null;
};

const RUN_LIMIT = 20;
const known = (value: unknown): string => (typeof value === 'string' && value !== '-' ? value : '');

/** What `omac board activity PATH` prints: commit, file, preview and dirty lines, tab separated. */
export function parseGit(output: string): Git {
  const git: Git = { commits: [], files: [], previews: [], dirty: [] };
  for (const line of output.split('\n')) {
    const [kind, ...rest] = line.split('\t');
    if (kind === 'commit' && rest.length >= 3) git.commits.push({ sha: rest[0], time: Number(rest[1]) || 0, subject: rest.slice(2).join('\t') });
    else if (kind === 'file' && rest.length >= 3) git.files.push({ added: Number(rest[0]) || 0, removed: Number(rest[1]) || 0, path: rest.slice(2).join('\t') });
    else if (kind === 'preview' && rest[0]) git.previews.push(rest[0]);
    else if (kind === 'dirty' && rest[0]) git.dirty.push(rest.join('\t'));
  }
  return git;
}

export const isEdit = (message: Message): boolean =>
  message.role === 'tool' && PATTERNS.edits.includes(String(message.text).toLowerCase());

export const matches = (kind: Run['kind'], command: string, projectTest: string): boolean =>
  (kind === 'tests' ? (projectTest !== '' && command.includes(projectTest)) || TESTS.test(command) : LINT.test(command));

/** Every test and lint run of the transcript, the latest first, each stale when an edit follows it. */
export function transcriptRuns(messages: Message[], projectTest = ''): Run[] {
  const runs: Run[] = [];
  let edited = false;
  for (let at = messages.length - 1; at >= 0 && runs.length < RUN_LIMIT; at -= 1) {
    const message = messages[at];
    if (message.role !== 'tool') continue;
    if (isEdit(message)) {
      edited = true;
      continue;
    }
    const detail = String(message.detail ?? '');
    if (!detail) continue;
    for (const kind of ['tests', 'lint'] as const) {
      if (matches(kind, detail, projectTest)) runs.push({ kind, command: detail, ok: message.failed !== true, stale: edited, time: message.time ?? null, by: 'agent', ...(message.output ? { output: message.output } : {}) });
    }
  }
  return runs.slice(0, RUN_LIMIT);
}

/** The question the agent waits on: its last AskUserQuestion without an answer (Claude), else the one of its report. */
export function pendingQuestion(messages: Message[], asks: string): Question | null {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message.role !== 'tool' || typeof message.question !== 'string') continue;
    if (message.answered !== true && message.failed !== true) return { text: message.question, options: Array.isArray(message.options) ? message.options : [], source: 'transcript' };
    break;
  }
  const reported = known(asks);
  return reported ? { text: reported, options: [], source: 'report' } : null;
}

const PAGE_FILE = /\.(tsx|jsx|ts|js|vue|svelte|astro|md|mdx|php|html?)$/;

/** The front page a changed file is, when the framework's routes read from its path (Next, Nuxt, Astro, SvelteKit, Remix). */
export function pageOf(file: string): string | null {
  const strip = (route: string) => {
    const clean = route.split('/').filter((part) => part !== '' && part !== 'index' && part !== '_index' && !/^\(.*\)$/.test(part) && !part.startsWith('@'));
    return '/' + clean.join('/');
  };
  let match = /(?:^|\/)src\/routes\/(.*)\/?\+page\.svelte$/.exec(file);
  if (match) return strip(match[1]);
  match = /(?:^|\/)(?:src\/)?app\/(.*?)\/?page\.(?:tsx|jsx|ts|js|mdx)$/.exec(file);
  if (match) return strip(match[1]);
  match = /(?:^|\/)app\/routes\/([^/]+)\.(?:tsx|jsx|ts|js|mdx)$/.exec(file);
  if (match && !match[1].startsWith('_') ) return strip(match[1].replace(/\./g, '/').replace(/\$/g, ':'));
  if (match && match[1] === '_index') return '/';
  match = /(?:^|\/)(?:src\/)?pages\/(.+)$/.exec(file);
  if (match && PAGE_FILE.test(match[1]) && !match[1].startsWith('api/') && !/(^|\/)_/.test(match[1]) && !/\.(test|spec)\./.test(match[1])) {
    return strip(match[1].replace(PAGE_FILE, ''));
  }
  return null;
}

export function pagesOf(files: string[], reported: string): string[] {
  const pages = new Set<string>();
  for (const file of files) {
    const page = pageOf(file);
    if (page) pages.add(page);
  }
  for (const page of reported.split(',')) {
    if (page.trim() && page.trim() !== '-') pages.add(page.trim());
  }
  return [...pages].sort();
}

const fromTestRun = (run: NonNullable<TestRunRow>): Run => ({
  kind: 'tests', command: run.command, ok: run.passed, stale: run.stale, time: run.started, by: 'omac', seconds: run.seconds,
  ...(!run.passed && (run.output || run.error) ? { output: run.error || run.output.slice(-1200) } : {}),
});

export type Inputs = { messages: Message[]; git: Git; task: Record<string, string | undefined>; testRun: TestRunRow; projectTest: string };

export function activityOf({ messages, git, task, testRun, projectTest }: Inputs): Activity {
  const agent = transcriptRuns(messages, projectTest);
  const own = testRun && !testRun.running ? fromTestRun(testRun) : null;
  const runs = own ? [own, ...agent] : agent;
  const tests = runs.filter((run) => run.kind === 'tests');
  const decisive = own && !own.stale ? own : tests.find((run) => run.by === 'agent') ?? own ?? null;
  const verdict = !decisive ? 'none' : !decisive.ok ? 'failed' : decisive.stale ? 'stale' : 'passed';
  const ci = known(task.ci);
  return {
    tests: { verdict, runs: tests },
    lint: { runs: runs.filter((run) => run.kind === 'lint') },
    files: git.files, commits: git.commits, dirty: git.dirty,
    pages: pagesOf(git.files.map((file) => file.path), known(task.pages)),
    previews: git.previews,
    ci: { state: ci === 'pass' || ci === 'fail' || ci === 'pending' ? ci : 'none', checks: known(task.checks) },
    question: pendingQuestion(messages, known(task.asks)),
  };
}
