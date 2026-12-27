import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { devices, keySet, subscribe } from './apns.ts';
import { activities, liveLabels, liveSend, liveSet, liveToken, type LiveChange } from './apnsLive.ts';

const token = (fill: string) => fill.repeat(64);
const START = token('5');
const ACTIVITY = token('7');
const NOW = 1_800_000_000;
const APNS_ID = 'EC1BF194-B3B2-424A-89A9-5A918A6E6B5D';
const TAKEN = `Apple HTTP 200 apns-id ${APNS_ID}`;

type Seen = { headers: http2.IncomingHttpHeaders; body: any };

// A local APNs: answers each token with what ANSWERS says (200 by default), keeps what it was sent.
async function fakeApns(answers: Record<string, [number, string?]> = {}) {
  const seen: Seen[] = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => {
      seen.push({ headers, body: JSON.parse(Buffer.concat(chunks).toString() || '{}') });
      const [status, reason] = answers[String(headers[':path']).split('/').pop() ?? ''] ?? [200];
      stream.respond({ ':status': status, 'apns-id': APNS_ID });
      stream.end(reason ? JSON.stringify({ reason }) : '');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, origin, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

// An iPhone with the app's notifications and its live activities on, iOS's push-to-start token given.
async function iphone() {
  const state = tempDir('omac-apns-live-');
  const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  keySet(state, 'ABC123DEFG', 'TEAM456XYZ', pem);
  await subscribe(state, { token: token('a'), environment: 'production' }, 'iPhone', 'one');
  await liveSet(state, token('a'), true, START);
  return state;
}

const WORDS = { working: 'At work', waiting: 'Waits on you', done: 'Done', stopped: 'Stopped' };
const change = (extra: Partial<LiveChange> = {}): LiveChange =>
  ({ live: 'update', agent: 'w-12', since: NOW - 30, line: 'Edit src/app.ts', project: 'omac', title: 'Live activities', card: 'agent|w-12|/w/omac', words: WORDS, ...extra });

async function sending(state: string, changes: [LiveChange, number][], answers: Record<string, [number, string?]> = {}) {
  const apns = await fakeApns(answers);
  const log = console.log;
  const printed: string[] = [];
  console.log = (line: string) => printed.push(line);
  const codes: number[] = [];
  try {
    for (const [said, at] of changes) codes.push(await liveSend(state, said, { origin: apns.origin, now: at }));
  } finally {
    console.log = log;
    await apns.close();
  }
  return { seen: apns.seen, codes, printed };
}

// The app giving an activity's token at AT, to the start of STARTED when the app says it: whether the Core knows it, and
// what it sent Apple then.
async function handing(state: string, agent: string, activity: string, at: number, { started, answers }: { started?: number; answers?: Record<string, [number, string?]> } = {}) {
  const apns = await fakeApns(answers);
  try {
    const known = await liveToken(state, token('a'), agent, activity, { origin: apns.origin, now: at, started });
    return { known, seen: apns.seen };
  } finally {
    await apns.close();
  }
}

test('an agent at work starts its activity by the push-to-start token, as a liveactivity push', async () => {
  const state = await iphone();
  const { seen, codes } = await sending(state, [[change(), NOW]]);
  assert.deepEqual(codes, [0]);
  assert.equal(seen.length, 1);
  const [start] = seen;
  assert.equal(start.headers[':path'], `/3/device/${START}`);
  assert.equal(start.headers['apns-push-type'], 'liveactivity');
  assert.equal(start.headers['apns-topic'], 'com.omasuite.omac.push-type.liveactivity');
  assert.equal(start.headers['apns-priority'], '10');
  assert.equal(start.headers['apns-collapse-id'], undefined);
  assert.deepEqual(start.body.aps, {
    timestamp: NOW, event: 'start',
    'content-state': { state: 'working', word: 'At work', line: 'Edit src/app.ts', since: NOW - 30 },
    'attributes-type': 'AgentAttributes',
    attributes: { agent: 'w-12', project: 'omac', title: 'Live activities', card: 'agent|w-12|/w/omac', started: NOW },
    alert: { title: 'omac · Live activities', body: 'Edit src/app.ts' },
    'stale-date': NOW + 900,
  });
  assert.deepEqual(activities(state).map((row) => [row.device, row.agent, row.activity]), [[token('a'), 'w-12', '']]);
});

test('a short turn lights nothing, and an iPhone without live activities or their token gets none', async () => {
  const state = await iphone();
  await subscribe(state, { token: token('b'), environment: 'production' }, 'iPad', 'two');
  const { seen } = await sending(state, [[change({ live: 'start', since: NOW - 5 }), NOW]]);
  assert.equal(seen.length, 0);
  await liveSet(state, token('a'), false);
  assert.deepEqual(devices(state).map((row) => [row.live, row.start]), [['0', ''], ['', '']]);
  assert.equal((await sending(state, [[change(), NOW]])).seen.length, 0);
});

test('the line is updated at most every 15 s, only when it changed, and the end says why with its dismissal', async () => {
  const state = await iphone();
  await sending(state, [[change(), NOW]]);
  assert.equal(await liveToken(state, token('a'), 'w-12', ACTIVITY), true);
  assert.equal(await liveToken(state, token('a'), 'w-99', ACTIVITY), false, 'an activity the Core does not know: the app ends it');
  const { seen } = await sending(state, [
    [change(), NOW + 20], // the same line: nothing
    [change({ line: 'Run the tests' }), NOW + 10], // new, but 10 s after the start: nothing
    [change({ line: 'Run the tests' }), NOW + 20],
    [change({ line: 'Read docs' }), NOW + 25], // 5 s after the last one: nothing
    [change({ live: 'blocked', line: 'Run the tests' }), NOW + 26],
  ]);
  assert.deepEqual(seen.map((push) => [push.headers[':path'], push.body.aps.event, push.headers['apns-priority']]),
    [[`/3/device/${ACTIVITY}`, 'update', '5'], [`/3/device/${ACTIVITY}`, 'end', '10']]);
  assert.deepEqual(seen[0].body.aps['content-state'], { state: 'working', word: 'At work', line: 'Run the tests', since: NOW - 30 });
  assert.equal(seen[0].body.aps['stale-date'], NOW + 20 + 900);
  assert.equal(seen[0].body.aps.attributes, undefined);
  assert.deepEqual(seen[1].body.aps['content-state'], { state: 'waiting', word: 'Waits on you', line: 'Run the tests', since: NOW - 30 });
  assert.equal(seen[1].body.aps['dismissal-date'], NOW + 26 + 600);
  assert.deepEqual(activities(state), []);
});

test('an interrupted turn ends at once; a new turn of a running activity is a change of state', async () => {
  const state = await iphone();
  await sending(state, [[change(), NOW]]);
  await liveToken(state, token('a'), 'w-12', ACTIVITY);
  const { seen } = await sending(state, [[change({ since: NOW + 50 }), NOW + 80], [change({ live: 'stopped', since: NOW + 50 }), NOW + 90]]);
  assert.deepEqual(seen.map((push) => [push.body.aps.event, push.headers['apns-priority'], push.body.aps['content-state'].since]),
    [['update', '10', NOW + 50], ['end', '10', NOW + 50]]);
  assert.equal(seen[1].body.aps['dismissal-date'], NOW + 90);
});

test('a start iOS did not take is said once and not tried again before the next turn', async () => {
  const state = await iphone();
  const { seen, printed } = await sending(state, [
    [change(), NOW],
    [change(), NOW + 30],
    [change(), NOW + 61],
    [change({ line: 'Else' }), NOW + 120],
  ]);
  assert.equal(seen.length, 1);
  assert.deepEqual(printed, [`iPhone: live start of w-12: ${TAKEN}; no token after 61 s`]);
  assert.equal(activities(state)[0].refused, '1');
  const next = await sending(state, [[change({ live: 'done' }), NOW + 130], [change({ since: NOW + 140 }), NOW + 200]]);
  assert.deepEqual(next.seen.map((push) => push.body.aps.event), ['start']);
});

test('each start leaves one line: what Apple answered, then the token and its delay, or none; never a token', async () => {
  const state = await iphone();
  const logged = () => fs.readFileSync(path.join(state, 'notify.log'), 'utf-8').trim().split('\n').map((line) => line.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d apns /, ''));
  await sending(state, [[change(), NOW]]);
  await liveToken(state, token('a'), 'w-12', ACTIVITY, { now: NOW + 3 });
  await liveToken(state, token('a'), 'w-12', token('8'), { now: NOW + 9 }); // iOS rotates it: not another start
  assert.deepEqual(logged(), [`iPhone: live start of w-12: ${TAKEN}; token after 3 s`]);

  const late = await sending(state, [[change({ agent: 'w-13' }), NOW], [change({ agent: 'w-13' }), NOW + 61]]);
  assert.deepEqual(late.printed, [`iPhone: live start of w-13: ${TAKEN}; no token after 61 s`]);
  await liveToken(state, token('a'), 'w-13', ACTIVITY, { now: NOW + 90 });
  assert.equal(logged()[1], `iPhone: live start of w-13: ${TAKEN}; token after 90 s, late`);

  const short = await sending(state, [[change({ agent: 'w-14' }), NOW], [change({ agent: 'w-14', live: 'done' }), NOW + 20]]);
  assert.deepEqual(short.printed, [`iPhone: live start of w-14: ${TAKEN}; over after 20 s, no token yet`]);
  assert.equal((await handing(state, 'w-14', ACTIVITY, NOW + 25)).known, true);
  assert.equal(logged()[2], `iPhone: live start of w-14: ${TAKEN}; token after 25 s, over by then`);
  assert.equal((await handing(state, 'w-14', ACTIVITY, NOW + 26)).known, false);
  assert.equal(logged()[3], 'iPhone: live token of w-14: no such activity any more');

  const busy = await sending(state, [[change({ agent: 'w-15' }), NOW], [change({ agent: 'w-15' }), NOW + 61]], { [START]: [429, 'TooManyRequests'] });
  assert.deepEqual(busy.codes, [1, 0]);
  assert.deepEqual(busy.printed, ['iPhone: live start HTTP 429 TooManyRequests',
    `iPhone: live start of w-15: Apple HTTP 429 TooManyRequests apns-id ${APNS_ID}; no token after 61 s`]);

  const gone = await sending(state, [[change({ agent: 'w-16' }), NOW]], { [START]: [410, 'Unregistered'] });
  assert.deepEqual(gone.printed, [`iPhone: live start of w-16: Apple HTTP 410 Unregistered apns-id ${APNS_ID}; push-to-start token forgotten`]);
  const said = [...logged(), ...late.printed, ...short.printed, ...busy.printed, ...gone.printed].join('\n');
  for (const secret of [token('a'), START, ACTIVITY, token('8')]) assert.ok(!said.includes(secret));
});

test('work over before the token came: the activity ends as soon as the token does, on how the work ended (#1990)', async () => {
  const state = await iphone();
  await sending(state, [[change(), NOW], [change({ live: 'done', line: '' }), NOW + 20]]);
  const { known, seen } = await handing(state, 'w-12', ACTIVITY, NOW + 45, { started: NOW });
  assert.equal(known, true);
  assert.deepEqual(seen.map((push) => [push.headers[':path'], push.body.aps.event, push.headers['apns-priority'], push.body.aps['content-state'].state]),
    [[`/3/device/${ACTIVITY}`, 'end', '10', 'done']]);
  assert.equal(seen[0].body.aps['dismissal-date'], NOW + 20 + 600, 'counted from the end of the work');
  assert.deepEqual(activities(state), []);
});

test('an end Apple does not take is left to the app, which takes the activity away (#1990)', async () => {
  const state = await iphone();
  await sending(state, [[change(), NOW], [change({ live: 'stopped' }), NOW + 20]]);
  assert.equal((await handing(state, 'w-12', ACTIVITY, NOW + 25, { answers: { [ACTIVITY]: [500, 'InternalServerError'] } })).known, false);
  assert.deepEqual(activities(state), []);
});

test('a new turn within 60 s of a start without its token starts no second activity, the first one takes it up (#1990)', async () => {
  for (const ends of [[], [[change({ live: 'done' }), NOW + 10] as [LiveChange, number]]]) {
    const state = await iphone();
    const turn = (extra: Partial<LiveChange> = {}) => change({ since: NOW + 15, line: 'Read docs', ...extra });
    const { seen } = await sending(state, [[change(), NOW], ...ends, [turn({ live: 'start' }), NOW + 15], [turn(), NOW + 40], [turn(), NOW + 59]]);
    assert.deepEqual(seen.map((push) => push.body.aps.event), ['start']);
    assert.deepEqual(await handing(state, 'w-12', ACTIVITY, NOW + 62, { started: NOW }), { known: true, seen: [] });
    const next = await sending(state, [[turn(), NOW + 63]]);
    assert.deepEqual(next.seen.map((push) => [push.headers[':path'], push.body.aps.event, push.body.aps['content-state'].since, push.body.aps['content-state'].line]),
      [[`/3/device/${ACTIVITY}`, 'update', NOW + 15, 'Read docs']]);
  }
});

test('after 60 s without a token a new turn starts again, and the token of the start before is not taken for its own (#1990)', async () => {
  const state = await iphone();
  const { seen } = await sending(state, [[change(), NOW], [change({ since: NOW + 70 }), NOW + 100]]);
  assert.deepEqual(seen.map((push) => push.body.aps.attributes.started), [NOW, NOW + 100]);
  assert.equal((await handing(state, 'w-12', ACTIVITY, NOW + 105, { started: NOW })).known, false, 'the app ends the first one');
  assert.equal((await handing(state, 'w-12', token('8'), NOW + 106, { started: NOW + 100 })).known, true);
  assert.deepEqual(activities(state).map((row) => row.activity), [token('8')]);
});

test('a start Apple refused holds nothing back, and a late change of a turn that is over starts nothing (#1990)', async () => {
  const state = await iphone();
  await sending(state, [[change(), NOW]], { [START]: [429, 'TooManyRequests'] });
  const again = await sending(state, [[change({ since: NOW + 10 }), NOW + 31], [change({ live: 'done', since: NOW + 10 }), NOW + 40], [change({ since: NOW + 10 }), NOW + 41]]);
  assert.deepEqual(again.seen.map((push) => push.body.aps.event), ['start']);
});

test('four activities at most on an iPhone', async () => {
  const state = await iphone();
  const { seen } = await sending(state, ['w-1', 'w-2', 'w-3', 'w-4', 'w-5'].map((agent) => [change({ agent }), NOW]));
  assert.equal(seen.length, 4);
});

test('a token APNs refuses is forgotten: the activity’s line, or the iPhone’s push-to-start token', async () => {
  const state = await iphone();
  await sending(state, [[change(), NOW]]);
  await liveToken(state, token('a'), 'w-12', ACTIVITY);
  const gone = await sending(state, [[change({ line: 'Next' }), NOW + 20]], { [ACTIVITY]: [410, 'Unregistered'] });
  assert.deepEqual(gone.codes, [0]);
  assert.deepEqual(activities(state), []);
  assert.deepEqual([...liveLabels(state)], ['iPhone']);
  await sending(state, [[change({ since: NOW + 100 }), NOW + 130]], { [START]: [400, 'BadDeviceToken'] });
  assert.equal(devices(state)[0].start, '');
  assert.deepEqual(activities(state), []);
  assert.deepEqual([...liveLabels(state)], [], 'its PWA gets the live line again');
});

test('the switch needs a device the Core has, and a token is hexadecimal', async () => {
  const state = await iphone();
  await assert.rejects(() => liveSet(state, token('f'), true, START), RangeError);
  await assert.rejects(() => liveSet(state, token('a'), true, 'nope'), RangeError);
  await assert.rejects(() => liveToken(state, token('a'), 'w-12', 'nope'), RangeError);
});
