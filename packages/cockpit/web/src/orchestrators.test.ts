import assert from 'node:assert/strict';
import { test } from 'node:test';
import { botState, orchestratorOrder } from './orchestrators.ts';
import type { Task } from './types.ts';

// Its face is the Core's bot (packages/code/core/taskLook.ts).
const orchestrator = (project: string, fields: Record<string, string>) =>
  ({ path: `/x/${project}`, project, stage: 'main', root: `/x/${project}`, orchestrator: '1', companion: '1', agent_status: 'done', since: '0', bot: 'available', ...fields }) as Task;

test('the strip lists who waits, then who works, who is available, who is paused', () => {
  const tasks = [
    orchestrator('paused', { paused: '1', bot: 'paused', since: '900' }),
    orchestrator('available', { since: '800' }),
    orchestrator('working', { agent_status: 'working', bot: 'working', since: '100' }),
    orchestrator('waiting', { stage: 'toi', agent_status: 'done', bot: 'waiting', waits_on_you: '1', wait_kind: 'question', since: '50' }),
  ];
  assert.deepEqual(orchestratorOrder(tasks).map((task) => task.project), ['waiting', 'working', 'available', 'paused']);
  assert.deepEqual(orchestratorOrder(tasks).map((task) => botState(task)), ['waiting', 'working', 'available', 'paused']);
});

test('within a state, the last active comes first', () => {
  const tasks = [
    orchestrator('old', { since: '100' }),
    orchestrator('never', { since: '' }),
    orchestrator('recent', { since: '300' }),
    orchestrator('middle', { since: '200' }),
  ];
  assert.deepEqual(orchestratorOrder(tasks).map((task) => task.project), ['recent', 'middle', 'old', 'never']);
});

test('a stage shown instead of toi takes the orchestrator out of waiting', () => {
  const asking = orchestrator('asking', { stage: 'toi', bot: 'waiting', waits_on_you: '1', wait_kind: 'question' });
  assert.equal(botState(asking), 'waiting');
  assert.equal(botState(asking, { moves: { [asking.path]: { to: 'main', from: 'toi', at: 0, done: true, look: true } } }), 'available');
});
