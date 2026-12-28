// omac — tests: the steps of the guided first start (firstStartPath.ts, #2100), for each answer to « what do you want to
// hand me? ».
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onFrom, pathOf, stepAfter, stepIn, type PathStep, type Use } from './firstStartPath.ts';

const after = (uses: Use[], dry = false) => pathOf(uses, dry).slice(2).join(' ');

test('each answer gives its steps, in their order', () => {
  const mixed = 'code task google tools clients triage phone';
  const cases: [Use[], string][] = [
    [['code'], 'code task tools phone'],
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
  assert.equal(after(['code', 'daily'], true), 'code task google tools phone', 'her code: its first task stays');
  assert.equal(after(['code'], true), 'code task tools phone');
});

test('a step that left the path gives the first one after it, never an empty screen', () => {
  const dry = pathOf(['projects'], true);
  assert.deepEqual([stepIn(dry, 'clients'), stepIn(dry, 'triage'), stepIn(dry, 'tools')], ['phone', 'phone', 'tools']);
  assert.deepEqual([stepAfter(dry, 'google'), stepAfter(dry, 'tools'), stepAfter(pathOf(['code']), 'usage'), stepAfter(pathOf(['code']), 'code')], ['tools', 'phone', 'code', 'task']);
  assert.equal(stepIn(pathOf(['projects']), 'task'), 'google', 'her code no longer handed over: the first task leaves');
});

test('a first start left before the first task followed the code opens again at its step, the task among those behind it', () => {
  const kept: [Use[], boolean, PathStep, PathStep][] = [
    [['code'], false, 'tools', 'phone'], [['code'], false, 'task', 'tools'], [['code'], false, 'phone', 'phone'],
    [['code', 'daily'], true, 'task', 'google'], [['code', 'daily'], false, 'triage', 'phone'], [['code', 'projects'], false, 'google', 'tools'],
  ];
  for (const [uses, dry, step, next] of kept) {
    const path = pathOf(uses, dry);
    assert.deepEqual([stepIn(path, step), stepAfter(path, step)], [step, next], `${uses.join('+')} at ${step}`);
    assert.ok(path.includes('task') && path.indexOf('task') <= path.indexOf(step), `${uses.join('+')} at ${step}: the task can be opened`);
  }
});

test('from a first task opened again, on goes back to the step she came from, never past one she has not seen', () => {
  const path = pathOf(['code', 'projects']);
  assert.deepEqual([onFrom(path, 'task', 'triage'), onFrom(path, 'task', null), onFrom(path, 'task', 'code')], ['triage', 'google', 'google']);
  assert.equal(onFrom(pathOf(['code', 'projects'], true), 'task', 'clients'), 'phone', 'the step she came from left the path');
  assert.equal(onFrom(path, 'code', 'triage'), 'task', 'only the task: her code changed asks for what follows');
});
