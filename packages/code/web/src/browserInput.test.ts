import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BrowserState, Input } from '@omac/code/browserWire.ts';
import { batchOf, frameState, joinInputs, keyOf, pieces, type Live } from './browserInput.ts';

const plain = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };

test('a letter, an accent and a paste are the field\'s; a key alone and a shortcut are pressed on the page', () => {
  assert.equal(keyOf({ ...plain, key: 'a' }), '');
  assert.equal(keyOf({ ...plain, key: 'Dead' }), '');
  assert.equal(keyOf({ ...plain, metaKey: true, key: 'v' }), '');
  assert.equal(keyOf({ ...plain, metaKey: true, key: 'a' }), 'ControlOrMeta+a');
  assert.equal(keyOf({ ...plain, ctrlKey: true, shiftKey: true, key: 'Z' }), 'ControlOrMeta+Shift+z');
  assert.equal(keyOf({ ...plain, shiftKey: true, key: 'Tab' }), 'Shift+Tab');
  assert.equal(keyOf({ ...plain, key: 'Shift' }), '');
});

test('moves and wheels waiting become one, and nothing passes before a click', () => {
  const move = (x: number): Input => ({ kind: 'move', x, y: 0 });
  const down: Input = { kind: 'down', x: 1, y: 0, button: 'left', count: 1 };
  const wheel: Input = { kind: 'wheel', x: 1, y: 0, dx: 0, dy: 10 };
  const all = [move(1), move(2), down, move(3), wheel, wheel].reduce(joinInputs, [] as Input[]);
  assert.deepEqual(all, [move(2), down, move(3), { ...wheel, dy: 20 }]);
});

test('a long paste arrives whole, in requests the server takes', () => {
  const text = 'é"\\'.repeat(9000);
  let waiting = pieces(text).reduce(joinInputs, [] as Input[]);
  let arrived = '';
  while (waiting.length) {
    const sent = waiting.slice(0, batchOf(waiting));
    assert.ok(Buffer.byteLength(JSON.stringify(sent)) < 300_000);
    arrived += sent.map((input) => (input.kind === 'text' ? input.text : '')).join('');
    waiting = waiting.slice(sent.length);
  }
  assert.equal(arrived, text);
});

test('the hand is mine on this screen only, and a lost link is said before all', () => {
  const live = (state: Partial<BrowserState>, link: Live['link'] = 'live'): Live => ({ link, state: { who: 'agent', screen: '', ...state } as BrowserState, cursor: null });
  assert.equal(frameState(live({ who: 'user', screen: 'me' }), { screen: 'me' }), 'mine');
  assert.equal(frameState(live({ who: 'user', screen: 'phone' }), { screen: 'me' }), 'elsewhere');
  assert.equal(frameState(live({ who: 'user', screen: 'me' }, 'cut'), { screen: 'me' }), 'cut');
  assert.equal(frameState(live({}, 'cut'), { offline: true }), 'offline');
  assert.equal(frameState(live({}), { calls: true }), 'calls');
  assert.equal(frameState(live({}), { acts: true }), 'agent');
  assert.equal(frameState(live({})), 'thinks');
  assert.equal(frameState(live({}), { working: false }), 'over');
  assert.equal(frameState(live({ asleep: true }, 'closed')), 'asleep');
});
