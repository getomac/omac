import assert from 'node:assert/strict';
import { test } from 'node:test';

// viewport.ts reads the phone media query when it loads.
(globalThis as { window?: unknown }).window = { matchMedia: () => ({ matches: true }) };
const { dockTravel, focusDraft, keyboardFit, keyboardWay, opensKeyboard } = await import('./viewport.ts');
const { askFits } = await import('./conversation/dock.ts');

test('a task that waits for a decision opens without the keyboard, any other one ready to type in', () => {
  for (const wait of ['question', 'plan', 'permission', 'report', 'blocked']) assert.equal(opensKeyboard(wait), false, wait);
  for (const wait of ['', 'finished', 'merge', 'review', 'toi']) assert.equal(opensKeyboard(wait), true, wait);
});

test('a question is drawn whole where it holds, or where its words can be read over its answers', () => {
  assert.equal(askFits(253, 250), false);
  assert.equal(askFits(253, 180), true);
  assert.equal(askFits(193, 448), false);
  assert.equal(askFits(340, 900), true);
});

test('in the iOS app the cockpit sits above the keyboard height the app tells, at the top; in a browser it follows the visual viewport', () => {
  const app = keyboardFit({ typing: true, inner: 800, tallest: 800, visible: 800, offsetTop: 0, app: 336 });
  assert.deepEqual(app, { keyboard: true, height: 464, top: 0, inset: 0 });
  assert.deepEqual(keyboardFit({ typing: true, inner: 800, tallest: 800, visible: 460, offsetTop: 12, app: 0 }), { keyboard: true, height: 460, top: 12, inset: 0 });
  assert.deepEqual(keyboardFit({ typing: false, inner: 800, tallest: 800, visible: 800, offsetTop: 0, app: 336 }), { keyboard: false, height: null, top: 0, inset: 0 });
  assert.deepEqual(keyboardFit({ typing: true, inner: 800, tallest: 800, visible: 800, offsetTop: 0, app: 0 }), { keyboard: false, height: null, top: 0, inset: 0 });
});

test('in a chat of the iOS app the cockpit keeps its height, the keyboard is room under the field, whatever its height becomes; a browser tells no difference', () => {
  const chat = { typing: true, inner: 800, tallest: 800, visible: 800, offsetTop: 0, docked: true };
  assert.deepEqual(keyboardFit({ ...chat, app: 336 }), { keyboard: true, height: null, top: 0, inset: 336 });
  assert.deepEqual(keyboardFit({ ...chat, app: 291 }), { keyboard: true, height: null, top: 0, inset: 291 });
  assert.deepEqual(keyboardFit({ ...chat, typing: false, app: 336 }), { keyboard: false, height: null, top: 0, inset: 0 });
  assert.deepEqual(keyboardFit({ ...chat, visible: 460, offsetTop: 12, app: 0 }), { keyboard: true, height: 460, top: 12, inset: 0 });
});

test("the field goes at the pace recorded in Claude's app", () => {
  // The recording's first image is 25 ms before the keyboard leaves.
  for (const [at, part] of [[33, 0.05], [67, 0.32], [100, 0.57], [133, 0.75], [167, 0.86], [200, 0.92], [233, 0.96]]) {
    assert.ok(Math.abs(keyboardWay(at - 25) - part) < 0.015, `${at} ms: ${keyboardWay(at - 25)} for ${part}`);
  }
  assert.deepEqual([keyboardWay(-5), Math.round(keyboardWay(900) * 1000)], [0, 1000]);
});

test('each part starts where it was seen, the opening cut on its way too, and what you read above stays', () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  // Shut on its way up: the field, its text, the last message are seen half-way.
  const before = { field: box(10, 520, 380, 600), parts: [box(20, 470, 90, 500), box(20, 526, 300, 560)], talk: [box(0, -900, 390, 440)] };
  const after = { field: box(16, 740, 374, 784), parts: [box(20, 700, 90, 730), box(60, 746, 300, 778)], talk: [box(0, -680, 390, 660)] };
  const travel = dockTravel(before, after);
  assert.equal(after.field.bottom + travel.dock, before.field.bottom);
  after.parts.forEach((part, index) => {
    assert.equal(part.top + travel.dock + travel.parts[index].y, before.parts[index].top);
    assert.equal(part.left + travel.parts[index].x, before.parts[index].left);
  });
  assert.equal(after.talk[0].top + travel.talk[0], before.talk[0].top);
  assert.deepEqual([after.field.top + travel.dock + travel.ground.top, after.field.left + travel.ground.left, after.field.right - travel.ground.right], [520, 10, 380]);
  assert.deepEqual(dockTravel(before, { ...after, talk: before.talk }).talk, [0]);
});

// Back in the app with the browser or the context open over the chat, the keyboard came up for the field under them.
test('the chat takes the keyboard only when nothing stands over it', () => {
  const was = globalThis.document;
  const did: string[] = [];
  for (const over of [false, true]) {
    const primer = { id: 'keyboard-primer', blur: () => did.push('blur') };
    const nodes: Record<string, unknown> = { detail: { hasAttribute: () => true }, draft: { focus: () => did.push('focus') } };
    globalThis.document = { activeElement: primer, body: {}, getElementById: (id: string) => nodes[id] ?? null, querySelector: (query: string) => (over && query.includes('data-over-chat') ? {} : null) } as never;
    focusDraft();
  }
  globalThis.document = was;
  assert.deepEqual(did, ['focus', 'blur']);
});
