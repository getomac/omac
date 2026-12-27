import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultsOf, isProduction, missingInputs, type Listing, type Workflow } from './workflowForm.ts';

const workflow: Workflow = {
  file: 'deploy.yml',
  name: 'Deploy',
  inputs: [
    { key: 'target', type: 'choice', description: '', required: true, default: '', options: ['preprod', 'production'] },
    { key: 'dry', type: 'boolean', description: '', required: true, default: 'true', options: [] },
    { key: 'note', type: 'string', description: '', required: true, default: '', options: [] },
    { key: 'tag', type: 'string', description: '', required: false, default: 'v1', options: [] },
  ],
};
const listing: Listing = { workflows: [workflow], base: 'preprod', production: 'trunk', branches: [], environments: [] };

test('the inputs start on their default, a choice on its first option, a boolean as a boolean', () => {
  assert.deepEqual(defaultsOf(workflow), { target: 'preprod', dry: true, note: '', tag: 'v1' });
});

test('a required input left empty is missing, a required boolean never is', () => {
  assert.deepEqual(missingInputs(workflow, defaultsOf(workflow)).map((input) => input.key), ['note']);
  assert.deepEqual(missingInputs(workflow, { ...defaultsOf(workflow), note: '  ' }).map((input) => input.key), ['note']);
  assert.deepEqual(missingInputs(workflow, { ...defaultsOf(workflow), note: 'go' }), []);
});

test('main and the repository default branch ask for their name, a preprod branch does not', () => {
  assert.equal(isProduction('main', listing), true);
  assert.equal(isProduction('trunk', listing), true);
  assert.equal(isProduction('preprod', listing), false);
  assert.equal(isProduction('', listing), false);
});
