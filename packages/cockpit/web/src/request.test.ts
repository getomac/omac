import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeadlineError, type FetchTrace, InterruptedError, type Page, UnreachedError, request } from './request.ts';

const shown = (state = { visible: true, hides: 0, shownAt: 0 }): Page & { state: typeof state } => ({
  state,
  visible: () => state.visible,
  hides: () => state.hides,
  shownAt: () => state.shownAt,
});

// A fetch that never answers, and fails as WebKit does when its signal is aborted: an AbortError, « Fetch is aborted ».
const hanging = (name = 'AbortError') => ((_path: string, init: RequestInit) =>
  new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Fetch is aborted', name))))) as unknown as typeof fetch;

const ask = (fetchImpl: typeof fetch, page: Page, traces: FetchTrace[] = []) =>
  request(fetchImpl, '/api/transcript?path=/w/x', { method: 'GET', deadlineMs: 10000, page, init: {}, onFailure: (trace) => traces.push(trace) });

test('our deadline passing ends as DeadlineError, whether the browser says AbortError (Safari) or TimeoutError', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const name of ['AbortError', 'TimeoutError']) {
    const traces: FetchTrace[] = [];
    const asked = ask(hanging(name), shown(), traces);
    t.mock.timers.tick(10000);
    await assert.rejects(asked, DeadlineError);
    assert.equal(traces[0].kind, 'deadline');
    assert.equal(traces[0].ms, 10000);
  }
});

test('a request the browser aborts while the page went to the background is interrupted, not an error to show', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 50000 });
  const page = shown({ visible: true, hides: 0, shownAt: 49000 });
  let fail: (error: Error) => void = () => {};
  const fetchImpl = (() => new Promise((_resolve, reject) => (fail = reject))) as unknown as typeof fetch;
  const traces: FetchTrace[] = [];
  const asked = ask(fetchImpl, page, traces);
  page.state.hides = 1;
  page.state.visible = false;
  t.mock.timers.tick(2500);
  fail(new DOMException('Fetch is aborted', 'AbortError'));
  const error = await asked.catch((caught) => caught);
  assert.ok(error instanceof InterruptedError);
  assert.doesNotMatch(error.message, /Fetch is aborted/);
  assert.deepEqual(traces, [{ route: '/api/transcript', method: 'GET', ms: 2500, name: 'AbortError', kind: 'interrupted', visibility: 'hidden', shownMs: 3500 }]);
});

test('the failure of an action or a setting names its verb, never its arguments (#1990)', async () => {
  const traces: FetchTrace[] = [];
  const cut = (() => Promise.reject(new TypeError('Load failed'))) as unknown as typeof fetch;
  await assert.rejects(request(cut, '/api/settings', { method: 'POST', deadlineMs: 30000, page: shown(), verb: 'config-set',
    init: { body: JSON.stringify({ verb: 'config-set', args: ['OMAC_LANG', 'private'] }) }, onFailure: (trace) => traces.push(trace) }));
  assert.equal(traces[0].verb, 'config-set');
  assert.doesNotMatch(JSON.stringify(traces), /OMAC_LANG|private/);
});

test('a request that slept with the page is interrupted, even when its deadline goes off once back (#1973)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const slept = shown();
  const traces: FetchTrace[] = [];
  const asked = ask(hanging(), slept, traces);
  slept.state.hides = 1;
  t.mock.timers.tick(10000);
  await assert.rejects(asked, InterruptedError);
  assert.equal(traces[0].kind, 'interrupted');
  const begunHidden = shown({ visible: false, hides: 1, shownAt: 0 });
  const second = ask(hanging(), begunHidden);
  begunHidden.state.visible = true;
  t.mock.timers.tick(10000);
  await assert.rejects(second, InterruptedError);
});

test('a network failure while the page was hidden and back is interrupted too (Safari says « Load failed »)', async () => {
  const page = shown();
  const fetchImpl = (() => {
    page.state.hides += 1;
    return Promise.reject(new TypeError('Load failed'));
  }) as unknown as typeof fetch;
  await assert.rejects(ask(fetchImpl, page), InterruptedError);
});

test('a network failure with the page shown is UnreachedError, in OMAC\'s words', async () => {
  const error = await ask((() => Promise.reject(new TypeError('Load failed'))) as unknown as typeof fetch, shown()).catch((caught) => caught);
  assert.ok(error instanceof UnreachedError);
  assert.doesNotMatch(error.message, /Load failed/);
});

test('an answer whose body is cut while read is classified the same way', async () => {
  const page = shown();
  const fetchImpl = (() => Promise.resolve({ status: 200, json: () => {
    page.state.hides += 1;
    return Promise.reject(new DOMException('Fetch is aborted', 'AbortError'));
  } })) as unknown as typeof fetch;
  await assert.rejects(ask(fetchImpl, page), InterruptedError);
});

test('an answer is given back with its status; a 401 unread', async () => {
  const answering = (status: number) => (() => Promise.resolve({ status, json: () => Promise.resolve({ ok: true }) })) as unknown as typeof fetch;
  assert.deepEqual(await ask(answering(200), shown()), { status: 200, data: { ok: true } });
  assert.deepEqual(await ask(answering(401), shown()), { status: 401, data: undefined });
});
