// omac — the fast checks of what a branch touches, run before omac delivers it (#1138): the cheap errors (syntax, ShellCheck,
// types, a broken fixture) caught in seconds here rather than by a CI run of minutes. omac's own PROJECT_PRECHECK.
//
//   node tests/precheck.ts [BASE]     (BASE: OMAC_PRECHECK_BASE, else origin/main)
//
// The checks (selectChecks): ShellCheck and bash -n on the shell files touched, the iOS shell's script and test (apps/ios), the Mac app's (apps/mac), the types of the packages or of web/ when the
// diff touches them, the node tests of the Core's files touched, the repo's conventions (tests/conventions.test.mjs), the real names of .git/info/scan-names (tests/scan.sh --names, whatever the branch touches), and, as warnings that never fail, the branch's commit subjects and the comments it adds inside a function body. No fixture: the whole suite runs at night (#1496). A path it
// does not know widens to every check. Cheapest first, within OMAC_PRECHECK_MAX_SECONDS (120): a check cut by the deadline,
// or a tool missing (ShellCheck, node_modules), is printed "not checked: …", never counted as passed nor as failed. Exit 0
// when nothing failed, 1 otherwise.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type Check = { name: string; command: string[]; needs?: string };

/** No real client, person or machine name in the tree; nothing to say where .git/info/scan-names is missing. */
export const CLIENT_NAMES: Check = { name: 'Client names', command: ['bash', 'tests/scan.sh', '--names'] };

const SHELL = /^(bin\/omac|install\.sh|doctor\.sh|update\.sh|uninstall\.sh|packages\/[^/]+\/lib\/[^/]+\.sh)$/;
const STRICT_SHELL = new Set(['packages/base/lib/prefs.sh']);
const NO_FAST_TEST = /^(tests\/run\.sh|tests\/scan\.(sh|allow)|tests\/run\/[^/]+\.sh|tests\/fixtures\/|i18n\/|prompts\/|supervise\/)/;
const NO_FAST_CHECK = /^(\.claude\/|docs\/|\.github\/ci-full\/|docker\/|Dockerfile$|compose\.yaml$|\.dockerignore$|LICENSE$|tests\/serve\/|tests\/serve_test\.py$|serve\/)|\.md$/;
// The files whose rules tests/conventions.test.mjs checks (shell headers, brick imports, CLI routes, keys, ignored config).
const CONVENTIONS = /^(bin\/omac|doctor\.sh|update\.sh|uninstall\.sh|packages\/[^/]+\/(lib\/[^/]+\.sh|package\.json|.+\.tsx?)|docs\/(CLI|KEYBINDINGS)\.md|keys\/.+|\.gitignore)$/;
// The Mac app (apps/mac): its scripts' syntax, then its tests (the install driver and the installation window).
const MAC_SHELL_CHECK = 'bash -n apps/mac/Resources/first-run.sh && bash -n apps/mac/scripts/build-dmg.sh && node --test apps/mac/tests/first-run.test.mjs apps/mac/tests/installer.test.mjs';
const ALL_SHELL = ['bin/omac', 'install.sh', 'packages/*/lib/*.sh', 'doctor.sh', 'update.sh', 'uninstall.sh'];
// A font size off the type scale of docs/DESIGN.md: whole pixels only (11, 12, 13, 14…), never 12.5px.
export const HALF_PIXEL_TYPE = String.raw`(font-size: *|font: [^;{}]*[ /])[0-9]*\.[0-9]+px`;
// A text size off that scale (9, 17, 19, 21, 23, 25-27, 29-99 px; an icon's line is spared) or a weight other than 400, 500, 600.
export const OFF_SCALE_TYPE = String.raw`(font-size: *|font: [^;{}]*[ /])(9|17|19|2[135-79]|[3-9][0-9])px`;
export const OFF_SCALE_WEIGHT = String.raw`font-weight: *([1-3]00|[5-9]50|[7-9]00|bold|bolder|lighter) *[;}]|font: *([1-3]00|[5-9]50|[7-9]00|bold) [0-9]`;
// A corner written in pixels rather than a --radius-* of :root (0, 50% and inherit stay).
export const RAW_RADIUS = String.raw`border(-(top|bottom)-(left|right))?-radius: *[^;}]*[0-9]px`;
// A transition timed in seconds rather than by --motion-fast, --motion or --motion-slow (a 0s delay stays).
export const RAW_DURATION = String.raw`transition(-duration|-delay)?: *([^;}]*[ ,])?(0?\.[0-9]+|[0-9]*[1-9][0-9]*(\.[0-9]+)?)m?s`;
// A padding off the --space-* grid (3, 5, 7, 9, 11, 13, 15, 17, 18, 19, 21, 25 px); a calc() offset is spared.
export const OFF_GRID_PADDING = String.raw`padding(-[a-z]+)?: *([^;}]* )?(3|5|7|9|1[135789]|21|25)px`;
// A colour written in a rule rather than taken from the theme (:root and its themes, a mask's stops and comments spared).
export const RAW_COLOR = String.raw`([:,] *#[0-9a-fA-F]{3,8}\b|rgba?\( *[0-9])`;
const RAW_COLOR_SPARED = String.raw`^[^:]+:[0-9]+:(\s*--|:root)|mask-image|/\*`;
// An icon off its three sizes (14, 16, 18 px).
export const OFF_SCALE_ICON = String.raw`\.icon[^{]*\{[^}]*font-size: *([0-9]|1[0-3579]|[2-9][0-9])px`;
// A letter-spacing or a unitless line-height written as a number rather than --label-tracking, --tracking-tight or a
// --leading-* (0, normal and a line-height of 1 stay).
export const RAW_TRACKING = String.raw`letter-spacing: *-?[0-9]*\.?[0-9]*[1-9]`;
export const RAW_LEADING = String.raw`(line-height: *|font: [^;{}]*[0-9]px/)([0-9]*\.[0-9]+|[2-9])( |;|\})`;
const STYLESHEETS = `packages/cockpit/serve/web/app.css packages/cockpit/web/src packages/code/web/src --include='*.css'`;
const BASH4 = String.raw`\$\{[A-Za-z_][A-Za-z0-9_]*(\[[^]]*\])?(,,?|\^\^?)\}|\$\{[A-Za-z_][A-Za-z0-9_]*\[-[0-9]+\]\}|\b(mapfile|readarray|coproc)\b|\b(declare|local|typeset) -[a-zA-Z]*[Agn]|\$\{?(BASHPID|EPOCHSECONDS|EPOCHREALTIME)\b|\|&|&>>|;;&|\bwait -n\b|%\([^)]*\)T`;

/** Whether a path is one the checks know: one they cover, or one that has no fast check (docs, the app, Docker, the server's). */
const known = (file: string) => SHELL.test(file) || file.startsWith('core/') || file.startsWith('packages/') || file.startsWith('web/') || NO_FAST_TEST.test(file)
  || NO_FAST_CHECK.test(file) || /^tests\/[^/]+\.(mjs|ts)$/.test(file) || file.startsWith('apps/ios/') || file.startsWith('apps/mac/');

/** The checks for the files a branch changed, cheapest first, and the paths that widened them to every check. */
export function selectChecks(files: string[], exists: (file: string) => boolean = () => false): { checks: Check[]; unknown: string[] } {
  const unknown = files.filter((file) => !known(file));
  const wide = unknown.length > 0;
  const shell = wide ? ALL_SHELL : files.filter((file) => SHELL.test(file));
  const strict = wide ? [...STRICT_SHELL] : shell.filter((file) => STRICT_SHELL.has(file));
  const checks: Check[] = [];
  if (shell.length) {
    const list = shell.map((file) => JSON.stringify(file).slice(1, -1)).join(' ');
    checks.push({ name: 'Syntax', command: ['bash', '-c', `for f in ${list}; do bash -n "$f" || exit 1; done`] });
    checks.push({ name: 'Bash 3.2', command: ['bash', '-c', `! grep -nHE '${BASH4}' ${list} | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#'`] });
    checks.push({ name: 'ShellCheck', needs: 'shellcheck', command: ['bash', '-c', [
      `shellcheck -s bash --severity=error -e SC1087 ${list}`,
      ...(strict.length ? [`shellcheck -s bash ${strict.join(' ')}`] : []),
    ].join(' && ')] });
  }
  if (wide || files.some((file) => file.startsWith('core/') || /^packages\/[^/]+\/(?!lib\/[^/]+\.sh$)/.test(file))) checks.push({ name: 'Core types', needs: 'node_modules/.bin/tsc', command: ['npm', 'run', '--silent', 'check', '--prefix', 'packages/code'] });
  if (wide || files.some((file) => file.endsWith('.css') && !file.startsWith('apps/'))) checks.push({ name: 'Type scale', command: ['bash', '-c', [
    `! grep -rnHE '${HALF_PIXEL_TYPE}' ${STYLESHEETS}`,
    `! grep -rnHE '${OFF_SCALE_TYPE}' ${STYLESHEETS} | grep -vE 'icon|\\.back '`,
    `! grep -rnHE '${OFF_SCALE_WEIGHT}' ${STYLESHEETS}`,
    `! grep -rnHE '${RAW_RADIUS}' ${STYLESHEETS}`,
    `! grep -rnHE '${RAW_DURATION}' ${STYLESHEETS}`,
    `! grep -rnHE '${OFF_GRID_PADDING}' ${STYLESHEETS} | grep -v 'calc('`,
    `! grep -rnHE '${RAW_COLOR}' ${STYLESHEETS} | grep -vE '${RAW_COLOR_SPARED}'`,
    `! grep -rnHE '${OFF_SCALE_ICON}' ${STYLESHEETS}`,
    `! grep -rnHE '${RAW_TRACKING}' ${STYLESHEETS}`,
    `! grep -rnHE '${RAW_LEADING}' ${STYLESHEETS}`,
  ].join(' && ')] });
  if (wide || files.some((file) => /^(packages\/[^/]+\/)?web\//.test(file))) checks.push({ name: 'Front types', needs: 'node_modules/.bin/tsc', command: ['npm', 'run', '--silent', 'check', '--prefix', 'web'] });
  if (wide || files.some((file) => CONVENTIONS.test(file))) checks.push({ name: 'Conventions', command: ['node', '--test', 'tests/conventions.test.mjs'] });
  const coreTests = [...new Set(files.filter((file) => /^packages\/[^/]+\/core\/[^/]+\.ts$/.test(file))
    .map((file) => file.replace(/(\.test)?\.ts$/, '.test.ts')).filter((file) => files.includes(file) || exists(file)))];
  if (coreTests.length) checks.push({ name: 'Core tests', command: ['node', '--test', ...coreTests] });
  const tests = files.filter((file) => /^tests\/[^/]+\.test\.(mjs|ts)$/.test(file));
  if (tests.length) checks.push({ name: 'Node tests', command: ['node', '--test', ...tests] });
  if (files.some((file) => file.startsWith('apps/ios/'))) checks.push({ name: 'iOS shell', command: ['bash', '-c', 'bash -n apps/ios/scripts/testflight.sh && node --test apps/ios/tests/shell.test.mjs'] });
  if (files.some((file) => file.startsWith('apps/mac/'))) checks.push({ name: 'Mac shell', command: ['bash', '-c', MAC_SHELL_CHECK] });
  return { checks, unknown };
}

// A commit subject omac's history does not take: a conventional prefix (feat:, fix(x):) or French words; English, from the
// user's point of view, is the rule.
const PREFIXED = /^[a-z]+(\([^)]*\))?!?: /;
const FRENCH = /(?<=^|[\s'])(le|la|les|des|une|du|est|pas|dans|qui|avec|n'est|d'un|d'une|qu'un|où|échoue|réessayé)(?=[\s,.;:]|$)/gi;
const frenchWords = (subject: string) => new Set(subject.toLowerCase().match(FRENCH) ?? []).size;

/** The subjects among SUBJECTS that are not plain English sentences: a prefix, or two French words or more. */
export const badSubjects = (subjects: string[]): string[] => subjects.filter((subject) => PREFIXED.test(subject) || frenchWords(subject) >= 2);

// The code line before a comment that opens no function body: an object or array literal, a class, a list going on.
const NOT_A_BODY = /(,|\[|\(|[=:(] *\{|\bclass\b[^{]*\{|<[^>]*>?)\s*$/;

/** The comment lines a diff adds inside a function body of the TypeScript of packages/, tests aside: indented 4+ spaces,
 *  after a statement or a block's opening, not in an object, an array, a class or JSX. A heuristic, said as a warning. */
export function bodyComments(diff: string): string[] {
  const found: string[] = [];
  let file = '';
  let before = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) { file = line.replace(/^\+\+\+ (b\/)?/, ''); before = ''; continue; }
    if (line.startsWith('@@')) { before = ''; continue; }
    if (line.startsWith('-')) continue;
    const code = line.slice(1);
    if (/^\s*\/\//.test(code)) {
      if (line.startsWith('+') && /^packages\/.+(?<!\.test)\.tsx?$/.test(file) && /^ {4,}\/\/(?! *(@ts-|eslint))/.test(code)
        && /[;{}]\s*$/.test(before) && !NOT_A_BODY.test(before)) found.push(`${file}: ${code.trim()}`);
    } else if (code.trim()) before = code;
  }
  return found;
}

/** Whether TOOL is there: a path of the checkout, else a command on the PATH. */
function present(tool: string, root: string): boolean {
  if (tool.includes('/')) return fs.existsSync(path.join(root, tool));
  return spawnSync('bash', ['-c', `command -v ${tool}`], { stdio: 'ignore' }).status === 0;
}

/** The files this branch changed since it left BASE, uncommitted and untracked ones included. */
function changedFiles(root: string, base: string): string[] {
  const git = (...args: string[]) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const fork = git('merge-base', 'HEAD', base).stdout.trim();
  if (!fork) throw new Error(`no merge base with ${base}`);
  const out = git('diff', '--name-only', fork, '--').stdout + git('ls-files', '--others', '--exclude-standard').stdout;
  return [...new Set(out.split('\n').filter(Boolean))].sort();
}

/** CHECK run in ROOT for at most SECONDS, its whole process group stopped past them. */
function run(check: Check, root: string, seconds: number): Promise<{ code: number | null; timedOut: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(check.command[0], check.command.slice(1), { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let timedOut = false;
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid!, 'SIGTERM'); } catch {}
    }, seconds * 1000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, timedOut, output }); });
  });
}

type Outcome = { line: string; failed: boolean };

/** CHECK within the deadline: its line ("passed: …", "failed: …" and its output, "not checked: …"). */
async function outcome(check: Check, root: string, deadline: number, limit: number): Promise<Outcome> {
  const left = Math.floor((deadline - Date.now()) / 1000);
  if (left <= 0) return { line: `not checked: ${check.name} (past ${limit} s)`, failed: false };
  if (check.needs && !present(check.needs, root)) return { line: `not checked: ${check.name} (${check.needs} missing)`, failed: false };
  const result = await run(check, root, left);
  if (result.timedOut) return { line: `not checked: ${check.name} (past ${limit} s)`, failed: false };
  if (result.code === 0) return { line: `passed: ${check.name}`, failed: false };
  return { line: `failed: ${check.name}\n${result.output.trimEnd().split('\n').slice(-40).join('\n')}`, failed: true };
}

async function main(): Promise<number> {
  const root = path.resolve(import.meta.dirname, '..');
  const base = process.argv[2] || process.env.OMAC_PRECHECK_BASE || 'origin/main';
  const limit = Number(process.env.OMAC_PRECHECK_MAX_SECONDS) > 0 ? Number(process.env.OMAC_PRECHECK_MAX_SECONDS) : 120;
  const deadline = Date.now() + limit * 1000;
  const { checks, unknown } = selectChecks(changedFiles(root, base), (file) => fs.existsSync(path.join(root, file)));
  if (unknown.length) console.log(`widened to every check: ${unknown.join(' ')}`);
  const lines: Outcome[] = [];
  for (const check of [CLIENT_NAMES, ...checks]) {
    const result = await outcome(check, root, deadline, limit);
    console.log(result.line);
    lines.push(result);
  }
  const fork = spawnSync('git', ['-C', root, 'merge-base', 'HEAD', base], { encoding: 'utf8' }).stdout.trim();
  const subjects = spawnSync('git', ['-C', root, 'log', '--format=%s', `${fork}..HEAD`], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  const comments = bodyComments(spawnSync('git', ['-C', root, 'diff', fork, '--', 'packages'], { encoding: 'utf8', maxBuffer: 64 << 20 }).stdout);
  if (comments.length) console.log(`warning: comments inside a function body\n${comments.join('\n')}`);
  const bad = badSubjects(subjects);
  if (bad.length) console.log(`warning: commit subjects not in plain English (or with a prefix)\n${bad.join('\n')}`);
  const failed = lines.filter((line) => line.failed).length;
  return failed ? 1 : 0;
}

if (import.meta.main) process.exitCode = await main();
