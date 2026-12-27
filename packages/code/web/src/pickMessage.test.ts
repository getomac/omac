import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Pick, pickMessage } from './pickMessage.ts';

const one = (request: string, shot?: string): Pick => ({
  request,
  shot,
  pick: {
    selector: 'main > h1.title', tag: 'h1', text: 'Welcome', attributes: { id: 'hero', 'data-testid': 'hero-title' }, path: 'body > main > h1.title',
    styles: { 'font-size': '32px', color: 'rgb(0, 0, 0)' }, rect: { x: 10.4, y: 20.6, width: 300.2, height: 40 },
    href: 'https://m.ts.net:15173/', viewport: { width: 390, height: 800, ratio: 3 },
  },
});

test('one element: selector, text, attributes, size, url, width and the request', () => {
  const text = pickMessage([one('Make it bigger', '/state/picks/a.png')], { view: 'phone', width: 390, href: 'https://m.ts.net:15173/' });
  assert.match(text, /^On the running page https:\/\/m\.ts\.net:15173\/ \(Mobile view, 390 px wide\), an element was pointed at:/);
  assert.match(text, /1\. Make it bigger/);
  assert.match(text, /Selector: `main > h1\.title`/);
  assert.match(text, /<h1> `Welcome`, 300×40 px at 10,21/);
  assert.match(text, /Attributes: id="hero" data-testid="hero-title"/);
  assert.match(text, /Screenshot of the area: \/state\/picks\/a\.png/);
});

test('several elements go in one message, numbered, with Desktop for a wide view', () => {
  const text = pickMessage([one('a'), one('b')], { view: 'desktop', width: 1280, href: 'http://localhost:5173/' });
  assert.match(text, /Desktop view, 1280 px wide\), 2 elements were pointed at/);
  assert.match(text, /\n2\. b/);
  assert.doesNotMatch(text, /Screenshot/);
});

test('nothing pointed at, no message; a backtick in the text does not break the quote', () => {
  assert.equal(pickMessage([], { view: 'desktop', width: 1, href: '' }), '');
  const entry = one('x');
  entry.pick.text = 'a `b`';
  assert.match(pickMessage([entry], { view: 'desktop', width: 1, href: '' }), /`a 'b'`/);
});
