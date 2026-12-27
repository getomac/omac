import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guardedPage } from './pageView.ts';

test('a page gets its policy and the cockpit look first, after its doctype', () => {
  const page = guardedPage('<!DOCTYPE html><html><body>chart</body></html>', { '--ink': '#111' }, true);
  assert.match(page, /^<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
  assert.match(page, /:root \{ color-scheme: dark; --ink: #111; \}<\/style><html><body>chart/);
  assert.match(guardedPage('<p>x</p>', {}, false), /^<meta http-equiv="Content-Security-Policy"[^>]*><style>:root \{ color-scheme: light;  \}<\/style><p>x<\/p>$/);
});
