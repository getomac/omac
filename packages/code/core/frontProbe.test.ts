import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameable, listed, probeFront } from './frontProbe.ts';

test('a front is framed unless it forbids it', () => {
  assert.equal(frameable(new Headers()), true);
  assert.equal(frameable(new Headers({ 'X-Frame-Options': 'SAMEORIGIN' })), false);
  assert.equal(frameable(new Headers({ 'X-Frame-Options': 'deny' })), false);
  assert.equal(frameable(new Headers({ 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'" })), false);
  assert.equal(frameable(new Headers({ 'Content-Security-Policy': 'frame-ancestors *' })), true);
  assert.equal(frameable(new Headers({ 'Content-Security-Policy': "default-src 'self'" })), true);
});

test('a front that does not answer is neither reachable nor framed; an untrusted certificate still answers', async () => {
  const refused = (async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); }) as typeof fetch;
  assert.deepEqual(await probeFront('http://localhost:1/', refused), { reachable: false, frameable: false });
  const selfSigned = (async () => { throw new TypeError('fetch failed', { cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } }); }) as typeof fetch;
  assert.deepEqual(await probeFront('https://localhost:1/', selfSigned), { reachable: true, frameable: true });
  const denied = (async () => new Response('', { headers: { 'X-Frame-Options': 'DENY' } })) as typeof fetch;
  assert.deepEqual(await probeFront('http://localhost:1/', denied), { reachable: true, frameable: false });
});

test('a listener counts for the checkout it was started in, not for a sibling whose name starts the same', () => {
  const listeners = '412\t3000\tnode\t/w/shop-12/web\n77\t5432\tpostgres\t/var/lib\n';
  assert.equal(listed(listeners, '/w/shop-12'), true);
  assert.equal(listed(listeners, '/w/shop-1'), false);
  assert.equal(listed('', '/w/shop-12'), false);
});
