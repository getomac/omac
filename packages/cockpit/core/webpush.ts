// omac — Web Push to the cockpit on the home screen (docs/COCKPIT.md « Les notifications sur le téléphone »): the VAPID
// key, the devices subscribed, and the send. Used by packages/cockpit/core/server.ts (the key,
// a subscription kept or dropped), by lib/phone.sh (`webpush.ts send STATE`,
// the notification as JSON on stdin) and by packages/cockpit/lib/serve.sh (`webpush.ts drop STATE
// HASH...`, the subscriptions of the devices it revoked).
//
// The encryption for the device (RFC 8291, aes128gcm) and the signature the
// push service checks (RFC 8292, VAPID) are the web-push package's; the key
// stays the one this file has always made.
//
// STATE/webpush.key   the VAPID private key (P-256, PEM, 0600), made once
// STATE/webpush.tsv   one line per device: endpoint, p256dh, auth, added, label,
//                     and the hash of the omac serve token that subscribed it
//                     (serve.devices; empty from before devices had one)

import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import webpush, { WebPushError, type RequestOptions } from 'web-push';
import { appLabels } from './apns.ts';
import { liveLabels } from './apnsLive.ts';
import { locked, readRows, today, writeRows } from './pushDevices.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

const SUBJECT = 'https://github.com/getomac/omac';
const TTL_SECONDS = 86400;
const TIMEOUT_MS = 10000;
const ENDPOINT = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?\/[\x21-\x7e]{1,2000}$/;
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;
const DEVICES_MAX = 20;
const COLUMNS = ['endpoint', 'p256dh', 'auth', 'added', 'label', 'device'] as const;

type Device = Record<(typeof COLUMNS)[number], string>;

// The host of an endpoint, '' when it is not an address (a port past 65535…).
function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return '';
  }
}

const b64url = (data: Uint8Array) => Buffer.from(data).toString('base64url');
const unb64url = (text: string) => Buffer.from(text, 'base64url');

const keyFile = (state: string) => path.join(state, 'webpush.key');
const devicesFile = (state: string) => path.join(state, 'webpush.tsv');

function privateKey(state: string): KeyObject {
  return createPrivateKey(fs.readFileSync(keyFile(state)));
}

const rawPublic = (key: KeyObject) => createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-65);

// The VAPID key, made the first time it is asked for; its public half, raw
// (65 bytes), base64url: what the page gives pushManager.subscribe.
export function publicKey(state: string): string {
  const file = keyFile(state);
  if (!fs.existsSync(file)) {
    const { privateKey: pair } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    writeAtomic(file, pair.export({ type: 'sec1', format: 'pem' }), { mode: 0o600 });
  }
  return b64url(rawPublic(privateKey(state)));
}

// ── The devices ─────────────────────────────────────────────────────────────

export function devices(state: string): Device[] {
  return readRows(devicesFile(state), COLUMNS, 3);
}

// A subscription as pushManager gives it (endpoint, keys.p256dh, keys.auth),
// checked; the same endpoint again replaces its line. Throws RangeError when it is not one.
export async function subscribe(state: string, subscription: any, label: string, device: string): Promise<number> {
  const isObject = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isObject(subscription) || !isObject(subscription.keys)) throw new RangeError('not a push subscription');
  const { endpoint, keys } = subscription;
  if (typeof endpoint !== 'string' || !ENDPOINT.test(endpoint) || !hostOf(endpoint)) throw new RangeError('endpoint: an https address');
  for (const [name, value, size] of [['p256dh', keys.p256dh, 65], ['auth', keys.auth, 16]] as const) {
    if (typeof value !== 'string' || !B64URL.test(value) || unb64url(value).length !== size) throw new RangeError(`keys.${name}: ${size} bytes, base64url`);
  }
  const clean = (label || '').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 30) || 'device';
  return locked(devicesFile(state), () => {
    const rows = devices(state).filter((row) => row.endpoint !== endpoint);
    if (rows.length >= DEVICES_MAX) throw new RangeError(`${DEVICES_MAX} devices at most: turn one off first`);
    rows.push({ endpoint, p256dh: keys.p256dh.replace(/=+$/, ''), auth: keys.auth.replace(/=+$/, ''), added: today(), label: clean, device });
    writeRows(devicesFile(state), COLUMNS, rows);
    return rows.length;
  });
}

// The subscriptions of these endpoints, and of the devices (their tokens'
// hashes) in owners.
export async function unsubscribe(state: string, endpoints: Set<string>, owners: Set<string> = new Set()): Promise<number> {
  return locked(devicesFile(state), () => {
    const rows = devices(state);
    const kept = rows.filter((row) => !endpoints.has(row.endpoint) && !owners.has(row.device ?? ''));
    if (kept.length !== rows.length) writeRows(devicesFile(state), COLUMNS, kept);
    return kept.length;
  });
}

// ── The send ────────────────────────────────────────────────────────────────

// What web-push needs to sign as this key: its two halves, raw, base64url.
function vapidDetails(state: string): RequestOptions['vapidDetails'] {
  const key = privateKey(state);
  const { d } = key.export({ format: 'jwk' });
  return { subject: SUBJECT, publicKey: b64url(rawPublic(key)), privateKey: d as string };
}

export function pushOptions(state: string): RequestOptions {
  return { vapidDetails: vapidDetails(state), TTL: TTL_SECONDS, urgency: 'high', contentEncoding: 'aes128gcm', timeout: TIMEOUT_MS };
}

const subscription = (device: Device) => ({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } });

// The push service's status; for notify.log, never its answer's body nor an error's message, which may quote the
// request: '' with a status, else the network error's code.
async function push(device: Device, payload: Uint8Array, options: RequestOptions): Promise<[number, string]> {
  try {
    const answer = await webpush.sendNotification(subscription(device), Buffer.from(payload), options);
    return [answer.statusCode, ''];
  } catch (error) {
    if (error instanceof WebPushError) return [error.statusCode, ''];
    const failure = error as Error & { code?: unknown; cause?: { code?: unknown } };
    const code = String(failure.code ?? failure.cause?.code ?? '');
    return [0, /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'did not answer'];
  }
}

// The devices PAYLOAD goes to: not the PWA of a phone the iOS app gets notifications on (Apple's push service, the same
// label as one of the app's devices), which would ring twice; for the live line, only while that app shows no live
// activities (apnsLive.ts). A line whose endpoint is not an address goes to INVALID, and the others still go.
export function recipients(state: string, payload: Uint8Array, invalid: Device[] = []): Device[] {
  let event = '';
  try {
    event = String(JSON.parse(Buffer.from(payload).toString()).event ?? '');
  } catch {}
  const app = event === 'live' ? liveLabels(state) : appLabels(state);
  return devices(state).filter((device) => {
    const host = hostOf(device.endpoint);
    if (!host) invalid.push(device);
    return host !== '' && !(app.has(device.label) && host.endsWith('push.apple.com'));
  });
}

// Every device, the notification ({title, body, card, event}) as PAYLOAD. A
// device whose push service says it is gone (404, 410) is dropped. Exit 0
// when every other device took it; what failed on stdout otherwise.
export async function send(state: string, payload: Uint8Array): Promise<number> {
  if (!devices(state).length) {
    console.log('no device subscribed');
    return 1;
  }
  const invalid: Device[] = [];
  const rows = recipients(state, payload, invalid);
  const options = pushOptions(state);
  const gone = new Set<string>();
  const failed = invalid.map((device) => `${device.label || 'device'}: invalid endpoint, subscribe again`);
  for (const device of rows) {
    const [status, said] = await push(device, payload, options);
    if (status === 404 || status === 410) gone.add(device.endpoint);
    else if (!(status >= 200 && status < 300)) failed.push(`${device.label || 'device'}: ${status ? `HTTP ${status} ${said}`.trim() : said}`);
  }
  if (gone.size) await unsubscribe(state, gone);
  if (failed.length) {
    console.log(failed.join('; ').slice(0, 400));
    return 1;
  }
  return 0;
}

// PAYLOAD to the subscriptions of one cockpit device alone (DEVICE, its token's hash): '' when one took it, else why.
export async function sendTo(state: string, device: string, payload: Uint8Array): Promise<string> {
  const rows = devices(state).filter((row) => row.device === device && hostOf(row.endpoint) !== '');
  const options = pushOptions(state);
  let failed = 'no device subscribed';
  for (const row of rows) {
    const [status, said] = await push(row, payload, options);
    if (status >= 200 && status < 300) return '';
    if (status === 404 || status === 410) await unsubscribe(state, new Set([row.endpoint]));
    failed = status ? `HTTP ${status}` : said;
  }
  return failed;
}

async function readStdin(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function main(): Promise<number> {
  const [verb, state, ...rest] = process.argv.slice(2);
  if (!state || !['send', 'key', 'count', 'drop'].includes(verb) || (rest.length && verb !== 'drop')) {
    console.error('usage: webpush.ts send|key|count STATE, webpush.ts drop STATE HASH...');
    return 2;
  }
  if (verb === 'drop') {
    await unsubscribe(state, new Set(), new Set(rest));
    return 0;
  }
  if (verb === 'key') {
    console.log(publicKey(state));
    return 0;
  }
  if (verb === 'count') {
    console.log(devices(state).length);
    return 0;
  }
  return send(state, await readStdin());
}

if (import.meta.filename === fs.realpathSync(process.argv[1])) process.exitCode = await main();
