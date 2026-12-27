import assert from 'node:assert/strict';
import { test } from 'node:test';

// What settings.ts reads of a browser at load, then a server holding one declared project's metier whose reads of the
// projects end when the test lets them.
const heard: Record<string, (() => void)[]> = {};
const page = { visibilityState: 'visible' };
const comeBack = () => heard.visibilitychange.forEach((run) => run());
const stored = new Map<string, string>();
Object.assign(globalThis, {
  location: new URL('http://localhost/'),
  localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, String(value)), removeItem: (key: string) => stored.delete(key) },
  window: globalThis,
  addEventListener: () => {},
  removeEventListener: () => {},
  document: Object.assign(page, { documentElement: { lang: 'en', dataset: {}, style: {} }, addEventListener: (name: string, run: () => void) => (heard[name] ??= []).push(run), removeEventListener() {}, querySelector: () => null }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', languages: ['en'], userAgent: 'node', platform: 'linux' }, configurable: true });
const ROOT = '/p/assistant';
let metier = 'chef-de-projet';
const held: (() => void)[] = [];
const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async (_path: string, init: RequestInit) => {
  const { verb, args } = JSON.parse(String(init.body));
  if (verb === 'project-setting') {
    metier = args[2];
    return answer({ ok: true });
  }
  if (verb === 'projects') {
    const seen = metier;
    await new Promise<void>((go) => held.push(go));
    return answer({ ok: true, projects: [{ kind: 'declared', path: ROOT, label: 'Assistant', bot_metier: seen }] });
  }
  return answer({ ok: true, settings: [], prefs: {} });
}) as typeof fetch;

// api.ts starts a retry timer at load that nothing stops: unreferenced, it lets the test end on its own.
const browserSetInterval = globalThis.setInterval;
globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => browserSetInterval(...args).unref()) as typeof setInterval;
const { configWrite, loadSettings, projectSettingWrite, settingCall, settings } = await import('./settings.ts');
const { act, toasts } = await import('./api.ts');
globalThis.setInterval = browserSetInterval;
const settle = () => new Promise((go) => setImmediate(go));

test('the metier read back after its write is the one the server holds, even when a read of the projects was under way', { timeout: 10_000 }, async () => {
  const before = loadSettings();
  await settle();
  const field = projectSettingWrite(ROOT, 'PROJECT_BOT_METIER', 'bot_metier');
  assert.equal(await field.write('assistant-perso'), '');
  let got: string | null = null;
  const read = field.read().then((value) => (got = value));
  while (got === null) {
    held.splice(0).forEach((go) => go());
    await settle();
  }
  await Promise.all([before, read]);
  assert.equal(got, 'assistant-perso');
});

// A server the test cuts: while CUT, every request fails as a network the phone lost.
const cutServer = (t: { mock: { method: typeof import('node:test').mock.method } }) => {
  const server = { cut: true, asked: [] as string[] };
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    const { verb } = JSON.parse(String(init.body));
    server.asked.push(verb);
    if (server.cut) throw new TypeError('Load failed');
    return answer({ ok: true, projects: [{ path: ROOT, label: 'Back' }], settings: [{ key: 'OMAC_LANG', value: 'fr' }] });
  });
  return server;
};

test('a background read cut by the phone going to sleep shows no toast, keeps what is shown, and is read again on return (#1973)', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = cutServer(t);
  const known = [{ path: ROOT, label: 'Known' }];
  settings.set({ projects: known, data: null });
  const loading = loadSettings();
  page.visibilityState = 'hidden';
  comeBack();
  await settle();
  assert.deepEqual([settings.get().retrying, settings.get().projects, (toasts.get().list[0]?.text ?? '')], [true, known, '']);
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(server.asked.length, 2, 'nothing is asked while the page is hidden');
  server.cut = false;
  page.visibilityState = 'visible';
  comeBack();
  await loading;
  assert.equal(settings.get().retrying, false);
  assert.equal(settings.get().projects?.[0].label, 'Back');
  assert.equal(settings.get().data?.settings[0].value, 'fr');
  assert.equal((toasts.get().list[0]?.text ?? ''), '');
});

test('on a weak network the read waits 1 s, then 2 s, before asking again (#1973)', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = cutServer(t);
  const loading = loadSettings();
  await settle();
  const rounds: number[] = [];
  for (const wait of [999, 1, 1999, 1]) {
    t.mock.timers.tick(wait);
    await settle();
    rounds.push(server.asked.length / 2);
  }
  assert.deepEqual(rounds, [1, 2, 2, 3]);
  server.cut = false;
  t.mock.timers.tick(4000);
  await loading;
  assert.equal((toasts.get().list[0]?.text ?? ''), '');
});

test('a setting whose write fails still says why, a deadline said once (#1973)', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = cutServer(t);
  assert.equal(await configWrite('OMAC_LANG').write('en'), 'api.no_answer');
  assert.equal(await settingCall('config-set', ['OMAC_LANG', 'en']), null);
  assert.equal((toasts.get().list[0]?.text ?? ''), 'api.no_answer');
  assert.equal(server.asked.length, 2);
  t.mock.method(globalThis, 'fetch', (_path: string, init: RequestInit) => new Promise((_go, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
  const late = settingCall('config-set', ['OMAC_LANG', 'en']);
  t.mock.timers.tick(30_000);
  await late;
  assert.equal((toasts.get().list[0]?.text ?? ''), 'api.deadline');
});

// A phone put away while a request is on its way: the request fails as the browser cuts it, and on return the network is
// still down for DOWN tries. ASKED keeps each body sent.
const awayServer = (t: { mock: { method: typeof import('node:test').mock.method } }, down: number) => {
  const asked: { verb: string; args: string[]; key?: string }[] = [];
  let failures = down;
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (path === '/api/front-trace') return answer({ ok: true });
    asked.push(JSON.parse(String(init.body)));
    if (asked.length === 1) {
      page.visibilityState = 'hidden';
      comeBack();
      throw new DOMException('Fetch is aborted', 'AbortError');
    }
    if (failures-- > 0) throw new TypeError('Load failed');
    return answer({ ok: true, output: 'done', projects: [], settings: [] });
  });
  return asked;
};
const back = async () => {
  page.visibilityState = 'visible';
  comeBack();
  await settle();
};
const wait = async (t: { mock: { timers: { tick: (ms: number) => void } } }, ms: number) => {
  t.mock.timers.tick(ms);
  await settle();
};

test('a setting cut by the phone put away goes again on return, with its key, until the network is back, without a toast (#1990)', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  toasts.set({ list: [] });
  const asked = awayServer(t, 2);
  const writing = settingCall('config-set', ['OMAC_LANG', 'en']);
  await settle();
  await wait(t, 3_600_000);
  assert.equal(asked.length, 1, 'nothing is sent while the page is hidden');
  await back();
  for (const ms of [1000, 2000, 4000]) await wait(t, ms);
  assert.equal((await writing)?.output, 'done');
  assert.equal(asked.length, 4);
  assert.match(asked[0].key ?? '', /^[0-9a-f]{24}$/);
  assert.equal(new Set(asked.map((body) => body.key)).size, 1);
  assert.equal((toasts.get().list[0]?.text ?? ''), '');
});

test('an action cut the same way goes again until the network is back, not once only (#1990)', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  toasts.set({ list: [] });
  const asked = awayServer(t, 2);
  const sent = act('feedback', ['/w/1-x', 'go on']);
  await settle();
  await back();
  for (const ms of [1000, 2000, 4000]) await wait(t, ms);
  assert.equal(await sent, 'done');
  assert.equal(asked.length, 4);
  assert.equal(new Set(asked.map((body) => body.key)).size, 1);
  assert.equal((toasts.get().list[0]?.text ?? ''), '');
});

test('a read cut the same way goes again without a key: its answer is never kept (#1990)', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const asked = awayServer(t, 0);
  const reading = settingCall('project-env-read', [ROOT, '.env']);
  await settle();
  await back();
  await wait(t, 1000);
  assert.ok(await reading);
  assert.deepEqual(asked.map((body) => body.key), [undefined, undefined]);
});

test('a new access is not asked twice: the state is read again instead, without a toast (#1990)', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  toasts.set({ list: [] });
  const asked = awayServer(t, 0);
  const pairing = settingCall('share', ['phone']);
  await settle();
  await back();
  assert.equal(await pairing, null);
  await settle();
  assert.deepEqual(asked.map((body) => body.verb), ['share', 'projects', 'settings']);
  assert.equal((toasts.get().list[0]?.text ?? ''), '');
});

test('after half a day away nothing is sent again: the server forgets a key after a day (#1990)', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const asked = awayServer(t, 0);
  const writing = settingCall('config-set', ['OMAC_LANG', 'en']);
  await settle();
  await wait(t, 13 * 3_600_000);
  await back();
  await wait(t, 1000);
  assert.equal(await writing, null);
  assert.deepEqual(asked.map((body) => body.verb).filter((verb) => verb === 'config-set'), ['config-set']);
});
