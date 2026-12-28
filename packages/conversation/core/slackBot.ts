// omac — the Slack bot of a project's companion (#1588, docs/ARCHITECTURE.md « Le bot Slack d'un compagnon »): one Socket
// Mode connection per slack-bot credential of the vault (credentials.ts), opened from here (apps.connections.open with
// its app-level token, then a WebSocket), so that no public address is needed. Each envelope is acknowledged at once by
// its envelope_id; an event seen already (Slack sends again what was not acknowledged, and after a reconnection) is
// dropped by its event_id. A direct message of the one Slack member it answers (the credential's, else the member of the
// user's own Slack token, by auth.test) goes to the project's companion as a message of the cockpit's chat, marked
// SLACK_MARK; the companion's answer of that turn goes back into the same conversation (chat.postMessage, in its thread
// when the message was in one); with the companion's threads apart, a message goes on the last thread that came from Slack,
// one written in a Slack thread on the companion's thread of that Slack thread (ChannelThreads). Any other author: nothing is sent, one line in the journal. The companion itself is the
// product's (packages/code/core/companionChannels.ts gives `send` and `answer`): this brick names no task. What does not
// depend on Slack (the relay, the turn's answer, the cards, the bots running) is companionChannel.ts's.

import fs from 'node:fs';
import path from 'node:path';
import { answerProposal, getProposal, type Answer, type Proposal } from './agentProposals.ts';
import {
  awaitAnswer, ChannelBots, channelSay, ChannelThreads, CompanionCards, cut, editableOf, escaped, keepUpload, labelOf, partsOf, REAL_CLOCK, runChannel, sayOf, settleCard,
  statusLine, titleOf, wordlessFile, wordsOf, type CardTransport, type Clock, type Companion, type Link, type Text,
} from './companionChannel.ts';
import { credential, CredentialUnavailable, setOutcome, slackBots, slackBotSecret, type Credential, type Vault } from './credentials.ts';

export { turnAnswer, type Companion } from './companionChannel.ts';

export const SLACK_MARK = '[Slack] ';
// What Slack shows under the user's message while the companion works (assistant.threads.setStatus: « OMAC is thinking… »),
// set again before Slack's two minutes run out; the answer posted in that thread clears it.
const THINKING = 'is thinking…';
const STATUS_EVERY_MS = 90_000;
const SLACK_API = 'https://slack.com/api';
const SEEN_KEPT = 500;
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 60_000;
// chat.postMessage's markdown_text: the companion writes Markdown, which Slack renders from there (12,000 characters at most).
const TEXT_MAX = 12_000;

export type SocketLike = {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void;
};

type SlackFile = { name?: string; mimetype?: string; url_private?: string; url_private_download?: string };

export type BotOptions = Vault & {
  companion: Companion;
  socket?: (url: string) => SocketLike;
  clock?: Clock;
  log?: (line: string) => void;
  // The user's answer to a card clicked in Slack, as the cockpit gives it (the agent told); without it, answered here alone.
  answerCard?: (id: number, answer: Answer) => Promise<Proposal>;
  // The words of the cards (i18n), the user's language: the catalogue by default.
  text?: () => Promise<Text>;
  // How often the proposals are read again (0: never by itself, a test calls syncCards).
  cardsEveryMs?: number;
};

export type BotState = { id: number; root: string; name: string; account: string; connected: boolean; error: string };

async function slack(options: BotOptions, method: string, token: string, body?: Record<string, unknown>): Promise<Record<string, any>> {
  const response = await (options.fetcher ?? fetch)(`${SLACK_API}/${method}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  return (await response.json().catch(() => ({}))) as Record<string, any>;
}

// ── The companion's proposals in Slack (#1601) ──────────────────────────────
// Each new proposal of the project's companion side (companionChannel.ts's CompanionCards) is posted in the bot's
// conversation with the user as a Block Kit card: its kind, why, readable fields, importance and due date, then Accept,
// Modify and Refuse. A click (an `interactive` envelope) answers it as the cockpit does (answerCard, given by the product:
// the same checks, the user as author, the agent told); Modify opens a window of its editable fields, whose submission
// accepts it with them. Every bot reads the proposals again every few seconds: a card answered anywhere sees its message
// updated once (chat.update), its buttons gone and its outcome said.

const CARDS_EVERY_MS = 3000;
const FIELD_MAX = 1900;
const SECTION_MAX = 2900;
const SHORT_MAX = 120;
const INPUT_MAX = 3000;
export const ACCEPT = 'omac:accept';
export const REFUSE = 'omac:refuse';
export const MODIFY = 'omac:modify';
export const EDIT_VIEW = 'omac:edit';
const FIELD_ACTION = 'omac:field:';

const plain = (text: string, max = 75) => ({ type: 'plain_text', text: cut(text, max), emoji: true });
const quoted = (value: string) => value.split('\n').map((line) => `> ${line}`).join('\n');

// The card of a proposal as Slack shows it (chat.postMessage, chat.update): TEXT, the notification's line; BLOCKS, the card.
export function cardBlocks(proposal: Proposal, text: Text): { text: string; blocks: Record<string, unknown>[] } {
  const parts = partsOf(proposal, text);
  const { say, kind } = parts;
  const title = titleOf(parts);
  const pending = proposal.state === 'pending';
  const blocks: Record<string, unknown>[] = [
    { type: 'header', text: plain(title, 150) },
    { type: 'section', text: { type: 'mrkdwn', text: escaped(cut(proposal.why, SECTION_MAX)) } },
  ];
  if (proposal.question) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `❓ *${say('slack.card.question', 'Question')}*\n${escaped(cut(proposal.question, SECTION_MAX))}` } });
  const short: string[] = [];
  const long: Record<string, unknown>[] = [];
  for (const [name, spec] of Object.entries(kind.fields)) {
    const value = proposal.fields[name] ?? '';
    if (!value.trim() || parts.hidden.has(name) || (pending && parts.choices[name])) continue;
    const shown = parts.choices[name]?.find((choice) => choice.value === value)?.label ?? value;
    if (!spec.multiline && !shown.includes('\n') && shown.length <= SHORT_MAX) short.push(`*${escaped(labelOf(parts, name))}*\n${escaped(shown)}`);
    else long.push({ type: 'section', text: { type: 'mrkdwn', text: `*${escaped(labelOf(parts, name))}*\n${quoted(escaped(cut(shown, SECTION_MAX - 100)))}` } });
  }
  for (let at = 0; at < short.length; at += 10) blocks.push({ type: 'section', fields: short.slice(at, at + 10).map((line) => ({ type: 'mrkdwn', text: cut(line, FIELD_MAX) })) });
  blocks.push(...long);
  const weight: string[] = [];
  if (proposal.importance >= 3) weight.push(`🔴 ${say('slack.card.critical', 'Critical')}`);
  else if (proposal.importance === 2) weight.push(`🟠 ${say('slack.card.important', 'Important')}`);
  if (proposal.dueAt) weight.push(`📅 ${say('slack.card.due', 'Due')} <!date^${Math.floor(proposal.dueAt)}^{date_short_pretty} {time}|${new Date(proposal.dueAt * 1000).toISOString().slice(0, 16).replace('T', ' ')}>`);
  if (weight.length) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: weight.join('   ·   ') }] });
  blocks.push({ type: 'divider' });
  if (pending) {
    const selects = Object.entries(parts.choices).filter(([, choices]) => choices.length).map(([name, choices]) => {
      const options = choices.map((choice) => ({ text: plain(choice.label), value: choice.value }));
      const initial = options.find((option) => option.value === proposal.fields[name]);
      return { type: 'static_select', action_id: `${FIELD_ACTION}${name}`, placeholder: plain(labelOf(parts, name)), options, ...(initial ? { initial_option: initial } : {}) };
    });
    if (selects.length) blocks.push({ type: 'actions', block_id: `omac:choices:${proposal.id}`, elements: selects });
    const value = String(proposal.id);
    const buttons: Record<string, unknown>[] = [{ type: 'button', action_id: ACCEPT, style: 'primary', value, text: plain(`✓ ${say('slack.card.accept', 'Accept')}`) }];
    if (editableOf(proposal, parts).length) buttons.push({ type: 'button', action_id: MODIFY, value, text: plain(`✎ ${say('slack.card.modify', 'Modify')}`) });
    buttons.push({ type: 'button', action_id: REFUSE, style: 'danger', value, text: plain(`✕ ${say('slack.card.refuse', 'Refuse')}`) });
    blocks.push({ type: 'actions', block_id: `omac:card:${proposal.id}`, elements: buttons });
  }
  blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: statusLine(proposal, say, (said) => `*${said}*`, SECTION_MAX - 200) }] });
  return { text: `${title}: ${cut(proposal.why, 200)}`, blocks };
}

// The window Modify opens (views.open): one input per field the user may change, filled with its value.
export function editView(proposal: Proposal, text: Text): Record<string, unknown> {
  const parts = partsOf(proposal, text);
  const blocks = editableOf(proposal, parts).map((name) => {
    const spec = parts.kind.fields[name];
    const value = proposal.fields[name] ?? '';
    const choices = parts.choices[name];
    let element: Record<string, unknown>;
    if (choices?.length) {
      const options = choices.map((choice) => ({ text: plain(choice.label), value: choice.value }));
      const initial = options.find((option) => option.value === value);
      element = { type: 'static_select', action_id: `${FIELD_ACTION}${name}`, options, ...(initial ? { initial_option: initial } : {}) };
    } else {
      element = { type: 'plain_text_input', action_id: `${FIELD_ACTION}${name}`, multiline: Boolean(spec.multiline), ...(value ? { initial_value: cut(value, INPUT_MAX) } : {}) };
    }
    return { type: 'input', block_id: `${FIELD_ACTION}${name}`, label: plain(labelOf(parts, name), 2000), optional: !spec.required, element };
  });
  return {
    type: 'modal', callback_id: EDIT_VIEW, private_metadata: String(proposal.id),
    title: plain(parts.say('slack.card.edit_title', 'Change the card'), 24),
    submit: plain(parts.say('slack.card.accept', 'Accept'), 24), close: plain(parts.say('slack.card.cancel', 'Cancel'), 24),
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: escaped(cut(proposal.why, SECTION_MAX)) } }, ...blocks],
  };
}

// The fields a click carries: each input or list of the card or of its window, by its action (omac:field:NAME).
export function fieldsOf(values: unknown): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const block of Object.values((values ?? {}) as Record<string, Record<string, any>>)) {
    for (const [action, input] of Object.entries(block ?? {})) {
      if (!action.startsWith(FIELD_ACTION)) continue;
      const value = input?.type === 'static_select' ? input.selected_option?.value : input?.value;
      if (value !== undefined) fields[action.slice(FIELD_ACTION.length)] = value === null ? '' : String(value);
    }
  }
  return fields;
}

export type Interaction =
  | { do: 'answer'; id: number; answer: Answer; respond: string }
  | { do: 'edit'; id: number; trigger: string }
  | { do: 'nothing' };

// What a click of the user asks (an `interactive` envelope's payload): answer a card, open its window, or nothing (a list picked).
export function interactionOf(payload: Record<string, any>): Interaction {
  if (payload.type === 'view_submission' && payload.view?.callback_id === EDIT_VIEW) {
    const id = Number(payload.view.private_metadata);
    return id > 0 ? { do: 'answer', id, answer: { decision: 'accept', fields: fieldsOf(payload.view.state?.values) }, respond: '' } : { do: 'nothing' };
  }
  if (payload.type !== 'block_actions') return { do: 'nothing' };
  const action = (payload.actions ?? [])[0] ?? {};
  const id = Number(action.value);
  if (!(id > 0)) return { do: 'nothing' };
  const respond = String(payload.response_url ?? '');
  if (action.action_id === ACCEPT) {
    const fields = fieldsOf(payload.state?.values);
    return { do: 'answer', id, answer: { decision: 'accept', ...(Object.keys(fields).length ? { fields } : {}) }, respond };
  }
  if (action.action_id === REFUSE) return { do: 'answer', id, answer: { decision: 'refuse' }, respond };
  if (action.action_id === MODIFY) return { do: 'edit', id, trigger: String(payload.trigger_id ?? '') };
  return { do: 'nothing' };
}

export class SlackBot {
  readonly state: BotState;
  private socket: SocketLike | null = null;
  private stopped = false;
  private retryMs = RETRY_MIN_MS;
  private seen: string[] = [];
  private member = '';
  private botUser = '';
  private watching = false;
  private readonly cards: CompanionCards;
  private readonly threads: ChannelThreads;
  readonly answering = new Set<Promise<void>>();
  private options: BotOptions;

  constructor(found: Credential, options: BotOptions) {
    this.options = options;
    this.state = { id: found.id, root: found.root, name: found.name, account: found.account, connected: false, error: '' };
    this.cards = new CompanionCards(options.db, found.id, found.root, () => this.clock().now(), (line) => this.log(line));
    this.threads = new ChannelThreads(options.db, found.id);
  }

  private log(line: string) {
    (this.options.log ?? ((text) => console.error(text)))(`omac serve: Slack bot ${this.state.name} (${this.state.root}): ${line}`);
  }

  private clock(): Clock {
    return this.options.clock ?? REAL_CLOCK;
  }

  private failed(error: string) {
    this.state.connected = false;
    this.state.error = error;
    setOutcome(this.options.db, this.state.id, /invalid_auth|token_revoked|not_authed|account_inactive/.test(error) ? 'expired' : 'error', error, this.clock().now());
  }

  // The Slack member it answers: the credential's, else the user's own (a user token of the vault, never a bot's).
  private async whoAnswers(given: string): Promise<string> {
    if (given) return given;
    let token: string;
    try {
      token = await credential(this.state.root, 'slack', this.options);
    } catch (error) {
      if (error instanceof CredentialUnavailable) return '';
      throw error;
    }
    const me = await slack(this.options, 'auth.test', token);
    return me.ok === true && !me.bot_id && typeof me.user_id === 'string' ? me.user_id : '';
  }

  async start(): Promise<void> {
    if (this.stopped) return;
    let url = '';
    try {
      const secret = slackBotSecret(this.options, this.state.id);
      const bot = await slack(this.options, 'auth.test', secret.bot);
      if (bot.ok !== true) return this.retry(`Slack: ${bot.error ?? 'no answer'}`);
      this.botUser = String(bot.user_id ?? '');
      this.state.account = [bot.team, bot.user].filter(Boolean).join(' · ');
      this.member = await this.whoAnswers(secret.userId);
      const opened = await slack(this.options, 'apps.connections.open', secret.app);
      if (opened.ok !== true || typeof opened.url !== 'string') return this.retry(`Slack (Socket Mode): ${opened.error ?? 'no address'}`);
      url = opened.url;
    } catch (error) {
      return this.retry((error as Error).message);
    }
    if (this.stopped) return;
    const socket = (this.options.socket ?? ((address) => new WebSocket(address) as unknown as SocketLike))(url);
    this.socket = socket;
    socket.addEventListener('message', (event) => this.received(socket, String(event.data)));
    socket.addEventListener('close', () => this.closed(socket));
    socket.addEventListener('error', () => undefined);
  }

  private retry(error: string): void {
    this.failed(error);
    this.log(error);
    this.again();
  }

  private again(): void {
    if (this.stopped) return;
    const wait = this.retryMs;
    this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs * 2);
    void this.clock().sleep(wait).then(() => this.start());
  }

  private closed(socket: SocketLike): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.state.connected = false;
    this.again();
  }

  stop(): void {
    this.stopped = true;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private firstTime(id: string): boolean {
    if (!id) return true;
    if (this.seen.includes(id)) return false;
    this.seen.push(id);
    if (this.seen.length > SEEN_KEPT) this.seen.shift();
    return true;
  }

  private received(socket: SocketLike, data: string): void {
    let envelope: Record<string, any>;
    try {
      envelope = JSON.parse(data);
    } catch {
      return;
    }
    if (typeof envelope.envelope_id === 'string') socket.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
    if (envelope.type === 'hello') {
      this.retryMs = RETRY_MIN_MS;
      this.state.connected = true;
      const missing = this.member ? '' : 'no Slack member to answer: give your member id, or add your own Slack token to the vault';
      this.state.error = missing;
      setOutcome(this.options.db, this.state.id, missing ? 'error' : 'ok', missing, this.clock().now(), this.state.account || undefined);
      if (missing) this.log(missing);
      this.watchCards();
      return;
    }
    if (envelope.type === 'disconnect') {
      socket.close();
      this.closed(socket);
      return;
    }
    if (envelope.type === 'interactive') {
      this.track(this.interact(envelope.payload ?? {}).catch((error) => this.log(`a click not handled: ${(error as Error).message}`)));
      return;
    }
    if (envelope.type !== 'events_api') return;
    const payload = envelope.payload ?? {};
    if (!this.firstTime(String(payload.event_id ?? ''))) return;
    const event = payload.event ?? {};
    // A message with files (an image, a document) comes as file_share: kept, its files fetched on the way.
    if (event.type !== 'message' || event.channel_type !== 'im' || (event.subtype && event.subtype !== 'file_share') || event.bot_id || event.user === this.botUser) return;
    if (!this.member || event.user !== this.member) {
      this.log(`a direct message from ${event.user || 'an unknown author'} ignored: only ${this.member || 'its owner'} talks to it`);
      return;
    }
    const text = String(event.text ?? '').trim();
    const files: SlackFile[] = Array.isArray(event.files) ? event.files : [];
    if (!text && !files.length) return;
    // The thread the status opens under the message: the answer goes there too.
    const thread = typeof event.thread_ts === 'string' ? event.thread_ts : String(event.ts ?? '');
    this.track(this.withFiles(text, files).then((said) => this.relay(said, String(event.channel), thread))
      .catch((error) => this.log(`a message not relayed: ${(error as Error).message}`)));
  }

  private track(work: Promise<void>): void {
    this.answering.add(work);
    void work.finally(() => this.answering.delete(work));
  }

  private words(): Promise<Text> {
    return wordsOf(this.options.text);
  }

  // The cards read again every few seconds while the bot runs, from its first connection on.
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

  // The companion's new proposals posted, and every posted card whose state changed updated; one pass at a time.
  syncCards(): Promise<void> {
    return this.cards.sync(async () => (!this.member || this.stopped ? null : this.transport(await this.words())));
  }

  private transport(text: Text): CardTransport {
    const token = slackBotSecret(this.options, this.state.id).bot;
    return {
      post: async (proposal) => {
        const posted = await slack(this.options, 'chat.postMessage', token, { channel: this.member, ...cardBlocks(proposal, text) });
        if (posted.ok === true) return { channel: String(posted.channel ?? this.member), ts: String(posted.ts ?? '') };
        this.log(`card ${proposal.id} not posted: ${posted.error ?? 'no answer'}`);
        return null;
      },
      update: async (card, proposal) => {
        const updated = await slack(this.options, 'chat.update', token, { ...card, ...cardBlocks(proposal, text) });
        if (updated.ok !== true) this.log(`card ${proposal.id} not updated: ${updated.error ?? 'no answer'}`);
      },
    };
  }

  // A click on a card or the submission of its window, by the user alone: the card answered as at the cockpit, or its window
  // opened; a card answered already, or an answer refused, said back to the user. The message is updated at once.
  private async interact(payload: Record<string, any>): Promise<void> {
    const asked = interactionOf(payload);
    if (asked.do === 'nothing') return;
    if (!this.member || payload.user?.id !== this.member) {
      this.log(`a click from ${payload.user?.id || 'an unknown author'} ignored: only ${this.member || 'its owner'} answers the cards`);
      return;
    }
    const { db } = this.options;
    const text = await this.words();
    const say = sayOf(text);
    if (asked.do === 'edit') {
      const proposal = getProposal(db, asked.id);
      if (!proposal || proposal.state !== 'pending') {
        await this.tell(asked.id, '', say('slack.card.already', 'This card is already answered.'));
        await this.syncCards();
        return;
      }
      const opened = await slack(this.options, 'views.open', slackBotSecret(this.options, this.state.id).bot, { trigger_id: asked.trigger, view: editView(proposal, text) });
      if (opened.ok !== true) this.log(`card ${asked.id}: its window not opened: ${opened.error ?? 'no answer'}`);
      return;
    }
    await settleCard({
      db, id: asked.id, answer: asked.answer, say, sleep: (ms) => this.clock().sleep(ms), sync: () => this.syncCards(), tell: (said) => this.tell(asked.id, asked.respond, said),
      run: this.options.answerCard ?? ((id, answer) => answerProposal(db, id, { ...answer, by: 'user' }, this.clock().now(), this.options)),
    });
  }

  // TEXT to the user about card ID: only to them by the click's response address, else in the card's thread.
  private async tell(id: number, respond: string, text: string): Promise<void> {
    if (respond) {
      const answered = await (this.options.fetcher ?? fetch)(respond, {
        method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ response_type: 'ephemeral', replace_original: false, text }), signal: AbortSignal.timeout(20_000),
      }).catch((error) => error as Error);
      if (!(answered instanceof Error) && answered.ok) return;
    }
    const card = this.cards.posted(id);
    const posted = await slack(this.options, 'chat.postMessage', slackBotSecret(this.options, this.state.id).bot, { channel: card?.channel ?? this.member, text, ...(card?.ts ? { thread_ts: card.ts } : {}) });
    if (posted.ok !== true) this.log(`card ${id}: not told: ${posted.error ?? 'no answer'}`);
  }

  // A line of omac's own to the user (an alert, #1638), with a button that opens LINK when there is one; false when the
  // bot has no member to write to yet or Slack refused it.
  async say(text: string, link?: Link): Promise<boolean> {
    if (!this.member || this.stopped) return false;
    const blocks: Record<string, unknown>[] = [{ type: 'section', text: { type: 'mrkdwn', text: text.slice(0, 2900) } }];
    if (link?.url) blocks.push({ type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: link.label.slice(0, 75) }, url: link.url, action_id: 'omac:link' }] });
    const posted = await slack(this.options, 'chat.postMessage', slackBotSecret(this.options, this.state.id).bot, { channel: this.member, text, blocks });
    if (posted.ok !== true) this.log(`alert not posted: ${posted.error ?? 'no answer'}`);
    return posted.ok === true;
  }

  private async relay(text: string, channel: string, thread: string): Promise<void> {
    const marked = `${SLACK_MARK}${text}`;
    const since = this.clock().now();
    const sent = await this.threads.send(this.options.companion, this.state.root, marked, { channel, ids: [thread], answers: thread });
    let shown = -STATUS_EVERY_MS;
    const thinking = thread ? sayOf(await wordsOf(this.options.text))('slack.thinking', THINKING) : '';
    const answer = await awaitAnswer({
      companion: this.options.companion, root: this.state.root, marked, since, sent, clock: this.clock(), stopped: () => this.stopped,
      waiting: async (waited) => {
        if (!thread || waited - shown < STATUS_EVERY_MS) return;
        shown = waited;
        await this.status(channel, thread, thinking);
      },
    });
    if (!answer) {
      if (thread) await this.status(channel, thread, '');
      return;
    }
    // A line « Image: PATH » or « File: PATH » of an existing file is sent as a Slack file, out of the text.
    const files: string[] = [];
    const said = answer.replace(/^(?:Image|File): (\/.+)$\n?/gm, (line, file: string) => (fs.existsSync(file.trim()) ? (files.push(file.trim()), '') : line)).trim();
    if (said) {
      const posted = await slack(this.options, 'chat.postMessage', slackBotSecret(this.options, this.state.id).bot, {
        channel, markdown_text: said.slice(0, TEXT_MAX), ...(thread ? { thread_ts: thread } : {}),
      });
      if (posted.ok !== true) this.log(`the answer not posted: ${posted.error ?? 'no answer'}`);
    }
    for (const file of files) await this.upload(channel, thread, file).catch((error) => this.log(`${file} not sent: ${(error as Error).message}`));
  }

  // TEXT then one line per file of the message, as the cockpit's chat hands an upload on (« Image: PATH », else « File: PATH »):
  // a message of files alone said « Photo » or its file's name; each fetched with the bot's token (files:read) into STATE/uploads (keepUpload); one Slack will not give is said instead.
  private async withFiles(text: string, files: SlackFile[]): Promise<string> {
    if (!files.length) return text;
    const isImage = (file: SlackFile) => String(file.mimetype ?? '').startsWith('image/');
    const lines = [text || wordlessFile(sayOf(await this.words()), isImage(files[0]), String(files[0].name ?? ''))];
    for (const file of files) {
      const name = String(file.name ?? 'file');
      try {
        const url = String(file.url_private_download ?? file.url_private ?? '');
        if (!url) throw new Error('no address');
        const response = await (this.options.fetcher ?? fetch)(url, {
          headers: { Authorization: `Bearer ${slackBotSecret(this.options, this.state.id).bot}` }, signal: AbortSignal.timeout(60_000),
        });
        // Without files:read Slack answers its sign-in page, not the file.
        if (!response.ok || String(response.headers.get('content-type') ?? '').startsWith('text/html')) throw new Error(`Slack refused it (${response.status}): give the app the files:read scope`);
        const kept = await keepUpload(this.options.stateDir, name, response);
        lines.push(`${isImage(file) ? 'Image' : 'File'}: ${kept}`);
      } catch (error) {
        lines.push(`(${name}: not read from Slack, ${(error as Error).message})`);
      }
    }
    return lines.join('\n');
  }

  // FILE into the conversation (its thread), as Slack takes a file now: an upload address, the bytes, then the file
  // completed in the channel (files:write).
  private async upload(channel: string, thread: string, file: string): Promise<void> {
    const token = slackBotSecret(this.options, this.state.id).bot;
    const bytes = fs.readFileSync(file);
    const name = path.basename(file);
    const call = async (method: string, init: RequestInit) => (await (await (this.options.fetcher ?? fetch)(`${SLACK_API}/${method}`, {
      ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string>) }, signal: AbortSignal.timeout(60_000),
    })).json().catch(() => ({}))) as Record<string, any>;
    const address = await call('files.getUploadURLExternal', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ filename: name, length: String(bytes.length) }).toString(),
    });
    if (address.ok !== true) throw new Error(String(address.error ?? 'no upload address'));
    const sent = await (this.options.fetcher ?? fetch)(String(address.upload_url), { method: 'POST', body: new Uint8Array(bytes), signal: AbortSignal.timeout(120_000) });
    if (!sent.ok) throw new Error(`the upload answered ${sent.status}`);
    const done = await call('files.completeUploadExternal', {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ files: [{ id: address.file_id, title: name }], channel_id: channel, ...(thread ? { thread_ts: thread } : {}) }),
    });
    if (done.ok !== true) throw new Error(String(done.error ?? 'not completed'));
  }

  // The status under the message (empty: cleared); a refusal only logged, the answer goes on without it.
  private async status(channel: string, thread: string, status: string): Promise<void> {
    const set = await slack(this.options, 'assistant.threads.setStatus', slackBotSecret(this.options, this.state.id).bot, { channel_id: channel, thread_ts: thread, status })
      .catch((error) => ({ ok: false, error: (error as Error).message }));
    if (set.ok !== true) this.log(`the status not shown: ${set.error ?? 'no answer'}`);
  }
}

// Every slack-bot credential of the vault connected, one bot each (companionChannel.ts's ChannelBots).
export class SlackBots extends ChannelBots<SlackBot> {
  constructor(options: BotOptions) {
    super(() => slackBots(options.db), (id) => JSON.stringify(slackBotSecret(options, id)), (found) => new SlackBot(found, options));
  }
}

// The bots the server runs (packages/code/core/companionChannels.ts starts them).
export const runSlackBots = (bots: SlackBots): void => runChannel('slack', bots);

// TEXT to the user by the Slack bot of ROOT's companion, if the server runs one (#1638).
export const slackSay = (root: string, text: string, link?: Link): Promise<boolean> => channelSay(root, ['slack'], text, link);
