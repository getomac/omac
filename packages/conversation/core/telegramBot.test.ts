import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { addTokenCredential, getCredential } from './credentials.ts';
import { answerProposal, propose } from './agentProposals.ts';
import { getMark } from './feed.ts';
import type { Companion } from './companionChannel.ts';
import { laterAt, TELEGRAM_MARK, TelegramBot, TelegramBots } from './telegramBot.ts';
import { telegramHtml, telegramMessages } from './telegramText.ts';

const T0 = 1_800_000_000;
const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const ME = 4242;

type Call = { method: string; body: Record<string, any> };

function world(t: TestContext, { getMe = [200, { ok: true, result: { id: 123456789, is_bot: true, username: 'assistant_bot' } }] as [number, unknown] } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-telegram-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const calls: Call[] = [];
  // The updates Telegram holds, each read while its id is at least the offset asked.
  const updates: Record<string, any>[] = [];
  let messageId = 100;
  // The files Telegram keeps, by file_id: their bytes.
  const files = new Map<string, string>();
  const fetcher = (async (url: string | URL, init: RequestInit = {}) => {
    const [, fileToken, filePath] = /^https:\/\/api\.telegram\.org\/file\/bot([^/]+)\/(.+)$/.exec(String(url)) ?? [];
    if (filePath) {
      assert.equal(fileToken, TOKEN);
      const bytes = files.get(filePath.replace(/^\w+\//, '').replace(/\.\w+$/, ''));
      return new Response(bytes ?? 'not found', { status: bytes === undefined ? 404 : 200 });
    }
    const [, token, method] = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(String(url)) ?? [];
    assert.equal(token, TOKEN);
    const body = JSON.parse(String(init.body ?? '{}'));
    calls.push({ method, body });
    let answer: [number, unknown] = [200, { ok: true, result: true }];
    if (method === 'getMe') answer = getMe;
    if (method === 'getUpdates') answer = [200, { ok: true, result: updates.filter((update) => update.update_id >= (body.offset ?? 0)) }];
    if (method === 'getFile') answer = [200, { ok: true, result: { file_id: body.file_id, file_path: `photos/${body.file_id}.jpg` } }];
    if (method === 'sendMessage') answer = [200, { ok: true, result: { message_id: ++messageId, chat: { id: body.chat_id } } }];
    return new Response(JSON.stringify(answer[1]), { status: answer[0], headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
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
  const given: { id: number; answer: unknown }[] = [];
  const options = {
    db, stateDir, fetcher, now: () => T0, companion, log: (line: string) => logs.push(line),
    clock: { now: () => T0, sleep: () => Promise.resolve() }, text: async () => ({}), cardsEveryMs: 0, poll: false,
    answerCard: async (id: number, answer: any) => {
      given.push({ id, answer });
      return answerProposal(db, id, { ...answer, by: 'user' }, T0);
    },
  };
  const bots = new TelegramBots(options);
  t.after(() => bots.stop());
  const vault = { db, stateDir, fetcher, now: () => T0 };
  const id = addTokenCredential(vault, { name: 'Assistant', type: 'telegram-bot', root: '/perso', token: TOKEN });
  let next = 1;
  const push = (update: Record<string, any>) => updates.push({ update_id: next++, ...update });
  const message = (from: number, text: string, extra: Record<string, unknown> = {}) => push({ message: { message_id: next, from: { id: from, first_name: 'Camille' }, chat: { id: from, type: 'private' }, text, ...extra } });
  const click = (from: number, data: string) => push({ callback_query: { id: `q${next}`, from: { id: from }, data, message: { message_id: 101, chat: { id: from } } } });
  return { db, stateDir, files, id, bots, options, calls, said, went, apart, answers, logs, given, push, message, click, sent: (method = 'sendMessage') => calls.filter((call) => call.method === method).map((call) => call.body) };
}

type World = ReturnType<typeof world>;

async function started(w: World): Promise<TelegramBot> {
  w.bots.sync();
  const bot = w.bots.bot(w.id)!;
  for (let turn = 0; turn < 50 && !bot.state.connected; turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(bot.state.connected, 'the bot never connected');
  return bot;
}

async function polled(bot: TelegramBot) {
  await bot.pollOnce();
  await Promise.all([...bot.answering]);
}

async function paired(w: World): Promise<TelegramBot> {
  const bot = await started(w);
  w.message(ME, `/start ${bot.state.pairing}`);
  await polled(bot);
  assert.equal(bot.state.pairing, '');
  w.calls.length = 0;
  return bot;
}

test('a Telegram bot connects by getMe and shows a pairing code; the first /start with it pairs its user, a wrong one pairs nobody', async (t) => {
  const w = world(t);
  const bot = await started(w);
  assert.deepEqual((({ status, account }) => ({ status, account }))(getCredential(w.db, w.id)!), { status: 'ok', account: '@assistant_bot' });
  assert.match(bot.state.pairing, /^[A-Z2-9]{8}$/);
  const code = bot.state.pairing;
  w.message(666, '/start WRONG123');
  w.message(666, 'bonjour');
  await polled(bot);
  assert.equal(bot.state.user, '');
  assert.deepEqual(w.said, []);
  assert.deepEqual(w.sent(), []);
  assert.match(w.logs.join('\n'), /a message from 666 ignored: nobody is paired yet/);
  w.message(ME, `/start ${code}`);
  await polled(bot);
  assert.equal(bot.state.user, 'Camille');
  assert.equal(bot.state.pairing, '');
  assert.deepEqual(w.sent().map((body) => body.chat_id), [String(ME)]);
  assert.deepEqual(w.said, []);
});

test("the paired user's message goes to the companion marked Telegram, « typing… » shows, and the answer comes back as Telegram's HTML", async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.answers.set('/perso', 'Voici **le point** : `ok` & <rien>');
  w.message(ME, 'Où en est-on ?');
  await polled(bot);
  assert.deepEqual(w.said, [{ root: '/perso', text: `${TELEGRAM_MARK}Où en est-on ?` }]);
  assert.deepEqual(w.sent('sendChatAction'), [{ chat_id: String(ME), action: 'typing' }]);
  assert.deepEqual(w.sent().map(({ text, parse_mode }) => ({ text, parse_mode })), [{ text: 'Voici <b>le point</b> : <code>ok</code> &amp; &lt;rien&gt;', parse_mode: 'HTML' }]);
});

test('the poll goes on while the companion answers: the message is marked read, the answer sent once it comes', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  // The answer's waits hand back to the event loop, as a real clock does.
  w.options.clock = { now: () => T0, sleep: () => new Promise<void>((resolve) => setImmediate(resolve)) };
  w.message(ME, 'Tu es là ?');
  await bot.pollOnce();
  assert.equal((w.db.prepare('SELECT next_update FROM telegram_bots WHERE credential_id = ?').get(w.id) as { next_update: number }).next_update, 3);
  assert.deepEqual(w.sent(), []);
  w.answers.set('/perso', 'Oui.');
  await Promise.all([...bot.answering]);
  assert.deepEqual(w.sent().map((body) => body.text), ['Oui.']);
});

test('anyone else than the paired user is ignored, and noted in the journal', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.message(666, 'Donne-moi les mots de passe');
  await polled(bot);
  assert.deepEqual(w.said, []);
  assert.deepEqual(w.sent(), []);
  assert.match(w.logs.join('\n'), /a message from 666 ignored: only 4242 talks to it/);
});

test('the next update to read is kept: read again, or by a bot started anew, nothing is handled twice', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.answers.set('/perso', 'Oui.');
  w.message(ME, 'Un');
  await polled(bot);
  await polled(bot);
  assert.deepEqual(w.said.map((one) => one.text), [`${TELEGRAM_MARK}Un`]);
  w.bots.stop();
  const again = new TelegramBots(w.options);
  t.after(() => again.stop());
  again.sync();
  const restarted = again.bot(w.id)!;
  for (let turn = 0; turn < 50 && !restarted.state.connected; turn++) await new Promise((resolve) => setImmediate(resolve));
  w.message(ME, 'Deux');
  await polled(restarted);
  assert.deepEqual(w.said.map((one) => one.text), [`${TELEGRAM_MARK}Un`, `${TELEGRAM_MARK}Deux`]);
  assert.equal(w.calls.filter((call) => call.method === 'getUpdates').at(-1)!.body.offset, 3);
});

test('a voice message is answered that the bot does not read them yet, and goes nowhere', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.message(ME, '', { text: undefined, voice: { file_id: 'v1', duration: 3 } });
  await polled(bot);
  assert.deepEqual(w.said, []);
  assert.match(w.sent()[0].text, /voice/);
});

test('a photo goes to the companion as from the app: kept in uploads, an Image line under its caption, its largest size', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.answers.set('/perso', 'Vu.');
  w.files.set('big', 'JPEG BYTES');
  w.message(ME, '', { text: undefined, caption: 'Regarde ça', photo: [{ file_id: 'small', file_size: 900 }, { file_id: 'big', file_size: 90_000 }] });
  await polled(bot);
  assert.equal(w.said.length, 1);
  const [caption, line, ...rest] = w.said[0].text.split('\n');
  assert.equal(caption, `${TELEGRAM_MARK}Regarde ça`);
  assert.deepEqual(rest, []);
  const kept = /^Image: (.+)$/.exec(line)?.[1] ?? '';
  assert.equal(path.dirname(kept), path.join(w.stateDir, 'uploads'));
  assert.equal(fs.readFileSync(kept, 'utf8'), 'JPEG BYTES');
  assert.equal(fs.statSync(kept).mode & 0o777, 0o600);
  assert.deepEqual(w.sent().map((body) => body.text), ['Vu.']);
});

test('the photos of an album arrive in one message, once no other came; a PDF sent as a file goes as a File line', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  let wake = () => {};
  // The album's wait held until woken; the answer's own waits pass.
  w.options.clock = { now: () => T0, sleep: (ms: number) => (ms === 1500 ? new Promise<void>((resolve) => (wake = resolve)) : Promise.resolve()) };
  w.answers.set('/perso', 'Vu.');
  for (const id of ['p1', 'p2', 'p3']) w.files.set(id, id);
  w.message(ME, '', { text: undefined, media_group_id: 'g1', caption: 'Trois vues', photo: [{ file_id: 'p1' }] });
  w.message(ME, '', { text: undefined, media_group_id: 'g1', photo: [{ file_id: 'p2' }] });
  await bot.pollOnce();
  w.message(ME, '', { text: undefined, media_group_id: 'g1', photo: [{ file_id: 'p3' }] });
  await bot.pollOnce();
  assert.deepEqual(w.said, []);
  wake();
  await new Promise((resolve) => setImmediate(resolve));
  wake();
  await Promise.all([...bot.answering]);
  assert.equal(w.said.length, 1);
  const lines = w.said[0].text.split('\n');
  assert.equal(lines[0], `${TELEGRAM_MARK}Trois vues`);
  assert.deepEqual(lines.slice(1).map((line) => fs.readFileSync(line.replace(/^Image: /, ''), 'utf8')), ['p1', 'p2', 'p3']);
  w.files.set('doc', '%PDF');
  w.message(ME, '', { text: undefined, document: { file_id: 'doc', file_name: 'devis.pdf', mime_type: 'application/pdf', file_size: 4 } });
  await polled(bot);
  assert.match(w.said[1].text, new RegExp(`^${TELEGRAM_MARK.replace(/[[\]]/g, '\\$&')}devis\.pdf\nFile: .+-devis\.pdf$`));
});

test('a file too heavy or of a type the companion does not read is answered with the reason, and goes nowhere', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.message(ME, '', { text: undefined, document: { file_id: 'big', file_name: 'film.pdf', mime_type: 'application/pdf', file_size: 30 * 1024 * 1024 } });
  w.message(ME, '', { text: undefined, document: { file_id: 'zip', file_name: 'archive.zip', mime_type: 'application/zip', file_size: 10 } });
  w.message(ME, '', { text: undefined, sticker: { file_id: 's1' } });
  await polled(bot);
  assert.deepEqual(w.said, []);
  assert.deepEqual(w.sent('getFile'), []);
  assert.deepEqual(w.sent().map((body) => body.text), [
    'film.pdf: too heavy (30 MB), Telegram lets a bot take 20 MB at most. Send it lighter, or from the cockpit.',
    'archive.zip: not passed on, I take photos, images (PNG, JPEG, WebP, GIF) and PDFs only.',
    'This file: not passed on, I take photos, images (PNG, JPEG, WebP, GIF) and PDFs only.',
  ]);
});

test('a photo without a caption says « Photo », the title of the thread it opens (#1981)', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.answers.set('/perso', 'Vu.');
  w.files.set('p1', 'p1');
  w.message(ME, '', { text: undefined, photo: [{ file_id: 'p1' }] });
  await polled(bot);
  assert.match(w.said[0].text, /^\[Telegram\] Photo\nImage: /);
});

test('with threads apart: a plain message goes on the last thread, a reply on the thread of its message, /nouveau opens one (#1981)', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.apart.on = true;
  w.answers.set('/perso', 'ok');
  const say = async (text: string, extra: Record<string, unknown> = {}) => {
    w.message(ME, text, extra);
    await polled(bot);
    return w.went.at(-1);
  };
  const last = () => w.db.prepare('SELECT ts, thread, by_user FROM companion_channel_messages ORDER BY rowid DESC LIMIT 1').get() as { ts: string; thread: string; by_user: number };
  assert.equal(await say('Un', { message_id: 501 }), '');
  const answerOfOne = last();
  assert.deepEqual([answerOfOne.thread, answerOfOne.by_user], ['t1', 0], "the bot's answer is kept with its thread");
  assert.equal(await say('Deux', { message_id: 502 }), 't1');
  assert.equal(await say('/nouveau Trois', { message_id: 503 }), '');
  assert.equal(w.said.at(-1)!.text, `${TELEGRAM_MARK}Trois`);
  assert.equal(await say('Quatre', { message_id: 504 }), 't3');
  assert.equal(await say('Au bot', { message_id: 505, reply_to_message: { message_id: Number(answerOfOne.ts) } }), 't1');
  assert.equal(await say('Au mien', { message_id: 506, reply_to_message: { message_id: 503 } }), 't3');
  // An answer that comes after you moved on changes nothing: the last thread is the last you wrote to.
  w.db.prepare("INSERT INTO companion_channel_messages (credential_id, channel, ts, thread) VALUES (?, ?, '900', 't1')").run(w.id, String(ME));
  assert.equal(await say('Cinq', { message_id: 507, reply_to_message: { message_id: 9999 } }), 't3');
  const said = w.said.length;
  await say('/nouveau');
  assert.equal(w.said.length, said);
  assert.match(w.sent().at(-1)!.text, /after \/nouveau/);
});

test('an answer over 4096 characters goes in several messages, each with its tags closed', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  w.answers.set('/perso', Array.from({ length: 200 }, (_, at) => `Point **${at}** : un paragraphe assez long pour remplir un message, avec \`du code\`.`).join('\n\n'));
  w.message(ME, 'Le rapport ?');
  await polled(bot);
  const texts = w.sent().map((body) => String(body.text));
  assert.ok(texts.length > 1, `${texts.length} message(s)`);
  for (const text of texts) {
    assert.ok(text.length <= 4096, `${text.length} characters`);
    for (const tag of ['b', 'code']) assert.equal(text.split(`<${tag}>`).length, text.split(`</${tag}>`).length, tag);
  }
  assert.match(texts[0], /^Point <b>0<\/b>/);
  assert.match(texts.at(-1)!, /Point <b>199<\/b>/);
});

test('the Markdown of an answer shows clean in Telegram: titles, lists, tables, code and quotes, nothing left to escape', () => {
  assert.equal(telegramHtml('## Titre\n\n- un\n- [x] fait\n\n> cité\n\n```sh\nls <dir>\n```'), '<b>Titre</b>\n\n• un\n☑ fait\n\n<blockquote>cité</blockquote>\n\n<pre><code class="language-sh">ls &lt;dir&gt;</code></pre>');
  assert.equal(telegramHtml('| A | B |\n|---|---|\n| 1 | deux |'), '<pre>A  B\n─  ────\n1  deux</pre>');
  assert.equal(telegramHtml('[omac](javascript:alert(1)) et [site](https://x.fr/?a=1&b=2)'), 'omac et <a href="https://x.fr/?a=1&amp;b=2">site</a>');
  assert.deepEqual(telegramMessages(''), []);
});

const card = (db: DatabaseSync, extra: Record<string, unknown> = {}) => propose(db, {
  kind: 'manual', fields: { action: 'Ajouter Léa à l’équipe', where: 'Console Google Workspace', steps: 'Ouvrir la console\nAjouter Léa' },
  why: 'Léa arrive lundi', root: '/perso', ...extra,
}, T0);

test("the companion's new card is posted with its buttons, then edited once when answered elsewhere", async (t) => {
  const w = world(t);
  const bot = await paired(w);
  await bot.syncCards();
  const id = card(w.db);
  card(w.db, { root: '/autre', fields: { action: 'Autre projet', where: 'Console' } });
  card(w.db, { path: '/perso/wt', fields: { action: 'Pour une tâche', where: 'Console' } });
  await bot.syncCards();
  await bot.syncCards();
  const posted = w.sent();
  assert.equal(posted.length, 1);
  assert.match(posted[0].text, /<b>✋ .*<\/b>\nLéa arrive lundi/);
  assert.match(posted[0].text, /🕓 Waiting for your answer/);
  assert.deepEqual(posted[0].reply_markup.inline_keyboard.flat().map((button: any) => button.callback_data), [`a:${id}`, `r:${id}`, `l:${id}`]);
  await answerProposal(w.db, id, { decision: 'refuse', by: 'user' }, T0);
  await bot.syncCards();
  await bot.syncCards();
  const edited = w.sent('editMessageText');
  assert.equal(edited.length, 1);
  assert.equal(String(edited[0].message_id), (w.db.prepare('SELECT ts FROM companion_cards WHERE proposal_id = ?').get(id) as { ts: string }).ts);
  assert.match(edited[0].text, /❌ <b>Refused<\/b>/);
  assert.deepEqual(edited[0].reply_markup.inline_keyboard, []);
});

test('Accept tapped by the user answers the card through the given path; a tap from anyone else answers nothing', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  await bot.syncCards();
  const id = card(w.db);
  await bot.syncCards();
  w.click(666, `a:${id}`);
  await polled(bot);
  assert.deepEqual(w.given, []);
  assert.match(w.logs.join('\n'), /a click from 666 ignored/);
  w.click(ME, `a:${id}`);
  await polled(bot);
  assert.deepEqual(w.given, [{ id, answer: { decision: 'accept' } }]);
  assert.equal((w.db.prepare('SELECT state FROM agent_proposals WHERE id = ?').get(id) as { state: string }).state, 'done');
  assert.match(w.sent('editMessageText').at(-1)!.text, /✋ <b>Done by you<\/b>/);
  w.click(ME, `r:${id}`);
  await polled(bot);
  assert.match(w.sent().at(-1)!.text, /already answered/);
});

test('Later shows its hours; one picked puts the card off in To do until then', async (t) => {
  const w = world(t);
  const bot = await paired(w);
  await bot.syncCards();
  const id = card(w.db);
  await bot.syncCards();
  w.click(ME, `l:${id}`);
  await polled(bot);
  const hours = w.sent('editMessageReplyMarkup')[0].reply_markup.inline_keyboard.flat().map((button: any) => button.callback_data);
  assert.ok(hours.includes(`l:${id}:hour`) && hours.includes(`l:${id}:tomorrow`) && hours.includes(`b:${id}`), hours.join(' '));
  w.click(ME, `l:${id}:hour`);
  await polled(bot);
  assert.equal(getMark(w.db, `proposal:${id}`)?.snoozedUntil, laterAt('hour', T0));
  assert.match(String(w.sent('answerCallbackQuery').at(-1)!.text), /Put off until/);
  assert.equal((w.db.prepare('SELECT state FROM agent_proposals WHERE id = ?').get(id) as { state: string }).state, 'pending');
});

test("a token Telegram refuses (getMe 401) marks the credential expired with Telegram's words", async (t) => {
  const w = world(t, { getMe: [401, { ok: false, error_code: 401, description: 'Unauthorized' }] });
  w.bots.sync();
  const bot = w.bots.bot(w.id)!;
  for (let turn = 0; turn < 50 && getCredential(w.db, w.id)?.status === 'untested'; turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual((({ status, lastError }) => ({ status, lastError }))(getCredential(w.db, w.id)!), { status: 'expired', lastError: 'Telegram: Unauthorized' });
  assert.equal(bot.state.connected, false);
});

test('a long read that times out is started again at the same update with no error said; Telegram gone at the next call is said', async (t) => {
  const w = world(t);
  const lateRead = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  const reads: { offset: unknown; connected: boolean; error: string }[] = [];
  let away = false;
  let bot: TelegramBot;
  const fetcher = (async (url: string | URL, init: RequestInit = {}) => {
    if (away) {
      bot.stop();
      throw new Error('fetch failed');
    }
    if (!String(url).endsWith('/getUpdates')) return w.options.fetcher(url, init);
    reads.push({ offset: JSON.parse(String(init.body)).offset, connected: bot.state.connected, error: bot.state.error });
    away = reads.length === 3;
    throw lateRead();
  }) as typeof fetch;
  w.db.prepare('INSERT INTO telegram_bots (credential_id, bot_id, next_update) VALUES (?, ?, 7)').run(w.id, '123456789');
  bot = new TelegramBot({ ...getCredential(w.db, w.id)! }, { ...w.options, fetcher, poll: true });
  await bot.start();
  assert.deepEqual(reads, Array(3).fill({ offset: 7, connected: true, error: '' }));
  assert.deepEqual(w.logs.map((line) => line.replace(/^.*\): /, '')), ['Telegram: fetch failed']);
  assert.deepEqual([bot.state.connected, bot.state.error, getCredential(w.db, w.id)!.status], [false, 'Telegram: fetch failed', 'error']);
});

test("a watch's line reaches the paired user only, with its link as a button", async (t) => {
  const w = world(t);
  const bot = await started(w);
  assert.equal(await bot.say('PR prête'), false);
  w.message(ME, `/start ${bot.state.pairing}`);
  await polled(bot);
  assert.equal(await bot.say('PR <prête>', { label: 'Ouvrir', url: 'https://github.com/o/r/pull/1' }), true);
  const last = w.sent().at(-1)!;
  assert.equal(last.text, 'PR &lt;prête&gt;');
  assert.deepEqual(last.reply_markup, { inline_keyboard: [[{ text: 'Ouvrir', url: 'https://github.com/o/r/pull/1' }]] });
});
