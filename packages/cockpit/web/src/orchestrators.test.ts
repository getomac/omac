import assert from 'node:assert/strict';
import { test } from 'node:test';
import { botState } from './orchestrators.ts';
import type { Task } from './types.ts';

// Its face is the Core's bot (packages/code/core/taskLook.ts).
const orchestrator = (project: string, fields: Record<string, string>) =>
  ({ path: `/x/${project}`, project, stage: 'main', root: `/x/${project}`, orchestrator: '1', companion: '1', agent_status: 'done', since: '0', bot: 'available', ...fields }) as Task;

test('a stage shown instead of toi takes the orchestrator out of waiting', () => {
  const asking = orchestrator('asking', { stage: 'toi', bot: 'waiting', waits_on_you: '1', wait_kind: 'question' });
  assert.equal(botState(asking), 'waiting');
  assert.equal(botState(asking, { moves: { [asking.path]: { to: 'main', from: 'toi', at: 0, done: true, look: true } } }), 'available');
});
