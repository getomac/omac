import assert from 'node:assert/strict';
import test from 'node:test';
import { GLOW, LOOP_FRAMES, markGlow, planetGrid, planetLook, planetMarks, type Rgb } from './planet.ts';

const VIOLET: Rgb = [124, 92, 255];

const frame = (name: string, state: 'working' | 'available' | 'waiting' | 'paused', index: number, size = 46) => planetMarks(size, planetLook(name), VIOLET, state, index);

test('a project keeps its planet, and two projects get two planets', () => {
  assert.deepEqual(planetLook('omac'), planetLook('omac'));
  const names = ['omac', 'shop-ops', 'lbe', 'mobile-v2', 'docs', 'safe-gate'];
  const looks = names.map((name) => JSON.stringify(planetLook(name)));
  assert.equal(new Set(looks).size, names.length);
  assert.notDeepEqual(frame('omac', 'available', 0), frame('shop-ops', 'available', 0));
  assert.deepEqual(frame('omac', 'working', 7), frame('omac', 'working', 7));
});

test('a planet turns only while it works', () => {
  assert.notDeepEqual(frame('omac', 'working', 0), frame('omac', 'working', LOOP_FRAMES / 4));
  assert.deepEqual(frame('omac', 'working', 0), frame('omac', 'working', LOOP_FRAMES));
  for (const state of ['available', 'waiting', 'paused'] as const) assert.deepEqual(frame('omac', state, 0), frame('omac', state, 30));
});

test('a planet is sober: no ring nor halo past its disc, its colour kept while it waits, grey when paused', () => {
  for (const name of ['omac', 'shop-ops', 'lbe', 'mobile-v2']) {
    for (const mark of frame(name, 'working', 11)) assert.ok(Math.hypot(mark.x - 23, mark.y - 23) <= 46 * 0.41, `${name}: a mark at ${mark.x},${mark.y} is off the disc`);
  }
  assert.deepEqual(colours(frame('omac', 'waiting', 0)), colours(frame('omac', 'available', 0)));
  for (const colour of colours(frame('omac', 'paused', 0))) {
    const [red, green, blue] = colour.split(',').map(Number);
    assert.ok(Math.max(red, green, blue) - Math.min(red, green, blue) < 12, `${colour} is not grey`);
  }
});

test('a small planet is a dense sphere: its lit side mostly marked, in the light, the colour and the dark tone', () => {
  assert.deepEqual(planetGrid(20).pitch, 2.05);
  assert.ok(planetGrid(160).pitch > planetGrid(46).pitch && planetGrid(46).pitch > planetGrid(20).pitch);
  const marks = frame('omac', 'available', 0, 20);
  const { pitch } = planetGrid(20);
  const cells = Math.ceil(20 / pitch);
  let disc = 0;
  for (let row = 0; row < cells; row++) for (let column = 0; column < cells; column++) if (Math.hypot((column + 0.5) * pitch - 10, (row + 0.5) * pitch - 10) <= 20 * 0.41) disc += 1;
  assert.ok(marks.length > disc * 0.6, `${marks.length} marks on ${disc} cells`);
  const tones = colours(marks);
  for (const tone of [[190, 174, 255], VIOLET, [85, 64, 171]]) assert.ok(tones.has(tone.join(',')), `${tone} missing`);
});

function colours(marks: ReturnType<typeof frame>) {
  return new Set(marks.map((mark) => mark.color.join(',')));
}

test('a mark glows in its own colour as much as it is lit, a dark one not at all', () => {
  assert.deepEqual(markGlow(0, 3, 2), { blur: 0, alpha: 0 });
  const lit = markGlow(1, 3, 2);
  assert.equal(lit.blur, 3 * 2 * GLOW);
  assert.equal(lit.alpha, 1);
  assert.ok(markGlow(0.5, 3, 2).blur < lit.blur);
});
