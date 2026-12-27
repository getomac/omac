import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatReduced, headChips, layoutAnchor, layoutOfAnchor, menuPlace, nextLayout, TASK_LAYOUTS } from './taskLayout.ts';

test('each layout has its anchor and comes back from it', () => {
  assert.deepEqual(TASK_LAYOUTS.map(layoutAnchor), ['tache', 'focus', 'artefact', 'flottant']);
  for (const layout of TASK_LAYOUTS) assert.equal(layoutOfAnchor(`#${layoutAnchor(layout)}`), layout);
  assert.equal(layoutOfAnchor('#autre'), null);
});

test('a button picks its layout, Escape goes back to 4/1', () => {
  assert.equal(nextLayout('41', { kind: 'pick', layout: '05' }), '05');
  for (const layout of TASK_LAYOUTS) assert.equal(nextLayout(layout, { kind: 'escape' }), '41');
});

test("an artifact card opens the panel wide, the floating chat keeps floating, docking it reduces it", () => {
  assert.equal(nextLayout('41', { kind: 'artifact' }), '14');
  assert.equal(nextLayout('50', { kind: 'artifact' }), '14');
  assert.equal(nextLayout('05', { kind: 'artifact' }), '05');
  assert.equal(nextLayout('05', { kind: 'dock' }), '14');
});

test('the chat is reduced in 1/4 and 0/5, the header shows its chips when the panel is away', () => {
  assert.deepEqual(TASK_LAYOUTS.filter(chatReduced), ['14', '05']);
  assert.deepEqual(TASK_LAYOUTS.filter(headChips), ['50', '05']);
});

test("the model's menu opens against its chip: its left edge, 8 px above it", () => {
  const composer = { left: 300, top: 700, bottom: 880 };
  const chip = { left: 412.4, top: 832, bottom: 860 };
  assert.deepEqual(menuPlace(composer, chip), { left: 112, bottom: 56 });
});
