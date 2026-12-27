import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Task } from '@omac/cockpit/web/types.ts';

// The modules poll from their load (api.ts, live.ts, optimistic.ts): their timers must not keep the test alive.
const setIntervalOf = globalThis.setInterval;
globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => setIntervalOf(...args).unref()) as typeof setInterval;

const stored = new Map<string, string>();
const answers: (() => Response | Promise<Response>)[] = [];
const sent: string[] = [];
Object.assign(globalThis, {
  window: globalThis,
  location: new URL('http://localhost/'),
  localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, String(v)), removeItem: (k: string) => stored.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  document: { visibilityState: 'visible', documentElement: { lang: 'fr', dataset: {}, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
  addEventListener() {},
  removeEventListener() {},
  fetch: async (_url: string, init: { body: string }) => {
    sent.push((JSON.parse(init.body) as { args: string[] }).args[1]);
    return answers.shift()!();
  },
});

const { sendChat } = await import('./chatSend.ts');
const { resend, sendDraft } = await import('@omac/cockpit/web/attaching.ts');
const { setAttached, setDraft, setPending, ui } = await import('@omac/cockpit/web/ui.ts');

const PATH = '/w/shop';
const task = { path: PATH, root: PATH, stage: 'working' } as unknown as Task;
const send = (text: string) => sendChat(task, text);
const failed = () => Response.json({ error: 'server error' }, { status: 500 });
const taken = () => Response.json({ ok: true, output: '' });
const draft = () => ui.get().drafts[PATH];
const lost = () => (ui.get().pending[PATH] ?? []).filter((message) => message.state === 'lost').map((message) => message.text);

beforeEach(() => {
  setPending(PATH, []);
  setDraft(PATH, '');
  setAttached(PATH, []);
  sent.length = 0;
});

test('a refused message sent again from the chat leaves the field it was given back to', async () => {
  answers.push(failed, taken);
  await sendDraft(PATH, 'fix the footer', send);
  assert.equal(draft(), 'fix the footer');
  assert.deepEqual(lost(), ['fix the footer']);
  setPending(PATH, []);
  await resend(PATH, 'fix the footer', send);
  assert.equal(draft(), '');
  assert.deepEqual(sent, ['fix the footer', 'fix the footer']);
});

test('its files leave the field with it', async () => {
  answers.push(failed, taken);
  setAttached(PATH, [{ id: 'f', name: 'a.png', image: true, state: 'ready', line: 'Image: /up/a.png' }]);
  await sendDraft(PATH, 'look', send);
  assert.equal(ui.get().attached[PATH].length, 1);
  await resend(PATH, 'look\nImage: /up/a.png', send);
  assert.equal(draft(), '');
  assert.equal(ui.get().attached[PATH].length, 0);
});

test('what you typed since stays in the field, before the resend or while it goes', async () => {
  answers.push(taken, () => {
    setDraft(PATH, 'and the header');
    return taken();
  });
  setDraft(PATH, 'another thing');
  await resend(PATH, 'fix the footer', send);
  assert.equal(draft(), 'another thing');
  setDraft(PATH, 'fix the footer');
  await resend(PATH, 'fix the footer', send);
  assert.equal(draft(), 'and the header');
});

test('refused again, the message comes back to the field', async () => {
  answers.push(failed);
  setDraft(PATH, 'fix the footer');
  await resend(PATH, 'fix the footer', send);
  assert.equal(draft(), 'fix the footer');
});

test('sent from the field, the message leaves no copy to resend', async () => {
  answers.push(failed, taken);
  await sendDraft(PATH, 'fix the footer', send);
  // Two sends of the same millisecond would share their id.
  setPending(PATH, ui.get().pending[PATH].map((message) => ({ ...message, id: 'first' })));
  await sendDraft(PATH, 'fix the footer', send);
  assert.deepEqual(lost(), []);
});

test('an answer awaited whole says what became of it, however late: refused after the wait, it is no success', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let refuse = () => {};
  answers.push(() => new Promise((done) => (refuse = () => done(failed()))));
  let said: boolean | undefined;
  const whole = sendChat(task, 'By mail', undefined, { whole: true }).then((done) => (said = done));
  await new Promise((done) => setImmediate(done));
  context.mock.timers.tick(30_000);
  await new Promise((done) => setImmediate(done));
  assert.equal(said, undefined);
  refuse();
  await whole;
  assert.equal(said, false);
});
