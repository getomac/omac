// The repo's conventions as checks rather than prose in AGENTS.md: a rule a script can see is tested here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const list = (dir, pattern) => fs.readdirSync(path.join(root, dir)).filter((name) => pattern.test(name)).map((name) => `${dir}/${name}`);
const BRICKS = ['base', 'agents', 'conversation', 'workers', 'cockpit', 'code'];
const shellFiles = () => [...BRICKS.flatMap((brick) => list(`packages/${brick}/lib`, /\.sh$/)), 'doctor.sh', 'update.sh', 'uninstall.sh'];

function sources(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.parentPath.includes('node_modules'))
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)));
}

test('every sourced shell file starts with the shellcheck directive and an omac header', () => {
  const wrong = shellFiles().filter((file) => !/^# shellcheck shell=bash\n# omac\b/.test(read(file)));
  assert.deepEqual(wrong, []);
});

test('a brick imports only the bricks before it, and declares them in its package.json', () => {
  const wrong = [];
  for (const brick of BRICKS) {
    const declared = Object.keys(JSON.parse(read(`packages/${brick}/package.json`)).dependencies ?? {})
      .filter((name) => name.startsWith('@omac/')).map((name) => name.slice('@omac/'.length));
    for (const dep of declared) if (BRICKS.indexOf(dep) >= BRICKS.indexOf(brick)) wrong.push(`${brick}/package.json → ${dep}`);
    for (const file of sources(`packages/${brick}`)) {
      for (const [, dep] of read(file).matchAll(/['"]@omac\/([a-z]+)\//g)) {
        if (dep !== brick && !declared.includes(dep)) wrong.push(`${file} → @omac/${dep}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('every command bin/omac routes calls a defined cmd_ function and has its entry in docs/CLI.md', () => {
  const routes = read('bin/omac').match(/^case "\$\{1:-help\}" in\n([\s\S]*?)^esac/m)[1];
  const defined = new Set(['bin/omac', ...shellFiles()].flatMap((file) => [...read(file).matchAll(/^(cmd_[a-z_]+)\(\)/gm)].map((found) => found[1])));
  const cli = read('docs/CLI.md');
  const wrong = [];
  for (const [, name] of routes.matchAll(/^ {2}([a-z][a-z-]*)[|)]/gm)) if (!new RegExp(`omac ${name}\\b`).test(cli)) wrong.push(`${name}: no entry in docs/CLI.md`);
  for (const [fn] of routes.matchAll(/cmd_[a-z_]+/g)) if (!defined.has(fn)) wrong.push(`${fn}: not defined`);
  assert.deepEqual(wrong, []);
});

test('the machine config and secrets are never committed', () => {
  const ignored = read('.gitignore').split('\n');
  for (const entry of ['config.sh', 'projects/', '/agents.env', '.env']) assert.ok(ignored.includes(entry), entry);
});

test('the i18n check tells a key nothing reads without failing; a missing key, a key twice or other placeholders fail it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-i18n-'));
  const check = (en, fr) => {
    for (const [name, lines] of Object.entries({ en, fr })) fs.writeFileSync(path.join(home, 'i18n', `${name}.tsv`), `${lines.join('\n')}\n`);
    const done = spawnSync('bash', ['-c', `. "${root}/tests/run/i18n.sh"; i18n_check 2>/dev/null`], { encoding: 'utf8', env: { PATH: process.env.PATH, OMAC_HOME: home } });
    return [done.status, done.stdout.trim()];
  };
  try {
    for (const dir of ['i18n', 'web/src']) fs.mkdirSync(path.join(home, dir), { recursive: true });
    fs.writeFileSync(path.join(home, 'web/src/page.ts'), "t('page.title');\n");
    const title = 'page.title\tHello {name}';
    assert.deepEqual(check([title], [title]), [0, '']);
    assert.deepEqual(check([title, 'page.old\tOld'], [title, 'page.old\tVieux']), [0, 'warn i18n: en.tsv: never read: page.old']);
    assert.deepEqual(check([title], ['page.other\tAutre']), [1, 'fr.tsv: missing: page.title\nfr.tsv: not in en.tsv: page.other']);
    assert.deepEqual(check([title], [title, title]), [1, 'fr.tsv: twice: page.title']);
    assert.deepEqual(check([title], ['page.title\tBonjour {nom}']), [1, 'fr.tsv: placeholders of page.title: {nom} instead of {name}']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('docs/KEYBINDINGS.md is what omac keys --md prints', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-keys-'));
  try {
    const printed = execFileSync('bash', ['-c', 'source packages/base/lib/keys.sh && keys_md'], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, OMAC_HOME: root } });
    assert.equal(printed, read('docs/KEYBINDINGS.md'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
