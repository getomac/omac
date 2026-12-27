// The fast checks before delivery (tests/precheck.ts): the checks a diff selects.
import assert from 'node:assert/strict';
import test from 'node:test';
import { badSubjects, bodyComments, CLIENT_NAMES, selectChecks } from './precheck.ts';

const names = (files) => selectChecks(files).checks.map((check) => check.name);

test('the checks are those of what the diff touches, cheapest first', () => {
  assert.deepEqual(names(['packages/code/lib/proof.sh']), ['Syntax', 'Bash 3.2', 'ShellCheck', 'Conventions']);
  const shellcheck = selectChecks(['packages/code/lib/proof.sh', 'packages/base/lib/prefs.sh']).checks.find((check) => check.name === 'ShellCheck');
  assert.match(shellcheck.command.at(-1), /--severity=error -e SC1087 packages\/code\/lib\/proof\.sh packages\/base\/lib\/prefs\.sh && shellcheck -s bash packages\/base\/lib\/prefs\.sh$/);
  assert.deepEqual(names(['packages/code/core/deliver.ts']), ['Core types', 'Conventions']);
  const core = selectChecks(['packages/code/core/deliver.ts', 'packages/code/core/flows.ts', 'packages/code/core/loop.test.ts'], (file) => file === 'packages/code/core/flows.test.ts').checks;
  assert.deepEqual(core.find((check) => check.name === 'Core tests').command, ['node', '--test', 'packages/code/core/flows.test.ts', 'packages/code/core/loop.test.ts']);
  assert.deepEqual(names(['packages/code/core/deliver.test.ts', 'packages/code/package.json']), ['Core types', 'Conventions', 'Core tests']);
  assert.deepEqual(names(['web/src/main.tsx']), ['Front types']);
  assert.deepEqual(names(['packages/code/web/src/Loop.tsx']), ['Core types', 'Front types', 'Conventions']);
  assert.deepEqual(names(['packages/code/web/src/Loop.css']), ['Core types', 'Type scale', 'Front types']);
  assert.deepEqual(names(['doctor.sh']), ['Syntax', 'Bash 3.2', 'ShellCheck', 'Conventions']);
  assert.deepEqual(names(['tests/fixtures/deliver/identity.env', 'tests/scan.sh']), []);
  assert.deepEqual(selectChecks(['tests/precheck.test.mjs']).checks, [{ name: 'Node tests', command: ['node', '--test', 'tests/precheck.test.mjs'] }]);
  assert.deepEqual(names(['docs/TESTING.md', 'README.md', '.claude/settings.json']), []);
  assert.deepEqual(names(['docs/CLI.md']), ['Conventions']);
  assert.deepEqual(selectChecks(['apps/ios/www/launcher.css', 'apps/ios/ios/App/App/Info.plist']), { unknown: [], checks: [{ name: 'iOS shell', command: ['bash', '-c', 'bash -n apps/ios/scripts/testflight.sh && node --test apps/ios/tests/shell.test.mjs'] }] });
  assert.deepEqual(selectChecks(['apps/mac/Sources/OmacMac/AppDelegate.swift', 'apps/mac/Resources/installer.css']), { unknown: [], checks: [{ name: 'Mac shell', command: ['bash', '-c', 'bash -n apps/mac/Resources/first-run.sh && bash -n apps/mac/scripts/build-dmg.sh && node --test apps/mac/tests/first-run.test.mjs apps/mac/tests/installer.test.mjs'] }] });
});

test('a path the checks do not know widens them to every check, and missing tools are named', () => {
  const { checks, unknown } = selectChecks(['docs/X.md', 'keys/omac.keys']);
  assert.deepEqual(unknown, ['keys/omac.keys']);
  assert.deepEqual(checks.map((check) => check.name), ['Syntax', 'Bash 3.2', 'ShellCheck', 'Core types', 'Type scale', 'Front types', 'Conventions']);
  assert.match(checks[0].command.at(-1), /bin\/omac install\.sh packages\/\*\/lib\/\*\.sh doctor\.sh update\.sh uninstall\.sh/);
  assert.equal(checks.find((check) => check.name === 'ShellCheck').needs, 'shellcheck');
  assert.equal(checks.find((check) => check.name === 'Core types').needs, 'node_modules/.bin/tsc');
});

test('Type scale refuses a text size, a weight, a corner, a duration, a padding, a colour, an icon, a tracking or a leading off the tokens, an icon spared', async () => {
  const { spawnSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const check = selectChecks(['packages/code/web/src/Loop.css']).checks.find((one) => one.name === 'Type scale');
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'precheck-'));
  try {
    const dir = path.join(root, 'packages/code/web/src');
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(root, 'packages/cockpit/web/src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'packages/cockpit/serve/web'), { recursive: true });
    fs.writeFileSync(path.join(root, 'packages/cockpit/serve/web/app.css'), '@font-face { font-weight: 100 800; }\n');
    const passes = (css) => {
      fs.writeFileSync(path.join(dir, 'X.css'), css);
      return spawnSync(check.command[0], check.command.slice(1), { cwd: root }).status === 0;
    };
    assert.ok(passes('.a { font: 600 20px/var(--leading-title) var(--display); font-weight: 500; }\n.b .icon { font-size: 16px; }\n'));
    assert.ok(!passes('.a { font-size: 12.5px; }\n'));
    assert.ok(!passes('.a { font: 600 21px/var(--leading-title) var(--display); }\n'));
    assert.ok(!passes('.a { font-size: 17px; }\n'));
    assert.ok(!passes('.a { font-weight: 700; }\n'));
    assert.ok(!passes('.a { font: 550 13px var(--text); }\n'));
    assert.ok(passes('.a { border-radius: var(--radius); } .b { border-radius: 50%; } .c { border-radius: 0; }\n'));
    assert.ok(!passes('.a { border-radius: 8px; }\n'));
    assert.ok(!passes('.a { border-top-left-radius: 2px; }\n'));
    assert.ok(passes('.a { transition: transform var(--motion-fast) var(--ease-out), visibility 0s linear var(--motion); }\n'));
    assert.ok(!passes('.a { transition: transform .15s; }\n'));
    assert.ok(!passes('.a { transition: color 0.15s, opacity 120ms; }\n'));
    assert.ok(passes('.a { padding: var(--space-8) 34px; } .b { padding: 0 calc(var(--space-10) + 30px); } .c { padding: 1px var(--space-6); }\n'));
    assert.ok(!passes('.a { padding: 7px 10px; }\n'));
    assert.ok(!passes('.a { padding-left: 18px; }\n'));
    assert.ok(passes('/* The feed (#1540). */\n:root { --paper: #fff; }\n.a { color: var(--on-accent); box-shadow: 0 1px 2px rgba(var(--shade-rgb), .3); mask-image: linear-gradient(#000, transparent); }\n'));
    assert.ok(!passes('.a { color: #fff; }\n'));
    assert.ok(!passes('.a { box-shadow: 0 1px 2px rgba(0, 0, 0, .3); }\n'));
    assert.ok(passes('.a .icon { font-size: 18px; } .b svg.icon { font-size: 14px; }\n'));
    assert.ok(!passes('.a .icon { font-size: 17px; }\n'));
    assert.ok(passes('.a { font: 600 20px/var(--leading-title) var(--display); letter-spacing: var(--tracking-tight); line-height: 1; } .b { letter-spacing: 0; }\n'));
    assert.ok(!passes('.a { letter-spacing: -.2px; }\n'));
    assert.ok(!passes('.a { font: 13px/1.5 var(--text); }\n'));
    assert.ok(!passes('.a { line-height: 1.4; }\n'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a commit subject with a conventional prefix or in French is refused, an English sentence passes', () => {
  assert.deepEqual(badSubjects([
    'A refused message fails once with its reason',
    'feat: bound held messages',
    'fix(loop): keep the queue',
    "Borner les messages en file d'un agent ; un texte refusé échoue une fois",
    'Edit a project\'s .env files in the Projects view',
    'Show the plus button on a phone',
    'Pas de panique: the queue keeps its order',
    'La Boutique Éphémère gets its own project colour',
  ]), ['feat: bound held messages', 'fix(loop): keep the queue', "Borner les messages en file d'un agent ; un texte refusé échoue une fois"]);
});

test('a comment added inside a function body of the Core is found, not a header comment, a test, a @ts- directive, an object, a class or JSX', () => {
  const diff = [
    '+++ b/packages/agents/core/held.ts',
    '+// The quiet notices, the last ten.',
    '+export const quietSaid = () => {',
    '+  const kept = quiet.slice(-10);',
    '+    // keep the last ten',
    '+    // @ts-expect-error the row is loose',
    '+const LIMITS = {',
    '+    // the feedback job refuses past it',
    '+    text: 20000,',
    '+class Follow {',
    '+    // the source, closed on end',
    '+    <Card>',
    '+      // not a comment in JSX',
    '+++ b/packages/agents/core/held.test.ts',
    '+    // the setup',
  ].join('\n');
  assert.deepEqual(bodyComments(diff), ['packages/agents/core/held.ts: // keep the last ten']);
});

test('Client names is red on a name of .git/info/scan-names, untracked files and docs included, green without it or without the list', async () => {
  const { spawnSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'precheck-'));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const run = (command, ...args) => spawnSync(command, args, { cwd: root, env, encoding: 'utf8' });
    const check = () => run(...CLIENT_NAMES.command);
    run('git', 'init', '-q');
    fs.mkdirSync(path.join(root, 'tests'));
    fs.copyFileSync(new URL('./scan.sh', import.meta.url), path.join(root, 'tests/scan.sh'));
    fs.writeFileSync(path.join(root, 'notes.md'), 'The Zorgville shop, and xqzp.\n');
    run('git', 'add', '.');
    assert.equal(check().status, 0, 'no list: nothing checked');
    fs.mkdirSync(path.join(root, '.git/info'), { recursive: true });
    fs.writeFileSync(path.join(root, '.git/info/scan-names'), '# the clients\nzorgville\n\\bqzp\\b\n');
    const red = check();
    assert.equal(red.status, 1);
    assert.match(red.stdout, /^notes\.md:1:Zorgville$/m);
    assert.doesNotMatch(red.stdout, /qzp/, 'a short name bounded by \\b is not found inside a word');
    fs.writeFileSync(path.join(root, 'notes.md'), 'The Acme shop.\n');
    assert.equal(check().status, 0);
    fs.writeFileSync(path.join(root, 'new.md'), 'Call qzp.\n');
    assert.match(check().stdout, /^new\.md:1:qzp$/m, 'an untracked file is read too');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
