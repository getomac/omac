import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { NOT_IN_SETTINGS, SETTING_VALUES, settingDefault, settingKeys, settingKinds } from './settings.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
const documented = () => [...new Set(fs.readFileSync(path.join(REPO, 'config.sh.example'), 'utf-8').match(/^# ?OMAC_[A-Z0-9_]+(?==)/gm)?.map((line) => line.replace(/^# ?/, '')) ?? [])];

test('every setting config.sh.example documents is in the registry or says why it is not', () => {
  const missing = documented().filter((key) => !settingKeys().includes(key) && !Object.hasOwn(NOT_IN_SETTINGS, key));
  assert.deepEqual(missing, []);
});

test('a key is never both in the registry and left out of it', () => {
  assert.deepEqual(settingKeys().filter((key) => Object.hasOwn(NOT_IN_SETTINGS, key)), []);
});

test('every key of the registry has its row in the cockpit', () => {
  const folder = path.join(REPO, 'packages', 'cockpit', 'web', 'src');
  const views = fs.readdirSync(folder).filter((name) => /^Settings.*\.tsx$|^settingsCatalog\.ts$/.test(name)).map((name) => fs.readFileSync(path.join(folder, name), 'utf-8')).join('\n');
  assert.deepEqual(settingKeys().filter((key) => !views.includes(`'${key}'`) && !views.includes(`"${key}"`)), []);
});

test('every kind of value has its shape, and every default fits its kind', () => {
  for (const [key, kind] of Object.entries(settingKinds(['en', 'fr']))) {
    const fallback = settingDefault(key);
    if (Array.isArray(kind)) {
      if (fallback) assert.ok(kind.includes(fallback), `${key}: ${fallback} is not one of its choices`);
      continue;
    }
    assert.ok(Object.hasOwn(SETTING_VALUES, kind), `${key}: no shape for ${kind}`);
    if (fallback && kind !== 'folder') assert.match(fallback, SETTING_VALUES[kind][0], `${key}: its default ${fallback}`);
  }
});

test("the companion's default model is the Opus the shell starts it on", () => {
  const shell = execFileSync('bash', ['-c', '. "$1"; modes_claude_default opus', 'bash', path.join(REPO, 'packages', 'agents', 'lib', 'modes.sh')], { encoding: 'utf-8', env: { PATH: process.env.PATH } });
  assert.equal(shell, 'claude-opus-5-6');
  assert.equal(settingDefault('OMAC_ORCHESTRATOR_MODEL'), shell);
});

test('the language takes the catalogs there are, and auto', () => {
  assert.deepEqual(settingKinds(['en', 'fr']).OMAC_LANG, ['auto', 'en', 'fr']);
});

test('the new shapes take what omac reads and refuse a shell word', () => {
  const fits = (kind: string, value: string) => SETTING_VALUES[kind][0].test(value);
  assert.ok(fits('ratio', '0.7') && fits('ratio', '1') && !fits('ratio', '1.5'));
  assert.ok(fits('size', '768m') && fits('size', '2g') && !fits('size', '768 m'));
  assert.ok(fits('ports', '18000-18999') && !fits('ports', '18000'));
  assert.ok(fits('name', 'main') && !fits('name', 'a;b'));
});
