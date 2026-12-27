import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import fs from 'node:fs';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { actionsFor, devices, keySet, send, setBadge, subscribe, unsubscribe } from './apns.ts';

const KEY_ID = 'ABC123DEFG';
const TEAM_ID = 'TEAM456XYZ';
const token = (fill: string) => fill.repeat(64);

// A .p8 as Apple gives it, then as a one-line masked field flattens it.
function appleKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  return { pem, flat: pem.replace(/\n/g, ''), publicKey };
}

type Seen = { headers: http2.IncomingHttpHeaders; body: any };

// A local APNs: answers each device token with what ANSWERS says (200 by default), keeps what it was sent.
async function fakeApns(answers: Record<string, [number, string?]> = {}) {
  const seen: Seen[] = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => {
      seen.push({ headers, body: JSON.parse(Buffer.concat(chunks).toString() || '{}') });
      const device = String(headers[':path']).split('/').pop() ?? '';
      const [status, reason] = answers[device] ?? [200];
      stream.respond({ ':status': status });
      stream.end(reason ? JSON.stringify({ reason }) : '');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, origin, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const note = (extra: Record<string, unknown> = {}) => Buffer.from(JSON.stringify({ event: 'blocked', title: 'omac', body: 'Waits on you', card: 'agent|a1|/w/one', ...extra }));

test('the key from Settings is kept armoured and private, and anything else is refused', () => {
  const state = tempDir('omac-apns-');
  const { flat } = appleKey();
  assert.throws(() => keySet(state, KEY_ID, TEAM_ID, 'not a key'), RangeError);
  assert.throws(() => keySet(state, 'short', TEAM_ID, flat), RangeError);
  const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  assert.throws(() => keySet(state, KEY_ID, TEAM_ID, rsa), RangeError);
  keySet(state, KEY_ID, TEAM_ID, flat);
  const kept = fs.readFileSync(path.join(state, 'apns.key'), 'utf8');
  assert.match(kept, /^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----\n$/);
  assert.equal(fs.statSync(path.join(state, 'apns.key')).mode & 0o777, 0o600);
});

test('devices are checked, replaced by token, capped, and dropped with their cockpit device', async () => {
  const state = tempDir('omac-apns-');
  await assert.rejects(() => subscribe(state, { token: 'zz', environment: 'production' }, 'iPhone', 'one'), RangeError);
  await assert.rejects(() => subscribe(state, { token: token('a'), environment: 'staging' }, 'iPhone', 'one'), RangeError);
  assert.equal(await subscribe(state, { token: token('a'), environment: 'production' }, 'iPhone', 'one'), 1);
  assert.equal(await subscribe(state, { token: token('b'), environment: 'sandbox' }, 'iPad', 'two'), 2);
  assert.equal(await subscribe(state, { token: token('a'), environment: 'production' }, 'iPhone', 'one'), 2);
  assert.equal(fs.statSync(path.join(state, 'apns.tsv')).mode & 0o777, 0o600);
  for (let i = 0; i < 18; i++) await subscribe(state, { token: i.toString(16).padStart(64, 'c'), environment: 'production' }, 'iPhone', 'many');
  await assert.rejects(() => subscribe(state, { token: token('d'), environment: 'production' }, 'iPhone', 'more'), RangeError);
  assert.equal(await unsubscribe(state, new Set(), new Set(['many', 'two'])), 1);
  assert.equal(await unsubscribe(state, new Set([token('a')])), 0);
});

test('a send is signed for APNs, with its topic, type, card and badge', async () => {
  const state = tempDir('omac-apns-');
  const { flat, publicKey } = appleKey();
  keySet(state, KEY_ID, TEAM_ID, flat);
  await subscribe(state, { token: token('a'), environment: 'production' }, 'iPhone', 'one');
  await setBadge(state, 'one', 2);
  const apns = await fakeApns();
  try {
    assert.equal(await send(state, note(), { origin: apns.origin }), 0);
    assert.equal(await send(state, note({ title: 'Again' }), { origin: apns.origin }), 0);
  } finally {
    await apns.close();
  }
  const [first, second] = apns.seen;
  assert.equal(first.headers[':method'], 'POST');
  assert.equal(first.headers[':path'], `/3/device/${token('a')}`);
  assert.equal(first.headers['apns-topic'], 'com.omasuite.omac');
  assert.equal(first.headers['apns-push-type'], 'alert');
  assert.equal(first.headers['apns-priority'], '10');
  assert.match(String(first.headers['apns-collapse-id']), /^[0-9a-f]{32}$/);
  assert.deepEqual(first.body.aps.alert, { title: 'omac', body: 'Waits on you' });
  assert.equal(first.body.aps.sound, 'default');
  assert.equal(first.body.aps.badge, 3);
  assert.equal(second.body.aps.badge, 4);
  assert.equal(first.body.card, 'agent|a1|/w/one');
  assert.equal(first.body.event, 'blocked');
  // ES256, as Apple checks it: our team, our key, and one token for both sends (APNs refuses a new one under 20 min).
  const [jwt, again] = apns.seen.map((seen) => String(seen.headers.authorization).replace(/^bearer /, ''));
  assert.equal(jwt, again);
  const [header, claims, signature] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), { alg: 'ES256', kid: KEY_ID });
  const said = JSON.parse(Buffer.from(claims, 'base64url').toString());
  assert.equal(said.iss, TEAM_ID);
  assert.ok(Math.abs(said.iat - Date.now() / 1000) < 60);
  assert.ok(verify('sha256', Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  assert.equal(devices(state)[0].badge, '4');
});

test('a token APNs refuses is dropped, a failure is reported and kept', async () => {
  const state = tempDir('omac-apns-');
  keySet(state, KEY_ID, TEAM_ID, appleKey().flat);
  await subscribe(state, { token: token('a'), environment: 'production' }, 'iPhone', 'one');
  await subscribe(state, { token: token('b'), environment: 'production' }, 'iPhone', 'two');
  await subscribe(state, { token: token('c'), environment: 'production' }, 'iPad', 'three');
  await subscribe(state, { token: token('d'), environment: 'production' }, 'iPad', 'four');
  const apns = await fakeApns({ [token('a')]: [410, 'Unregistered'], [token('b')]: [400, 'BadDeviceToken'], [token('c')]: [500, 'InternalServerError'] });
  const printed: string[] = [];
  const log = console.log;
  console.log = (line: string) => printed.push(line);
  let code: number;
  try {
    code = await send(state, note(), { origin: apns.origin });
  } finally {
    console.log = log;
    await apns.close();
  }
  assert.equal(code, 1);
  assert.match(printed.join('\n'), /iPad: HTTP 500 InternalServerError/);
  assert.deepEqual(devices(state).map((row) => row.token), [token('c'), token('d')]);
});

test('without a key or a device nothing is sent, and the live line stays on Web Push', async () => {
  const state = tempDir('omac-apns-');
  const apns = await fakeApns();
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(await send(state, note(), { origin: apns.origin }), 1);
    await subscribe(state, { token: token('a'), environment: 'production' }, 'iPhone', 'one');
    assert.equal(await send(state, note(), { origin: apns.origin }), 1);
    keySet(state, KEY_ID, TEAM_ID, appleKey().flat);
    assert.equal(await send(state, note({ event: 'live', silent: true }), { origin: apns.origin }), 0);
  } finally {
    console.log = log;
    await apns.close();
  }
  assert.equal(apns.seen.length, 0);
});

const LABELS = { accept: 'Accept', refuse: 'Refuse', send_back: 'Send back', reply: 'Reply', send: 'Send', placeholder: 'Your answer', failed: 'Not sent: open the app' };
const pending = (kind: string) => () => ({ kind, state: 'pending' });

// The buttons are the card's, decided here: each sends the request the card's own button sends (#1830).
test('a proposal waiting gets Accept and Refuse, through the card’s own route', () => {
  const { actions, category } = actionsFor({ event: 'inbox', card: 'inbox|proposal-12', labels: LABELS }, pending('mail'));
  assert.deepEqual(actions.map((action) => [action.title, action.auth ?? false, action.destructive ?? false, action.input ?? null]),
    [['Accept', true, false, null], ['Refuse', false, true, null]]);
  assert.deepEqual(actions.map((action) => action.request), [
    { path: '/api/agent-proposals/answer', body: { id: 12, decision: 'accept' } },
    { path: '/api/agent-proposals/answer', body: { id: 12, decision: 'refuse' } },
  ]);
  assert.match(category, /^omac\.[0-9a-f]{12}$/);
  assert.equal(actionsFor({ event: 'inbox', card: 'inbox|proposal-12', labels: LABELS }, pending('merge')).actions[1].input?.button, 'Send');
  assert.deepEqual(actionsFor({ event: 'inbox', card: 'inbox|proposal-12', labels: LABELS }, pending('merge')).actions[1].request.body, { id: 12, decision: 'refuse', reply: '{{text}}' });
  assert.deepEqual(actionsFor({ event: 'inbox', card: 'inbox|proposal-12', labels: LABELS }, () => ({ kind: 'mail', state: 'done' })).actions, []);
  assert.deepEqual(actionsFor({ event: 'inbox', card: 'inbox|proposal-12', labels: LABELS }, pending('manual')).actions, []);
  assert.deepEqual(actionsFor({ event: 'inbox', card: 'inbox|7', labels: LABELS }, pending('mail')).actions, []);
});

test('an agent’s question gets its options as buttons, four at most, and a reply', () => {
  const asked = (options: string[]) => actionsFor({ event: 'blocked', card: 'agent|a1|/w/one', options, labels: LABELS }, () => null).actions;
  const three = asked(['main', 'next', 'a new branch']);
  assert.deepEqual(three.map((action) => action.title), ['main', 'next', 'a new branch', 'Reply']);
  assert.deepEqual(three[1].request, { path: '/api/act', body: { verb: 'reply', args: ['a1', 'next'], key: '{{key}}' } });
  assert.deepEqual(three[3].input, { button: 'Send', placeholder: 'Your answer' });
  assert.deepEqual(three[3].request.body, { verb: 'reply', args: ['a1', '{{text}}'], key: '{{key}}' });
  const point = actionsFor({ event: 'point', card: 'agent|a1|/w/one', options: ['main', 'next'], labels: LABELS }, () => null).actions;
  assert.deepEqual(point.map((action) => action.title), ['main', 'next', 'Reply'], "a task's point of To do (#1900) has them too");
  const detailed = asked(['Wait for #2022 (recommended): I start again from main', 'Reopen #2022: all in the same PR']);
  assert.deepEqual(detailed.map((action) => action.title), ['Wait for #2022', 'Reopen #2022', 'Reply'], 'a button carries the short choice (#2028)');
  assert.deepEqual(detailed[0].request.body.args, ['a1', 'Wait for #2022 (recommended): I start again from main'], 'its tap sends the whole option');
  assert.deepEqual(asked(['Wait: a day', 'Wait: a week']).map((action) => action.title), ['Wait: a day', 'Wait: a week', 'Reply'], 'two buttons never read the same');
  assert.deepEqual(asked(['a', 'b', 'c', 'd', 'e', 'f']).map((action) => action.title), ['Reply']);
  assert.notEqual(actionsFor({ event: 'blocked', card: 'agent|a1|/w/one', options: ['x'], labels: LABELS }, () => null).category,
    actionsFor({ event: 'blocked', card: 'agent|a1|/w/one', options: ['y'], labels: LABELS }, () => null).category);
});

test('an agent that finished gets a reply to its task, and a job or a PR no button', () => {
  const done = actionsFor({ event: 'done', card: 'agent|a1|/w/one', labels: LABELS }, () => null).actions;
  assert.deepEqual(done.map((action) => action.request.body), [{ verb: 'feedback', args: ['/w/one', '{{text}}'], chat: true, key: '{{key}}' }]);
  assert.deepEqual(actionsFor({ event: 'blocked', card: 'agent|-|/w/one', labels: LABELS }, () => null).actions[0].request.body.verb, 'feedback');
  for (const [event, card] of [['job-done', '/w/one'], ['ci', 'pr|4|/w/one|ci'], ['blocked', 'settings|agents'], ['done', 'agent|a1|']]) {
    assert.deepEqual(actionsFor({ event, card, labels: LABELS }, () => null).actions, [], card);
  }
  assert.deepEqual(actionsFor({ event: 'done', card: 'agent|a1|/w/one' }, () => null).actions, []);
});

test('the actions ride in the notification, with the category the extension registers', async () => {
  const state = tempDir('omac-apns-');
  keySet(state, KEY_ID, TEAM_ID, appleKey().flat);
  await subscribe(state, { token: token('a'), environment: 'production' }, 'iPhone', 'one');
  const apns = await fakeApns();
  try {
    assert.equal(await send(state, note({ options: ['yes', 'no'], labels: LABELS }), { origin: apns.origin }), 0);
  } finally {
    await apns.close();
  }
  const { body } = apns.seen[0];
  assert.equal(body.aps['mutable-content'], 1);
  assert.match(body.aps.category, /^omac\./);
  assert.deepEqual(body.omac.actions.map((action: { title: string }) => action.title), ['yes', 'no', 'Reply']);
  assert.equal(body.omac.failed, 'Not sent: open the app');
  assert.equal(body.options, undefined);
  assert.equal(body.labels, undefined);
});

test('two sends at once count two on the badge, and a reason Apple would not word stays out of the log', async (t) => {
  const state = tempDir('omac-apns-');
  keySet(state, KEY_ID, TEAM_ID, appleKey().flat);
  await subscribe(state, { token: token('a'), environment: 'production' }, 'iPhone', 'one');
  await subscribe(state, { token: token('b'), environment: 'production' }, 'iPad', 'two');
  const secret = 'tok_FAKE_0123456789';
  const apns = await fakeApns({ [token('b')]: [500, `failed for ${secret}`] });
  const printed: string[] = [];
  t.mock.method(console, 'log', (line: string) => printed.push(line));
  try {
    await Promise.all([send(state, note(), { origin: apns.origin }), send(state, note({ title: 'Again' }), { origin: apns.origin })]);
  } finally {
    t.mock.restoreAll();
    await apns.close();
  }
  const badges = apns.seen.filter((request) => String(request.headers[':path']).endsWith(token('a'))).map((request) => request.body.aps.badge);
  assert.deepEqual(badges.sort(), [1, 2]);
  assert.equal(devices(state).find((row) => row.token === token('a'))?.badge, '2');
  assert.match(printed.join('\n'), /iPad: HTTP 500/);
  assert.doesNotMatch(printed.join('\n'), new RegExp(secret));
});
