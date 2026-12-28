import assert from 'node:assert/strict';
import test from 'node:test';
import { OPEN_SKY, STEP, agentSlots, clearingOf, shining, skyDots } from './constellation.ts';

const HOME = { x: 280, y: 300, width: 704, height: 210 };
const PHONE = { x: 16, y: 220, width: 358, height: 260 };
const SKIES = [[1, 1280, 850, HOME], [3, 1280, 850, HOME], [12, 1280, 850, HOME], [4, 820, 600, { x: 58, y: 200, width: 704, height: 210 }], [5, 390, 740, PHONE]] as const;

test('only the agents at work or waiting on you shine', () => {
  const stars = (['available', 'working', 'paused', 'waiting'] as const).map((state) => ({ name: state, state }));
  assert.deepEqual(shining(stars).map((star) => star.name), ['working', 'waiting']);
});

test('every agent shines on a point of the grid, inside the panel, outside the clearing round the field', () => {
  for (const [count, width, height, home] of SKIES) {
    const clear = clearingOf(home);
    const dots = new Set(skyDots(width, height, OPEN_SKY).map((dot) => `${dot.x} ${dot.y}`));
    const slots = agentSlots(count, width, height, home);
    assert.equal(slots.length, count);
    for (const slot of slots) {
      const at = `${count} on ${width}: ${JSON.stringify(slot)}`;
      assert.ok(dots.has(`${slot.x} ${slot.y}`), `${at} is off the grid`);
      assert.ok(slot.x >= STEP && slot.x <= width - STEP && slot.y >= STEP && slot.y <= height - STEP, `${at} leaves the panel`);
      assert.ok(((slot.x - clear.x) / clear.rx) ** 2 + ((slot.y - clear.y) / clear.ry) ** 2 > 1, `${at} sits in the clearing`);
      assert.ok(slot.x < home.x || slot.x > home.x + home.width || slot.y < home.y || slot.y > home.y + home.height, `${at} sits on the field`);
    }
  }
});

test('no two agents cover each other, and one with no room left is not drawn', () => {
  for (const [count, width, height, home] of SKIES) {
    const slots = agentSlots(count, width, height, home);
    for (const [i, one] of slots.entries())
      for (const other of slots.slice(i + 1))
        assert.ok(Math.abs(one.x - other.x) >= 48 || Math.abs(one.y - other.y) >= 48, `${width}: ${JSON.stringify(one)} covers ${JSON.stringify(other)}`);
  }
  // A metier being written fills a phone's screen: the field takes it all.
  assert.deepEqual(agentSlots(3, 390, 740, { x: 16, y: 20, width: 358, height: 1100 }), []);
});

test('the grid is the same for the same panel, with a few crosses', () => {
  const dots = skyDots(1280, 850, OPEN_SKY);
  assert.deepEqual(skyDots(1280, 850, OPEN_SKY), dots);
  const crosses = dots.filter((dot) => dot.cross).length;
  assert.ok(crosses > 0 && crosses < dots.length * 0.06, `${crosses} of ${dots.length}`);
});
