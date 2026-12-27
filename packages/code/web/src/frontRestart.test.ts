import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { type Plugin, build } from 'esbuild';

const requireHere = createRequire(import.meta.url);
// React from this checkout, required by its absolute path: the bundle runs from a temporary directory.
const reactOfCheckout: Plugin = {
  name: 'react-of-checkout',
  setup(builder) {
    builder.onResolve({ filter: /^(react|react-dom|scheduler)(\/.*)?$/ }, (args) => ({ path: requireHere.resolve(args.path), external: true }));
  },
};

const RENDER_BOUND_MS = 5000;

const BROWSER_GLOBALS = `
const stored = new Map();
globalThis.location = new URL('http://localhost/');
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: (key) => stored.delete(key) };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.window = globalThis;
globalThis.document = { documentElement: { lang: 'en', dataset: {}, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null, getElementById: () => null };
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', languages: ['en'], userAgent: 'node', platform: 'linux' }, configurable: true });
`;

// The server's render has no portal: what goes elsewhere in the page is left out.
const NO_PORTAL = `require(${JSON.stringify(requireHere.resolve('react-dom'))}).createPortal = () => null;`;

// The project's page on a phone, and the Browser tab of a task whose site runs (#1810): framed, refused by the page, and while its launch is under way.
const RENDER = `
import { parentPort } from 'node:worker_threads';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BrowserTab } from ${JSON.stringify(join(import.meta.dirname, 'BrowserTab.tsx'))};
import { projectHomeDemos } from ${JSON.stringify(join(import.meta.dirname, 'ProjectHome.demo.tsx'))};
const tab = (state, busy) => renderToStaticMarkup(createElement(BrowserTab, { task: { path: '/w/shop', front: 'http://localhost:3000/', port: '3000' }, here: true, known: null, calls: false, front: { state, site: { url: 'http://localhost:3000/', frame: 'http://localhost:23000/', port: '3000' }, relayKey: 'key', launch() {}, retry() {}, busy, there: true } }));
parentPort.postMessage({ live: tab({ kind: 'live', block: '' }, false), refused: tab({ kind: 'live', block: 'refused' }, false), busy: tab({ kind: 'live', block: '' }, true), phone: renderToStaticMarkup(projectHomeDemos.find((one) => one.id === 'project-home-phone-background').render()) });
`;

async function rendered(): Promise<{ live: string; refused: string; busy: string; phone: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'omac-front-restart-'));
  try {
    const out = join(dir, 'render.cjs');
    await build({
      stdin: { contents: RENDER, resolveDir: import.meta.dirname, loader: 'tsx' },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent',
      loader: { '.css': 'empty' }, plugins: [reactOfCheckout], banner: { js: BROWSER_GLOBALS + NO_PORTAL },
    });
    const worker = new Worker(out);
    try {
      return await new Promise((resolve, reject) => {
        const bound = setTimeout(() => reject(new Error(`the tab did not render within ${RENDER_BOUND_MS} ms`)), RENDER_BOUND_MS);
        worker.once('message', (html) => { clearTimeout(bound); resolve(html); });
        worker.once('error', (error) => { clearTimeout(bound); reject(error); });
      });
    } finally {
      await worker.terminate();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const restart = (html: string) => /<button[^>]*aria-label="(?:Restart the site|browser\.restart)"[^>]*>/.exec(html)?.[0] ?? '';

test('a running site offers Restart in its bar, framed or not, disabled while its launch is under way (#1810)', async () => {
  const { live, refused, busy } = await rendered();
  assert.ok(restart(live), 'live: the button is there');
  assert.doesNotMatch(restart(live), /disabled/);
  assert.match(live, /<iframe[^>]*src="http:\/\/localhost:23000\/"/);
  assert.doesNotMatch(refused, /<iframe/);
  assert.ok(restart(refused), 'a front this page cannot frame restarts too');
  assert.match(restart(busy), /disabled/);
});

test("on a phone, the threads' list has one bar: the project's, with the companion's state and its fresh start", async () => {
  const { phone } = await rendered();
  assert.match(phone, /class="home-chat listed/, 'the list is what shows');
  const bars = phone.match(/<header[^>]*class="(?:view-bar|thi-bar)[\s\S]*?<\/header>/g) ?? [];
  assert.equal(bars.length, 1);
  assert.match(bars[0], /thi-now/);
  assert.match(bars[0], /class="[^"]*fresh ring/);
});
