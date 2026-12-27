// The cockpit's service worker (packages/cockpit/serve/web/sw.js) in a sandbox: caches and fetch faked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(path.join(import.meta.dirname, '..', 'packages', 'cockpit', 'serve', 'web', 'sw.js'), 'utf8');

function worker(answer, wait = setTimeout) {
  const stored = new Map();
  const cache = {
    put: async (key, response) => stored.set(key, response),
    match: async (key) => stored.get(key)?.clone() ?? null,
    addAll: async () => {},
  };
  const handlers = {};
  const context = {
    URL, Response, Promise, setTimeout: wait, clearTimeout,
    location: { origin: 'http://omac' },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true },
    fetch: async () => answer(),
    self: { addEventListener: (name, handler) => (handlers[name] = handler), registration: {}, clients: { matchAll: async () => [] } },
  };
  const shown = [];
  context.self.registration.showNotification = async (title, options) => shown.push({ title, ...options });
  vm.runInNewContext(SOURCE, context);
  const get = async (pathname, mode = 'no-cors') => {
    let answered;
    handlers.fetch({ request: { method: 'GET', url: `http://omac${pathname}`, mode }, respondWith: (promise) => (answered = promise) });
    return answered;
  };
  const push = async (note) => {
    let done;
    handlers.push({ data: { json: () => note, text: () => JSON.stringify(note) }, waitUntil: (promise) => (done = promise) });
    await done;
  };
  const click = async (card, windows = []) => {
    const opened = [];
    context.self.registration.scope = 'http://omac/';
    context.self.clients = { matchAll: async () => windows, openWindow: async (url) => opened.push(url) };
    let done;
    handlers.notificationclick({ notification: { data: { card }, close: () => {} }, waitUntil: (promise) => (done = promise) });
    await done;
    return opened;
  };
  const badges = [];
  context.self.navigator = { setAppBadge: async (count) => badges.push(count) };
  return { get, stored, setAnswer: (next) => (answer = next), push, shown, click, badges, context };
}

test('an error answer during a rebuild gives the kept page, and is never kept (#613)', async () => {
  const sw = worker(() => new Response('app', { status: 200 }));
  assert.equal(await (await sw.get('/assets/index.js')).text(), 'app');
  sw.setAnswer(() => new Response('Not found', { status: 404 }));
  assert.equal(await (await sw.get('/assets/index.js')).text(), 'app');
  assert.equal(await sw.stored.get('/assets/index.js').clone().text(), 'app');
});

test('the design system\'s page (/demo, #1556) is never kept as the cockpit\'s page', async () => {
  const sw = worker(() => new Response('cockpit', { status: 200 }));
  await (await sw.get('/', 'navigate')).text();
  sw.setAnswer(() => new Response('demo', { status: 200 }));
  for (const page of ['/demo', '/demo/', '/demo#proactive-feed']) await (await sw.get(page, 'navigate'))?.text();
  assert.equal(await sw.stored.get('/').clone().text(), 'cockpit');
});

test('an error answer with nothing kept is still the server\'s answer', async () => {
  const sw = worker(() => new Response('Not found', { status: 404 }));
  const response = await sw.get('/missing.js');
  assert.equal(response.status, 404);
  assert.equal(sw.stored.size, 0);
});

test('a fetch that never answers, with nothing kept, ends in an error in bounded time (#727)', async () => {
  const sw = worker(() => new Promise(() => {}), (run, ms) => setTimeout(run, ms / 1000));
  const started = Date.now();
  const response = await sw.get('/assets/new-hash.js');
  assert.equal(response.type, 'error');
  assert.ok(Date.now() - started < 1000);
});

test('a live activity replaces the notification of its card quietly, and what follows on the card rings', async () => {
  const sw = worker(() => new Response('app'));
  await sw.push({ event: 'live', silent: true, title: 'Shop', body: 'Working for 3 min', card: 'agent|shop-1|/w/shop-1' });
  await sw.push({ event: 'done', title: 'Shop', body: 'shop-1 has finished', card: 'agent|shop-1|/w/shop-1' });
  assert.deepEqual(sw.shown.map(({ tag, silent, renotify }) => ({ tag, silent, renotify })), [
    { tag: 'card:agent|shop-1|/w/shop-1', silent: true, renotify: false },
    { tag: 'card:agent|shop-1|/w/shop-1', silent: false, renotify: true },
  ]);
});

test('a tap on a notification opens its conversation: the cockpit open is told its card, else a new one opens on it (#1367)', async () => {
  const sw = worker(() => new Response('app'));
  const told = [];
  const focused = [];
  const open = { url: 'http://omac/agents', postMessage: (message) => told.push(message), focus: async () => focused.push(true) };
  assert.deepEqual(await sw.click('agent|shop-8|/w/8', [open]), []);
  assert.deepEqual(told.map(({ card, view }) => ({ card, view })), [{ card: 'agent|shop-8|/w/8', view: 'agents' }]);
  assert.equal(focused.length, 1);
  assert.deepEqual(await sw.click('agent|shop-8|/w/8'), [`http://omac/#view=agents&card=${encodeURIComponent('agent|shop-8|/w/8')}`]);
});

test('a notification that rings with no page in sight adds one to the icon\'s number, kept from what the page set; a quiet one or a page in sight adds none', async () => {
  const sw = worker(() => new Response('app'));
  await sw.stored.set('/badge', new Response('2'));
  await sw.push({ event: 'done', title: 'Shop', body: 'shop-1 has finished' });
  await sw.push({ event: 'live', silent: true, title: 'Shop', body: 'Working' });
  await sw.push({ event: 'asks', title: 'Shop', body: 'shop-2 asks' });
  sw.context.self.clients = { matchAll: async () => [{ visibilityState: 'visible' }] };
  await sw.push({ event: 'asks', title: 'Shop', body: 'shop-3 asks' });
  assert.deepEqual(sw.badges, [3, 4]);
});
