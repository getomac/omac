import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

// Every action of the Projects and Project pages says where it was asked what it did (#1663): a write goes through
// useSaving (its failure given to `quiet`, its success marked) or runs as a job (settingJob). A read needs neither.
const PAGES = ['Projects.tsx', 'ProjectSettings.tsx', 'ProjectsSettings.tsx', 'ProjectConnectors.tsx'];
const READS = new Set(['projects', 'project-env', 'project-env-read', 'project-test-account', 'project-docs', 'project-doc-read', 'project-owners', 'project-repos', 'project-branches', 'prompts', 'share-devices', 'project-export']);
const READ_ROUTES = new Set(['/api/settings', '/api/routines']);

// The text of the call opened at AT (its parenthesis), to the one that closes it.
function callAt(source: string, at: number) {
  let depth = 0;
  for (let i = at; i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')' && --depth === 0) return source.slice(at, i + 1);
  }
  return source.slice(at);
}

export function silentActions(file: string, source: string): string[] {
  const silent: string[] = [];
  const line = (at: number) => source.slice(0, at).split('\n').length;
  for (const found of source.matchAll(/\bsettingCall\('([a-z-]+)'/g)) {
    const call = callAt(source, found.index + 'settingCall'.length);
    if (!READS.has(found[1]) && !/\bquiet\s*\)$/.test(call)) silent.push(`${file}:${line(found.index)} settingCall('${found[1]}')`);
  }
  for (const found of source.matchAll(/\bapi(?:<[^>]*>)?\('([^']+)'/g)) {
    if (READ_ROUTES.has(found[1])) continue;
    if (!source.slice(found.index, found.index + 700).includes('quiet.failed(')) silent.push(`${file}:${line(found.index)} api('${found[1]}')`);
  }
  return silent;
}

test('no action of the Projects and Project pages is silent: each says in place what it did, or runs as a job (#1663)', () => {
  const silent = PAGES.flatMap((name) => silentActions(name, fs.readFileSync(path.join(import.meta.dirname, name), 'utf8')));
  assert.deepEqual(silent, [], `silent on success or failure:\n${silent.join('\n')}`);
});

test('the audit sees a write without its mark, and lets a read or a marked write go', () => {
  const source = [
    "await settingCall('project-setting', [root, key, value]);",
    "await settingCall('project-env', [root]);",
    "await saving(key, (quiet) => settingCall('project-save', args, undefined, quiet));",
    "await api('/api/project/metier-connectors', { root });",
  ].join('\n');
  assert.deepEqual(silentActions('X.tsx', source), ["X.tsx:1 settingCall('project-setting')", "X.tsx:4 api('/api/project/metier-connectors')"]);
});

test('every project offers its GitHub account, a folder of repos too: its repos take it (hotfix 2026-12-09)', () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, 'Projects.tsx'), 'utf8');
  const field = source.indexOf("mark={markOf('ghUser')}");
  assert.ok(field > 0, 'the GitHub account field of the project page');
  assert.doesNotMatch(source.slice(source.lastIndexOf('\n', source.lastIndexOf('<Field', field)) - 80, field), /project\.repo \?/);
});
