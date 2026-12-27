// omac — a companion's messaging channel (#1925, docs/ARCHITECTURE.md « Les canaux de messagerie d'un compagnon »): what
// a bot that lets the user talk to a project's companion from a messaging app does, whatever the app. The user's text goes
// to the companion as a message of the cockpit's chat, marked with the channel ([Slack] , [Telegram] ), in the thread
// ChannelThreads chooses when the companion's threads run apart (#1981), and the answer of that turn is read back once the
// turn has ended (awaitAnswer, turnAnswer); the companion's new proposals are posted as
// cards and updated once when answered anywhere (CompanionCards, companion_cards written here alone); a click answers a
// card as the cockpit does (settleCard); the bots running are kept by channel, for a watch or a reminder that tells the
// user (channelSay). A transport (slackBot.ts, telegramBot.ts) gives only its own calls: connect, post, update, tell.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { isSilent } from '@omac/agents/silent.ts';
import { getProposal, proposalKinds, Refused, SELF_RESULT, type Answer, type Fields, type KindView, type Proposal } from './agentProposals.ts';
import type { Credential } from './credentials.ts';

// Where a message went: the companion's THREAD that took it ('' for its main conversation) and the product's id of the
// message, both opaque here.
export type Sent = { thread: string; message: string };

// The product's companion of a project: SEND gives it the text as the user's message of the chat, for THREAD ('' : a new
// one) when its threads run apart; ANSWER is the text of the turn that answers the message SENT at SINCE (seconds), null
// while that turn goes on.
export type Companion = {
  send(root: string, text: string, thread: string): Promise<Sent>;
  answer(root: string, text: string, since: number, sent: Sent): Promise<string | null>;
};

// A file the user sent from a channel, the body of RESPONSE, kept in STATE/uploads under NAME after a unique prefix, as the
// cockpit keeps an upload: streamed (never whole in memory), readable by its owner alone, a file cut short not left behind.
export async function keepUpload(stateDir: string, name: string, response: Response): Promise<string> {
  const folder = path.join(stateDir, 'uploads');
  fs.mkdirSync(folder, { mode: 0o700, recursive: true });
  const kept = path.join(folder, `${Date.now()}-${randomBytes(3).toString('hex')}-${name.replace(/[^\w.-]+/g, '-').slice(-80)}`);
  try {
    await pipeline(Readable.fromWeb((response.body ?? new Response('').body!) as WebReadableStream), fs.createWriteStream(kept, { mode: 0o600, flags: 'wx' }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') fs.rmSync(kept, { force: true });
    throw error;
  }
  return kept;
}

export type Clock = { now(): number; sleep(ms: number): Promise<void> };
export const REAL_CLOCK: Clock = { now: () => Date.now() / 1000, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()) };

// The mark of a channel at the head of the text the companion is given.
const CHANNEL_MARK = /^\[[A-Za-z]+\] /;
export const unmarked = (text: string) => text.replace(CHANNEL_MARK, '');
const ANSWER_POLL_MS = 3000;
const ANSWER_WAIT_MS = 30 * 60_000;

type Message = { role?: string; text?: string; time?: number | null; via?: string };

// The companion's answer to TEXT sent at SINCE, from its conversation's MESSAGES and its STATUS ({value, at}): the last
// text of the turn that message opened or joined, once it has ended; null before. A text followed by another message of
// the user or a notice of omac ended its turn: what comes after answers that one. A message the same app sent while the
// turn went on takes its answer: '' for the earlier one, so that it is posted once. A turn ended on [rien] (#1613: the
// transcript drops it, the stream bridge ends such a turn idle, not done) is answered with nothing: '' posts nothing.
export function turnAnswer(messages: Message[], status: { value: string; at: number } | null, text: string, since: number): string | null {
  const wanted = unmarked(text).trim().slice(0, 200);
  let start = -1;
  for (let at = messages.length - 1; at >= 0; at--) {
    const message = messages[at];
    if (message.role === 'user' && (message.time ?? 0) >= since - 2 && String(message.text ?? '').includes(wanted)) {
      start = at;
      break;
    }
  }
  if (start < 0 || !status || status.value === 'working' || status.at < (messages[start].time ?? since)) return null;
  let said = '';
  let before = 'user';
  for (const message of messages.slice(start + 1)) {
    const words = message.text?.trim() ?? '';
    if (message.role === 'agent' && !words) continue;
    if (message.role === 'user' || message.role === 'omac') {
      if (before === 'agent') break;
      if (message.role === 'user' && message.via && message.via === messages[start].via) return '';
    }
    if (message.role === 'agent') said = words;
    before = message.role ?? '';
  }
  if (isSilent(said) || (before !== 'agent' && status.value === 'idle')) return '';
  return said || null;
}

// The answer of the companion's turn to MARKED, SENT at SINCE, read every few seconds for half an hour at most (null when
// it never came or the bot stopped); WAITING runs before each read, with the time waited (a status, « typing… »).
export async function awaitAnswer(o: {
  companion: Companion; root: string; marked: string; since: number; sent: Sent; clock: Clock; stopped: () => boolean; waiting?: (waited: number) => Promise<void>;
}): Promise<string | null> {
  for (let waited = 0; !o.stopped() && waited < ANSWER_WAIT_MS; waited += ANSWER_POLL_MS) {
    await o.waiting?.(waited);
    const answer = await o.companion.answer(o.root, o.marked, o.since, o.sent);
    if (answer !== null) return answer;
    await o.clock.sleep(ANSWER_POLL_MS);
  }
  return null;
}

// ── The companion's thread of a message (#1981) ─────────────────────────────

// A message of the user in a channel: the app's ids of it (IDS: an album has several), the message it answers in the app
// (ANSWERS, '' for none), and FRESH when it asks for a new thread.
export type Written = { channel: string; ids: string[]; answers?: string; fresh?: boolean };

// The one rule of which thread a message goes to, whatever the app: a new one when asked, else the thread of the message
// it answers, else the last thread the user wrote to from this bot, else a new one. Kept in companion_channel_messages, by
// message; nothing is kept while the companion's threads do not run apart.
export class ChannelThreads {
  private sending: Promise<unknown> = Promise.resolve();
  private readonly db: DatabaseSync;
  private readonly credentialId: number;

  constructor(db: DatabaseSync, credentialId: number) {
    this.db = db;
    this.credentialId = credentialId;
  }

  private threadFor({ channel, answers, fresh }: Written): string {
    if (fresh) return '';
    const answered = answers && this.db.prepare('SELECT thread FROM companion_channel_messages WHERE credential_id = ? AND channel = ? AND ts = ?').get(this.credentialId, channel, answers);
    const found = answered || this.db.prepare('SELECT thread FROM companion_channel_messages WHERE credential_id = ? AND by_user = 1 ORDER BY rowid DESC LIMIT 1').get(this.credentialId);
    return (found as { thread: string } | undefined)?.thread ?? '';
  }

  // MARKED to ROOT's companion, one message at a time: the next one knows the thread this one opened.
  send(companion: Companion, root: string, marked: string, written: Written): Promise<Sent> {
    const sending = this.sending.then(async () => {
      const sent = await companion.send(root, marked, this.threadFor(written));
      for (const id of written.ids) this.keep(written.channel, id, sent.thread, true);
      return sent;
    });
    this.sending = sending.catch(() => undefined);
    return sending;
  }

  // The message ID of the channel is THREAD's: an answer of the companion, or one the user wrote.
  keep(channel: string, id: string, thread: string, byUser = false): void {
    if (!thread || !id) return;
    this.db.prepare('INSERT OR REPLACE INTO companion_channel_messages (credential_id, channel, ts, thread, by_user) VALUES (?, ?, ?, ?, ?)').run(this.credentialId, channel, id, thread, byUser ? 1 : 0);
  }

  // Another bot than the one that had these messages: its ids name others.
  forget(): void {
    this.db.prepare('DELETE FROM companion_channel_messages WHERE credential_id = ?').run(this.credentialId);
  }
}

// ── The words of the cards ──────────────────────────────────────────────────

export type Text = Record<string, string>;
export type Choice = { value: string; label: string };
export type Say = (key: string, fallback: string, params?: Record<string, string>) => string;

export const sayOf = (text: Text): Say => (key, fallback, params = {}) => {
  const said = (text[key] ?? fallback).replace(/\\n/g, '\n');
  return said.replace(/\{(\w+)\}/g, (hole, name: string) => params[name] ?? hole);
};

// The words of the catalogue (i18n), the user's language; READ given by a test.
export async function wordsOf(read?: () => Promise<Text>): Promise<Text> {
  const reading = read ?? (async () => (await (await import('@omac/base/state.ts')).catalog()).text);
  return reading().catch(() => ({}));
}

// What a message of files alone says, the title of the thread it opens: « Photo » for an image, else the file's name.
export const wordlessFile = (say: Say, image: boolean, name: string) => (image || !name ? say('channel.photo', 'Photo') : name);

// ── A card, whatever the app shows it in ────────────────────────────────────

// How a kind shows in a channel: its emoji, the fields kept out of sight, and the fields picked in a list (a task's mode and repo).
export type CardView = {
  emoji?: string;
  hidden?: (fields: Fields) => string[];
  choices?: (fields: Fields, say: Say) => Record<string, Choice[]>;
};

const CARD_VIEWS = new Map<string, CardView>([
  ['mail', { emoji: '✉️' }], ['asana', { emoji: '📋' }], ['slack', { emoji: '💬' }], ['event', { emoji: '📅' }], ['external', { emoji: '🔗' }],
  ['manual', { emoji: '✋' }], ['cockpit', { emoji: '🧭' }], ['routine', { emoji: '⏰' }],
]);
export function registerCardView(kind: string, view: CardView) {
  CARD_VIEWS.set(kind, { ...CARD_VIEWS.get(kind), ...view });
}

export const escaped = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const cut = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
export const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
export const shownOf = (proposal: Proposal) => `${proposal.state}|${proposal.result}`;

export type CardParts = { say: Say; view: CardView; kind: KindView; hidden: Set<string>; choices: Record<string, Choice[]> };
export function partsOf(proposal: Proposal, text: Text): CardParts {
  const say = sayOf(text);
  const view = CARD_VIEWS.get(proposal.kind) ?? {};
  const kind = proposalKinds()[proposal.kind] ?? { title: proposal.kind, fields: {} };
  return { say, view, kind, hidden: new Set(view.hidden?.(proposal.fields) ?? []), choices: view.choices?.(proposal.fields, say) ?? {} };
}

export const titleOf = (parts: CardParts) => `${parts.view.emoji ?? '🗂️'} ${capital(parts.say(parts.kind.key ?? '', parts.kind.title))}`;

export const labelOf = (parts: CardParts, name: string) => {
  const spec = parts.kind.fields[name];
  return spec ? parts.say(spec.key ?? '', capital(spec.label)) : name;
};

// The fields the user may change: the kind's editable ones its view does not hide.
export function editableOf(proposal: Proposal, parts: CardParts): string[] {
  return Object.entries(parts.kind.fields)
    .filter(([name, spec]) => spec.editable && !parts.hidden.has(name))
    .map(([name]) => name);
}

// Where a card stands, in one line: BOLD is the app's (Slack *x*, Telegram <b>x</b>), the result escaped (&, <, >).
export function statusLine(proposal: Proposal, say: Say, bold: (text: string) => string, resultMax: number): string {
  const changed = proposal.state === 'modified' || (proposal.proposed && proposal.state !== 'refused') ? ` ${say('slack.card.modified', '(changed)')}` : '';
  const result = proposal.result ? escaped(cut(proposal.result, resultMax)) : '';
  if (proposal.state === 'pending') return `🕓 ${say('slack.card.pending', 'Waiting for your answer')}`;
  if (proposal.state === 'accepted' || proposal.state === 'modified') return `⏳ ${say('slack.card.running', 'Accepted, running…')}${changed}`;
  if (proposal.state === 'refused') return `❌ ${bold(say('slack.card.refused', 'Refused'))}${proposal.reply ? ` — ${escaped(proposal.reply)}` : ''}`;
  if (proposal.state === 'replaced') return `↪️ ${say('slack.card.replaced', 'Replaced by a newer card')}`;
  if (proposal.state === 'failed') return `⚠️ ${bold(say('slack.card.failed', 'Failed'))}${changed}${result ? `\n${result}` : ''}`;
  if (proposal.result === SELF_RESULT) return `✋ ${bold(say('slack.card.self', 'Done by you'))}${changed}`;
  return `✅ ${bold(say('slack.card.done', 'Done'))}${changed}${result ? `\n${result}` : ''}`;
}

// ── The companion's cards in a channel ──────────────────────────────────────
// Each new proposal of the project's companion side (no task's path, no triaged item) is posted in the bot's conversation
// with the user; a card answered anywhere sees its message updated once. companion_cards keeps each message (its channel
// or chat, its id) and `shown`, the state it last showed; this file alone writes it.

export type CardRef = { channel: string; ts: string };
export type CardTransport = {
  post(proposal: Proposal): Promise<CardRef | null>;
  update(card: CardRef, proposal: Proposal): Promise<void>;
};

export class CompanionCards {
  private floor: number | null = null;
  private pass: Promise<void> = Promise.resolve();
  private readonly db: DatabaseSync;
  private readonly credentialId: number;
  private readonly root: string;
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(db: DatabaseSync, credentialId: number, root: string, now: () => number, log: (line: string) => void) {
    this.db = db;
    this.credentialId = credentialId;
    this.root = root;
    this.now = now;
    this.log = log;
  }

  // One pass at a time: the new proposals posted, every posted card whose state changed updated. TRANSPORT null: not now.
  sync(transport: () => Promise<CardTransport | null>): Promise<void> {
    this.pass = this.pass.then(async () => {
      const given = await transport();
      if (given) await this.once(given);
    }).catch((error) => this.log(`cards not synced: ${(error as Error).message}`));
    return this.pass;
  }

  posted(id: number): CardRef | undefined {
    return this.db.prepare('SELECT channel, ts FROM companion_cards WHERE credential_id = ? AND proposal_id = ?').get(this.credentialId, id) as CardRef | undefined;
  }

  private async once(transport: CardTransport): Promise<void> {
    const { db, credentialId } = this;
    // A bot posts only what comes after its first pass: none of the cards waiting from before.
    if (this.floor === null) {
      const posted = db.prepare('SELECT MAX(proposal_id) AS id FROM companion_cards WHERE credential_id = ?').get(credentialId) as { id: number | null };
      this.floor = posted.id ?? Number((db.prepare('SELECT MAX(id) AS id FROM agent_proposals').get() as { id: number | null }).id ?? 0);
    }
    const fresh = db.prepare(`SELECT id FROM agent_proposals WHERE root = ? AND path = '' AND item_id IS NULL AND state = 'pending' AND id > ?
      AND id NOT IN (SELECT proposal_id FROM companion_cards WHERE credential_id = ?) ORDER BY id`).all(this.root, this.floor, credentialId) as { id: number }[];
    for (const { id } of fresh) {
      const proposal = getProposal(db, id)!;
      const posted = await transport.post(proposal);
      if (!posted) continue;
      db.prepare('INSERT OR REPLACE INTO companion_cards (credential_id, proposal_id, channel, ts, shown, at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(credentialId, id, posted.channel, posted.ts, shownOf(proposal), this.now());
    }
    const changed = db.prepare(`SELECT c.proposal_id AS id, c.channel, c.ts FROM companion_cards c JOIN agent_proposals p ON p.id = c.proposal_id
      WHERE c.credential_id = ? AND c.shown != p.state || '|' || p.result ORDER BY c.proposal_id`).all(credentialId) as ({ id: number } & CardRef)[];
    for (const card of changed) {
      const proposal = getProposal(db, card.id)!;
      await transport.update({ channel: card.channel, ts: card.ts }, proposal);
      db.prepare('UPDATE companion_cards SET shown = ?, at = ? WHERE credential_id = ? AND proposal_id = ?').run(shownOf(proposal), this.now(), credentialId, card.id);
    }
  }
}

// The user's ANSWER to card ID, clicked in a channel, as at the cockpit (RUN: the product's answerCard): a card answered
// already, or an answer refused, said back to the user (TELL); the card shown « running » while a long action runs, then
// updated (SYNC).
export async function settleCard(o: {
  db: DatabaseSync; id: number; answer: Answer; run: (id: number, answer: Answer) => Promise<Proposal>; say: Say;
  sleep: (ms: number) => Promise<void>; sync: () => Promise<void>; tell: (text: string) => Promise<void>;
}): Promise<void> {
  const proposal = getProposal(o.db, o.id);
  if (!proposal || proposal.state !== 'pending') {
    await o.tell(o.say('slack.card.already', 'This card is already answered.'));
    await o.sync();
    return;
  }
  const answering = o.run(o.id, o.answer);
  const shownSoon = o.sleep(500).then(() => o.sync());
  try {
    await answering;
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    const already = /already answered/.test(error.message);
    await o.tell(already ? o.say('slack.card.already', 'This card is already answered.') : o.say('slack.card.not_applied', 'Not applied: {reason}', { reason: error.message }));
  } finally {
    await shownSoon;
    await o.sync();
  }
}

// ── The bots running, by channel ────────────────────────────────────────────

export type Link = { label: string; url: string };
export type ChannelBot = {
  readonly state: { id: number; root: string };
  start(): Promise<void>;
  stop(): void;
  say(text: string, link?: Link): Promise<boolean>;
};

// Every credential of a channel connected, one bot each; sync() after the vault changed starts the new ones and stops
// those gone or replaced (SECRET, what a replaced credential changes).
export class ChannelBots<B extends ChannelBot> {
  private bots = new Map<number, { bot: B; secret: string }>();
  private readonly wanted: () => Credential[];
  private readonly secret: (id: number) => string;
  private readonly make: (found: Credential) => B;

  constructor(wanted: () => Credential[], secret: (id: number) => string, make: (found: Credential) => B) {
    this.wanted = wanted;
    this.secret = secret;
    this.make = make;
  }

  sync(): void {
    const wanted = this.wanted();
    const ids = new Set(wanted.map((found) => found.id));
    for (const [id, running] of this.bots) {
      if (!ids.has(id)) {
        running.bot.stop();
        this.bots.delete(id);
      }
    }
    for (const found of wanted) {
      const secret = this.secret(found.id);
      const running = this.bots.get(found.id);
      if (running && running.secret === secret && running.bot.state.root === found.root) continue;
      running?.bot.stop();
      const bot = this.make(found);
      this.bots.set(found.id, { bot, secret });
      void bot.start();
    }
  }

  states(): B['state'][] {
    return [...this.bots.values()].map(({ bot }) => ({ ...bot.state }));
  }

  bot(id: number): B | undefined {
    return this.bots.get(id)?.bot;
  }

  // ROOT's bots, each telling the user TEXT; true when one did.
  async say(root: string, text: string, link?: Link): Promise<boolean> {
    const said = await Promise.all([...this.bots.values()].filter(({ bot }) => bot.state.root === root).map(({ bot }) => bot.say(text, link).catch(() => false)));
    return said.includes(true);
  }

  stop(): void {
    for (const { bot } of this.bots.values()) bot.stop();
    this.bots.clear();
  }
}

// The bots the server runs, by channel (packages/code/core/companionChannels.ts starts them): synced again after each
// write of the vault.
const RUNNING = new Map<string, ChannelBots<ChannelBot>>();

export function runChannel(channel: string, bots: ChannelBots<ChannelBot>): void {
  RUNNING.get(channel)?.stop();
  RUNNING.set(channel, bots);
  bots.sync();
}

export function syncChannels(): void {
  for (const [channel, bots] of RUNNING) {
    try {
      bots.sync();
    } catch (error) {
      console.error(`omac serve: ${channel} bots: ${(error as Error).message}`);
    }
  }
}

export const channelStates = (channel: string): Record<string, unknown>[] => RUNNING.get(channel)?.states() ?? [];

// TEXT to the user by the bots of ROOT's companion on each of CHANNELS the server runs (a watch's, a reminder's); true when one did.
export async function channelSay(root: string, channels: string[], text: string, link?: Link): Promise<boolean> {
  const said = await Promise.all(channels.map((channel) => RUNNING.get(channel)?.say(root, text, link) ?? false));
  return said.includes(true);
}
