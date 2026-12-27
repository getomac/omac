import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { detect, detectedSettings, type Probe } from './detect.ts';

// Each probe of packages/code/core/fixtures/detect/ (anonymized samples of real projects) gives the draft of its .expected.json;
// OMAC_UPDATE=1 node --test detect.test.ts writes them, to read before committing.
const SAMPLES = path.join(import.meta.dirname, 'fixtures', 'detect');

for (const file of fs.readdirSync(SAMPLES).filter((name) => name.endsWith('.probe.json')).sort()) {
  const name = file.replace(/\.probe\.json$/, '');
  test(`detect: ${name}`, () => {
    const draft = detect(JSON.parse(fs.readFileSync(path.join(SAMPLES, file), 'utf8')) as Probe);
    const expectedFile = path.join(SAMPLES, `${name}.expected.json`);
    if (process.env.OMAC_UPDATE === '1') fs.writeFileSync(expectedFile, `${JSON.stringify(draft, null, 2)}\n`);
    assert.deepEqual(draft, JSON.parse(fs.readFileSync(expectedFile, 'utf8')));
    assert.ok(draft.valid, draft.errors.join('\n'));
  });
}

const probe = (over: Partial<Probe>): Probe => ({ files: [], manifests: {}, ...over });

test('no value of a .env reaches the draft, and production files are never copied', () => {
  const draft = detect(probe({
    files: ['package.json'],
    manifests: { 'package.json': JSON.stringify({ scripts: { dev: 'node server.js' } }) },
    envFiles: ['.env', '.env.production', '.env.prod.local', 'certs/site.key'],
    envPorts: { '.env': { PORT: 4100 } },
    compose: { services: { db: { image: 'postgres:17', environment: { POSTGRES_DB: 'shop', POSTGRES_PASSWORD: 's3cret-value' } } } },
    composeSource: 'docker',
  }));
  assert.doesNotMatch(JSON.stringify(draft), /s3cret-value/);
  assert.deepEqual(draft.environment.copy, ['.env']);
  assert.deepEqual(draft.environment.processes?.web?.port, { env: 'PORT', main: 4100 });
});

test('a script that chains commands or a tool omac does not know leaves the port to the user or the AI', () => {
  const draft = detect(probe({ files: ['package.json'], manifests: { 'package.json': JSON.stringify({ scripts: { dev: 'concurrently "a" "b"' } }) } }));
  assert.equal(draft.notes['processes.web.port']?.confidence, 'unknown');
  assert.equal(draft.environment.processes?.web?.port, undefined);
});

test('a Makefile target is proposed only when nothing else starts the project', () => {
  assert.deepEqual(detect(probe({ files: ['Makefile'], manifests: { Makefile: 'dev:\n\tgo run .\n' } })).environment.processes, { dev: { command: 'make dev' } });
  const node = detect(probe({ files: ['Makefile', 'package.json'], manifests: { Makefile: 'dev:\n\tgo run .\n', 'package.json': JSON.stringify({ scripts: { dev: 'vite' } }) } }));
  assert.deepEqual(Object.keys(node.environment.processes ?? {}), ['web']);
});

test("a project's arrival fills its settings from the draft: the main process, its page, the stack and the commands", () => {
  const draft = detect(JSON.parse(fs.readFileSync(path.join(SAMPLES, 'node-api.probe.json'), 'utf8')) as Probe);
  const settings = detectedSettings(draft.environment);
  const main = Object.values(draft.environment.processes ?? {})[0];
  assert.equal(settings.PROJECT_DEV, main?.command);
  assert.equal(settings.PROJECT_DOCKER, draft.environment.compose ? '1' : undefined);
  assert.equal(settings.PROJECT_TEST, draft.environment.test);
  assert.deepEqual(detectedSettings({ version: 1, processes: { api: { command: 'go run .', cwd: 'api' } } }), {});
  assert.deepEqual(detectedSettings({ version: 1, processes: { web: { command: 'npm run dev', url_path: '/app' } }, setup: 'npm ci', precheck: 'npm run lint' }),
    { PROJECT_DEV: 'npm run dev', PROJECT_URL_PATH: '/app', PROJECT_WORKTREE_SETUP: 'npm ci', PROJECT_PRECHECK: 'npm run lint' });
});
