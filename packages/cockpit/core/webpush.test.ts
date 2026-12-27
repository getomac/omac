import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createDecipheriv, createECDH, createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, verify } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import webpush from 'web-push';
import { keySet as apnsKeySet, subscribe as apnsSubscribe } from './apns.ts';
import { liveSet } from './apnsLive.ts';
import { devices, publicKey, pushOptions, recipients, send, subscribe, unsubscribe } from './webpush.ts';

const b64 = (text: string) => Buffer.from(text, 'base64url');

// What the push service gets for a device: the message encrypted for it (RFC 8291, aes128gcm),
// signed with omac's own VAPID key (RFC 8292).
test('a device decrypts the message, and the push service checks it is signed with our key', () => {
  const state = tempDir('omac-webpush-');
  const ours = publicKey(state);
  const device = createECDH('prime256v1');
  device.generateKeys();
  const auth = Buffer.alloc(16, 7);
  const message = Buffer.from(JSON.stringify({ title: 'Done', body: 'The review is ready' }));
  const subscription = { endpoint: 'https://push.example/a', keys: { p256dh: device.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  const request = webpush.generateRequestDetails(subscription, message, pushOptions(state));
  const body = Buffer.from(request.body as Buffer);
  const salt = body.subarray(0, 16);
  const senderPublic = body.subarray(21, 21 + body[20]);
  const ikm = Buffer.from(hkdfSync('sha256', device.computeSecret(senderPublic), auth,
    Buffer.concat([Buffer.from('WebPush: info\0'), device.getPublicKey(), senderPublic]), 32));
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const record = body.subarray(21 + senderPublic.length);
  const decipher = createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAuthTag(record.subarray(-16));
  const plain = Buffer.concat([decipher.update(record.subarray(0, -16)), decipher.final()]);
  assert.deepEqual(plain.subarray(0, message.length), message);
  assert.equal(plain[message.length], 2);

  const headers = request.headers as Record<string, string>;
  assert.equal(headers['Content-Encoding'], 'aes128gcm');
  assert.equal(headers.Urgency, 'high');
  const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.Authorization) ?? [];
  assert.equal(k, ours);
  const [head, claims, signature] = jwt.split('.');
  assert.equal(JSON.parse(b64(claims).toString()).aud, 'https://push.example');
  const verifier = createPublicKey(createPrivateKey(fs.readFileSync(path.join(state, 'webpush.key'))));
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: verifier, dsaEncoding: 'ieee-p1363' }, b64(signature)));
});

test('subscriptions are checked, replaced by endpoint and dropped with their device', async () => {
  const state = tempDir('omac-webpush-');
  const key = (size: number) => Buffer.alloc(size, 4).toString('base64url');
  const subscription = (endpoint: string) => ({ endpoint, keys: { p256dh: key(65), auth: key(16) } });
  await assert.rejects(() => subscribe(state, { endpoint: 'http://push.example/a', keys: {} }, 'iPad', 'one'), RangeError);
  assert.equal(await subscribe(state, subscription('https://push.example/a'), 'iPad', 'one'), 1);
  assert.equal(await subscribe(state, subscription('https://push.example/b'), 'iPhone', 'two'), 2);
  assert.equal(await subscribe(state, subscription('https://push.example/a'), 'iPad', 'one'), 2);
  assert.equal(fs.statSync(path.join(state, 'webpush.tsv')).mode & 0o777, 0o600);
  assert.equal(await unsubscribe(state, new Set(), new Set(['two'])), 1);
  assert.deepEqual(devices(state).map((row) => row.endpoint), ['https://push.example/a']);
});

test('the VAPID key is made once, 65 raw bytes, private to its owner', () => {
  const state = tempDir('omac-webpush-');
  const first = publicKey(state);
  assert.equal(b64(first).length, 65);
  assert.equal(publicKey(state), first);
  assert.equal(fs.statSync(path.join(state, 'webpush.key')).mode & 0o777, 0o600);
});

test('the command runs through a symlinked checkout, as lib/phone.sh calls it from OMAC_HOME', async () => {
  const state = tempDir('omac-webpush-');
  const key = (size: number) => Buffer.alloc(size, 4).toString('base64url');
  await subscribe(state, { endpoint: 'https://push.example/a', keys: { p256dh: key(65), auth: key(16) } }, 'iPhone', 'one');
  const linked = path.join(tempDir('omac-home-'), 'core');
  fs.symlinkSync(import.meta.dirname, linked);
  const run = spawnSync(process.execPath, [path.join(linked, 'webpush.ts'), 'count', state], { encoding: 'utf8' });
  assert.equal(run.stdout.trim(), '1');
});

// The PWA and the app on one iPhone (#1830): the app's APNs takes the notifications, the PWA's Web Push keeps quiet but
// for the live line while the app shows no live activities; a PWA elsewhere (an Android, a Mac) is not touched.
test('the PWA of a phone the app gets notifications on stays quiet, but for the live line', async () => {
  const state = tempDir('omac-webpush-');
  const key = (size: number) => Buffer.alloc(size, 4).toString('base64url');
  const pwa = (endpoint: string, label: string) => subscribe(state, { endpoint, keys: { p256dh: key(65), auth: key(16) } }, label, label);
  await pwa('https://web.push.apple.com/iphone', 'iPhone');
  await pwa('https://web.push.apple.com/mac', 'Mac');
  await pwa('https://fcm.googleapis.com/android', 'Android');
  const reached = (note: object) => recipients(state, Buffer.from(JSON.stringify(note))).map((row) => row.label);
  assert.deepEqual(reached({ event: 'blocked' }), ['iPhone', 'Mac', 'Android']);
  apnsKeySet(state, 'ABC123DEFG', 'TEAM456XYZ', generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
  await apnsSubscribe(state, { token: 'a'.repeat(64), environment: 'production' }, 'iPhone', 'app');
  assert.deepEqual(reached({ event: 'blocked' }), ['Mac', 'Android']);
  assert.deepEqual(reached({ event: 'live', silent: true }), ['iPhone', 'Mac', 'Android']);
  // Its live activities on (#1834), with iOS's push-to-start token: the live line leaves the PWA too.
  await liveSet(state, 'a'.repeat(64), true, '5'.repeat(64));
  assert.deepEqual(reached({ event: 'live', silent: true }), ['Mac', 'Android']);
  await liveSet(state, 'a'.repeat(64), false);
  assert.deepEqual(reached({ event: 'live', silent: true }), ['iPhone', 'Mac', 'Android']);
});

const anySubscription = (endpoint: string) => ({ endpoint, keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 4).toString('base64url') } });

test('a read error other than a missing file keeps every device subscribed', async (t) => {
  const state = tempDir('omac-webpush-');
  await subscribe(state, anySubscription('https://push.example/a'), 'iPad', 'one');
  await subscribe(state, anySubscription('https://push.example/b'), 'iPhone', 'two');
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file: fs.PathOrFileDescriptor, ...rest: any[]) => {
    if (String(file).endsWith('webpush.tsv')) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
    return (read as any)(file, ...rest);
  });
  await assert.rejects(subscribe(state, anySubscription('https://push.example/c'), 'Mac', 'three'), /EIO/);
  t.mock.restoreAll();
  assert.deepEqual(devices(state).map((row) => row.endpoint), ['https://push.example/a', 'https://push.example/b']);
});

test('a held lock is waited for without stopping the server, then the work runs', async () => {
  const state = tempDir('omac-webpush-');
  const lock = path.join(state, 'webpush.tsv.lockdir');
  fs.mkdirSync(lock);
  const waiting = subscribe(state, anySubscription('https://push.example/a'), 'iPad', 'one');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(devices(state).length, 0);
  fs.rmdirSync(lock);
  assert.equal(await waiting, 1);
});

test('a device saved wrong is said and skipped, the others get it, and no answer body nor error reaches the log', async (t) => {
  const state = tempDir('omac-webpush-');
  publicKey(state);
  const secret = 'tok_FAKE_0123456789';
  fs.writeFileSync(path.join(state, 'webpush.tsv'), `https://push.example:99999/broken\t${'A'.repeat(87)}\t${'B'.repeat(22)}\t2026-12-01\tBroken\tzero\n`);
  await subscribe(state, anySubscription('https://push.example/ok'), 'iPad', 'one');
  await subscribe(state, anySubscription('https://push.example/refused'), 'iPhone', 'two');
  await subscribe(state, anySubscription('https://push.example/down'), 'Mac', 'three');
  const reached: string[] = [];
  t.mock.method(webpush, 'sendNotification', async (to: { endpoint: string }) => {
    reached.push(to.endpoint);
    if (to.endpoint.endsWith('/refused')) throw new webpush.WebPushError('Received unexpected response code', 401, {}, `bad JWT ${secret}`, to.endpoint);
    if (to.endpoint.endsWith('/down')) throw new Error(`socket hang up for ${secret}`);
    return { statusCode: 201, body: '', headers: {} };
  });
  const printed: string[] = [];
  t.mock.method(console, 'log', (line: string) => printed.push(line));
  const code = await send(state, Buffer.from(JSON.stringify({ event: 'blocked', title: 'omac' })));
  t.mock.restoreAll();
  assert.equal(code, 1);
  assert.deepEqual(reached, ['https://push.example/ok', 'https://push.example/refused', 'https://push.example/down']);
  const said = printed.join('\n');
  assert.match(said, /Broken: invalid endpoint/);
  assert.match(said, /iPhone: HTTP 401/);
  assert.match(said, /Mac: did not answer/);
  assert.doesNotMatch(said, new RegExp(secret));
  await assert.rejects(subscribe(state, anySubscription('https://push.example:99999/again'), 'iPad', 'four'), RangeError);
});
