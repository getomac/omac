// omac — tests: the steps of the guided first start (firstStartPath.ts, #2100), for each answer to « what do you want to
// hand me? ».
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathOf, stepAfter, stepIn, type Use } from './firstStartPath.ts';

const after = (uses: Use[], dry = false) => pathOf(uses, dry).slice(2).join(' ');

test('each answer gives its steps, in their order', () => {
  const mixed = 'code google tools clients triage phone';
  const cases: [Use[], string][] = [
    [['code'], 'code tools task phone'],
    [['projects'], 'google tools clients triage phone'],
    [['daily'], 'google clients triage phone'],
    [['code', 'projects'], mixed], [['daily', 'code'], mixed], [['code', 'projects', 'daily'], mixed],
    [['projects', 'daily'], 'google tools clients triage phone'],
    [[], 'google clients triage phone'],
  ];
  for (const [uses, steps] of cases) assert.equal(after(uses), steps, uses.join('+') || 'nothing ticked yet');
});

test('with nothing to sort, neither what to follow nor the first sort is a step', () => {
  assert.equal(after(['daily'], true), 'google phone');
  assert.equal(after(['projects'], true), 'google tools phone');
  assert.equal(after(['code', 'daily'], true), 'code google tools task phone', 'her code: a first task in place of the sort');
  assert.equal(after(['code'], true), 'code tools task phone');
});

test('a step that left the path gives the first one after it, never an empty screen', () => {
  const dry = pathOf(['projects'], true);
  assert.deepEqual([stepIn(dry, 'clients'), stepIn(dry, 'triage'), stepIn(dry, 'tools')], ['phone', 'phone', 'tools']);
  assert.deepEqual([stepAfter(dry, 'google'), stepAfter(dry, 'tools'), stepAfter(pathOf(['code']), 'usage'), stepAfter(pathOf(['code']), 'tools')], ['tools', 'phone', 'code', 'task']);
  assert.equal(stepIn(pathOf(['code', 'projects']), 'task'), 'phone', 'an account connected meanwhile: the sort is back, the task leaves');
});
