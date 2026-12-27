import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { planApprovable, planOpenPoints, planText, startsInAutopilot } from './plan.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { draftsOfTranscript } from '@omac/agents/planDraft.ts';

test('Open points: none approves the plan', () => {
  assert.deepEqual(planOpenPoints('# Plan\n\n1. Do it\n\nOpen points: none\n'), []);
  assert.deepEqual(planOpenPoints('## Open points\n\nNone.\n'), []);
  assert.deepEqual(planOpenPoints('**Open points:** none'), []);
  assert.ok(planApprovable('Plan\nOpen points: none'));
});

test('a list of open points holds the plan and is read bullet by bullet', () => {
  const text = 'Plan\n\nOpen points:\n- which table to use\n- the issue assumes X, it is Y\n\n## Next\nignored';
  assert.deepEqual(planOpenPoints(text), ['which table to use', 'the issue assumes X, it is Y']);
  assert.equal(planApprovable(text), false);
  assert.deepEqual(planOpenPoints('Open points: choose A or B'), ['choose A or B']);
});

test('a plan without the section is held', () => {
  assert.equal(planOpenPoints('# Plan\n\n1. Do it\n'), null);
  assert.equal(planApprovable('# Plan'), false);
  assert.equal(planOpenPoints('Open points:\n'), null);
});

test('the last section counts, wherever it stands', () => {
  assert.deepEqual(planOpenPoints('Open points: none\n\nstep\n\nOpen points:\n- a doubt'), ['a doubt']);
  assert.deepEqual(planOpenPoints('Open points:\n- a doubt\n\nMore\n\nOpen points: none'), []);
  assert.deepEqual(planOpenPoints('## Open points\n- a\n## Verification\nrun tests'), ['a']);
});

test('planText falls back on the plan file', () => {
  const dir = tempDir('omac-plan-test-');
  const file = path.join(dir, 'plan.md');
  fs.writeFileSync(file, 'x\nOpen points: none\n');
  assert.equal(planText({ plan: 'inline', planFilePath: file }), 'inline');
  assert.equal(planApprovable(planText({ planFilePath: file })), true);
  assert.equal(planText({ planFilePath: path.join(dir, 'gone.md') }), '');
});

test('an empty ExitPlanMode input takes the plan its session wrote, and no plan is never approvable (#1722)', () => {
  const write = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/root/.claude/plans/p.md', content: 'x\nOpen points: none\n' } }] } });
  assert.equal(planApprovable(planText({}, draftsOfTranscript(write))), true);
  assert.equal(planText({}, draftsOfTranscript('')), '');
  assert.equal(planApprovable(planText({})), false);
});

test('a task is in autopilot only when its start asked for it, whatever an old PROJECT_AUTOPILOT says (#1128)', () => {
  assert.equal(startsInAutopilot(''), false);
  assert.equal(startsInAutopilot('-'), false);
  assert.equal(startsInAutopilot('off'), false);
  assert.equal(startsInAutopilot('on'), true);
});
