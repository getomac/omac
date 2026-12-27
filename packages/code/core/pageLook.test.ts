import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageLook } from './pageLook.ts';

test('a page is seen by what it shows, never by its code alone', () => {
  assert.equal(pageLook('<html><head><title>Shop</title></head><body><h1>Shop</h1></body></html>'), 'ok');
  assert.equal(pageLook('<body><div id="root"><img src="/logo.png"></div></body>'), 'ok');
  assert.equal(pageLook('<html><head><title>Shop</title></head><body><div id="root"></div><script>render()</script><noscript>Turn JavaScript on</noscript></body></html>'), 'empty');
  assert.equal(pageLook('<body><div id="root"></div></body><vite-error-overlay></vite-error-overlay>'), 'broken');
  assert.equal(pageLook(''), 'empty');
});
