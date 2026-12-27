import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPARE_MS, glideStep, glider, leavesEnd, staysAtEnd, threadPosition, userGesture } from './stick.ts';

test('a conversation at its end stays there until it is scrolled away', () => {
  assert.equal(staysAtEnd(true, 10, false), true);
  assert.equal(staysAtEnd(true, 200, false), false);
});

test('a conversation you left comes back only when you scroll down to its end', () => {
  assert.equal(staysAtEnd(false, 10, false), false);
  assert.equal(staysAtEnd(false, 200, true), false);
  assert.equal(staysAtEnd(false, 10, true), true);
});

test('the glide joins its end little by little, the same way at 60 and 120 frames a second, and never goes past it', () => {
  const after = (hertz: number, seconds: number) => {
    let top = 0;
    for (let frame = 0; frame < hertz * seconds; frame += 1) {
      const next = glideStep(top, 300, 1000 / hertz);
      assert.ok(next >= top && next <= 300);
      top = next;
    }
    return top;
  };
  assert.ok(Math.abs(after(60, 0.2) - after(120, 0.2)) < 0.01);
  assert.ok(after(60, 0.05) < 150, 'no jump at its start');
  assert.equal(after(60, 1), 300, 'it ends on its end');
  assert.equal(glideStep(100, 40, 5000), 40, 'an end that went up is joined too');
});

test('while it glides, only going up leaves the end, however far it is; at rest, being far from it does', () => {
  assert.equal(leavesEnd({ gliding: true, moved: 40, distance: 900 }), false);
  assert.equal(leavesEnd({ gliding: true, moved: 0, distance: 900 }), false, 'its own scroll, a wheel just turned');
  assert.equal(leavesEnd({ gliding: true, moved: -3, distance: 10 }), true);
  assert.equal(leavesEnd({ gliding: false, moved: -3, distance: 200 }), true);
  assert.equal(leavesEnd({ gliding: false, moved: -3, distance: 10 }), false);
});

// A box of VIEW px over CONTENT px, its frames run by hand.
function boxOf(content: number, view: number) {
  const frames: ((now: number) => void)[] = [];
  const box = { scrollHeight: content, clientHeight: view, at: 0, get scrollTop() { return this.at; }, set scrollTop(value: number) { this.at = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)); } };
  const scope = globalThis as Record<string, unknown>;
  scope.requestAnimationFrame = (run: (now: number) => void) => frames.push(run);
  scope.cancelAnimationFrame = () => frames.splice(0);
  scope.document = { visibilityState: 'visible' };
  let now = performance.now();
  const run = (count: number) => {
    for (let index = 0; index < count && frames.length; index += 1) frames.shift()!(now += 16);
  };
  return { box, run, hide: () => { scope.document = { visibilityState: 'hidden' }; } };
}

test('the box follows an end that moves, over a view at most, held under a finger, and keeps its distance to it when resized', () => {
  const { box, run, hide } = boxOf(1000, 400);
  let pressed = false;
  const follow = glider(box as unknown as HTMLElement, { held: () => pressed, moved: () => {} });
  follow.jump();
  assert.equal(box.at, 600);
  box.scrollHeight = 1100;
  follow.go();
  run(3);
  assert.ok(box.at > 600 && box.at < 690 && follow.active());
  const gap = 700 - box.at;
  box.clientHeight = 250;
  follow.resized(true);
  assert.ok(Math.abs(850 - box.at - gap) < 0.01, 'the keyboard opens');
  pressed = true;
  const under = box.at;
  run(5);
  assert.equal(box.at, under);
  pressed = false;
  box.scrollHeight = 5000;
  run(1);
  assert.ok(box.at >= 4500, 'all but a view is jumped');
  run(200);
  assert.deepEqual([box.at, follow.active()], [4750, false]);
  box.at = 2000;
  box.clientHeight = 300;
  assert.equal(follow.resized(false), false);
  assert.equal(box.at, 2000, 'read above, it stays');
  hide();
  box.scrollHeight = 6000;
  follow.go();
  assert.equal(box.at, 5700, 'nobody looks: at once');
});

// The rows of a box, one under the other over 100 px of dock and SPARE, as ChatDock.css lays them out.
function rowsIn(view: number, heights: number[]) {
  const made = boxOf(0, view), { box } = made;
  let spare = 0;
  const rows = heights.map((height) => ({ offsetHeight: height, offsetTop: 0, offsetParent: box, isConnected: true }));
  const lay = () => {
    let top = 0;
    for (const row of rows) {
      row.offsetTop = top;
      top += row.offsetHeight;
    }
    box.scrollHeight = Math.max(view, top + 100 + spare);
    box.scrollTop = box.at; // the browser clamps it
  };
  Object.assign(box, { contains: () => true, style: { setProperty: (_: string, value: string) => { spare = parseFloat(value); lay(); } } });
  lay();
  const add = (height: number) => rows.push({ ...rows[0], offsetHeight: height });
  const seen = (at: number) => rows[at].offsetTop - box.at;
  const follow = glider(box as unknown as HTMLElement, { held: () => false, moved: () => {}, rows: () => ({ children: rows }) as unknown as Element });
  const moves = () => { lay(); follow.go(); };
  return { ...made, rows, add, seen, follow, moves, spare: () => spare };
}

test('what grows or closes above the view moves nothing you see; what comes at the end glides', () => {
  const { rows, add, seen, follow, moves, run, box } = rowsIn(400, [500, 300, 200]);
  follow.jump();
  const at = seen(2);
  rows[0].offsetHeight = 800;
  moves();
  assert.deepEqual([seen(2), follow.active()], [at, false], "an agent's card above got its steps: at once, no glide");
  rows[0].offsetHeight = 600;
  moves();
  assert.deepEqual([seen(2), follow.active()], [at, false], 'it closes');
  add(100);
  moves();
  run(2);
  assert.ok(seen(2) < at && seen(2) > at - 100, 'a new row glides');
  const now = seen(2);
  rows[0].offsetHeight = 700;
  moves();
  assert.ok(Math.abs(seen(2) - now) < 0.01, 'a card grows meanwhile: the glide goes on from the same sight');
  run(200);
  assert.equal(box.at, box.scrollHeight - 400);
});

test('the steps that close as the agent speaks do not pull the conversation down: its words fill the room they leave', async () => {
  const { rows, add, seen, follow, moves, run, spare } = rowsIn(400, [900, 140]);
  follow.jump();
  const at = seen(0);
  add(22);
  for (const height of [120, 80, 26]) {
    rows[1].offsetHeight = height;
    moves();
    run(2);
    assert.ok(seen(0) <= at, 'never lower');
  }
  run(200);
  const under = seen(0);
  assert.ok(spare() > 0);
  rows[2].offsetHeight = 88;
  moves();
  assert.deepEqual([seen(0), follow.active()], [under, false], 'its words come where the steps were');
  rows[2].offsetHeight = 300;
  moves();
  run(200);
  assert.equal(spare(), 0, 'filled');
  assert.ok(seen(0) < under);
  follow.stop();
});

test('the room kept under the last row goes by itself when nothing fills it, and at once as a conversation opens', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { rows, follow, moves, run, spare, box } = rowsIn(400, [900, 140]);
  follow.jump();
  rows[1].offsetHeight = 40;
  moves();
  assert.equal(spare(), 100);
  context.mock.timers.tick(SPARE_MS);
  run(3);
  assert.ok(spare() < 100 && spare() > 0, 'little by little');
  run(200);
  assert.deepEqual([spare(), box.at], [0, box.scrollHeight - 400]);
  rows[1].offsetHeight = 10;
  moves();
  follow.jump();
  assert.equal(spare(), 0);
});

test('another layout of the panel leaves no room under the last row, and a resize does not keep the room the steps left (#2089)', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { rows, follow, moves, run, spare, box } = rowsIn(400, [900, 140]);
  const lay = (width: number, height: number) => {
    Object.assign(box, { clientWidth: width });
    rows[0].offsetHeight = height;
    moves();
    follow.resized(true);
  };
  lay(650, 900);
  follow.jump();
  for (let turn = 0; turn < 5; turn += 1) {
    lay(380, 1200);
    lay(650, 900);
    assert.deepEqual([spare(), box.at], [0, box.scrollHeight - 400], 'the rows wrap again: nothing closed');
  }
  rows[1].offsetHeight = 40;
  moves();
  assert.equal(spare(), 100, 'the steps close');
  box.clientHeight = 350;
  follow.resized(true);
  context.mock.timers.tick(SPARE_MS);
  run(200);
  assert.deepEqual([spare(), box.at], [0, box.scrollHeight - 350]);
});

test('the duration a working agent counts each second does not hold the room under the last row (#2089)', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { rows, follow, moves, run, spare } = rowsIn(400, [900, 140]);
  follow.jump();
  rows[1].offsetHeight = 40;
  moves();
  assert.equal(spare(), 100);
  for (let second = 0; second < 4; second += 1) {
    context.mock.timers.tick(1000);
    run(50);
    moves();
  }
  assert.equal(spare(), 0);
});

test('no room stays written under a conversation shorter than its box, where it would show later (#2089)', () => {
  const { rows, follow, moves, spare } = rowsIn(400, [200, 120]);
  follow.jump();
  rows[0].offsetHeight = 150;
  rows[1].offsetHeight = 100;
  moves();
  assert.equal(spare(), 0);
});

test('reading a thread survives a temporary collapse and a resize above the visible reply', () => {
  const reading = { top: 1150, row: 1100 };
  const moved = threadPosition(reading, 1300, 3200);
  assert.deepEqual(moved, { top: 1350, row: 1300 });
  assert.deepEqual(threadPosition(moved, null, 0), moved);
  assert.deepEqual(threadPosition(moved, null, 3300), { top: 1350, row: null });
});

test('reading a thread never falls to its top when the replies above the visible one vanish for a moment (#1828)', () => {
  const reading = { top: 2950, row: 3000 };
  const collapsed = threadPosition(reading, 200, 300);
  assert.deepEqual(collapsed, reading);
  assert.deepEqual(threadPosition(collapsed, 3000, 4400), reading);
  assert.deepEqual(threadPosition(collapsed, null, 4400), { top: 2950, row: null });
});

test('only the user scrolls a thread to a reading place: a late scroll from the browser or the code is not theirs (#1831)', () => {
  const gesture = userGesture();
  assert.equal(gesture.scrolled(1000), false, 'the browser clamping the box while the body empties, nobody touching');
  gesture.press(true, 2000);
  assert.equal(gesture.scrolled(2500), true, 'a finger on the box, however long it stays');
  gesture.press(false, 3000);
  assert.equal(gesture.scrolled(3016), true, 'the momentum of the fling, frame after frame');
  for (let frame = 3032; frame < 5000; frame += 16) assert.equal(gesture.scrolled(frame), true, 'a long momentum keeps its gesture');
  assert.equal(gesture.scrolled(5400), false, 'the code putting the box back at its end, long after');
  gesture.input(6000);
  assert.equal(gesture.scrolled(6050), true, 'a wheel or a key');
  assert.equal(gesture.scrolled(6400), false, 'the frame resized once the wheel stopped');
});
