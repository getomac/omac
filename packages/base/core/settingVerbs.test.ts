import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { NEVER_RESENT, settingResend } from './settingVerbs.ts';

const source = (file: string) => fs.readFileSync(path.join(import.meta.dirname, '../..', file), 'utf8');

// Read from the sources: importing actions.ts opens the state's omac.db.
function settingVerbs(): string[] {
  const actions = source('base/core/actions.ts');
  const table = actions.slice(actions.indexOf('const SETTING_VERBS'), actions.indexOf('const SETTING_CHOICES'));
  const dispatch = actions.slice(actions.indexOf('export async function setting('), actions.indexOf('// ── Secrets'));
  return [
    ...[...table.matchAll(/^  '?([a-z-]+)'?: \[\[/gm)].map((found) => found[1]),
    ...[...dispatch.matchAll(/(?<!typeof )verb === '([a-z-]+)'/g)].map((found) => found[1]),
    ...[...source('code/core/verbs.ts').matchAll(/registerSettingVerb\(\[([^\]]+)\]/g)].flatMap((found) => [...found[1].matchAll(/'([a-z-]+)'/g)].map((name) => name[1])),
  ];
}

test('every verb of the Settings view says how it is sent again (#1990)', () => {
  const verbs = settingVerbs();
  for (const known of ['config-set', 'workspace-save', 'look']) assert.ok(verbs.includes(known), known);
  assert.deepEqual([...new Set(verbs)].filter((verb) => settingResend(verb) === 'never' && !NEVER_RESENT.has(verb)), []);
});

test('an answer with an access or a secret is never one the server keeps, and an unknown verb is not sent again', () => {
  for (const verb of ['share', 'share-new-token', 'agents-env', 'project-env-read', 'phone-on', 'phone-status', 'nope', undefined]) {
    assert.notEqual(settingResend(verb), 'keyed', String(verb));
  }
});
