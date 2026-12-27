import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlanOutline } from './conversation/types.ts';
import { add, changes, edited, fromOutline, kept, move, pendingPlan, planMarkdown, remove, rename, reorder, unreadablePlan } from './planReview.ts';

const list: PlanOutline = {
  style: 'list', level: 0, before: '# Plan\n\n## Steps\n', after: '\n## Verification\n- run the tests\n',
  steps: [{ title: 'Read the parser', body: '' }, { title: 'Fix the total', body: 'in cart.ts\n```\nsum()\n```' }, { title: 'Add a test', body: '' }],
};
const sections: PlanOutline = {
  style: 'sections', level: 2, before: '# Plan\n\n', after: '## Verification\nrun the tests\n',
  steps: [{ title: 'Isolate the mail', body: 'Move wp_mail.' }, { title: 'Validate', body: '' }],
};
const titles = (draft: ReturnType<typeof fromOutline>) => draft.map((step) => step.title);

test('a draft starts as the plan and is not edited', () => {
  const draft = fromOutline(list);
  assert.deepEqual(titles(draft), ['Read the parser', 'Fix the total', 'Add a test']);
  assert.equal(edited(list, draft), false);
  assert.deepEqual(changes(list, draft), []);
});

test('rename, move, remove and add each give a draft and leave the one before as it was', () => {
  const draft = fromOutline(list);
  const keys = draft.map((step) => step.key);
  assert.deepEqual(titles(rename(draft, keys[0], 'Read the screen parser')), ['Read the screen parser', 'Fix the total', 'Add a test']);
  assert.deepEqual(titles(move(draft, keys[2], -1)), ['Read the parser', 'Add a test', 'Fix the total']);
  assert.deepEqual(titles(move(draft, keys[0], -1)), titles(draft));
  assert.deepEqual(titles(remove(draft, keys[1])), ['Read the parser', 'Add a test']);
  assert.deepEqual(titles(add(draft)), [...titles(draft), '']);
  assert.deepEqual(titles(draft), ['Read the parser', 'Fix the total', 'Add a test']);
});

test('a step dragged onto another takes its place', () => {
  const draft = fromOutline(list);
  const [first, , last] = draft.map((step) => step.key);
  assert.deepEqual(titles(reorder(draft, last, first)), ['Add a test', 'Read the parser', 'Fix the total']);
  assert.deepEqual(titles(reorder(draft, first, last)), ['Fix the total', 'Add a test', 'Read the parser']);
  assert.equal(reorder(draft, first, first), draft);
});

test('an added step without a title is not sent', () => {
  const draft = add(fromOutline(list));
  assert.equal(kept(draft).length, 3);
  assert.equal(edited(list, draft), false);
});

test('the changes name what was removed, added, renamed and reordered', () => {
  let draft = fromOutline(list);
  const [first, second] = draft.map((step) => step.key);
  draft = remove(draft, second);
  draft = rename(draft, first, 'Read the screen parser');
  draft = add(draft);
  draft = rename(draft, draft[draft.length - 1].key, 'Document it');
  assert.deepEqual(changes(list, draft), ['Step 2 removed: Fix the total', 'Step 1 renamed: Read the parser → Read the screen parser', 'Step 3 added: Document it']);
  const same = fromOutline(list);
  assert.deepEqual(changes(list, move(same, same[2].key, -1)), ['Steps reordered']);
});

test('a plan edited as a list keeps what is around it and numbers the steps again', () => {
  let draft = fromOutline(list);
  draft = remove(draft, draft[0].key);
  assert.equal(planMarkdown(list, draft), [
    '## Reviewer notes', '- Step 1 removed: Read the parser', '',
    'The steps below are the plan as the reviewer left it: follow them, in this order, as your work list.', '',
    '# Plan', '', '## Steps', '1. Fix the total', '   in cart.ts', '   ```', '   sum()', '   ```', '2. Add a test', '',
    '## Verification', '- run the tests', '',
  ].join('\n'));
});

test('a plan edited as sections numbers its headings', () => {
  const draft = fromOutline(sections);
  const text = planMarkdown(sections, rename(draft, draft[1].key, 'Validate the fields'));
  assert.match(text, /^## Reviewer notes\n- Step 2 renamed: Validate → Validate the fields\n/);
  assert.match(text, /# Plan\n\n## 1\. Isolate the mail\n\nMove wp_mail\.\n\n## 2\. Validate the fields\n\n## Verification\nrun the tests\n$/);
});

test('an unedited plan has no reviewer notes', () => {
  assert.doesNotMatch(planMarkdown(list, fromOutline(list)), /Reviewer notes/);
});

test('the pending plan is the last message when it is an ExitPlanMode with steps', () => {
  const plan = { id: 'm1', role: 'tool', text: 'ExitPlanMode', plan: '## Steps\n1. One\n', planSteps: { style: 'list' as const, level: 0, before: '## Steps\n', after: '', steps: [{ title: 'One', body: '' }] } };
  assert.equal(pendingPlan([plan])?.id, 'm1');
  assert.equal(pendingPlan([plan, { id: 'm2', role: 'agent', text: 'ok' }]), null);
  assert.equal(pendingPlan([{ ...plan, planSteps: undefined }]), null);
  assert.equal(pendingPlan([{ ...plan, failed: true }]), null);
});

test('a plan the agent never sent is unreadable while it waits on it (#1722)', () => {
  const exit = { id: 'm1', role: 'tool', text: 'ExitPlanMode', planUnreadable: true };
  assert.equal(unreadablePlan([exit]), 'm1');
  assert.equal(pendingPlan([exit]), null);
  assert.equal(unreadablePlan([exit, { id: 'm2', role: 'agent', text: 'ok' }]), '');
  assert.equal(unreadablePlan([{ ...exit, failed: true }]), '');
});
