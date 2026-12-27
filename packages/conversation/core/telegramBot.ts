// omac — the Telegram bot of a project's companion (#1925, docs/ARCHITECTURE.md « Les canaux de messagerie d'un
// compagnon »): one bot per telegram-bot credential of the vault (credentials.ts), reading its updates by long polling
// (getUpdates), so that no public address is needed; offline, it reads again after 1 s, then up to 60 s. The next update to
// read is kept in telegram_bots (this file alone writes it) once each is handled: nothing read twice, nothing lost on a
// restart. It answers one Telegram user: the one who sent the pairing code the cockpit shows (`/start CODE`, which the
// link t.me/BOT?start=CODE sends); anyone else, nothing is sent, one line in the journal. The user's text goes to the
// project's companion marked TELEGRAM_MARK, « typing… » shows while the turn runs, and its answer comes back as Telegram's
// HTML (telegramText.ts). With the companion's threads apart, a message goes on the last thread, the one of the message it
// answers, or a new one after /nouveau (ChannelThreads). A photo, an image or a PDF goes with it as from the cockpit's chat: kept in STATE/uploads, one
// « Image: PATH » or « File: PATH » line each under the caption, the photos of an album in one message. The companion's new cards are posted with Accept, Refuse and Later buttons and updated when
// answered anywhere (companionChannel.ts). The companion itself is the product's: this brick names no task.

import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { answerProposal, getProposal, type Answer, type Proposal } from './agentProposals.ts';
import {
  awaitAnswer, ChannelBots, ChannelThreads, CompanionCards, cut, escaped, keepUpload, labelOf, partsOf, REAL_CLOCK, sayOf, settleCard, statusLine, titleOf, wordlessFile, wordsOf,
  type CardTransport, type Clock, type Companion, type Link, type Say, type Sent, type Text,
} from './companionChannel.ts';
import { setOutcome, telegramBots, telegramBotToken, type Credential, type Vault } from './credentials.ts';
import { markCard, Refused as MarkRefused } from './feed.ts';
import { escapeHtml, plainOf, TEXT_MAX, telegramMessages } from './telegramText.ts';

export const TELEGRAM_MARK = '[Telegram] ';
const TELEGRAM_API = 'https://api.telegram.org';
const POLL_SECONDS = 50;
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 60_000;
const CARDS_EVERY_MS = 3000;
// Telegram sends an album as one message per photo, a few ms apart: given to the companion once none came for this long.
const ALBUM_WAIT_MS = 1500;
// The most a bot may download (getFile), in bytes.
const FILE_MAX = 20 * 1024 * 1024;
// What the companion reads: the images the cockpit takes, and PDFs.
const FILE_KINDS: Record<string, 'Image' | 'File'> = { 'image/png': 'Image', 'image/jpeg': 'Image', 'image/webp': 'Image', 'image/gif': 'Image', 'application/pdf': 'File' };
// The pairing code: no letter that reads as another (0/O, 1/I/L).
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
// The command that opens a new thread, its text after it.
const FRESH = /^\/nouveau(?:@\w+)?(?:\s+|$)/i;

export type TelegramOptions = Vault & {
  companion: Companion;
  clock?: Clock;
  log?: (line: string) => void;
  // The user's answer to a card clicked in Telegram, as the cockpit gives it (the agent told); without it, answered here alone.
  answerCard?: (id: number, answer: Answer) => Promise<Proposal>;
  text?: () => Promise<Text>;
  // How often the proposals are read again (0: never by itself, a test calls syncCards).
  cardsEveryMs?: number;
  // false: the bot connects but reads no update by itself (a test calls pollOnce).
  poll?: boolean;
  // The cockpit's address of a card, when it is reachable from the phone: the card's « Modify in the cockpit ».
  cardLink?: (proposal: Proposal) => string;
};

export type TelegramBotState = {
  id: number; root: string; name: string; account: string; connected: boolean; error: string;
  // The bot's @name, the user it answers (empty: nobody paired yet) and, until then, the code that pairs them.
  username: string; user: string; pairing: string;
};

type BotRow = { bot_id: string; username: string; next_update: number; user_id: string; chat_id: string; user_name: string; pairing_code: string };
type Answered = Record<string, any> & { ok?: boolean; status?: number; description?: string };
// A file of a message: to fetch (id) as an Image or File line, or refused (said to the user); NAME empty for a photo.
type Attached = { id: string; name: string; line: 'Image' | 'File'; refused: '' | 'type' | 'size'; size: number };

// The files of MESSAGE: its photo at its largest size, its document; a video, an animation or a sticker refused for its type.
export function attachedOf(message: Record<string, any>): Attached[] {
  const sized = (file: Record<string, any>, name: string, line: Attached['line'] | null): Attached => ({
    id: String(file.file_id ?? ''), name, line: line ?? 'File', size: Number(file.file_size ?? 0),
    refused: !line ? 'type' : Number(file.file_size ?? 0) > FILE_MAX ? 'size' : '',
  });
  if (Array.isArray(message.photo) && message.photo.length) return [sized(message.photo.at(-1), '', 'Image')];
  for (const other of ['animation', 'video', 'sticker']) if (message[other]) return [sized(message[other], String(message[other].file_name ?? ''), null)];
  if (message.document) {
    const kind = String(message.document.mime_type ?? '').toLowerCase();
    return [sized(message.document, String(message.document.file_name ?? ''), Object.hasOwn(FILE_KINDS, kind) ? FILE_KINDS[kind] : null)];
  }
  return [];
}

const pairingCode = () => [...randomBytes(CODE_LENGTH)].map((byte) => CODE_LETTERS[byte % CODE_LETTERS.length]).join('');

// The hour of a Later button, from NOW (seconds): in an hour, tonight at 6 pm, tomorrow at 9 am, local time.
export function laterAt(when: string, now: number): number | null {
  if (when === 'hour') return now + 3600;
  const day = new Date(now * 1000);
  if (when === 'tonight') return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 18).getTime() / 1000;
  if (when === 'tomorrow') return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 9).getTime() / 1000;
  return null;
}

const hourOf = (at: number) => new Date(at * 1000).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

// The card of a proposal as Telegram shows it: its HTML (title, why, question, fields, importance and due date, where it
// stands) and, while it waits, its buttons; LINK, the cockpit's address of the card.
export function telegramCard(proposal: Proposal, text: Text, link = ''): { text: string; reply_markup: { inline_keyboard: Record<string, string>[][] } } {
  const parts = partsOf(proposal, text);
  const { say, kind } = parts;
  const head = [`<b>${escaped(titleOf(parts))}</b>\n${escaped(cut(proposal.why, 1200))}`];
  if (proposal.question) head.push(`❓ <b>${escaped(say('slack.card.question', 'Question'))}</b>\n${escaped(cut(proposal.question, 600))}`);
  const short: string[] = [];
  const long: string[] = [];
  for (const [name, spec] of Object.entries(kind.fields)) {
    const value = proposal.fields[name] ?? '';
    if (!value.trim() || parts.hidden.has(name)) continue;
    const shown = parts.choices[name]?.find((choice) => choice.value === value)?.label ?? value;
    const label = escaped(labelOf(parts, name));
    if (!spec.multiline && !shown.includes('\n') && shown.length <= 120) short.push(`<b>${label}</b> : ${escaped(shown)}`);
    else long.push(`<b>${label}</b>\n<blockquote expandable>${escaped(cut(shown, 700))}</blockquote>`);
  }
  const weight: string[] = [];
  if (proposal.importance >= 3) weight.push(`🔴 ${say('slack.card.critical', 'Critical')}`);
  else if (proposal.importance === 2) weight.push(`🟠 ${say('slack.card.important', 'Important')}`);
  if (proposal.dueAt) weight.push(`📅 ${say('slack.card.due', 'Due')} ${hourOf(proposal.dueAt)}`);
  const foot = [...(weight.length ? [weight.join(' · ')] : []), statusLine(proposal, say, (said) => `<b>${said}</b>`, 600)];
  const written = () => [...head, ...(short.length ? [short.join('\n')] : []), ...long, ...foot].join('\n\n');
  // Over Telegram's limit, the longest fields go first.
  while (written().length > TEXT_MAX && long.length) long.pop();
  const buttons: Record<string, string>[][] = proposal.state !== 'pending' ? [] : [
    [{ text: `✓ ${say('slack.card.accept', 'Accept')}`, callback_data: `a:${proposal.id}` }, { text: `✕ ${say('slack.card.refuse', 'Refuse')}`, callback_data: `r:${proposal.id}` }],
    [{ text: `🕓 ${say('telegram.card.later', 'Later')}`, callback_data: `l:${proposal.id}` }, ...(link ? [{ text: `✎ ${say('telegram.card.edit', 'Change in the cockpit')}`, url: link }] : [])],
  ];
  return { text: written(), reply_markup: { inline_keyboard: buttons } };
}

// The Later choices of card ID at NOW: tonight only before 5 pm.
function laterKeyboard(id: number, say: Say, now: number) {
  const tonight = laterAt('tonight', now)!;
  return {
    inline_keyboard: [
      [
        { text: say('telegram.card.later_hour', 'In an hour'), callback_data: `l:${id}:hour` },
        ...(tonight - now > 3600 ? [{ text: say('telegram.card.later_tonight', 'Tonight 6 pm'), callback_data: `l:${id}:tonight` }] : []),
        { text: say('telegram.card.later_tomorrow', 'Tomorrow 9 am'), callback_data: `l:${id}:tomorrow` },
      ],
      [{ text: `← ${say('telegram.card.back', 'Back')}`, callback_data: `b:${id}` }],
    ],
  };
}

export class TelegramBot {
  readonly state: TelegramBotState;
  private stopped = false;
  private retryMs = RETRY_MIN_MS;
  private watching = false;
  private readonly abort = new AbortController();
  private readonly cards: CompanionCards;
  private readonly threads: ChannelThreads;
  readonly answering = new Set<Promise<void>>();
  private options: TelegramOptions;
  // The albums being received, by media_group_id: their chat and the messages come so far.
  private readonly albums = new Map<string, { chat: string; messages: Record<string, any>[] }>();

  constructor(found: Credential, options: TelegramOptions) {
    this.options = options;
    this.state = { id: found.id, root: found.root, name: found.name, account: found.account, connected: false, error: '', username: '', user: '', pairing: '' };
    this.cards = new CompanionCards(options.db, found.id, found.root, () => this.clock().now(), (line) => this.log(line));
    this.threads = new ChannelThreads(options.db, found.id);
    this.refresh();
  }

  private log(line: string) {
    (this.options.log ?? ((text) => console.error(text)))(`omac serve: Telegram bot ${this.state.name} (${this.state.root}): ${line}`);
  }

  private clock(): Clock {
    return this.options.clock ?? REAL_CLOCK;
  }

  private row(): BotRow {
    const { db } = this.options;
    db.prepare('INSERT OR IGNORE INTO telegram_bots (credential_id) VALUES (?)').run(this.state.id);
    return db.prepare('SELECT bot_id, username, next_update, user_id, chat_id, user_name, pairing_code FROM telegram_bots WHERE credential_id = ?').get(this.state.id) as BotRow;
  }

  private refresh(): BotRow {
    const row = this.row();
    Object.assign(this.state, { username: row.username, user: row.user_id ? row.user_name || row.user_id : '', pairing: row.user_id ? '' : row.pairing_code });
    return row;
  }

  // A call of the Bot API; its HTTP status kept (401: the token no longer works).
  private async call(method: string, body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Answered> {
    const token = telegramBotToken(this.options, this.state.id);
    const response = await (this.options.fetcher ?? fetch)(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(20_000),
    });
    return { status: response.status, ...((await response.json().catch(() => ({}))) as Record<string, any>) };
  }

  private failed(error: string, status?: number) {
    this.state.connected = false;
    this.state.error = error;
    setOutcome(this.options.db, this.state.id, status === 401 ? 'expired' : 'error', error, this.clock().now());
    this.log(error);
  }

  // The bot read (getMe): another bot than the one paired pairs again; nobody paired, a code to pair with.
  async connect(): Promise<boolean> {
    const me = await this.call('getMe').catch((error) => ({ ok: false, description: (error as Error).message }) as Answered);
    if (me.ok !== true) {
      this.failed(`Telegram: ${me.description ?? 'no answer'}`, me.status);
      return false;
    }
    const { db } = this.options;
    const botId = String(me.result?.id ?? '');
    const username = String(me.result?.username ?? '');
    const row = this.row();
    if (row.bot_id !== botId) {
      db.prepare("UPDATE telegram_bots SET bot_id = ?, next_update = 0, user_id = '', chat_id = '', user_name = '', pairing_code = '' WHERE credential_id = ?").run(botId, this.state.id);
      this.threads.forget();
    }
    db.prepare('UPDATE telegram_bots SET username = ? WHERE credential_id = ?').run(username, this.state.id);
    if (!this.row().user_id && !this.row().pairing_code) db.prepare('UPDATE telegram_bots SET pairing_code = ? WHERE credential_id = ?').run(pairingCode(), this.state.id);
    this.refresh();
    this.state.account = username ? `@${username}` : this.state.name;
    this.state.connected = true;
    this.state.error = '';
    setOutcome(db, this.state.id, 'ok', '', this.clock().now(), this.state.account);
    this.retryMs = RETRY_MIN_MS;
    this.watchCards();
    return true;
  }

  // A long read that timed out is no error by itself: getMe tells whether Telegram still answers, then it reads again.
  async start(): Promise<void> {
    if (this.stopped) return;
    if (this.options.poll === false) {
      await this.connect();
      return;
    }
    while (!this.stopped) {
      try {
        if (this.state.connected || (await this.connect())) {
          await this.pollOnce();
          continue;
        }
      } catch (error) {
        if (this.stopped) return;
        if ((error as Error).name === 'TimeoutError') {
          if (await this.connect()) continue;
        } else this.failed(`Telegram: ${(error as Error).message}`, (error as { status?: number }).status);
      }
      const wait = this.retryMs;
      this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs * 2);
      await this.clock().sleep(wait);
    }
  }

  stop(): void {
    this.stopped = true;
    this.abort.abort();
  }

  // One read of the updates waiting (Telegram holds it up to 50 s while there is none), each handled then marked read.
  async pollOnce(): Promise<void> {
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout((POLL_SECONDS + 15) * 1000)]);
    const next = this.row().next_update;
    const got = await this.call('getUpdates', { ...(next ? { offset: next } : {}), timeout: this.options.poll === false ? 0 : POLL_SECONDS, allowed_updates: ['message', 'callback_query'] }, signal);
    if (got.ok !== true) throw Object.assign(new Error(String(got.description ?? 'no answer')), { status: got.status });
    this.retryMs = RETRY_MIN_MS;
    for (const update of (got.result ?? []) as Record<string, any>[]) {
      await this.handle(update).catch((error) => this.log(`an update not handled: ${(error as Error).message}`));
      this.options.db.prepare('UPDATE telegram_bots SET next_update = ? WHERE credential_id = ?').run(Number(update.update_id) + 1, this.state.id);
    }
  }

  private track(work: Promise<void>): void {
    this.answering.add(work);
    void work.finally(() => this.answering.delete(work));
  }

  private words(): Promise<Text> {
    return wordsOf(this.options.text);
  }

  private async handle(update: Record<string, any>): Promise<void> {
    if (update.callback_query) return this.clicked(update.callback_query);
    const message = update.message;
    if (!message || message.chat?.type !== 'private') return;
    const from = String(message.from?.id ?? '');
    const chat = String(message.chat.id);
    const text = String(message.text ?? message.caption ?? '').trim();
    const row = this.row();
    const say = sayOf(await this.words());
    if (!row.user_id) {
      const given = (/^\/start\s+(\S+)$/.exec(text)?.[1] ?? text).toUpperCase();
      if (!row.pairing_code || given !== row.pairing_code) {
        this.log(`a message from ${from || 'an unknown author'} ignored: nobody is paired yet, and it did not give the pairing code`);
        return;
      }
      const name = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(' ') + (message.from?.username ? ` (@${message.from.username})` : '');
      this.options.db.prepare("UPDATE telegram_bots SET user_id = ?, chat_id = ?, user_name = ?, pairing_code = '' WHERE credential_id = ?").run(from, chat, name.trim(), this.state.id);
      this.refresh();
      await this.send(chat, escapeHtml(say('telegram.paired', 'Connected. Write to me here: your messages go to the companion, its answers and cards come back. When its threads run apart, a message goes on the last one; reply to a message to go on its thread, or start with /nouveau to open a new one.')));
      return;
    }
    if (from !== row.user_id) {
      this.log(`a message from ${from || 'an unknown author'} ignored: only ${row.user_id} talks to it`);
      return;
    }
    if (message.voice || message.audio || message.video_note) {
      await this.send(chat, escapeHtml(say('telegram.voice', 'I do not read voice messages yet: write it to me.')));
      return;
    }
    if (message.media_group_id) {
      const id = String(message.media_group_id);
      const album = this.albums.get(id);
      if (album) album.messages.push(message);
      else {
        this.albums.set(id, { chat, messages: [message] });
        this.track(this.albumDone(id).catch((error) => this.log(`an album not relayed: ${(error as Error).message}`)));
      }
      return;
    }
    if (!attachedOf(message).length && /^\/start\b/.test(text)) {
      await this.send(chat, escapeHtml(say('telegram.paired', 'Connected. Write to me here: your messages go to the companion, its answers and cards come back. When its threads run apart, a message goes on the last one; reply to a message to go on its thread, or start with /nouveau to open a new one.')));
      return;
    }
    const given = await this.deliver(chat, [message]);
    if (given) this.track(given.answering);
  }

  // The album ID given to the companion once no photo of it came for ALBUM_WAIT_MS.
  private async albumDone(id: string): Promise<void> {
    const album = this.albums.get(id)!;
    let parts = 0;
    while (parts !== album.messages.length && !this.stopped) {
      parts = album.messages.length;
      await this.clock().sleep(ALBUM_WAIT_MS);
    }
    this.albums.delete(id);
    const given = await this.deliver(album.chat, album.messages);
    await given?.answering;
  }

  // MESSAGES to the companion as one: their captions (/nouveau taken off, a photo without one said « Photo »), then a line per file fetched; a file refused or not fetched is said
  // to the user with its reason, and to the companion when the rest goes. The answer's work back, null when nothing went:
  // wrapped, an async function would wait for a promise it returns.
  private async deliver(chat: string, messages: Record<string, any>[]): Promise<{ answering: Promise<void> } | null> {
    const say = sayOf(await this.words());
    const written = messages.map((message) => String(message.text ?? message.caption ?? '').trim()).filter(Boolean).join('\n');
    const fresh = FRESH.test(written);
    const lines = [written.replace(FRESH, '')];
    const attached = messages.flatMap(attachedOf);
    const refused: string[] = [];
    let files = 0;
    for (const file of attached) {
      const name = file.name || (file.line === 'Image' && !file.refused ? say('telegram.file_photo', 'The photo') : say('telegram.file_this', 'This file'));
      if (file.refused === 'type') refused.push(say('telegram.file_type', '{name}: not passed on, I take photos, images (PNG, JPEG, WebP, GIF) and PDFs only.', { name }));
      else if (file.refused === 'size') {
        const mb = (bytes: number) => String(Math.ceil(bytes / 1024 / 1024));
        refused.push(say('telegram.file_too_big', '{name}: too heavy ({size} MB), Telegram lets a bot take {max} MB at most. Send it lighter, or from the cockpit.', { name, size: mb(file.size), max: mb(FILE_MAX) }));
      } else {
        try {
          lines.push(`${file.line}: ${await this.download(file)}`);
          lines[0] ||= wordlessFile(say, file.line === 'Image', file.name);
          files++;
        } catch (error) {
          refused.push(say('telegram.file_failed', '{name}: not received from Telegram ({reason}).', { name, reason: (error as Error).message }));
        }
      }
    }
    if (refused.length) await this.send(chat, escapeHtml(refused.join('\n')));
    if (!lines[0] && !files) {
      if (fresh && !attached.length) await this.send(chat, escapeHtml(say('telegram.new_empty', 'Write your message after /nouveau: it opens a new thread.')));
      return null;
    }
    const marked = `${TELEGRAM_MARK}${[...lines, ...refused.map((said) => `(${said})`)].join('\n')}`;
    const since = this.clock().now();
    let sent: Sent;
    try {
      const answers = messages.map((message) => message.reply_to_message?.message_id).find(Boolean);
      sent = await this.threads.send(this.options.companion, this.state.root, marked, { channel: chat, ids: messages.map((message) => String(message.message_id)), answers: String(answers ?? ''), fresh });
    } catch (error) {
      await this.send(chat, escapeHtml(say('telegram.not_delivered', 'Not delivered to the companion: {reason}', { reason: (error as Error).message })));
      return null;
    }
    return { answering: this.answer(chat, marked, since, sent).catch((error) => this.log(`the answer not sent: ${(error as Error).message}`)) };
  }

  // FILE fetched from Telegram (getFile gives its path, the bot's token reads it) into STATE/uploads.
  private async download(file: Attached): Promise<string> {
    const got = await this.call('getFile', { file_id: file.id });
    const where = String(got.result?.file_path ?? '');
    if (got.ok !== true || !where) throw new Error(String(got.description ?? 'no file path'));
    const response = await (this.options.fetcher ?? fetch)(`${TELEGRAM_API}/file/bot${telegramBotToken(this.options, this.state.id)}/${where}`, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Telegram answered ${response.status}`);
    return keepUpload(this.options.stateDir, file.name || path.basename(where), response);
  }

  private async answer(chat: string, marked: string, since: number, sent: Sent): Promise<void> {
    const answer = await awaitAnswer({
      companion: this.options.companion, root: this.state.root, marked, since, sent, clock: this.clock(), stopped: () => this.stopped,
      // « typing… » lasts 5 s: shown again at each read of the answer.
      waiting: async () => void (await this.call('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => undefined)),
    });
    if (answer) await this.sendMarkdown(chat, answer, sent.thread);
  }

  // MARKDOWN of the companion's THREAD in as many messages as it takes; one Telegram cannot read sent again as plain text.
  async sendMarkdown(chat: string, markdown: string, thread = ''): Promise<void> {
    for (const html of telegramMessages(markdown)) this.threads.keep(chat, String((await this.send(chat, html)).result?.message_id ?? ''), thread);
  }

  private async send(chat: string, html: string, more: Record<string, unknown> = {}): Promise<Answered> {
    const body = { chat_id: chat, link_preview_options: { is_disabled: true }, ...more };
    let sent = await this.call('sendMessage', { ...body, text: html, parse_mode: 'HTML' });
    if (sent.ok !== true && /parse entities/i.test(String(sent.description))) sent = await this.call('sendMessage', { ...body, text: plainOf(html) });
    if (sent.ok !== true) this.log(`a message not sent: ${sent.description ?? 'no answer'}`);
    return sent;
  }

  // ── The cards ─────────────────────────────────────────────────────────────

  private watchCards(): void {
    const every = this.options.cardsEveryMs ?? CARDS_EVERY_MS;
    if (this.watching || every <= 0) return;
    this.watching = true;
    void (async () => {
      while (!this.stopped) {
        await this.syncCards();
        await this.clock().sleep(every);
      }
    })();
  }

  syncCards(): Promise<void> {
    return this.cards.sync(async () => {
      const chat = this.row().chat_id;
      return !chat || this.stopped ? null : this.transport(chat, await this.words());
    });
  }

  private transport(chat: string, text: Text): CardTransport {
    const link = (proposal: Proposal) => this.options.cardLink?.(proposal) ?? '';
    return {
      post: async (proposal) => {
        const card = telegramCard(proposal, text, link(proposal));
        const posted = await this.send(chat, card.text, { reply_markup: card.reply_markup }).catch((error) => ({ ok: false, description: (error as Error).message }) as Answered);
        if (posted.ok === true) return { channel: chat, ts: String(posted.result?.message_id ?? '') };
        this.log(`card ${proposal.id} not posted: ${posted.description ?? 'no answer'}`);
        return null;
      },
      update: async (card, proposal) => {
        const edited = await this.call('editMessageText', { chat_id: card.channel, message_id: Number(card.ts), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...telegramCard(proposal, text, link(proposal)) });
        if (edited.ok !== true && !/not modified/.test(String(edited.description))) this.log(`card ${proposal.id} not updated: ${edited.description ?? 'no answer'}`);
      },
    };
  }

  // A button of a card, by the paired user alone: Accept and Refuse answer it as at the cockpit; Later shows its hours,
  // an hour puts the card off in To do (feed.ts) until then; Back shows the card's buttons again.
  private async clicked(query: Record<string, any>): Promise<void> {
    const row = this.row();
    const from = String(query.from?.id ?? '');
    const [verb, number, when] = String(query.data ?? '').split(':');
    const id = Number(number);
    if (!row.user_id || from !== row.user_id) {
      this.log(`a click from ${from || 'an unknown author'} ignored: only ${row.user_id || 'its owner'} answers the cards`);
      await this.call('answerCallbackQuery', { callback_query_id: query.id }).catch(() => undefined);
      return;
    }
    const text = await this.words();
    const say = sayOf(text);
    const chat = String(query.message?.chat?.id ?? row.chat_id);
    const messageId = Number(query.message?.message_id ?? 0);
    const keyboard = (reply_markup: unknown) => this.call('editMessageReplyMarkup', { chat_id: chat, message_id: messageId, reply_markup }).catch(() => undefined);
    let toast = '';
    if ((verb === 'a' || verb === 'r') && id > 0) {
      await this.call('answerCallbackQuery', { callback_query_id: query.id }).catch(() => undefined);
      const { db } = this.options;
      await settleCard({
        db, id, answer: { decision: verb === 'a' ? 'accept' : 'refuse' }, say, sleep: (ms) => this.clock().sleep(ms), sync: () => this.syncCards(),
        tell: async (said) => void (await this.send(chat, escapeHtml(said), messageId ? { reply_parameters: { message_id: messageId } } : {})),
        run: this.options.answerCard ?? ((card, answer) => answerProposal(db, card, { ...answer, by: 'user' }, this.clock().now(), this.options)),
      });
      return;
    }
    const proposal = id > 0 ? getProposal(this.options.db, id) : null;
    if (proposal && verb === 'l' && !when) await keyboard(laterKeyboard(id, say, this.clock().now()));
    else if (proposal && verb === 'l') {
      const at = laterAt(when, this.clock().now());
      try {
        if (at === null) throw new MarkRefused('later: an hour, tonight or tomorrow');
        markCard(this.options.db, `proposal:${id}`, { later: at }, this.clock().now());
        toast = say('telegram.card.later_set', 'Put off until {when}', { when: hourOf(at) });
      } catch (error) {
        if (!(error instanceof MarkRefused)) throw error;
        toast = say('slack.card.not_applied', 'Not applied: {reason}', { reason: error.message });
      }
      await keyboard(telegramCard(proposal, text, this.options.cardLink?.(proposal) ?? '').reply_markup);
    } else if (proposal && verb === 'b') await keyboard(telegramCard(proposal, text, this.options.cardLink?.(proposal) ?? '').reply_markup);
    await this.call('answerCallbackQuery', { callback_query_id: query.id, ...(toast ? { text: toast.slice(0, 200) } : {}) }).catch(() => undefined);
  }

  // A line of omac's own to the user (a watch's alert, a reminder), with a button that opens LINK when there is one; false
  // when nobody is paired yet or Telegram refused it.
  async say(text: string, link?: Link): Promise<boolean> {
    const chat = this.row().chat_id;
    if (!chat || this.stopped) return false;
    const sent = await this.send(chat, escapeHtml(text.slice(0, 3500)), link?.url ? { reply_markup: { inline_keyboard: [[{ text: link.label.slice(0, 60), url: link.url }]] } } : {});
    return sent.ok === true;
  }
}

// Every telegram-bot credential of the vault, one bot each (companionChannel.ts's ChannelBots).
export class TelegramBots extends ChannelBots<TelegramBot> {
  constructor(options: TelegramOptions) {
    super(() => telegramBots(options.db), (id) => telegramBotToken(options, id), (found) => new TelegramBot(found, options));
  }
}
