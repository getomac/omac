import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionSummary, identifierWords } from './journalWords.ts';

test("an action's summary from omac journal is cut into its verb, its card, its time and its follow-ups", () => {
  assert.deepEqual(actionSummary('pool-options oma-suite: took 12 s'), { verb: 'pool-options', name: 'oma-suite', seconds: '12 s', followUps: '' });
  assert.deepEqual(actionSummary('push #42: took 1.0 s, follow-ups 2.3 s'), { verb: 'push', name: '#42', seconds: '1.0 s', followUps: '2.3 s' });
  assert.equal(actionSummary('allow Bash: git status'), null);
  assert.equal(identifierWords('prim_agent_prompt'), 'prim agent prompt');
});
