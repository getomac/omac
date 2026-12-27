// omac — the live activities of the iOS app (apps/ios, its Widgets extension; docs/COCKPIT.md « Les notifications sur
// le téléphone »): one per agent at work on each iPhone that turned them on, started, updated and ended by APNs
// (`liveactivity` pushes) without the app open. Used by lib/phone.sh (`apnsLive.ts send STATE`, what an agent does now
// as JSON on stdin), by packages/cockpit/core/api.ts (the app's switch, its push-to-start token, an activity's token)
// and by webpush.ts (the iPhones whose live line leaves Web Push).
//
// STATE/apns.tsv       the devices (apns.ts); its `live` column says the app turned live activities on, `start` is the
//                      push-to-start token iOS gave it (iOS 17.2 and later)
// STATE/apns-live.tsv  one line per activity started: the device token, the agent, the activity's push token (empty
//                      until the app sends it), when it was started, the turn's start (since), the hash of the line last
//                      sent and when, `refused` once no token came for it, what Apple answered to its start, and the push
//                      that ends it (`end`) when its work was over before its token came (#1990)
// STATE/notify.log     one line per start: what Apple answered (HTTP status, reason, apns-id), then what came of it: the
//                      activity's token and after how long, or none. Never a token
//
// One activity per agent (#1990): a turn that begins within TOKEN_WAIT_SECONDS of a start without its token takes that start
// up. A start says when it was (`started`, in the activity's attributes) and the app gives it back with the token: the token
// of a start since replaced is not known, and the app ends that activity.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  COLUMNS as DEVICE_COLUMNS, DEVICE_TOKEN, GONE, TOPIC, connections, devices, devicesFile, keyConf, post, providerToken, type Device,
} from './apns.ts';
import { locked, readRows, today, writeRows } from './pushDevices.ts';

// Apple's budget: a start and a change of state at priority 10, the line at 5, at most every LIVE_GAP_SECONDS and only
// when it changed; the time worked is counted on the iPhone. An agent at work for less than START_AFTER_SECONDS lights
// nothing; at most ACTIVE_MAX at once on an iPhone.
export const LIVE_GAP_SECONDS = 15;
export const START_AFTER_SECONDS = 20;
// No activity token this long after a start: iOS did not start it (activities off, budget spent), or its token was lost;
// not tried again before the agent's next turn.
export const TOKEN_WAIT_SECONDS = 60;
export const ACTIVE_MAX = 4;
// An activity the Core can no longer update shows as stale after this; one that ended stays on the lock screen this
// long when the agent waits on the user or finished, and goes at once when it was stopped.
export const STALE_SECONDS = 15 * 60;
export const ENDED_SHOWN_SECONDS = 10 * 60;
// Apple ends an activity after 8 hours: its line is forgotten then.
const ACTIVITY_MAX_SECONDS = 8 * 3600;
const EXPIRATION_SECONDS = 3600;
const LINE_MAX = 160;
const TITLE_MAX = 80;

const COLUMNS = ['device', 'agent', 'activity', 'started', 'since', 'line', 'sent', 'refused', 'apple', 'end'] as const;
type Activity = Record<(typeof COLUMNS)[number], string>;

export type LiveState = 'working' | 'waiting' | 'done' | 'stopped';
// What lib/phone.sh says of an agent: at work (start, update), waiting on the user (blocked), done, or stopped.
export type LiveChange = {
  live: 'start' | 'update' | 'blocked' | 'done' | 'stopped'; agent: string; since?: number; line?: string;
  project?: string; title?: string; card?: string; words?: Partial<Record<LiveState, string>>;
};
export type LivePush = {
  device: Device; token: string; event: 'start' | 'update' | 'end'; priority: 5 | 10; body: string; activity: string;
};

const activitiesFile = (state: string) => path.join(state, 'apns-live.tsv');
export const activities = (state: string): Activity[] => readRows(activitiesFile(state), COLUMNS, 3);
const hashOf = (line: string) => createHash('sha256').update(line).digest('hex').slice(0, 16);
// What came of a start, for notify.log (#1960).
const outcome = (label: string, row: Activity, result: string) =>
  `${label || 'device'}: live start of ${row.agent}: Apple ${row.apple || 'answer not known'}; ${result}`;
const answerOf = (status: number, reason: string, id: string) =>
  [status ? `HTTP ${status}` : '', reason, id && `apns-id ${id}`].filter(Boolean).join(' ');
// Apple said no to a start: no activity to wait for.
const turnedDown = (row: Activity) => /^HTTP (?!2)/.test(row.apple);
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const stateOf = (live: LiveChange['live']): LiveState => (live === 'blocked' ? 'waiting' : live === 'done' ? 'done' : live === 'stopped' ? 'stopped' : 'working');

// ── The switch and the tokens ───────────────────────────────────────────────

// The app's switch on device TOKEN, and the push-to-start token iOS gives it (again at each rotation). Off forgets its
// activities. Throws RangeError for a device the Core does not have or a token that is not one.
export async function liveSet(state: string, token: string, on: boolean, start = ''): Promise<boolean> {
  if (start && !DEVICE_TOKEN.test(start)) throw new RangeError('start: the push-to-start token, in hexadecimal');
  await locked(devicesFile(state), () => {
    const rows = devices(state);
    if (!rows.some((row) => row.token === token)) throw new RangeError('this device does not get the app’s notifications: turn them on first');
    writeRows(devicesFile(state), DEVICE_COLUMNS, rows.map((row) => (row.token === token ? { ...row, live: on ? '1' : '0', start: on ? start || row.start : '' } : row)));
  });
  if (!on) await forget(state, (row) => row.device === token);
  return on;
}

// The push token of the activity iOS started for AGENT on device TOKEN, from the app woken for it; `started`, which start it
// was (an app built before #1990 does not say). False when the Core has no such activity (ended, forgotten, replaced): the
// app ends it. Work that was over before the token came ends the activity now, by Apple, or by the app when Apple does not
// take it. A start's first token is said in notify.log, late or not.
export async function liveToken(state: string, token: string, agent: string, activity: string, options: { started?: number; now?: number; origin?: string } = {}): Promise<boolean> {
  if (!DEVICE_TOKEN.test(activity)) throw new RangeError('activity: the activity’s push token, in hexadecimal');
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const device = devices(state).find((row) => row.token === token);
  const label = device?.label ?? '';
  const found = await locked(activitiesFile(state), () => {
    const rows = activities(state);
    const own = rows.find((row) => row.device === token && row.agent === agent && (!options.started || row.started === String(options.started)));
    if (!own) {
      logLine(state, `${label || 'device'}: live token of ${agent.replace(/\s+/g, ' ')}: no such activity any more`);
      return null;
    }
    if (!own.activity) logLine(state, outcome(label, own, `token after ${now - Number(own.started)} s${own.refused ? ', late' : ''}${own.end ? ', over by then' : ''}`));
    writeRows(activitiesFile(state), COLUMNS, own.end ? rows.filter((row) => row !== own) : rows.map((row) => (row === own ? { ...row, activity, refused: '' } : row)));
    return own;
  });
  if (!found?.end) return !!found;
  const conf = keyConf(state);
  if (!conf || !device) return false;
  const apple = sender(state, conf, now, options.origin);
  try {
    const [status, reason] = await apple.send({ device, token: activity, event: 'end', priority: 10, body: found.end, activity });
    if (status >= 200 && status < 300) return true;
    logLine(state, `${label || 'device'}: live end HTTP ${status ? `${status} ${reason}`.trim() : reason}`);
    return false;
  } finally {
    apple.close();
  }
}

// A line of notify.log, as lib/phone.sh phone_live_log writes what liveSend prints.
function logLine(state: string, line: string) {
  const date = new Date();
  fs.appendFileSync(path.join(state, 'notify.log'), `${today(date)} ${date.toTimeString().slice(0, 8)} apns ${line}\n`);
}

// The labels (iPhone) whose app shows live activities: their PWA's live line keeps quiet (webpush.ts).
export function liveLabels(state: string): Set<string> {
  if (!keyConf(state)) return new Set();
  return new Set(devices(state).filter((row) => row.live === '1' && row.start).map((row) => row.label));
}

// What Apple answered to the start of AGENT at STARTED, kept with its line until its outcome is known.
async function answered(state: string, device: string, agent: string, started: number, apple: string) {
  await locked(activitiesFile(state), () => {
    const rows = activities(state);
    const found = rows.find((row) => row.device === device && row.agent === agent && row.started === String(started));
    if (!found) return;
    found.apple = apple.replace(/\s+/g, ' ');
    writeRows(activitiesFile(state), COLUMNS, rows);
  });
}

async function forget(state: string, gone: (row: Activity) => boolean) {
  await locked(activitiesFile(state), () => {
    const rows = activities(state);
    const kept = rows.filter((row) => !gone(row));
    if (kept.length !== rows.length) writeRows(activitiesFile(state), COLUMNS, kept);
  });
}

// ── What goes ───────────────────────────────────────────────────────────────

// The `liveactivity` push's body: the event, the state the Widgets extension draws (AgentAttributes.ContentState), the
// attributes and the alert of a start, the date it goes stale, and when an ended one leaves the lock screen.
export function liveBody(event: 'start' | 'update' | 'end', change: LiveChange, now: number): string {
  const state = stateOf(change.live);
  const line = cut((change.line ?? '').replace(/\s+/g, ' ').trim(), LINE_MAX);
  const content = { state, word: change.words?.[state] ?? '', line, since: Number(change.since) || now };
  const aps: Record<string, unknown> = { timestamp: now, event, 'content-state': content };
  if (event === 'start') {
    const project = cut(change.project || '', TITLE_MAX);
    const title = cut(change.title || '', TITLE_MAX);
    Object.assign(aps, {
      'attributes-type': 'AgentAttributes',
      attributes: { agent: change.agent, project, title, card: change.card || '', started: now },
      alert: { title: [project, title].filter(Boolean).join(' · ') || 'omac', body: line || content.word },
    });
  }
  if (event === 'end') aps['dismissal-date'] = state === 'stopped' ? now : now + ENDED_SHOWN_SECONDS;
  else aps['stale-date'] = now + STALE_SECONDS;
  return JSON.stringify({ aps });
}

export function liveHeaders(priority: 5 | 10, jwt: string, now: number) {
  return {
    ':method': 'POST',
    authorization: `bearer ${jwt}`,
    'apns-topic': `${TOPIC}.push-type.liveactivity`,
    'apns-push-type': 'liveactivity',
    'apns-priority': String(priority),
    'apns-expiration': String(now + EXPIRATION_SECONDS),
    'content-type': 'application/json',
  };
}

// Pushes to Apple over one connection per environment, signed with the team's token, signed again once when it expired.
function sender(state: string, conf: NonNullable<ReturnType<typeof keyConf>>, now: number, origin?: string) {
  let jwt = providerToken(state, conf);
  const { sessionFor, close } = connections(origin);
  const once = (push: LivePush) => post(sessionFor(push.device.environment), push.token, liveHeaders(push.priority, jwt, now), push.body);
  const send = async (push: LivePush) => {
    const answer = await once(push);
    if (answer[0] !== 403 || answer[1] !== 'ExpiredProviderToken') return answer;
    jwt = providerToken(state, conf, true);
    return once(push);
  };
  return { send, close };
}

// What CHANGE asks on each device that has live activities on, from the activities kept: a start, an update, an end or
// nothing. Pure: returns the pushes, the activities' lines from then on, and the starts no token came for (`unanswered`).
export function livePlan(rows: Device[], kept: Activity[], change: LiveChange, now: number): { pushes: LivePush[]; activities: Activity[]; unanswered: string[] } {
  const pushes: LivePush[] = [];
  const unanswered: string[] = [];
  const line = (change.line ?? '').replace(/\s+/g, ' ').trim();
  const since = String(Number(change.since) || now);
  // Apple's 8 hours past, an activity is over whatever was said.
  let next = kept.filter((row) => now - Number(row.started) < ACTIVITY_MAX_SECONDS);
  for (const device of rows) {
    const own = next.find((row) => row.device === device.token && row.agent === change.agent);
    if (change.live !== 'start' && change.live !== 'update') {
      if (!own) continue;
      if (own.activity || turnedDown(own)) next = next.filter((row) => row !== own);
      if (own.activity) pushes.push({ device, token: own.activity, event: 'end', priority: 10, body: liveBody('end', change, now), activity: own.activity });
      else if (next.includes(own)) {
        if (!own.refused && !own.end) unanswered.push(outcome(device.label, own, `over after ${now - Number(own.started)} s, no token yet`));
        own.end = liveBody('end', change, now);
      }
      continue;
    }
    const newTurn = !!own && own.since !== since;
    if (own && !own.activity) {
      if (!own.refused && !own.end && now - Number(own.started) >= TOKEN_WAIT_SECONDS) {
        own.refused = '1';
        unanswered.push(outcome(device.label, own, `no token after ${now - Number(own.started)} s`));
      }
      if (!newTurn) continue;
      if (!turnedDown(own) && now - Number(own.started) < TOKEN_WAIT_SECONDS) {
        Object.assign(own, { since, line: '', end: '' });
        continue;
      }
    } else if (own) {
      if (!newTurn && own.line && (hashOf(line) === own.line || now - Number(own.sent) < LIVE_GAP_SECONDS)) continue;
      pushes.push({ device, token: own.activity, event: 'update', priority: newTurn || !own.line ? 10 : 5, body: liveBody('update', change, now), activity: own.activity });
      Object.assign(own, { since, line: hashOf(line), sent: String(now) });
      continue;
    }
    if (device.live !== '1' || !device.start || now - Number(since) < START_AFTER_SECONDS) continue;
    const others = next.filter((row) => row !== own);
    if (others.filter((row) => row.device === device.token && !row.refused && !row.end).length >= ACTIVE_MAX) continue;
    next = others;
    pushes.push({ device, token: device.start, event: 'start', priority: 10, body: liveBody('start', change, now), activity: '' });
    next.push({ device: device.token, agent: change.agent, activity: '', started: String(now), since, line: hashOf(line), sent: String(now), refused: '', apple: '', end: '' });
  }
  for (const row of kept) {
    if (row.activity || row.refused || row.end || next.includes(row)) continue;
    const label = rows.find((device) => device.token === row.device)?.label ?? '';
    unanswered.push(outcome(label, row, `over after ${now - Number(row.started)} s, no token yet`));
  }
  return { pushes, activities: next, unanswered };
}

// CHANGE to every iPhone that has live activities on. The activities' lines are written before the pushes go, so two
// agents' sends never undo each other; a token APNs says is gone is forgotten after (an activity's line, or the
// device's push-to-start token). Exit 0 when every push went; what failed, and the starts no token came for, on stdout.
export async function liveSend(state: string, change: LiveChange, options: { origin?: string; now?: number } = {}): Promise<number> {
  const conf = keyConf(state);
  if (!conf || !change.agent) return 0;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const rows = devices(state);
  const plan = await locked(activitiesFile(state), () => {
    const planned = livePlan(rows, activities(state), change, now);
    writeRows(activitiesFile(state), COLUMNS, planned.activities);
    return planned;
  });
  for (const line of plan.unanswered) console.log(line);
  if (!plan.pushes.length) return 0;
  const lines: string[] = [];
  const { send, close } = sender(state, conf, now, options.origin);
  const goneActivities = new Set<string>();
  const goneStarts = new Set<string>();
  try {
    for (const push of plan.pushes) {
      const [status, reason, id] = await send(push);
      const apple = answerOf(status, reason, id);
      if (push.event === 'start') await answered(state, push.device.token, change.agent, now, apple).catch(() => {}); // a measure never holds back a push
      if (status === 410 || (status === 400 && GONE.has(reason))) {
        if (push.event === 'start') {
          goneStarts.add(push.device.token);
          console.log(`${push.device.label || 'device'}: live start of ${change.agent}: Apple ${apple}; push-to-start token forgotten`);
        } else goneActivities.add(push.activity);
      } else if (!(status >= 200 && status < 300)) {
        lines.push(`${push.device.label || 'device'}: live ${push.event} HTTP ${status ? `${status} ${reason}`.trim() : reason}`);
      }
    }
  } finally {
    close();
  }
  if (goneActivities.size || goneStarts.size) {
    await forget(state, (row) => goneActivities.has(row.activity) || (goneStarts.has(row.device) && !row.activity));
  }
  if (goneStarts.size) {
    await locked(devicesFile(state), () => {
      writeRows(devicesFile(state), DEVICE_COLUMNS, devices(state).map((row) => (goneStarts.has(row.token) ? { ...row, start: '' } : row)));
    });
  }
  if (lines.length) console.log(lines.join('; ').slice(0, 400));
  return lines.length ? 1 : 0;
}

async function main(): Promise<number> {
  const [verb, state, ...rest] = process.argv.slice(2);
  if (verb !== 'send' || !state || rest.length) {
    console.error('usage: apnsLive.ts send STATE < CHANGE.json');
    return 2;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return liveSend(state, JSON.parse(Buffer.concat(chunks).toString() || '{}') as LiveChange);
}

if (import.meta.filename === fs.realpathSync(process.argv[1])) process.exitCode = await main();
