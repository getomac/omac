import assert from 'node:assert/strict';
import test from 'node:test';
import { agentSlots, clearingOf, fieldDots } from './constellation.ts';

const HOME = { x: 280, y: 100, width: 720, height: 230 };

test('every agent shines inside the panel and outside the clearing round the field', () => {
  // Wide, then a narrower panel whose field leaves no room on its sides.
  for (const [count, width, home] of [[1, 1280, HOME], [3, 1280, HOME], [6, 1280, HOME], [4, 820, { x: 50, y: 110, width: 720, height: 210 }]] as const) {
    const clear = clearingOf(home);
    for (const slot of agentSlots(count, width, 430, home)) {
      assert.ok(slot.x >= 28 && slot.x <= width - 28 && slot.y >= 28 && slot.y <= 430 - 28, `${count}: ${JSON.stringify(slot)} leaves the panel`);
      const inside = ((slot.x - clear.x) / clear.rx) ** 2 + ((slot.y - clear.y) / clear.ry) ** 2 < 1;
      assert.ok(!inside, `${count}: ${JSON.stringify(slot)} sits on the field`);
    }
  }
});

test('the field is the same for the same panel, full at its edges and thin in its middle, with a few crosses', () => {
  const dots = fieldDots(1280, 430);
  assert.deepEqual(fieldDots(1280, 430), dots);
  const share = (inside: (x: number, y: number) => boolean) => {
    let cells = 0;
    for (let y = 6; y < 430; y += 12) for (let x = 6; x < 1280; x += 12) if (inside(x, y)) cells += 1;
    return dots.filter((dot) => inside(dot.x, dot.y)).length / cells;
  };
  const edge = share((x, y) => Math.min(x, 1280 - x, y, 430 - y) < 30), middle = share((x, y) => Math.min(x, 1280 - x, y, 430 - y) > 140);
  assert.ok(edge > 0.5 && middle < 0.3, `edges ${edge}, middle ${middle}`);
  assert.ok(dots.some((dot) => dot.cross));
});

test('no two agents cover each other, on a phone either, where they may pass behind the field', () => {
  for (const [count, width, height, home] of [[6, 1280, 430, HOME], [5, 390, 640, { x: 16, y: 180, width: 358, height: 280 }]] as const) {
    const slots = agentSlots(count, width, height, home);
    for (const [i, one] of slots.entries())
      for (const other of slots.slice(i + 1))
        assert.ok(Math.abs(one.x - other.x) >= 48 || Math.abs(one.y - other.y) >= 48, `${width}: ${JSON.stringify(one)} covers ${JSON.stringify(other)}`);
  }
});
