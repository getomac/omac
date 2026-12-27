import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Job, Task } from '@omac/cockpit/web/types.ts';
import { pushCause, pushFailure } from './pushFailure.ts';

const task = { path: '/w/shop', root: '/r/shop', issue: '42', pr: '', ahead: '2', upstream: '' } as unknown as Task;
const job = (over: Partial<Job>) => ({ id: 'j', key: '/w/shop', kind: 'action', verb: 'push', state: 'failed', short: '', started: 10, reason: 'boom', ...over }) as Job;

test('git\'s words are sorted by what the user can do', () => {
  const said: [string, string][] = [
    [' ! [rejected]        42-card -> 42-card (fetch first)', 'behind'],
    ['! [rejected] 42-card -> 42-card (non-fast-forward)', 'behind'],
    ['remote: error: GH006: Protected branch update failed for refs/heads/main.', 'rules'],
    ['remote: error: GH013: Repository rule violations found for refs/heads/42-card.', 'rules'],
    ['remote: Permission to acme/shop.git denied to me.', 'access'],
    ['remote: Repository not found.', 'access'],
    ["could not read Username for 'https://github.com': terminal prompts disabled", 'access'],
    ["unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403", 'access'],
    ["unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 502", 'network'],
    ["unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com", 'network'],
    ["'origin' does not appear to be a git repository", 'remote'],
    ['gitleaks found a secret in config.ts', 'other'],
  ];
  for (const [reason, cause] of said) assert.equal(pushCause(reason), cause, reason);
});

test('the last push asked says whether the task shows a failure', () => {
  assert.deepEqual(pushFailure(task, [job({})]), { cause: 'other', reason: 'boom' });
  assert.equal(pushFailure(task, [job({}), job({ id: 'k', state: 'running', started: 20 })]), null);
  assert.equal(pushFailure(task, [job({}), job({ id: 'k', state: 'done', started: 20 })]), null);
  assert.equal(pushFailure(task, [job({ key: '/w/other' })]), null);
  assert.equal(pushFailure({ ...task, upstream: '0' } as Task, [job({})]), null, 'nothing left to push');
});

test('a delivery whose push was refused says it as a push, another failure of it does not', () => {
  const shipped = job({ verb: 'ship', reason: 'Could not push 42-card: remote: Repository not found.' });
  assert.deepEqual(pushFailure(task, [shipped]), { cause: 'access', reason: 'remote: Repository not found.' });
  assert.equal(pushFailure(task, [job({ verb: 'ship', reason: 'Nothing to ship' })]), null);
});
