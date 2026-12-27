import assert from 'node:assert/strict';
import { test } from 'node:test';

// The modules poll from their load (api.ts, live.ts, optimistic.ts): their timers must not keep the test alive.
const setIntervalOf = globalThis.setInterval;
globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => setIntervalOf(...args).unref()) as typeof setInterval;

const stored = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  location: new URL('http://localhost/'),
  localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, String(v)), removeItem: (k: string) => stored.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  document: { documentElement: { lang: 'fr', dataset: {}, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
  addEventListener() {},
  removeEventListener() {},
});

test('a job started from an action leaves the operations panel closed: the user opens it when they want', async () => {
  const { noticeJobs } = await import('./jobNotices.ts');
  const { ui } = await import('@omac/cockpit/web/ui.ts');
  const running = { id: 'j1', kind: 'act', verb: 'start', state: 'running', started: 1, root: '/w', path: '/w/a' } as never;
  noticeJobs([], [running]);
  assert.equal(ui.get().panel, '');
});

test('a job that fails says nothing on screen, whether its card moved or not: the panel stays closed and holds the reason', async () => {
  const { noticeJobs } = await import('./jobNotices.ts');
  const { ui } = await import('@omac/cockpit/web/ui.ts');
  const { toasts } = await import('@omac/cockpit/web/api.ts');
  for (const verb of ['start', 'ship']) {
    const running = { id: `f-${verb}`, kind: 'act', verb, state: 'running', started: 1, root: '/w', path: '/w/a' } as never;
    const failed = { ...(running as object), state: 'failed', finished: Date.now() / 1000, reason: 'boom' } as never;
    noticeJobs([], [running]);
    noticeJobs([running], [failed]);
    assert.deepEqual(toasts.get().list, [], verb);
    assert.equal(ui.get().panel, '', verb);
  }
});
