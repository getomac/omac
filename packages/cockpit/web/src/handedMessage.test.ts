import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';

const requireHere = createRequire(import.meta.url);
const NOW = 1795400000;
const HOUR = 3600;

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

// Each state of a message handed to a companion, as /api/triage gives it, and where To do puts it.
const handed = { root: '/demo/agency', source: 'gmail', externalId: 'thread', link: '', subject: 'A message', lastFrom: '', addressed: 'to', summary: '', at: NOW - HOUR, verdict: 'decide', confidence: 0.9, category: '', reason: '', settledBy: 'route', handedTo: '/demo/client', handedAt: NOW - HOUR, deliveredAt: NOW - HOUR, updated: NOW - HOUR };
const CASES = [
  { state: 'handed', item: { ...handed, state: 'handed', deliveredAt: null }, shown: 'nowhere' },
  { state: 'preparing', item: { ...handed, state: 'handed' }, shown: 'nowhere' },
  { state: 'back', item: { ...handed, state: 'back' }, shown: 'waiting' },
  { state: 'lost', item: { ...handed, state: 'back', deliveredAt: null }, shown: 'waiting' },
  { state: 'none', item: { ...handed, state: 'prepared', settledBy: 'companion', verdict: 'inform' }, shown: 'done' },
  { state: 'waiting', item: { ...handed, state: 'prepared', deliveredAt: null }, shown: 'done' },
];

// The real entries of To do (Todo.tsx) for each item alone, then ordered by the feed: what waits, what is done, the badge.
const FEEDS = `
import { todoEntries } from ${JSON.stringify(join(import.meta.dirname, 'Todo.tsx'))};
import { todoFeed } from ${JSON.stringify(join(import.meta.dirname, 'todo.ts'))};
const feeds = ${JSON.stringify(CASES.map((one) => one.item))}.map((item) => {
  const entries = todoEntries({ proposals: { proposals: [], kinds: {} }, points: [], decided: {}, tasks: [], items: new Map([[1, { id: 1, ...item }]]), added: [], now: ${NOW}, deciders: {} });
  const { feed, done, pending } = todoFeed(entries, [], ${NOW});
  return { entries: entries.length, waiting: feed.length, done: done.length, badge: pending };
});
process.stdout.write(JSON.stringify(feeds), () => process.exit(0));
`;

test('a message handed to a companion enters To do and its badge only once left without an answer, not while it is prepared (#1984)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omac-handed-message-'));
  try {
    const out = join(dir, 'feeds.cjs');
    await build({
      stdin: { contents: FEEDS, resolveDir: import.meta.dirname, loader: 'tsx' },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent', loader: { '.css': 'empty' }, banner: { js: BROWSER_GLOBALS },
      plugins: [{ name: 'react-of-checkout', setup: (builder) => builder.onResolve({ filter: /^(react|react-dom|scheduler|@tanstack\/react-query)(\/.*)?$/ }, (args) => ({ path: requireHere.resolve(args.path), external: true })) }],
    });
    const feeds = JSON.parse(execFileSync(process.execPath, [out], { encoding: 'utf8', timeout: 20_000, env: { PATH: process.env.PATH, TZ: 'Europe/Paris' } }));
    const expected = { nowhere: { entries: 0, waiting: 0, done: 0, badge: 0 }, waiting: { entries: 1, waiting: 1, done: 0, badge: 1 }, done: { entries: 1, waiting: 0, done: 1, badge: 0 } };
    assert.deepEqual(CASES.map((one, at) => [one.state, feeds[at]]), CASES.map((one) => [one.state, expected[one.shown as keyof typeof expected]]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
