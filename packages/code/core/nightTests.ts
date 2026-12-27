// omac — the night's test suite (#1496): no CI and no suite during a task; omac's whole suite runs once a night, at
// OMAC_NIGHT_TESTS (HH:MM, the machine's time; empty: never), on origin's main in a copy of its own. A red night opens the
// task that repairs it: an issue (rewritten, not doubled, while the last one is open) at the head of the project's loop.
// The scheduler's `night` pass decides here (decideNight, pure); the bash runs it (primitive night-tests,
// packages/code/lib/nighttests.sh), its output in night-tests/NIGHT.log of the state and its exit code in NIGHT.code.
// The only writer of night_tests.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { PrimAnswer } from '@omac/base/prim.ts';

export type NightRow = {
  night: string; root: string; started: number; ended: number | null; code: number | null;
  failed: number; issue: number | null; tries: number; error: string;
};
export type NightStep =
  | { op: 'start'; night: string }
  | { op: 'end'; night: string; code: number | null }
  | { op: 'report'; night: string; update: number | null };
export type Failure = { name: string; output: string };
export type NightTexts = { title: (date: string) => string; intro: (night: string, failed: number) => string };
type Run = (args: string[]) => Promise<PrimAnswer>;

// The suite runs from its hour for WINDOW_HOURS at most: a server down at that hour does not start it in the day.
const WINDOW_HOURS = 3;
// A run with no exit code that long after it started is lost (the machine restarted under it).
const LOST_HOURS = 8;
const REPORT_TRIES = 3;
export const COPY_FAILED = 125;
const OUTPUT_LINES = 80;
const BODY_CHARS = 60_000;

/** OMAC_NIGHT_TESTS as config.sh sets it last (a comment is not a setting): HH:MM, else '' (off). */
export function nightSetting(config: string): string {
  let value = '';
  for (const line of config.split('\n')) {
    const match = /^\s*(?:export\s+)?OMAC_NIGHT_TESTS=["']?([^"'#\s]*)["']?\s*(?:#.*)?$/.exec(line);
    if (match) value = match[1];
  }
  const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);
  return time ? `${time[1].padStart(2, '0')}:${time[2]}` : '';
}

const day = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The night NOW belongs to (its local date) when NOW is within the window that opens at AT, else null. */
export function nightOf(now: Date, at: string): string | null {
  if (!at) return null;
  const [hours, minutes] = at.split(':').map(Number);
  for (const back of [0, 1]) {
    const opens = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, hours, minutes);
    const since = now.getTime() - opens.getTime();
    if (since >= 0 && since < WINDOW_HOURS * 3_600_000) return day(opens);
  }
  return null;
}

/** What the night pass does now, one step: end the run that has its code (or is lost), report a red night once its issue
 * is not written, start tonight's run once. CODE: the exit code of LAST's run when it ended (undefined: still running). */
export function decideNight(input: { at: string; now: Date; last: NightRow | null; code: number | undefined; previousIssue: number | null }): NightStep | null {
  const { last } = input;
  if (last && last.ended === null) {
    if (input.code !== undefined) return { op: 'end', night: last.night, code: input.code };
    if (input.now.getTime() / 1000 - last.started > LOST_HOURS * 3600) return { op: 'end', night: last.night, code: null };
    return null;
  }
  if (last && red(last) && last.issue === null && last.tries < REPORT_TRIES) return { op: 'report', night: last.night, update: input.previousIssue };
  const tonight = nightOf(input.now, input.at);
  if (tonight && (!last || last.night < tonight)) return { op: 'start', night: tonight };
  return null;
}

/** A night whose tests failed: neither green, nor lost, nor without a copy of main to test. */
export const red = (row: Pick<NightRow, 'ended' | 'code'>) => row.ended !== null && row.code !== null && row.code !== 0 && row.code !== COPY_FAILED;

/** The tests the night's suites say failed, each with its output: tests/run.sh's "FAIL NAME[: why]" with what it printed
 * before (its diff), since the line of the result before it; node --test's failing tests (its "✖ failing tests:" list,
 * a "test at FILE:LINE:COL" block each); tests/serve_test.py's unittest blocks ("FAIL: test (__main__.Class.test)"). */
export function parseFailures(log: string): Failure[] {
  const failures: Failure[] = [];
  let since: string[] = [];
  let block: Failure & { lines: string[] } | null = null;
  let nodeList = false;
  const close = () => {
    if (!block) return;
    const lines = [...block.lines];
    while (lines.length && (!lines.at(-1)!.trim() || /^-{20,}$/.test(lines.at(-1)!))) lines.pop();
    failures.push({ name: block.name, output: lines.slice(0, OUTPUT_LINES).join('\n').trim() });
    block = null;
    since = [];
  };
  for (const line of log.split('\n')) {
    const nodeTest = nodeList ? /^test at (\S+?):(\d+):\d+$/.exec(line) : null;
    const unitTest = /^(?:FAIL|ERROR): \S+ \((?:__main__\.)?([^)]+)\)/.exec(line);
    if (nodeTest || unitTest) {
      close();
      const name = nodeTest ? `${nodeTest[1].replace(/^.*?\/(?=(?:packages|tests|web)\/)/, '')}:${nodeTest[2]}` : `serve_test.py:${unitTest![1]}`;
      block = { name, output: '', lines: [line] };
      continue;
    }
    if (block) {
      const ends = nodeList ? !!line.trim() && !/^(\s|✖)/.test(line) : /^={20,}$/.test(line) || /^Ran \d+ tests? in /.test(line);
      if (!ends) {
        block.lines.push(line);
        continue;
      }
      close();
      nodeList = false;
    }
    if (line === '✖ failing tests:') {
      nodeList = true;
      continue;
    }
    const fail = /^FAIL (\S+?)(?::\s.*)?$/.exec(line);
    if (fail) {
      const output = [...since, line].slice(-OUTPUT_LINES).join('\n').trim();
      failures.push({ name: fail[1], output });
      since = [];
    } else if (/^(ok|\?) {2,}/.test(line) || /^\d+ passed, \d+ failed$/.test(line)) {
      since = [];
    } else {
      since.push(line);
    }
  }
  close();
  return failures;
}

/** The repair issue's body: why, then each failure and its output; the end of the log when no test named itself. */
export function issueBody(intro: string, failures: Failure[], log: string): string {
  const fence = (text: string) => '```text\n' + text.replaceAll('```', "'''") + '\n```';
  const parts = [intro];
  if (failures.length) for (const failure of failures) parts.push(`### ${failure.name}\n\n${fence(failure.output)}`);
  else parts.push(fence(log.trimEnd().split('\n').slice(-OUTPUT_LINES).join('\n')));
  let body = parts.join('\n\n');
  if (body.length > BODY_CHARS) body = `${body.slice(0, BODY_CHARS)}\n\n…`;
  return body;
}

const ROW = 'SELECT night, root, started, ended, code, failed, issue, tries, error FROM night_tests';

export function lastNight(db: DatabaseSync, root: string): NightRow | null {
  return (db.prepare(`${ROW} WHERE root = ? ORDER BY night DESC LIMIT 1`).get(root) as NightRow | undefined) ?? null;
}

function previousIssue(db: DatabaseSync, root: string, night: string): number | null {
  const row = db.prepare('SELECT issue FROM night_tests WHERE root = ? AND night < ? AND issue IS NOT NULL ORDER BY night DESC LIMIT 1').get(root, night) as { issue: number } | undefined;
  return row?.issue ?? null;
}

const readText = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
};

/** The scheduler's night pass for ROOT (omac's checkout): at most a step of each kind, the state in night_tests. */
export async function nightPass(options: { db: DatabaseSync; state: string; root: string; config: string; now: Date; run: Run; texts: NightTexts }): Promise<number> {
  const { db, state, root, now, run, texts } = options;
  const folder = path.join(state, 'night-tests');
  const at = nightSetting(options.config);
  const seconds = now.getTime() / 1000;
  for (let steps = 0; steps < 3; steps++) {
    const last = lastNight(db, root);
    const codeText = last && last.ended === null ? readText(path.join(folder, `${last.night}.code`)) : null;
    const code = codeText === null || !/^\d+\s*$/.test(codeText) ? undefined : Number(codeText);
    const step = decideNight({ at, now, last, code, previousIssue: last ? previousIssue(db, root, last.night) : null });
    if (!step) return 0;
    if (step.op === 'start') {
      const answer = await run(['start', root, step.night]);
      const started = answer.outcome === 'done' || answer.outcome === 'refused';
      db.prepare('INSERT INTO night_tests (night, root, started, ended, code, error) VALUES (?, ?, ?, ?, ?, ?)')
        .run(step.night, root, seconds, started ? null : seconds, started ? null : COPY_FAILED, started ? '' : answer.error);
      return 0;
    }
    if (step.op === 'end') {
      const failed = step.code ? parseFailures(readText(path.join(folder, `${step.night}.log`)) ?? '').length : 0;
      db.prepare('UPDATE night_tests SET ended = ?, code = ?, failed = ? WHERE root = ? AND night = ?').run(seconds, step.code, failed, root, step.night);
      continue;
    }
    const log = readText(path.join(folder, `${step.night}.log`)) ?? '';
    const failures = parseFailures(log);
    const file = path.join(folder, `${step.night}.issue.md`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(file, issueBody(texts.intro(step.night, failures.length), failures, log));
    const [, month, date] = step.night.split('-');
    const answer = await run(['report', root, texts.title(`${date}/${month}`), file, step.update === null ? '' : String(step.update)]);
    const number = Number(answer.result.number);
    if (answer.outcome === 'done' && Number.isInteger(number) && number > 0) {
      db.prepare('UPDATE night_tests SET issue = ?, tries = tries + 1, error = \'\' WHERE root = ? AND night = ?').run(number, root, step.night);
    } else {
      db.prepare('UPDATE night_tests SET tries = tries + 1, error = ? WHERE root = ? AND night = ?').run(answer.error || answer.outcome, root, step.night);
    }
    return 0;
  }
  return 0;
}

export type NightView = { night: string; running: boolean; green: boolean; code: number | null; failed: number; issue: number | null; url: string; error: string } | null;

/** The last night as the cockpit shows it (the Machines view): running, green, or red with its repair issue's link. */
export function nightView(db: DatabaseSync, root: string): NightView {
  const last = lastNight(db, root);
  if (!last) return null;
  const repo = (db.prepare('SELECT repo FROM repos WHERE root = ?').get(root) as { repo: string } | undefined)?.repo ?? '';
  const url = last.issue && /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}/issues/${last.issue}` : '';
  return { night: last.night, running: last.ended === null, green: last.ended !== null && last.code === 0, code: last.code, failed: last.failed, issue: last.issue, url, error: last.error };
}

export const nightStamp = (db: DatabaseSync, root: string) => JSON.stringify(lastNight(db, root));
