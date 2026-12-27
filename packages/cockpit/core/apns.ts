// omac — push to the iOS app (apps/ios) by APNs (docs/COCKPIT.md « Les notifications sur le téléphone »), beside Web Push
// (webpush.ts) for the WKWebView that has none: the key, the devices, the send. Used by packages/cockpit/core/api.ts (a
// device kept, dropped or its badge seen), by lib/phone.sh (`apns.ts send STATE`, the notification as JSON on stdin;
// `apns.ts key-set STATE KEYID TEAMID`, the .p8 on stdin) and by packages/cockpit/lib/serve.sh (`apns.ts drop STATE
// HASH...`, the devices it revoked).
//
// Apple's HTTP/2 provider API, with node:http2 and a token-based connection: a JWT (ES256) signed with the team's .p8 key,
// kept 50 minutes since APNs refuses one made again within 20 (TooManyProviderTokenUpdates).
//
// STATE/apns.key   the .p8 (PKCS#8, P-256), armoured, 0600
// STATE/apns.conf  its Key ID and the Team ID, tab-separated
// STATE/apns.jwt   the provider token and when it was made
// STATE/apns.tsv   one line per device: token, environment (production or sandbox), added, label, the hash of the omac
//                  serve token that registered it (serve.devices), its badge (what waits on the user plus what rang),
//                  whether its live activities are on (1) and its push-to-start token (apnsLive.ts)

import { createHash, createPrivateKey, sign, type KeyObject } from 'node:crypto';
import fs from 'node:fs';
import http2 from 'node:http2';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { answerOption } from '../web/src/answerOption.ts';
import { locked, readRows, today, writeRows } from './pushDevices.ts';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export const TOPIC = process.env.OMAC_APNS_TOPIC || 'com.omasuite.omac';
export const ORIGINS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' } as const;
export type Environment = keyof typeof ORIGINS;
const JWT_SECONDS = 50 * 60;
const TTL_SECONDS = 86400;
const TIMEOUT_MS = 10000;
export const DEVICE_TOKEN = /^[0-9a-f]{64,200}$/;
const APPLE_ID = /^[A-Z0-9]{10}$/;
const DEVICES_MAX = 20;
const TITLE_MAX = 120;
const BODY_MAX = 1000;
export const COLUMNS = ['token', 'environment', 'added', 'label', 'device', 'badge', 'live', 'start'] as const;
// What APNs says of a token that will never take a notification again.
export const GONE = new Set(['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered']);
const APPLE_REASON = /^[A-Za-z]{1,64}$/;
const APNS_ID = /^[0-9A-Fa-f-]{36}$/;

export type Device = Record<(typeof COLUMNS)[number], string>;

const keyFile = (state: string) => path.join(state, 'apns.key');
const confFile = (state: string) => path.join(state, 'apns.conf');
const jwtFile = (state: string) => path.join(state, 'apns.jwt');
export const devicesFile = (state: string) => path.join(state, 'apns.tsv');
// The lock of one device's badge, beside the file's: held across its request (twice TIMEOUT_MS at most, a token renewed).
const deviceLock = (state: string, token: string) => `${devicesFile(state)}.${createHash('sha256').update(token).digest('hex').slice(0, 16)}`;
const DEVICE_LOCK_WAIT_MS = 3 * TIMEOUT_MS;

const b64url = (data: string | Uint8Array) => Buffer.from(data).toString('base64url');

function writePrivate(file: string, text: string) {
  writeAtomic(file, text, { mode: 0o600 });
}

// ── The key ─────────────────────────────────────────────────────────────────

// The .p8 as Settings › Notifications sends it (a masked one-line field flattens its lines): armoured again, checked to
// be an EC P-256 private key, kept with its Key ID and Team ID. Throws RangeError when it is not one.
export function keySet(state: string, keyId: string, teamId: string, text: string) {
  if (!APPLE_ID.test(keyId)) throw new RangeError('Key ID: 10 letters or digits, from the key’s page');
  if (!APPLE_ID.test(teamId)) throw new RangeError('Team ID: 10 letters or digits, from Membership details');
  const body = text.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw new RangeError('not a .p8 key: paste the whole file');
  const pem = `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new RangeError('not a .p8 key: paste the whole file');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new RangeError('not an APNs key: an APNs .p8 is a P-256 key');
  writePrivate(keyFile(state), pem);
  writePrivate(confFile(state), `${keyId}\t${teamId}\n`);
  fs.rmSync(jwtFile(state), { force: true });
}

// The Key ID and Team ID, null without a key.
export function keyConf(state: string): { keyId: string; teamId: string } | null {
  try {
    const [keyId, teamId] = fs.readFileSync(confFile(state), 'utf-8').trim().split('\t');
    return fs.existsSync(keyFile(state)) && keyId && teamId ? { keyId, teamId } : null;
  } catch {
    return null;
  }
}

// The provider token: the one kept while younger than JWT_SECONDS and made by this key, else a new one.
export function providerToken(state: string, conf: { keyId: string; teamId: string }, fresh = false): string {
  const at = Math.floor(Date.now() / 1000);
  if (!fresh) {
    try {
      const [made, keyId, jwt] = fs.readFileSync(jwtFile(state), 'utf-8').trim().split('\t');
      if (keyId === conf.keyId && at - Number(made) < JWT_SECONDS && jwt) return jwt;
    } catch {}
  }
  const signed = `${b64url(JSON.stringify({ alg: 'ES256', kid: conf.keyId }))}.${b64url(JSON.stringify({ iss: conf.teamId, iat: at }))}`;
  const signature = sign('sha256', Buffer.from(signed), { key: createPrivateKey(fs.readFileSync(keyFile(state))), dsaEncoding: 'ieee-p1363' });
  const jwt = `${signed}.${b64url(signature)}`;
  writePrivate(jwtFile(state), `${at}\t${conf.keyId}\t${jwt}\n`);
  return jwt;
}

// ── The devices ─────────────────────────────────────────────────────────────

export function devices(state: string): Device[] {
  return readRows(devicesFile(state), COLUMNS, 5);
}

// A device as the app registers it ({token, environment}), checked; the same token again replaces its line. Throws
// RangeError when it is not one.
export async function subscribe(state: string, registration: any, label: string, device: string): Promise<number> {
  const { token, environment } = registration ?? {};
  if (typeof token !== 'string' || !DEVICE_TOKEN.test(token)) throw new RangeError('token: the APNs device token, in hexadecimal');
  if (!Object.hasOwn(ORIGINS, environment)) throw new RangeError('environment: production or sandbox');
  const clean = (label || '').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 30) || 'device';
  return locked(devicesFile(state), () => {
    const rows = devices(state);
    const before = rows.find((row) => row.token === token);
    const kept = rows.filter((row) => row.token !== token);
    if (kept.length >= DEVICES_MAX) throw new RangeError(`${DEVICES_MAX} devices at most: turn one off first`);
    kept.push({ token, environment, added: today(), label: clean, device, badge: before?.badge ?? '0', live: before?.live ?? '', start: before?.start ?? '' });
    writeRows(devicesFile(state), COLUMNS, kept);
    return kept.length;
  });
}

// The devices of these tokens, and of the cockpit devices (their tokens' hashes) in owners.
export async function unsubscribe(state: string, tokens: Set<string>, owners: Set<string> = new Set()): Promise<number> {
  return locked(devicesFile(state), () => {
    const rows = devices(state);
    const kept = rows.filter((row) => !tokens.has(row.token) && !owners.has(row.device));
    if (kept.length !== rows.length) writeRows(devicesFile(state), COLUMNS, kept);
    return kept.length;
  });
}

// What waits on the user, as the app's page counts it (useAppBadge): the badge of its devices from now on.
export async function setBadge(state: string, owner: string, count: number) {
  await locked(devicesFile(state), () => {
    const rows = devices(state);
    if (!rows.some((row) => row.device === owner)) return;
    writeRows(devicesFile(state), COLUMNS, rows.map((row) => (row.device === owner ? { ...row, badge: String(Math.max(0, Math.floor(count))) } : row)));
  });
}

// The labels (iPhone, iPad) of the devices that get the app's notifications: Web Push leaves the same label's PWA quiet.
export function appLabels(state: string): Set<string> {
  return keyConf(state) ? new Set(devices(state).map((row) => row.label)) : new Set();
}

// ── The send ────────────────────────────────────────────────────────────────

export type Note = {
  event?: string; title?: string; body?: string; card?: string; silent?: boolean; actions?: Action[]; category?: string; failed?: string;
  // From lib/phone.sh, turned into actions here: an agent's question's options, and the buttons' words in the user's language.
  options?: string[]; labels?: Partial<Record<'accept' | 'refuse' | 'send_back' | 'reply' | 'send' | 'placeholder' | 'failed', string>>;
};

// ── The actions ─────────────────────────────────────────────────────────────

// A button of the notification, as the app's extension draws it and OmacPush.swift runs it: the request is the one the
// card's own button sends, {{text}} the text typed, {{key}} a key of its own (an /api/act retried is done once).
export type Action = {
  id: string; title: string; auth?: boolean; destructive?: boolean; input?: { button: string; placeholder: string };
  request: { path: string; body: Record<string, unknown> };
};

// The proposals a tap can answer: accepted as proposed, or refused (a merge sent back says why, MergeProposal.tsx). The
// others (manual, external, routine, companion…) ask more than a button: their notification opens the card.
const ANSWERED = new Set(['mail', 'asana', 'slack', 'event', 'task', 'merge']);
const SENT_BACK = new Set(['merge']);
const OPTIONS_MAX = 4;

// The buttons of NOTE and their category: a proposal's Accept and Refuse, an agent's question's options (four at most) and
// Reply, a finished agent's Reply; none for the rest, nor without the labels. An agent waiting on the user is answered as
// the task's chat does (chatSend.ts), else its task hears it.
// An agent waiting on the user is its point of To do (point, #1900), or blocked as told before. An option's button carries its
// short choice, its detail being in the message (#2028), or the whole option when two choices read the same.
export function actionsFor(note: Note, proposal: (id: number) => { kind: string; state: string } | null): { actions: Action[]; category: string } {
  const labels = note.labels ?? {};
  const [kind = '', ...fields] = (note.card ?? '').split('|');
  let actions: Omit<Action, 'id'>[] = [];
  const reply = (body: Record<string, unknown>): Omit<Action, 'id'> =>
    ({ title: labels.reply!, input: { button: labels.send || labels.reply!, placeholder: labels.placeholder || '' }, request: { path: '/api/act', body: { ...body, key: '{{key}}' } } });
  const numbered = /^proposal-([0-9]{1,12})$/.exec(fields[0] ?? '');
  if (kind === 'inbox' && numbered && labels.accept && labels.refuse) {
    const id = Number(numbered[1]);
    const found = proposal(id);
    if (found && found.state === 'pending' && ANSWERED.has(found.kind)) {
      const answer = (body: Record<string, unknown>) => ({ path: '/api/agent-proposals/answer', body: { id, ...body } });
      actions = [
        { title: labels.accept, auth: true, request: answer({ decision: 'accept' }) },
        SENT_BACK.has(found.kind)
          ? { title: labels.send_back || labels.refuse, input: { button: labels.send || labels.refuse, placeholder: labels.placeholder || '' }, request: answer({ decision: 'refuse', reply: '{{text}}' }) }
          : { title: labels.refuse, destructive: true, request: answer({ decision: 'refuse' }) },
      ];
    }
  } else if (kind === 'agent' && fields[1] && labels.reply) {
    const [agent, path] = fields;
    const waiting = note.event === 'point' || note.event === 'blocked';
    const target = waiting && agent && agent !== '-' ? agent : '';
    const to = (text: string) => (target ? { verb: 'reply', args: [target, text] } : { verb: 'feedback', args: [path, text], chat: true });
    const options = (note.options ?? []).map((option) => String(option).trim()).filter(Boolean);
    const choices = options.map((option) => answerOption(option).choice);
    const titles = new Set(choices).size === choices.length ? choices : options;
    if (waiting && options.length <= OPTIONS_MAX) actions = options.map((option, i) => ({ title: titles[i].slice(0, 60), request: { path: '/api/act', body: { ...to(option), key: '{{key}}' } } }));
    actions.push(reply(to('{{text}}')));
  }
  const ided = actions.map((action, i) => ({ id: `a${i}`, ...action }));
  const shape = ided.map(({ id, title, auth, destructive, input }) => [id, title, !!auth, !!destructive, input?.button ?? '', input?.placeholder ?? '']);
  return { actions: ided, category: ided.length ? `omac.${createHash('sha256').update(JSON.stringify(shape)).digest('hex').slice(0, 12)}` : '' };
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// What APNs carries for NOTE at BADGE: the alert iOS shows, the card a tap opens, and the actions the notification
// service extension draws as buttons (with mutable-content, so it runs), and what the app says when one could not be sent.
export function apnsBody(note: Note, badge: number): string {
  const actions = Array.isArray(note.actions) && note.actions.length ? note.actions : null;
  const aps: Record<string, unknown> = { alert: { title: cut(note.title || 'omac', TITLE_MAX), body: cut(note.body || '', BODY_MAX) } };
  if (!note.silent) Object.assign(aps, { sound: 'default', badge });
  if (note.card) aps['thread-id'] = note.card;
  if (actions) Object.assign(aps, { 'mutable-content': 1, category: note.category || 'omac' });
  return JSON.stringify({ aps, card: note.card || '', event: note.event || '', ...(actions ? { omac: { actions, failed: note.failed || '' } } : {}) });
}

function headersFor(note: Note, jwt: string): http2.OutgoingHttpHeaders {
  const headers: http2.OutgoingHttpHeaders = {
    ':method': 'POST',
    authorization: `bearer ${jwt}`,
    'apns-topic': TOPIC,
    'apns-push-type': 'alert',
    'apns-priority': note.silent ? '5' : '10',
    'apns-expiration': String(Math.floor(Date.now() / 1000) + TTL_SECONDS),
    'content-type': 'application/json',
  };
  // One notification per card, replaced in place as the service worker's tag does.
  if (note.card) headers['apns-collapse-id'] = createHash('sha256').update(note.card).digest('hex').slice(0, 32);
  return headers;
}

// The status, APNs' reason and its `apns-id`, kept only as Apple words them (BadDeviceToken…, a UUID): whatever else the
// answer holds never reaches notify.log.
export function post(session: http2.ClientHttp2Session, token: string, headers: http2.OutgoingHttpHeaders, body: string): Promise<[number, string, string]> {
  return new Promise((resolve) => {
    const request = session.request({ ...headers, ':path': `/3/device/${token}` });
    const chunks: Buffer[] = [];
    let status = 0;
    let id = '';
    request.setTimeout(TIMEOUT_MS, () => request.close(http2.constants.NGHTTP2_CANCEL));
    request.on('response', (answer) => {
      status = Number(answer[':status']);
      id = String(answer['apns-id'] ?? '');
      if (!APNS_ID.test(id)) id = '';
    });
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      let reason = '';
      try {
        reason = String(JSON.parse(Buffer.concat(chunks).toString()).reason ?? '');
      } catch {}
      if (!APPLE_REASON.test(reason)) reason = '';
      resolve([status, status ? reason : 'did not answer', id]);
    });
    request.on('error', (error) => resolve([0, error.message, '']));
    request.end(body);
  });
}

// One HTTP/2 connection per APNs origin (production, sandbox), opened at its first request; ORIGIN replaces Apple's
// (a test's local server).
export function connections(origin?: string) {
  const sessions = new Map<string, http2.ClientHttp2Session>();
  const sessionFor = (environment: string) => {
    const to = origin ?? ORIGINS[environment as Environment] ?? ORIGINS.production;
    let session = sessions.get(to);
    if (!session || session.destroyed || session.closed) {
      session = http2.connect(to);
      session.on('error', () => {});
      sessions.set(to, session);
    }
    return session;
  };
  return { sessionFor, close: () => { for (const session of sessions.values()) session.close(); } };
}

// Every device, the notification ({title, body, card, event, silent, actions, category}) as PAYLOAD. A token APNs says
// is gone is dropped; each device's badge is one more when it rings, read and written under the device's own lock held
// across its request, so two sends at once count two (never the whole file's lock during a request). Exit 0 when every
// other device took it; what failed on stdout otherwise. ORIGIN replaces Apple's for every device (a test's local server).
export async function send(state: string, payload: Uint8Array, options: { origin?: string } = {}): Promise<number> {
  const given = JSON.parse(Buffer.from(payload).toString() || '{}') as Note;
  const { options: _options, labels: _labels, ...note } = given;
  if (given.labels) Object.assign(note, actionsFor(given, (id) => proposalOf(state, id)), { failed: given.labels.failed });
  // The live line (lib/phone.sh phone_live) goes to the app as live activities (apnsLive.ts), not as a notification.
  if (note.event === 'live') return 0;
  const rows = devices(state);
  const conf = keyConf(state);
  if (!rows.length || !conf) {
    console.log(rows.length ? 'no APNs key: add it in Settings › Notifications' : 'no device registered');
    return 1;
  }
  let jwt = providerToken(state, conf);
  const { sessionFor, close } = connections(options.origin);
  const gone = new Set<string>();
  const failed: string[] = [];
  try {
    for (const { token } of rows) {
      await locked(deviceLock(state, token), async () => {
        const device = devices(state).find((row) => row.token === token);
        if (!device) return;
        const badge = (Number(device.badge) || 0) + (note.silent ? 0 : 1);
        const body = apnsBody(note, badge);
        let [status, reason] = await post(sessionFor(device.environment), token, headersFor(note, jwt), body);
        if (status === 403 && reason === 'ExpiredProviderToken') {
          jwt = providerToken(state, conf, true);
          [status, reason] = await post(sessionFor(device.environment), token, headersFor(note, jwt), body);
        }
        if (status === 410 || (status === 400 && GONE.has(reason))) gone.add(token);
        else if (status >= 200 && status < 300) {
          if (!note.silent) {
            await locked(devicesFile(state), () => {
              writeRows(devicesFile(state), COLUMNS, devices(state).map((row) => (row.token === token ? { ...row, badge: String(badge) } : row)));
            });
          }
        } else failed.push(`${device.label || 'device'}: ${status ? `HTTP ${status} ${reason}`.trim() : reason}`);
      }, DEVICE_LOCK_WAIT_MS);
    }
  } finally {
    close();
  }
  if (gone.size) await unsubscribe(state, gone);
  if (failed.length) {
    console.log(failed.join('; ').slice(0, 400));
    return 1;
  }
  return 0;
}

async function readStdin(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

// The kind and state of the proposal N, for its buttons; null when omac.db has none.
export function proposalOf(state: string, id: number): { kind: string; state: string } | null {
  const file = path.join(state, 'omac.db');
  if (!fs.existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    return (db.prepare('SELECT kind, state FROM agent_proposals WHERE id = ?').get(id) as { kind: string; state: string } | undefined) ?? null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

async function main(): Promise<number> {
  const [verb, state, ...rest] = process.argv.slice(2);
  const usage = 'usage: apns.ts send|count|status STATE, apns.ts drop STATE HASH..., apns.ts key-set STATE KEYID TEAMID < KEY.p8';
  if (!state || !['send', 'count', 'status', 'drop', 'key-set'].includes(verb) || (verb === 'key-set' ? rest.length !== 2 : rest.length && verb !== 'drop')) {
    console.error(usage);
    return 2;
  }
  if (verb === 'drop') {
    await unsubscribe(state, new Set(), new Set(rest));
    return 0;
  }
  if (verb === 'count') {
    console.log(devices(state).length);
    return 0;
  }
  if (verb === 'status') {
    console.log(`${devices(state).length}\t${keyConf(state)?.keyId ?? ''}`);
    return 0;
  }
  if (verb === 'key-set') {
    try {
      keySet(state, rest[0], rest[1], (await readStdin()).toString());
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      console.error(error.message);
      return 1;
    }
    console.log(`APNs key ${rest[0]} kept: the iOS app's notifications go out`);
    return 0;
  }
  return send(state, await readStdin());
}

if (import.meta.filename === fs.realpathSync(process.argv[1])) process.exitCode = await main();
