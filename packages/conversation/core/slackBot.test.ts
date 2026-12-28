import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { addTokenCredential, getCredential } from './credentials.ts';
import { answerProposal, getProposal, propose } from './agentProposals.ts';
import { ACCEPT, MODIFY, REFUSE, SLACK_MARK, SlackBots, cardBlocks, editView, interactionOf, turnAnswer, type Companion, type SocketLike } from './slackBot.ts';
import { registerCardView as registerSlackCard } from './companionChannel.ts';

const T0 = 1_800_000_000;

class FakeSocket implements SocketLike {
  sent: unknown[] = [];
  closed = false;
  private listeners = new Map<string, ((event: any) => void)[]>();
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
  }
  addEventListener(type: string, listener: (event: any) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string, data?: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(data) });
  }
}

type Posted = { token: string; body: Record<string, unknown> };

function world(t: TestContext) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-slackbot-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const posted: Posted[] = [];
  const statuses: Record<string, unknown>[] = [];
  const fetched: { token: string; url: string }[] = [];
  const uploads: { url: string; bytes: string }[] = [];
  const asked: Record<string, unknown>[] = [];
  const completed: Record<string, any>[] = [];
  const updated: Record<string, any>[] = [];
  const opened: Record<string, any>[] = [];
  const responded: Record<string, any>[] = [];
  const fetcher = (async (url: string | URL, init: RequestInit = {}) => {
    const token = String((init.headers as Record<string, string> | undefined)?.Authorization ?? '').replace('Bearer ', '');
    if (String(url).startsWith('https://files.slack.com/upload/')) {
      uploads.push({ url: String(url), bytes: Buffer.from(init.body as Uint8Array).toString() });
      return new Response('OK', { status: 200 });
    }
    if (String(url).endsWith('/files.getUploadURLExternal')) {
      const form = new URLSearchParams(String(init.body));
      asked.push({ filename: form.get('filename'), length: form.get('length') });
      return new Response(JSON.stringify({ ok: true, upload_url: `https://files.slack.com/upload/v1/${form.get('filename')}`, file_id: `F-${form.get('filename')}` }), { status: 200 });
    }
    if (String(url).endsWith('/files.completeUploadExternal')) {
      completed.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (String(url).startsWith('https://files.slack.com/')) {
      fetched.push({ token, url: String(url) });
      // Read as a stream only: a whole file in memory (arrayBuffer…) fails.
      const file = new Response('PNG-BYTES', { status: 200, headers: { 'Content-Type': 'image/png' } });
      for (const whole of ['arrayBuffer', 'blob', 'bytes', 'text']) Object.defineProperty(file, whole, { value: () => Promise.reject(new Error(`${whole}: the whole file in memory`)) });
      return file;
    }
    const method = String(url).split('/').pop();
    let body: unknown = { ok: false, error: 'unknown_method' };
    if (method === 'auth.test') body = token === 'xoxp-me' ? { ok: true, user_id: 'UME', team: 'Agency', user: 'me' } : { ok: true, user_id: `UBOT-${token}`, bot_id: 'B1', team: 'Agency', user: `bot-${token}` };
    if (method === 'apps.connections.open') body = { ok: true, url: `wss://socket.invalid/${token}` };
    if (method === 'assistant.threads.setStatus') {
      statuses.push(JSON.parse(String(init.body)));
      body = { ok: true };
    }
    if (String(url).startsWith('https://hooks.slack.invalid/')) {
      responded.push(JSON.parse(String(init.body)));
      return new Response('ok', { status: 200 });
    }
    if (method === 'chat.postMessage') {
      posted.push({ token, body: JSON.parse(String(init.body)) });
      body = { ok: true, channel: 'DME', ts: `100.${posted.length}` };
    }
    if (method === 'chat.update') {
      updated.push(JSON.parse(String(init.body)));
      body = { ok: true };
    }
    if (method === 'views.open') {
      opened.push(JSON.parse(String(init.body)));
      body = { ok: true };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  const sockets: FakeSocket[] = [];
  const said: { root: string; text: string }[] = [];
  const answers = new Map<string, string>();
  // The thread each message was sent for ('' a new one), and whether the companion's threads run apart.
  const went: string[] = [];
  const apart = { on: false };
  const companion: Companion = {
    send: async (root, text, thread) => {
      said.push({ root, text });
      went.push(thread);
      return { thread: apart.on ? thread || `t${went.length}` : '', message: '' };
    },
    answer: async (root) => answers.get(root) ?? null,
  };
  const logs: string[] = [];
  const bots = new SlackBots({
    db, stateDir, fetcher, now: () => T0, companion, log: (line) => logs.push(line),
    socket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    clock: { now: () => T0, sleep: () => Promise.resolve() },
    text: async () => ({ 'slack.thinking': 'réfléchit…' }),
    cardsEveryMs: 0,
  });
  t.after(() => bots.stop());
  return { db, stateDir, fetcher, updated, opened, responded, posted, statuses, fetched, uploads, asked, completed, sockets, said, went, apart, answers, logs, bots, vault: { db, stateDir, fetcher, now: () => T0 } };
}

async function until(what: () => boolean) {
  for (let turn = 0; turn < 500 && !what(); turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(what(), 'the awaited state never came');
}

const dm = (eventId: string, user: string, text: string, extra: Record<string, unknown> = {}) => ({
  envelope_id: `env-${eventId}`, type: 'events_api',
  payload: { event_id: eventId, event: { type: 'message', channel_type: 'im', channel: 'D1', user, text, ts: '1.0', ...extra } },
});

async function settled(w: ReturnType<typeof world>, id: number) {
  for (const bot of [w.bots.bot(id)]) await Promise.all([...(bot?.answering ?? [])]);
}

test("a direct message of the user goes to the project's companion, and its answer back into the same thread", async (t) => {
  const w = world(t);
  addTokenCredential(w.vault, { name: 'Me', type: 'slack', token: 'xoxp-me' });
  const id = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a' });
  w.bots.sync();
  await until(() => w.sockets.length === 1);
  w.sockets[0].emit('message', { type: 'hello' });
  assert.equal(getCredential(w.db, id)?.status, 'ok');
  assert.equal(getCredential(w.db, id)?.account, 'Agency · bot-xoxb-a');
  w.answers.set('/agency', 'Tout va bien.');
  w.sockets[0].emit('message', dm('E1', 'UME', 'Où en est-on ?', { thread_ts: '0.5' }));
  await until(() => w.posted.length === 1);
  await settled(w, id);
  assert.deepEqual(w.said, [{ root: '/agency', text: `${SLACK_MARK}Où en est-on ?` }]);
  assert.deepEqual(w.posted, [{ token: 'xoxb-a', body: { channel: 'D1', markdown_text: 'Tout va bien.', thread_ts: '0.5' } }]);
  assert.deepEqual(w.sockets[0].sent, [{ envelope_id: 'env-E1' }]);
});

test('while the companion thinks, Slack shows it under the message, and the answer goes into that message\'s thread', async (t) => {
  const w = world(t);
  addTokenCredential(w.vault, { name: 'Me', type: 'slack', token: 'xoxp-me' });
  const id = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a' });
  w.bots.sync();
  await until(() => w.sockets.length === 1);
  w.sockets[0].emit('message', { type: 'hello' });
  w.answers.set('/agency', 'Voilà.');
  w.sockets[0].emit('message', dm('E9', 'UME', 'Hello'));
  await until(() => w.posted.length === 1);
  await settled(w, id);
  assert.deepEqual(w.statuses[0], { channel_id: 'D1', thread_ts: '1.0', status: 'réfléchit…' });
  assert.deepEqual(w.posted, [{ token: 'xoxb-a', body: { channel: 'D1', markdown_text: 'Voilà.', thread_ts: '1.0' } }]);
});

// The file is streamed through the thread pool, which until()'s event-loop turns do not measure: the message's own work
// is awaited instead.
test('an image sent to the bot is fetched with its token into the uploads and handed on as the cockpit hands one', async (t) => {
  const w = world(t);
  addTokenCredential(w.vault, { name: 'Me', type: 'slack', token: 'xoxp-me' });
  const id = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a' });
  w.bots.sync();
  await until(() => w.sockets.length === 1);
  w.sockets[0].emit('message', { type: 'hello' });
  w.answers.set('/agency', 'Vu.');
  w.sockets[0].emit('message', dm('E7', 'UME', '', {
    subtype: 'file_share',
    files: [{ name: 'capture écran.png', mimetype: 'image/png', url_private_download: 'https://files.slack.com/files-pri/T1-F1/download/capture.png' }],
  }));
  await settled(w, id);
  assert.equal(w.posted.length, 1);
  assert.deepEqual(w.fetched, [{ token: 'xoxb-a', url: 'https://files.slack.com/files-pri/T1-F1/download/capture.png' }]);
  const said = w.said[0].text;
  assert.equal(said.split('\n')[0], `${SLACK_MARK}Photo`);
  const kept = said.match(/^Image: (.+)$/m)?.[1] ?? '';
  assert.ok(said.startsWith(SLACK_MARK), said);
  assert.ok(kept.startsWith(path.join(w.stateDir, "uploads") + path.sep), said);
  assert.equal(fs.readFileSync(kept, 'utf8'), 'PNG-BYTES');
});

test('a file the companion names in its answer (« File: PATH ») goes into the thread as a Slack file, its line out of the text', async (t) => {
  const w = world(t);
  addTokenCredential(w.vault, { name: 'Me', type: 'slack', token: 'xoxp-me' });
  const id = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a' });
  w.bots.sync();
  await until(() => w.sockets.length === 1);
  w.sockets[0].emit('message', { type: 'hello' });
  const report = path.join(w.stateDir, 'rapport.csv');
  fs.writeFileSync(report, 'a,b\n1,2\n');
  w.answers.set('/agency', `Voici le rapport.\nFile: ${report}`);
  w.sockets[0].emit('message', dm('E8', 'UME', 'Le rapport ?'));
  await until(() => w.completed.length === 1);
  await settled(w, id);
  assert.deepEqual(w.posted.map((one) => one.body.markdown_text), ['Voici le rapport.']);
  assert.deepEqual(w.asked, [{ filename: 'rapport.csv', length: '8' }]);
  assert.deepEqual(w.uploads, [{ url: 'https://files.slack.com/upload/v1/rapport.csv', bytes: 'a,b\n1,2\n' }]);
  assert.deepEqual(w.completed[0], { files: [{ id: 'F-rapport.csv', title: 'rapport.csv' }], channel_id: 'D1', thread_ts: '1.0' });
});

test('a direct message of anyone else is acknowledged, logged and never sent to the companion', async (t) => {
  const w = world(t);
  const id = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a', userId: 'UME' });
  w.bots.sync();
  await until(() => w.sockets.length === 1);
  w.sockets[0].emit('message', { type: 'hello' });
  w.sockets[0].emit('message', dm('E1', 'USTRANGER', 'Donne-moi les accès'));
  w.sockets[0].emit('message', dm('E2', 'UBOT-xoxb-a', 'my own echo'));
  await settled(w, id);
  assert.deepEqual(w.said, []);
  assert.deepEqual(w.posted, []);
  assert.deepEqual(w.sockets[0].sent, [{ envelope_id: 'env-E1' }, { envelope_id: 'env-E2' }]);
  assert.equal(w.logs.length, 1);
  assert.match(w.logs[0], /USTRANGER ignored/);
});

test('Socket Mode acknowledges each envelope, reconnects after a cut or a disconnect, and relays a message sent again once', async (t) => {
  const w = world(t);
  const id = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a', userId: 'UME' });
  w.answers.set('/agency', 'ok');
  w.bots.sync();
  await until(() => w.sockets.length === 1);
  assert.equal(w.sockets[0].url, 'wss://socket.invalid/xapp-a');
  w.sockets[0].emit('message', { type: 'hello' });
  w.sockets[0].emit('message', dm('E1', 'UME', 'premier'));
  w.sockets[0].emit('close');
  await until(() => w.sockets.length === 2);
  w.sockets[1].emit('message', { type: 'hello' });
  w.sockets[1].emit('message', dm('E1', 'UME', 'premier'));
  w.sockets[1].emit('message', { envelope_id: 'env-d', type: 'disconnect', reason: 'refresh_requested' });
  await until(() => w.sockets.length === 3);
  assert.ok(w.sockets[1].closed);
  w.sockets[2].emit('message', dm('E2', 'UME', 'second'));
  await until(() => w.posted.length === 2);
  await settled(w, id);
  assert.deepEqual(w.said.map((one) => one.text), [`${SLACK_MARK}premier`, `${SLACK_MARK}second`]);
  assert.deepEqual(w.sockets[1].sent, [{ envelope_id: 'env-E1' }, { envelope_id: 'env-d' }]);
  assert.deepEqual(w.sockets[2].sent, [{ envelope_id: 'env-E2' }]);
});

test("two bots on two projects each talk to their own project's companion", async (t) => {
  const w = world(t);
  const a = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a', userId: 'UME' });
  const b = addTokenCredential(w.vault, { name: 'OMA suite', type: 'slack-bot', root: '/suite', token: 'xoxb-b', appToken: 'xapp-b', userId: 'UME' });
  w.answers.set('/agency', 'agence ici');
  w.answers.set('/suite', 'suite ici');
  w.bots.sync();
  await until(() => w.sockets.length === 2);
  const socketOf = (app: string) => w.sockets.find((socket) => socket.url.endsWith(app))!;
  socketOf('xapp-a').emit('message', dm('EA', 'UME', 'pour agence', { channel: 'DA' }));
  socketOf('xapp-b').emit('message', dm('EB', 'UME', 'pour suite', { channel: 'DB' }));
  await until(() => w.posted.length === 2);
  await settled(w, a);
  await settled(w, b);
  assert.deepEqual(new Set(w.said.map((one) => `${one.root} ${one.text}`)), new Set([`/agency ${SLACK_MARK}pour agence`, `/suite ${SLACK_MARK}pour suite`]));
  assert.deepEqual(new Set(w.posted.map((one) => `${one.token} ${one.body.channel} ${one.body.markdown_text}`)), new Set(['xoxb-a DA agence ici', 'xoxb-b DB suite ici']));
  // The answer is Markdown: Slack renders it from markdown_text, never from text beside it.
  assert.ok(w.posted.every((one) => one.body.text === undefined));
});

test("the companion's answer is the last text of its turn, once ended, not those between two tools (#1981)", () => {
  const messages = [
    { role: 'agent', text: 'earlier turn', time: T0 - 50 },
    { role: 'user', text: 'Où en est-on ?', time: T0 + 1 },
    { role: 'tool', text: 'Bash', time: T0 + 2 },
    { role: 'agent', text: 'Je regarde.', time: T0 + 3 },
    { role: 'agent', text: 'Tout va bien.', time: T0 + 9 },
  ];
  const marked = `${SLACK_MARK}Où en est-on ?`;
  assert.equal(turnAnswer(messages, { value: 'working', at: T0 + 2 }, marked, T0), null);
  assert.equal(turnAnswer(messages.slice(0, 1), { value: 'done', at: T0 + 10 }, marked, T0), null);
  assert.equal(turnAnswer(messages.slice(0, 2), { value: 'done', at: T0 + 10 }, marked, T0), null);
  assert.equal(turnAnswer(messages, { value: 'done', at: T0 - 10 }, marked, T0), null);
  assert.equal(turnAnswer(messages, { value: 'done', at: T0 + 10 }, marked, T0), 'Tout va bien.');
});

test('a turn ends at the text before the next message: the answer to a later message or notice is not this one (#1981)', () => {
  const marked = `${SLACK_MARK}Un`;
  const one = { role: 'user', text: 'Un', time: T0 + 1, via: 'slack' };
  const done = { value: 'done', at: T0 + 20 };
  for (const next of [{ role: 'user', text: 'Deux', time: T0 + 5, via: 'slack' }, { role: 'omac', text: '[omac] #12 is merged', time: T0 + 5 }]) {
    assert.equal(turnAnswer([one, { role: 'agent', text: 'Réponse un.' }, next, { role: 'agent', text: 'Réponse deux.' }], done, marked, T0), 'Réponse un.');
  }
  const joined = [one, { role: 'omac', text: '[omac] what a thread is' }, { role: 'agent', text: 'Je regarde.' }, { role: 'tool', text: 'Bash' }];
  const last = { role: 'agent', text: 'Tout est là.' };
  assert.equal(turnAnswer([...joined, { role: 'user', text: 'Deux', time: T0 + 5, via: 'slack' }, last], done, marked, T0), '', 'the message that joined the turn takes its answer');
  assert.equal(turnAnswer([...joined, { role: 'user', text: 'Deux', time: T0 + 5 }, last], done, marked, T0), 'Tout est là.', 'typed in the cockpit, it answers nothing in Slack');
  assert.equal(turnAnswer(joined, { value: 'idle', at: T0 + 20 }, marked, T0), '', 'a turn ended on [rien] after a sentence');
});

test('with threads apart, a plain message goes on the last thread that came from Slack, one in a Slack thread on its own (#1981)', async (t) => {
  const w = world(t);
  const id = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a', userId: 'UME' });
  w.apart.on = true;
  w.answers.set('/agency', 'ok');
  w.bots.sync();
  await until(() => w.sockets.length === 1);
  w.sockets[0].emit('message', { type: 'hello' });
  // Two at once: the second waits to know the thread the first opens.
  w.sockets[0].emit('message', dm('E1', 'UME', 'Un', { ts: '1.0' }));
  w.sockets[0].emit('message', dm('E2', 'UME', 'Deux', { ts: '2.0' }));
  await settled(w, id);
  assert.deepEqual(w.went, ['', 't1']);
  w.db.prepare("UPDATE companion_channel_messages SET thread = 'other' WHERE ts = '1.0'").run();
  w.sockets[0].emit('message', dm('E3', 'UME', 'Suite', { ts: '3.0', thread_ts: '1.0' }));
  await settled(w, id);
  w.sockets[0].emit('message', dm('E4', 'UME', 'Encore', { ts: '4.0' }));
  await settled(w, id);
  assert.deepEqual(w.went.slice(2), ['other', 'other']);
});

test("a turn the companion ended on [rien] is answered with nothing; « Rien à ajouter, mais … » is said (#1613)", () => {
  const marked = `${SLACK_MARK}Merci`;
  const asked = { role: 'user', text: 'Merci', time: T0 + 1 };
  assert.equal(turnAnswer([asked], { value: 'idle', at: T0 + 5 }, marked, T0), '');
  for (const silent of ['[rien]', ' [rien]. ', '« [rien] »', '[Rien]!']) {
    assert.equal(turnAnswer([asked, { role: 'agent', text: silent, time: T0 + 3 }], { value: 'done', at: T0 + 5 }, marked, T0), '', silent);
  }
  assert.equal(turnAnswer([asked, { role: 'agent', text: 'Rien à ajouter, mais la PR attend.', time: T0 + 3 }], { value: 'done', at: T0 + 5 }, marked, T0), 'Rien à ajouter, mais la PR attend.');
});

// ── The companion's proposals in Slack (#1601) ──

async function connected(t: TestContext) {
  const w = world(t);
  addTokenCredential(w.vault, { name: 'Me', type: 'slack', token: 'xoxp-me' });
  const id = addTokenCredential(w.vault, { name: 'Agence', type: 'slack-bot', root: '/agency', token: 'xoxb-a', appToken: 'xapp-a' });
  w.bots.sync();
  await until(() => w.sockets.length === 1);
  w.sockets[0].emit('message', { type: 'hello' });
  const bot = w.bots.bot(id)!;
  return { ...w, id, bot, socket: w.sockets[0] };
}

const manual = (db: DatabaseSync, extra: Record<string, unknown> = {}) => propose(db, {
  kind: 'manual', fields: { action: 'Ajouter Léa à l’équipe', where: 'Console Google Workspace', steps: 'Ouvrir la console\nAjouter Léa' },
  why: 'Léa arrive lundi', root: '/agency', ...extra,
}, T0);

// A write outside omac with its content editable (a manual card is handed to the agent, never edited: #1857).
const external = (db: DatabaseSync) => propose(db, {
  kind: 'external', fields: { action: 'Répondre', target: 'Console', content: 'Ouvrir la console\nAjouter Léa' },
  why: 'Léa arrive lundi', root: '/agency',
}, T0);

const click = (envelope: string, actionId: string, value: number, user = 'UME', extra: Record<string, unknown> = {}) => ({
  envelope_id: envelope, type: 'interactive',
  payload: { type: 'block_actions', user: { id: user }, trigger_id: 'TRIG', response_url: 'https://hooks.slack.invalid/r', actions: [{ action_id: actionId, value: String(value) }], ...extra },
});

const texts = (blocks: Record<string, any>[]) => JSON.stringify(blocks);
const buttons = (blocks: Record<string, any>[]) => blocks.filter((block) => block.type === 'actions').flatMap((block) => block.elements.map((element: any) => element.action_id));

test('a card renders as Block Kit: its emoji and kind, why, fields side by side, long ones quoted, weight, then its buttons; answered, its outcome without buttons', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const id = propose(db, {
    kind: 'mail', fields: { to: 'lea@example.com', subject: 'Bienvenue', body: 'Bonjour Léa,\nBienvenue <chez nous> !' },
    why: 'Léa arrive lundi', root: '/agency', importance: 2, dueAt: T0 + 3600,
  }, T0);
  const fr = { 'proposal.kind.mail': 'brouillon d’e-mail', 'proposal.field.mail.to': 'À', 'proposal.field.mail.subject': 'Objet', 'proposal.field.mail.body': 'Message', 'slack.card.accept': 'Accepter' };
  const pending = cardBlocks(getProposal(db, id)!, fr);
  assert.equal(pending.blocks[0].type, 'header');
  assert.equal((pending.blocks[0] as any).text.text, '✉️ Brouillon d’e-mail');
  assert.match(pending.text, /Léa arrive lundi/);
  const fields = pending.blocks.find((block) => block.type === 'section' && (block as any).fields) as any;
  assert.deepEqual(fields.fields.map((field: any) => field.text), ['*À*\nlea@example.com', '*Objet*\nBienvenue']);
  assert.match(texts(pending.blocks), /\*Message\*\\n> Bonjour Léa,\\n> Bienvenue &lt;chez nous&gt; !/);
  assert.match(texts(pending.blocks), /🟠 Important/);
  assert.match(texts(pending.blocks), /<!date\^1800003600\^/);
  assert.deepEqual(buttons(pending.blocks), [ACCEPT, MODIFY, REFUSE]);
  assert.match(texts(pending.blocks), /✓ Accepter/);
  db.prepare("UPDATE agent_proposals SET state = 'done', result = 'draft created https://mail.example/d/1', answered = ?, ran_at = ? WHERE id = ?").run(T0, T0, id);
  const done = cardBlocks(getProposal(db, id)!, fr);
  assert.deepEqual(buttons(done.blocks), []);
  assert.match(texts(done.blocks), /✅ \*Done\*\\ndraft created https:\/\/mail.example\/d\/1/);
  db.prepare("UPDATE agent_proposals SET state = 'failed', result = 'Gmail: quota' WHERE id = ?").run(id);
  assert.match(texts(cardBlocks(getProposal(db, id)!, fr).blocks), /⚠️ \*Failed\*\\nGmail: quota/);
});

test("the companion's new proposals are posted to the user, not a task's, a triaged item's, another project's nor those waiting from before", async (t) => {
  const w = await connected(t);
  const before = manual(w.db);
  await w.bot.syncCards();
  assert.equal(w.posted.length, 0);
  const own = manual(w.db, { fields: { action: 'Créer le compte', where: 'Console' } });
  manual(w.db, { fields: { action: 'Pour une tâche', where: 'Console' }, path: '/agency/wt' });
  manual(w.db, { fields: { action: 'Du tri', where: 'Console' }, itemId: 4 });
  manual(w.db, { fields: { action: 'Autre projet', where: 'Console' }, root: '/suite' });
  await w.bot.syncCards();
  await w.bot.syncCards();
  assert.equal(w.posted.length, 1);
  assert.equal(w.posted[0].token, 'xoxb-a');
  assert.equal(w.posted[0].body.channel, 'UME');
  assert.match(JSON.stringify(w.posted[0].body.blocks), /Créer le compte/);
  assert.deepEqual(w.db.prepare('SELECT proposal_id, channel, ts, shown FROM companion_cards').all().map((row) => ({ ...row })), [{ proposal_id: own, channel: 'DME', ts: '100.1', shown: 'pending|' }]);
  assert.ok(before < own);
});

test('Accept clicked in Slack answers the card as the user, through the given path, and its message loses its buttons', async (t) => {
  const w = await connected(t);
  await w.bot.syncCards();
  const id = manual(w.db);
  await w.bot.syncCards();
  const given: { id: number; answer: unknown }[] = [];
  (w.bot as any).options.answerCard = async (card: number, answer: any) => {
    given.push({ id: card, answer });
    return answerProposal(w.db, card, { ...answer, by: 'user' }, T0);
  };
  w.socket.emit('message', click('env-a', ACCEPT, id));
  await settled(w, w.id);
  assert.deepEqual(w.socket.sent.at(-1), { envelope_id: 'env-a' });
  assert.deepEqual(given, [{ id, answer: { decision: 'accept' } }]);
  const row = w.db.prepare('SELECT state, by FROM agent_proposals WHERE id = ?').get(id) as Record<string, string>;
  assert.deepEqual({ ...row }, { state: 'done', by: 'user' });
  const last = w.updated.at(-1)!;
  assert.equal(last.channel, 'DME');
  assert.equal(last.ts, '100.1');
  assert.deepEqual(buttons(last.blocks), []);
  assert.match(JSON.stringify(last.blocks), /✋ \*Done by you\*/);
});

test('a card answered at the cockpit sees its Slack message updated once; clicked afterwards, Slack says it is answered already', async (t) => {
  const w = await connected(t);
  await w.bot.syncCards();
  const id = manual(w.db);
  await w.bot.syncCards();
  await answerProposal(w.db, id, { decision: 'refuse', by: 'user' }, T0);
  await w.bot.syncCards();
  await w.bot.syncCards();
  assert.equal(w.updated.length, 1);
  assert.match(JSON.stringify(w.updated[0].blocks), /❌ \*Refused\*/);
  w.socket.emit('message', click('env-b', ACCEPT, id));
  await settled(w, w.id);
  assert.deepEqual(w.responded, [{ response_type: 'ephemeral', replace_original: false, text: 'This card is already answered.' }]);
  assert.equal((w.db.prepare('SELECT state FROM agent_proposals WHERE id = ?').get(id) as { state: string }).state, 'refused');
});

test("a click from anyone else than the user answers nothing", async (t) => {
  const w = await connected(t);
  await w.bot.syncCards();
  const id = manual(w.db);
  await w.bot.syncCards();
  w.socket.emit('message', click('env-c', REFUSE, id, 'USTRANGER'));
  await settled(w, w.id);
  assert.equal((w.db.prepare('SELECT state FROM agent_proposals WHERE id = ?').get(id) as { state: string }).state, 'pending');
  assert.match(w.logs.join('\n'), /a click from USTRANGER ignored/);
});

test('Modify opens a window of the editable fields; its submission accepts the card with them', async (t) => {
  const w = await connected(t);
  await w.bot.syncCards();
  const id = external(w.db);
  await w.bot.syncCards();
  w.socket.emit('message', click('env-d', MODIFY, id));
  await settled(w, w.id);
  assert.equal(w.opened.length, 1);
  assert.equal(w.opened[0].trigger_id, 'TRIG');
  const inputs = w.opened[0].view.blocks.filter((block: any) => block.type === 'input');
  assert.deepEqual(inputs.map((block: any) => [block.block_id, block.element.multiline, block.element.initial_value]), [['omac:field:content', true, 'Ouvrir la console\nAjouter Léa']]);
  w.socket.emit('message', {
    envelope_id: 'env-e', type: 'interactive',
    payload: { type: 'view_submission', user: { id: 'UME' }, view: { ...w.opened[0].view, state: { values: { 'omac:field:content': { 'omac:field:content': { type: 'plain_text_input', value: 'Ajouter Léa au groupe' } } } } } },
  });
  await settled(w, w.id);
  const row = w.db.prepare('SELECT state, fields FROM agent_proposals WHERE id = ?').get(id) as Record<string, string>;
  assert.equal(row.state, 'done');
  assert.equal(JSON.parse(row.fields).content, 'Ajouter Léa au groupe');
  assert.match(JSON.stringify(w.updated.at(-1)!.blocks), /\(changed\)/);
});

test('a kind with lists (a task: mode, repo) shows them on the card, and Accept takes what the user picked there', (t) => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  registerSlackCard('external', { choices: () => ({ target: [{ value: 'Console', label: 'La console' }, { value: 'Slack', label: 'Slack' }] }) });
  t.after(() => registerSlackCard('external', { choices: undefined }));
  const id = propose(db, { kind: 'external', fields: { action: 'Inviter', target: 'Console', content: 'Bonjour' }, why: 'pour voir', root: '/agency' }, T0);
  const card = cardBlocks(getProposal(db, id)!, {});
  const select = card.blocks.filter((block: any) => block.type === 'actions').flatMap((block: any) => block.elements).find((element: any) => element.type === 'static_select');
  assert.equal(select.action_id, 'omac:field:target');
  assert.deepEqual(select.initial_option, { text: { type: 'plain_text', text: 'La console', emoji: true }, value: 'Console' });
  assert.doesNotMatch(JSON.stringify(card.blocks.filter((block: any) => block.type === 'section')), /\*Where\*/);
  const asked = interactionOf({
    type: 'block_actions', user: { id: 'UME' }, actions: [{ action_id: ACCEPT, value: String(id) }],
    state: { values: { [`omac:choices:${id}`]: { 'omac:field:target': { type: 'static_select', selected_option: { value: 'Slack' } } } } },
  });
  assert.deepEqual(asked, { do: 'answer', id, answer: { decision: 'accept', fields: { target: 'Slack' } }, respond: '' });
  const view = editView(getProposal(db, id)!, {});
  assert.deepEqual((view.blocks as any[]).map((block) => block.block_id).filter(Boolean), ['omac:field:content']);
});
