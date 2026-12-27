import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BrowserState } from '@omac/code/browserWire.ts';
import { AFTER_PRESS_MS, AFTER_WHEEL_MS, LeavingGesture, addressHere, agentPlace, gestureLeaves, inFrame, leftAt, modeShown, pathOn, pillOf, saidAddress, type Site } from './browserMode.ts';

const site: Site = { url: 'https://mini.tail.ts.net:13001/', frame: 'http://localhost:23001/', port: '3001' };

test('an address of the site is the same page on each side, another port or site is not', () => {
  for (const origin of ['http://localhost:3001', 'http://127.0.0.1:3001', 'https://mini.tail.ts.net:13001', 'http://localhost:23001']) {
    assert.equal(pathOn(`${origin}/fr/cart?step=2#pay`, site), '/fr/cart?step=2#pay', origin);
    assert.equal(saidAddress(`${origin}/fr/cart`, site), 'localhost:3001/fr/cart', origin);
  }
  for (const other of ['http://localhost:4000/fr/cart', 'https://preprod.example.com:3001/fr/cart', 'https://mini.tail.ts.net/fr/cart', 'about:blank', '']) assert.equal(pathOn(other, site), null, other);
  assert.equal(pathOn('http://localhost/', { url: '', frame: '', port: '' }), null);
  assert.equal(inFrame('/fr/cart?step=2', site), 'http://localhost:23001/fr/cart?step=2');
  // A path that looks like a host stays on the site.
  assert.equal(new URL(inFrame(pathOn('http://localhost:3001//evil.example/a', site)!, site)).host, 'localhost:23001');
  assert.equal(agentPlace('http://localhost:3001/fr/cart?step=2', site), '/fr/cart');
  assert.equal(agentPlace('https://preprod.example.com/a', site), 'preprod.example.com');
  assert.equal(agentPlace('about:blank', site), '');
});

test('the page opens in my browser only where I can reach it', () => {
  const [near, away] = [{ here: true, locally: true }, { here: false, locally: false }];
  assert.equal(addressHere('http://localhost:3001/cart?step=2', site, away), 'https://mini.tail.ts.net:13001/cart?step=2');
  assert.equal(addressHere('http://localhost:23001/cart', site, away), 'https://mini.tail.ts.net:13001/cart');
  assert.equal(addressHere('http://localhost:4000/cart', site, away), '');
  assert.equal(addressHere('http://localhost:4000/cart', site, near), 'http://localhost:4000/cart');
  assert.equal(addressHere('http://localhost:3001/cart', { ...site, url: 'http://localhost:3001/' }, away), '');
  assert.equal(addressHere('https://preprod.example.com/a', site, away), 'https://preprod.example.com/a');
  assert.equal(addressHere('about:blank', site, near), '');
});

test('the tab opens on my page, on the agent\'s only when I ask or have no site', () => {
  assert.equal(modeShown('page', { hasSite: true, hasBrowser: true }), 'page');
  assert.equal(modeShown('follow', { hasSite: true, hasBrowser: true }), 'follow');
  assert.equal(modeShown('follow', { hasSite: true, hasBrowser: false }), 'page');
  assert.equal(modeShown('page', { hasSite: false, hasBrowser: true }), 'follow');
});

test('a gesture leaves the agent\'s page, never with the hand nor on a lost link', () => {
  for (const shown of ['agent', 'thinks', 'over', 'calls', 'opening', 'asleep', 'closed', 'elsewhere'] as const) assert.equal(gestureLeaves(shown, true), true, shown);
  for (const shown of ['mine', 'asked', 'cut', 'offline'] as const) assert.equal(gestureLeaves(shown, true), false, shown);
  assert.equal(gestureLeaves('agent', false), false);
});

test('leaving goes to the agent\'s address, and touches nothing when I am there or cannot be', () => {
  assert.deepEqual(leftAt('http://localhost:3001/cart', 'http://localhost:23001/lamps', site), { go: 'http://localhost:23001/cart', elsewhere: false });
  assert.deepEqual(leftAt('http://localhost:3001/cart', 'http://localhost:23001/cart', site), { go: '', elsewhere: false });
  assert.deepEqual(leftAt('http://localhost:3001/cart?a=1', 'http://localhost:23001/cart', site), { go: 'http://localhost:23001/cart?a=1', elsewhere: false });
  assert.deepEqual(leftAt('http://localhost:3001/cart', 'http://localhost:23001/cart?a=1', site, true), { go: '', elsewhere: false });
  assert.deepEqual(leftAt('https://preprod.example.com/a', 'http://localhost:23001/cart', site), { go: '', elsewhere: true });
  assert.deepEqual(leftAt('about:blank', 'http://localhost:23001/cart', site), { go: '', elsewhere: false });
});

test('the pages stay covered until the gesture that leaves is over', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let over = 0;
  const gesture = new LeavingGesture(() => over++);
  gesture.press();
  t.mock.timers.tick(60_000);
  gesture.release();
  t.mock.timers.tick(AFTER_PRESS_MS - 1);
  assert.equal(over, 0, 'its click may still come');
  t.mock.timers.tick(1);
  assert.equal(over, 1);
  for (let turn = 0; turn < 20; turn++) {
    gesture.wheel();
    t.mock.timers.tick(AFTER_WHEEL_MS - 1);
  }
  assert.equal(over, 1, 'the wheel goes on');
  t.mock.timers.tick(1);
  assert.equal(over, 2);
});

test('the pill says where the agent is and what a click shows', () => {
  const at = (state: Partial<BrowserState> = {}) => ({ live: 'open', url: 'http://localhost:3001/fr/cart', who: 'agent', ...state }) as BrowserState;
  const said = (state: BrowserState | null, more: Partial<Parameters<typeof pillOf>[1]> = {}) => {
    const { says, where, does, busy } = pillOf(state, { mode: 'page', hasSite: true, site, ...more });
    return [says, where, does, busy];
  };
  assert.deepEqual(said(null), ['none', '', '', false]);
  assert.deepEqual(said(at(), { working: true }), ['on', '/fr/cart', 'follow', true]);
  assert.deepEqual(said(at({ cut: true }), { working: true }), ['on', '/fr/cart', 'follow', false]);
  assert.deepEqual(said(at(), { calls: true }), ['calls', '/fr/cart', 'follow', false]);
  assert.deepEqual(said(at(), { stopped: true }), ['site', '/fr/cart', 'follow', false]);
  assert.deepEqual(said(at({ url: 'https://preprod.example.com/a' }), { stopped: true }), ['on', 'preprod.example.com', 'follow', false]);
  assert.deepEqual(said(at({ live: 'closed', asleep: true })), ['asleep', '/fr/cart', 'see', false]);
  assert.deepEqual(said(at({ live: 'closed' })), ['closed', '/fr/cart', 'see', false]);
  assert.deepEqual(said(at(), { mode: 'follow' }), ['following', '/fr/cart', 'quit', false]);
  assert.deepEqual(said(at({ live: 'closed' }), { mode: 'follow' }), ['last', '/fr/cart', 'quit', false]);
  assert.deepEqual(said(at(), { mode: 'follow', mine: true }), ['mine', '/fr/cart', '', false]);
  assert.deepEqual(said(at(), { mode: 'follow', hasSite: false }), ['following', '/fr/cart', '', false]);
});
