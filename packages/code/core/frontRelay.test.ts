import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelay, farRelay, listenerSource, RELAYS, relayKey, relayPort, withListener } from './frontRelay.ts';

const TAG = '<script src="/__omac/listener.js" async></script>';

test('the listener goes after <head>, else before the first tag, once', () => {
  assert.equal(withListener('<html><head lang="x"><title>a</title></head></html>'), `<html><head lang="x">${TAG}<title>a</title></head></html>`);
  assert.equal(withListener('<!doctype html><body>a</body>'), `${TAG}<!doctype html><body>a</body>`);
  assert.equal(withListener('plain'), `plain${TAG}`);
  assert.equal(withListener(withListener('<head></head>')), `<head>${TAG}</head>`);
});

test('the relay port is the front port plus 20000, none past 65535', () => {
  assert.equal(relayPort(5173), 25173);
  assert.equal(relayPort(45535), 65535);
  assert.equal(relayPort(45536), null);
  assert.equal(relayPort(0), null);
});

test('the key is one per port and goes into the listener', () => {
  assert.notEqual(relayKey(5173), relayKey(5174));
  assert.equal(relayKey(5173), relayKey(5173));
  assert.ok(listenerSource(relayKey(5173), "var KEY = '__OMAC_KEY__';").includes(relayKey(5173)));
});

const listen = (server: http.Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
const get = (port: number, url: string, headers: http.OutgoingHttpHeaders = {}) =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    http.get({ port, host: '127.0.0.1', path: url, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    }).on('error', reject);
  });

test('the relay adds the listener to HTML only, and passes the rest and the Host through', async (t) => {
  const seen: string[] = [];
  const front = http.createServer((req, res) => {
    seen.push(String(req.headers.host));
    if (req.url === '/app.js') return void res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('console.log(1)');
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "script-src 'self'" }).end('<html><head></head><body>hi</body></html>');
  });
  const frontPort = await listen(front);
  const relay = createRelay(frontPort);
  const relayListening = await listen(relay);
  t.after(() => {
    relay.closeAllConnections();
    relay.close();
    front.closeAllConnections();
    front.close();
  });
  const page = await get(relayListening, '/', { Accept: 'text/html', Host: 'machine.ts.net:15173' });
  assert.ok(page.body.includes(TAG));
  assert.equal(page.headers['content-security-policy'], "script-src 'self'");
  assert.equal(page.headers['content-length'], String(Buffer.byteLength(page.body)));
  assert.equal(seen.at(-1), 'machine.ts.net:15173');
  const script = await get(relayListening, '/app.js');
  assert.equal(script.body, 'console.log(1)');
  const listener = await get(relayListening, '/__omac/listener.js');
  assert.ok(listener.body.includes(relayKey(frontPort)));
  assert.equal(listener.headers['cache-control'], 'no-store');
  assert.equal((await get(relayListening, '/__omac/ping')).body, 'omac-relay');
  for (const asset of ['/__omac/picker.js', '/__omac/finder.js', '/__omac/html-to-image.js']) assert.equal((await get(relayListening, asset)).status, 200, asset);
});

test('a page asked while the dev server is down gets a page that reloads itself, a script a 502, and health says which hop answers', async (t) => {
  const gone = http.createServer();
  const frontPort = await listen(gone);
  await new Promise<void>((resolve) => gone.close(() => resolve()));
  const relay = createRelay(frontPort);
  const relayListening = await listen(relay);
  t.after(() => {
    relay.closeAllConnections();
    relay.close();
  });
  const page = await get(relayListening, '/', { Accept: 'text/html,application/xhtml+xml' });
  assert.equal(page.status, 503);
  assert.match(page.body, /http-equiv="refresh" content="2"/);
  assert.equal(page.headers['retry-after'], '2');
  assert.equal((await get(relayListening, '/app.js')).status, 502);
  assert.deepEqual(JSON.parse((await get(relayListening, '/__omac/health')).body), { relay: 'omac-relay', port: frontPort, front: 'down' });
  const front = http.createServer((_req, res) => res.end('up'));
  await new Promise<void>((resolve) => front.listen(frontPort, '127.0.0.1', () => resolve()));
  t.after(() => {
    front.closeAllConnections();
    front.close();
  });
  assert.equal(JSON.parse((await get(relayListening, '/__omac/health')).body).front, 'up');
  assert.equal((await get(relayListening, '/', { Accept: 'text/html' })).body, 'up');
});

test('a relay whose port is held is said once and tried again later, not at every pass', async (t) => {
  const holder = http.createServer();
  const relayListening = await listen(holder);
  const front = relayListening - 20000;
  t.after(() => {
    RELAYS.closeAll();
    holder.close();
  });
  if (front <= 0) return t.skip('the port the system gave is below 20001');
  RELAYS.sync([front], 1_000_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(String(RELAYS.refused(front)), /EADDRINUSE/);
  assert.equal(RELAYS.has(front), false);
  RELAYS.sync([front], 1_000_000 + 1000);
  assert.equal(RELAYS.has(front), false);
  RELAYS.sync([], 1_000_000 + 2000);
  assert.equal(RELAYS.refused(front), null);
});

test('the cockpit reads the key and the port of a relay held by another machine, and nothing of a page that is no relay', async (t) => {
  const relay = createRelay(5173);
  const at = await listen(relay);
  const other = http.createServer((_req, res) => void res.end("var KEY = 'nothing';"));
  const elsewhere = await listen(other);
  t.after(() => {
    for (const server of [relay, other]) {
      server.closeAllConnections();
      server.close();
    }
  });
  assert.deepEqual(await farRelay(`http://127.0.0.1:${at}/admin`), { key: relayKey(5173), port: '5173' });
  assert.deepEqual(await farRelay(`http://127.0.0.1:${elsewhere}/`), { key: '', port: '' });
  assert.deepEqual(await farRelay('not an address'), { key: '', port: '' });
});

const LISTENER = fs.readFileSync(new URL('../serve/relay/listener.js', import.meta.url), 'utf8');

// The listener in a page framed by the cockpit: what it says, what it is told, and where the page goes.
function framed({ navigation = true } = {}) {
  const said: any[] = [];
  const went: string[] = [];
  const hears: Record<string, ((event: any) => void)[]> = {};
  const moved: (() => void)[] = [];
  const clock: (() => void)[] = [];
  const parent = { postMessage: (message: any, origin: string) => said.push({ ...message, origin }) };
  const location = { href: 'http://localhost:23001/lamps', origin: 'http://localhost:23001', assign: (href: string) => went.push(href), reload: () => went.push('reload') };
  const step = (way: string) => () => {
    went.push(way);
    return { committed: Promise.reject(new Error('given up')), finished: Promise.reject(new Error('given up')) };
  };
  const nav = { canGoBack: false, canGoForward: false, back: step('back'), forward: step('forward'), addEventListener: (_type: string, hear: () => void) => moved.push(hear) };
  const window: any = { parent, innerWidth: 800, addEventListener: (type: string, hear: (event: any) => void) => (hears[type] ??= []).push(hear), ...(navigation && { navigation: nav }) };
  vm.runInNewContext(listenerSource('the-key', LISTENER), { window, location, URL, JSON, setInterval: (run: () => void) => clock.push(run) });
  const tell = (data: object, key = 'the-key') => hears.message.forEach((hear) => hear({ source: parent, origin: 'https://cockpit.example', data: { omac: 'cockpit', key, ...data } }));
  return { said, went, nav, location, moved, clock, tell };
}

test('a page says each address it goes to without a reload, to the cockpit that has the key only', () => {
  for (const navigation of [true, false]) {
    const { said, nav, location, moved, clock, tell } = framed({ navigation });
    tell({ type: 'ping' }, 'another key');
    assert.equal(moved.length + clock.length, 0, 'inert without the key');
    tell({ type: 'ping' });
    location.href = 'http://localhost:23001/cart';
    nav.canGoBack = true;
    for (const run of [...moved, ...clock]) {
      run();
      run();
    }
    const at = said.filter((one) => one.type === 'at');
    assert.deepEqual(at.map((one) => [one.href, one.back, one.origin]), [
      ['http://localhost:23001/lamps', false, 'https://cockpit.example'],
      ['http://localhost:23001/cart', navigation, 'https://cockpit.example'],
    ]);
  }
});

test('the cockpit moves the page on its own site only, and never by a history that is not the frame\'s', () => {
  const { went, nav, tell } = framed();
  tell({ type: 'go', href: 'http://localhost:23001/cart' }, 'another key');
  tell({ type: 'go', href: 'https://evil.example/' });
  tell({ type: 'go', href: 'javascript:alert(1)' });
  tell({ type: 'back' });
  assert.deepEqual(went, []);
  nav.canGoBack = true;
  tell({ type: 'go', href: 'http://localhost:23001/cart' });
  tell({ type: 'back' });
  tell({ type: 'reload' });
  assert.deepEqual(went, ['http://localhost:23001/cart', 'back', 'reload']);
  const old = framed({ navigation: false });
  old.tell({ type: 'back' });
  assert.deepEqual(old.went, []);
});
