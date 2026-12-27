import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@omac/base/tempdir.ts';
import { askDelivery, deliveryOf, freeSession, takeDeliveryRequests, testsUnconfirmed, type Prepared } from './deliver.ts';

test('the requests of a stop are taken once, one per worktree, the last asked', () => {
  const dir = tempDir('omac-deliver-');
  fs.writeFileSync(path.join(dir, '1.request'), '/w/shop/a\t1000\n');
  fs.writeFileSync(path.join(dir, '2.request'), '/w/shop/b\t-\n');
  fs.writeFileSync(path.join(dir, 'other.txt'), 'kept');
  const taken = takeDeliveryRequests(dir);
  assert.deepEqual(taken.map((request) => [request.path, request.asked]).sort(), [['/w/shop/a', '1000'], ['/w/shop/b', '0']]);
  assert.deepEqual([takeDeliveryRequests(dir), fs.readdirSync(dir)], [[], ['other.txt']]);
  assert.deepEqual(takeDeliveryRequests(path.join(dir, 'missing')), []);
});

test('a delivery the loop asks is the request the server takes, asked again the last ask stands', () => {
  const dir = path.join(tempDir('omac-deliver-'), 'deliver');
  askDelivery(dir, '/w/shop/a', '900');
  askDelivery(dir, '/w/shop/a', '1000');
  askDelivery(dir, '/w/shop/b', 'x');
  assert.deepEqual(takeDeliveryRequests(dir).map((request) => [request.path, request.asked]).sort(), [['/w/shop/a', '1000'], ['/w/shop/b', '0']]);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the request of a task set aside (paused) is taken but never delivered', () => {
  const dir = tempDir('omac-deliver-');
  fs.writeFileSync(path.join(dir, '1.request'), '/w/shop/a\t0\n');
  fs.writeFileSync(path.join(dir, '2.request'), '/w/shop/b\t0\n');
  assert.deepEqual(takeDeliveryRequests(dir, (worktree) => worktree === '/w/shop/a').map((request) => request.path), ['/w/shop/b']);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the request of a free session is taken but never delivered; a task started in code still is', () => {
  const dir = tempDir('omac-deliver-');
  fs.writeFileSync(path.join(dir, '1.request'), '/w/shop/free\t0\n');
  fs.writeFileSync(path.join(dir, '2.request'), '/w/shop/12-task\t0\n');
  const tasks = [{ path: '/w/shop/free', mode: 'free' }, { path: '/w/shop/12-task', mode: 'code' }];
  assert.deepEqual(takeDeliveryRequests(dir, (worktree) => freeSession(tasks, worktree)).map((request) => request.path), ['/w/shop/12-task']);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the tests leave the commit unconfirmed when omac\'s own run did not pass, else when the agent\'s failed or is stale', () => {
  assert.equal(testsUnconfirmed({ omac: { passed: false }, agent: { ok: true, stale: false } }), true);
  assert.equal(testsUnconfirmed({ omac: { passed: true }, agent: { ok: false, stale: false } }), false);
  assert.equal(testsUnconfirmed({ omac: null, agent: { ok: false, stale: false } }), true);
  assert.equal(testsUnconfirmed({ omac: null, agent: { ok: true, stale: true } }), true);
  assert.equal(testsUnconfirmed({ omac: null, agent: { ok: true, stale: false } }), false);
  assert.equal(testsUnconfirmed({ omac: null, agent: null }), false);
});

test('a delivery ships whatever the tests say, and goes to review when they leave it unconfirmed', () => {
  const prepared: Prepared = { outcome: 'ready', loop: true, reported: true, status: 'done', summary: 'Done', last: 'ok' };
  assert.deepEqual(deliveryOf(prepared, true), { delivered: true, needsReview: true, reported: true, status: 'done', summary: 'Done', last: 'ok', loop: true });
  assert.equal(deliveryOf(prepared, false).needsReview, false);
});
