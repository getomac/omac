import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
    builder.onResolve({ filter: /^(react|react-dom|scheduler|@tanstack\/react-query)(\/.*)?$/ }, (args) => ({ path: requireHere.resolve(args.path), external: true }));
  },
};

const RENDER_BOUND_MS = 5000;

// The English catalogue, as the server gives it: the card's words are the user's, not the keys.
const catalog = () => {
  const text: Record<string, string> = {};
  for (const line of readFileSync(join(import.meta.dirname, '../../../../i18n/en.tsv'), 'utf8').split('\n')) {
    const tab = line.indexOf('\t');
    if (!line.startsWith('#') && tab > 0) text[line.slice(0, tab)] = line.slice(tab + 1).replace(/\\n/g, '\n');
  }
  return { lang: 'en', text };
};

const BROWSER_GLOBALS = `
const stored = new Map();
globalThis.location = new URL('http://localhost/');
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: (key) => stored.delete(key) };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.window = globalThis;
globalThis.document = { documentElement: { lang: 'en', dataset: {}, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', languages: ['en'], userAgent: 'node', platform: 'linux' }, configurable: true });
`;

// A pending card of each kind the user meets (a hand action, a merge, a task), and one already answered, on its own.
const RENDER = (words: unknown) => `
import { parentPort } from 'node:worker_threads';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { loadCatalog } from ${JSON.stringify(join(import.meta.dirname, 'i18n.ts'))};
import { ProposalCard } from ${JSON.stringify(join(import.meta.dirname, 'ProposalCard.tsx'))};
globalThis.fetch = async () => ({ json: async () => (${JSON.stringify(words)}) });
loadCatalog().then(() => {
const base = { root: '/demo', path: '', source: '', proposed: null, result: '', by: '', created: 1795400000, answered: null, ranAt: null, group: '', why: 'Because.' };
const proposals = [
  { ...base, id: 489, kind: 'manual', fields: { action: 'Sign in', where: 'the console', steps: '1. Open https://example.com/shop in private\\n2. Sign in' }, state: 'pending' },
  { ...base, id: 476, kind: 'merge', fields: { pr: '12' }, state: 'pending' },
  { ...base, id: 12, kind: 'task', fields: { title: 'Fix it' }, state: 'done', by: 'you', answered: 1795400100 },
];
const source = { useProposals: () => ({ proposals, kinds: {} }), load: async () => ({ proposals, kinds: {} }), answer: async () => [], acceptGroup: async () => [] };
const client = new QueryClient();
const html = proposals.map((one) => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ProposalCard, { id: one.id, source }))));
parentPort.postMessage(html);
});
`;

async function rendered(): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'omac-proposal-number-'));
  try {
    const out = join(dir, 'render.cjs');
    await build({
      stdin: { contents: RENDER(catalog()), resolveDir: import.meta.dirname, loader: 'tsx' },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent',
      loader: { '.css': 'empty' }, plugins: [reactOfCheckout], banner: { js: BROWSER_GLOBALS },
    });
    const worker = new Worker(out);
    try {
      return await new Promise((resolve, reject) => {
        const bound = setTimeout(() => reject(new Error(`the cards did not render within ${RENDER_BOUND_MS} ms`)), RENDER_BOUND_MS);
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

test('a proposal card shows its id, the number the agents quote (« proposal 489 »), in its head beside its label (#1858)', async () => {
  const [manual, merge, answered] = await rendered();
  assert.match(manual, /class="decision-head">.*<span class="proposal-number" title="Card 489, the number agents quote">No\. 489<\/span>/);
  assert.match(merge, /<span class="proposal-number"[^>]*>No\. 476<\/span>/);
  assert.match(answered, /<span class="proposal-number"[^>]*>No\. 12<\/span>/, 'an answered card keeps its number');
});

test('a step of an action by hand keeps its link in its sentence: the list lays out the number and one block, not each piece', async () => {
  const [manual] = await rendered();
  assert.match(manual, /<li><div>Open <a [^>]*href="https:\/\/example\.com\/shop"[^>]*>.*?<\/a> in private<\/div><\/li>/);
});
