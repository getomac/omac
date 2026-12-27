import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pack, type BrowserState } from '@omac/code/browserWire.ts';

const state: BrowserState = { live: 'open', url: '', title: '', who: 'agent', screen: '', noHand: '', doing: null, history: [], size: { width: 1280, height: 720 }, at: 0 };
Object.assign(globalThis, {
  document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
  location: { hash: '', pathname: '/', search: '', href: 'http://localhost/' }, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
  createImageBitmap: async () => ({ close() {} }),
});
// The client's own clocks would keep this process alive.
const every = globalThis.setInterval;
Object.assign(globalThis, { window: globalThis, setInterval: (run: () => void, ms: number) => every(run, ms).unref() });
const { LiveBrowser, SILENT_MS } = await import('./browserLive.ts');

const settled = async () => {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve));
};

// The Core as this screen reaches it: the answers it opened, and what the screen said.
function core() {
  const opened: ReadableStreamDefaultController<Uint8Array>[] = [];
  const said: any[] = [];
  const links: string[] = [];
  const net = { up: true };
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      said.push(JSON.parse(String(init.body)));
      return new Response('{}', { status: net.up ? 200 : 502 });
    }
    return new Response(new ReadableStream({
      start(controller) {
        opened.push(controller);
        init.signal!.addEventListener('abort', () => controller.error(new Error('aborted')));
      },
    }));
  }) as typeof fetch;
  const frame = (n: number) => opened[opened.length - 1].enqueue(pack({ type: 'frame', n, width: 1280, height: 720 }, new Uint8Array([1])));
  const browser = new LiveBrowser('/w/shop/12-code', { width: 800, height: 600, density: 2 }, { changed: (live) => void links.push(live.link), picture: () => undefined });
  return { opened, said, links, net, frame, browser };
}

test('a network that dies without a word is said after two beats, then the page comes back by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { opened, links, frame, browser } = core();
  await settled();
  opened[0].enqueue(pack({ type: 'state', state }));
  frame(1);
  await settled();
  assert.equal(links[links.length - 1], 'live');
  t.mock.timers.tick(SILENT_MS - 1);
  opened[0].enqueue(pack({ type: 'beat' }));
  await settled();
  t.mock.timers.tick(SILENT_MS - 1);
  await settled();
  assert.equal(links[links.length - 1], 'live');
  t.mock.timers.tick(1);
  await settled();
  assert.equal(links[links.length - 1], 'cut');
  t.mock.timers.tick(1000);
  await settled();
  assert.equal(opened.length, 2);
  frame(2);
  await settled();
  assert.equal(links[links.length - 1], 'live');
  browser.close();
});

test('what this screen saw is said again when the request failed, or the Core would send no more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { said, net, frame, browser } = core();
  await settled();
  net.up = false;
  frame(7);
  await settled();
  t.mock.timers.tick(1000);
  await settled();
  net.up = true;
  t.mock.timers.tick(1000);
  await settled();
  t.mock.timers.tick(60_000 - SILENT_MS);
  await settled();
  assert.deepEqual(said.map((one) => one.seen), [7, 7]);
  browser.close();
});
