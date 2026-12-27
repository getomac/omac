import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '@omac/base/tempdir.ts';
import type { Api, Launch } from './workflows.ts';

const state = tempDir('omac-workflows-');
// A stand-in omac: `github targets` prints one project and counts its calls.
const fakeOmac = path.join(state, 'omac');
const targetsCalls = path.join(state, 'targets-calls');
fs.writeFileSync(fakeOmac, `#!/bin/sh\necho x >> '${targetsCalls}'\nprintf '/p\\tp\\tP\\towner/p\\tme\\ttok\\torigin/main\\n'\n`, { mode: 0o755 });
process.env.OMAC_SERVE_BIN = fakeOmac;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { checkedRef, dispatchable, findRun, followRun, inputArguments } = await import('./workflows.ts');
const { forgetTargets, targetFor } = await import('./sync.ts');

test('the targets listing is kept between two reads on demand, read again once forgotten or missing the project', async () => {
  const calls = () => (fs.existsSync(targetsCalls) ? fs.readFileSync(targetsCalls, 'utf8').split('\n').filter(Boolean).length : 0);
  const [one, two] = await Promise.all([targetFor('/p'), targetFor('/p')]);
  assert.equal(one.repo, 'owner/p');
  assert.equal(two.token, 'tok');
  await assert.rejects(targetFor('/elsewhere'), /no GitHub repository/);
  assert.equal(calls(), 1);
  assert.equal((await targetFor('/p')).repo, 'owner/p');
  assert.equal(calls(), 2);
  forgetTargets();
  assert.equal((await targetFor('/p')).base, 'origin/main');
  assert.equal(calls(), 3);
});

const file = (name: string, text: string) => ({ name, text });

test('only a workflow with workflow_dispatch is listed, by its name:', () => {
  const found = dispatchable([
    file('deploy.yml', 'name: Deploy\non:\n  workflow_dispatch:\n  push:\n'),
    file('ci.yml', 'name: CI\non: [push, pull_request]\n'),
    file('list.yml', 'name: List\non: [push, workflow_dispatch]\n'),
    file('single.yaml', 'on: workflow_dispatch\n'),
    file('broken.yml', 'on: [unclosed'),
    file('notes.md', 'name: Notes\non: workflow_dispatch\n'),
  ]);
  assert.deepEqual(found.map((workflow) => [workflow.file, workflow.name]), [['deploy.yml', 'Deploy'], ['list.yml', 'List'], ['single.yaml', 'single.yaml']]);
});

test('the inputs keep their type, default, options and order', () => {
  const [workflow] = dispatchable([file('deploy.yml', `name: Deploy
on:
  workflow_dispatch:
    inputs:
      target: { description: Where, type: choice, options: [preprod, production], default: preprod, required: true }
      dry: { type: boolean, default: false }
      count: { type: number, default: 3 }
      env: { type: environment }
      note: {}
`)]);
  assert.deepEqual(workflow.inputs.map((input) => [input.key, input.type, input.required, input.default, input.options]), [
    ['target', 'choice', true, 'preprod', ['preprod', 'production']],
    ['dry', 'boolean', false, 'false', []],
    ['count', 'number', false, '3', []],
    ['env', 'environment', false, '', []],
    ['note', 'string', false, '', []],
  ]);
  assert.equal(workflow.inputs[0].description, 'Where');
});

test('the arguments for gh come from the typed values, a wrong one refused', () => {
  const [workflow] = dispatchable([file('d.yml', 'on:\n  workflow_dispatch:\n    inputs:\n      target: { type: choice, options: [a, b], required: true }\n      dry: { type: boolean }\n      n: { type: number }\n      note: {}\n')]);
  assert.deepEqual(inputArguments(workflow, { target: 'a', dry: true, n: '2', note: ' hi ' }), ['target=a', 'dry=true', 'n=2', 'note=hi']);
  assert.deepEqual(inputArguments(workflow, { target: 'b', note: '' }), ['target=b']);
  assert.throws(() => inputArguments(workflow, {}), /input target is required/);
  assert.throws(() => inputArguments(workflow, { target: 'c' }), /input target: a, b/);
  assert.throws(() => inputArguments(workflow, { target: 'a', n: 'x' }), /input n: a number/);
  assert.throws(() => inputArguments(workflow, { target: 'a', dry: 'maybe' }), /input dry: true or false/);
  assert.throws(() => inputArguments(workflow, { target: 'a', other: '1' }), /no input other/);
});

test('a ref is a branch or a tag, never an option or a path up', () => {
  assert.equal(checkedRef(' preprod '), 'preprod');
  assert.equal(checkedRef('feature/x-1'), 'feature/x-1');
  for (const bad of ['', 'a b', '-f', 'a..b', 'a:b', 'a~1']) assert.throws(() => checkedRef(bad), /ref: a branch or a tag/);
});

const launch = { target: { repo: 'acme/site' }, file: 'deploy.yml', ref: 'preprod', since: Date.parse('2026-11-06T10:00:00Z') } as unknown as Launch;

function clock(answers: (route: string, calls: number) => any): { api: Api; slept: number[] } {
  const slept: number[] = [];
  let at = 0;
  let calls = 0;
  const api: Api = {
    get: async (route) => answers(route, calls++),
    sleep: async (ms) => {
      slept.push(ms);
      at += ms;
    },
    now: () => at,
  };
  return { api, slept };
}

test('the run a launch started is the first one created after it', async () => {
  const { api, slept } = clock((_, calls) => ({
    workflow_runs: calls < 2 ? [{ id: 5, created_at: '2026-11-06T09:00:00Z' }] : [
      { id: 9, created_at: '2026-11-06T10:00:30Z', html_url: 'u9' },
      { id: 8, created_at: '2026-11-06T10:00:02Z', html_url: 'u8' },
    ],
  }));
  assert.deepEqual(await findRun(api, launch), { id: 8, url: 'u8' });
  assert.equal(slept.length, 2);
});

test('no run showing up in two minutes is null', async () => {
  const { api, slept } = clock(() => ({ workflow_runs: [] }));
  assert.equal(await findRun(api, launch), null);
  assert.ok(slept.reduce((sum, ms) => sum + ms, 0) >= 120000);
});

test('a run is followed until it completes: success is done, its duration kept', async () => {
  const seen: string[] = [];
  const { api, slept } = clock((_, calls) => (calls < 2
    ? { status: calls ? 'in_progress' : 'queued' }
    : { status: 'completed', conclusion: 'success', html_url: 'logs', created_at: '2026-11-06T10:00:00Z', run_started_at: '2026-11-06T10:00:10Z', updated_at: '2026-11-06T10:02:10Z' }));
  assert.deepEqual(await followRun(api, launch, 8, (status) => seen.push(status)), { state: 'done', reason: '', url: 'logs', seconds: 120 });
  assert.deepEqual(seen, ['queued', 'in_progress', 'completed']);
  assert.equal(slept.length, 2);
});

test('any other conclusion is failed, and a GitHub that errs is waited out', async () => {
  const { api } = clock((_, calls) => {
    if (calls === 0) throw new Error('HTTP 502');
    return { status: 'completed', conclusion: 'cancelled', html_url: 'logs', created_at: '2026-11-06T10:00:00Z', updated_at: '2026-11-06T10:00:00Z' };
  });
  assert.deepEqual(await followRun(api, launch, 8), { state: 'failed', reason: 'cancelled', url: 'logs', seconds: 0 });
});
