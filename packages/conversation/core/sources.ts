// omac — the sources (#1581, docs/ARCHITECTURE.md « Les sources »): what each project reads without any model. Its cards
// (sourceCards.ts: gmail, calendar, asana, slack) come from the product, which registers the sources of each project
// (registerSourceSpecs: omac's from the triage block of the project's bot metier, with its filters); its webhooks are named
// sources another tool (n8n…) pushes items to, each with its own token. A read takes each card's credential from the vault
// (credential(), credentials.ts), reads from its cursor, keeps the new items in the buffer once per last message, and moves
// the cursor on; a source that fails (a credential refused, a quota) keeps its cursor, says its error and stops none of the
// others. Without a Google account in the vault, Gmail and the calendar are read through Claude's connectors once Claude said
// they are there (#2130, connectorCards.ts, source_connectors), to the same buffer. The buffer's items wait for the chain that hands them to an agent (#1582, taken_at). The only writer of
// source_reads, source_items, source_webhooks and source_connectors.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { spokenLang, wordsIn } from '@omac/base/catalog.ts';
import { transaction } from '@omac/base/db.ts';
import { CONNECTORS, ConnectorError, isConnectorCard, readConnectors, type ClaudeCause, type ClaudeRun, type ConnectorCard, type ConnectorRead } from './connectorCards.ts';
import { CredentialUnavailable, credential, credentialFor, seal, unseal, type Credential, type Vault } from './credentials.ts';
import { postMessage } from './inbox.ts';
import { CARD_CREDENTIAL, FIRST_READ_SECONDS, READERS, SourceError, isCard, type DayEvent, type SourceItem, type SourceSpec } from './sourceCards.ts';

export class Refused extends Error {}
export class HookRefused extends Error {}

export type ProjectSources = { root: string; sources: SourceSpec[] };
type SpecProvider = (db: DatabaseSync) => ProjectSources[];

const PROVIDERS: SpecProvider[] = [];
const FALLBACKS: SpecProvider[] = [];

// A product names the sources of its projects (omac: the triage block of a project's bot metier, packages/code/core/sourceSpecs.ts);
// a fallback (the chains' own sources, chain.ts) only adds those no product names.
export function registerSourceSpecs(provider: SpecProvider, { fallback = false } = {}): void {
  (fallback ? FALLBACKS : PROVIDERS).push(provider);
}

export function projectSources(db: DatabaseSync): ProjectSources[] {
  const byRoot = new Map<string, SourceSpec[]>();
  for (const provider of [...PROVIDERS, ...FALLBACKS]) {
    for (const project of provider(db)) {
      const known = byRoot.get(project.root) ?? [];
      for (const spec of project.sources) if (isCard(spec.name) && !known.some((one) => one.name === spec.name)) known.push(spec);
      byRoot.set(project.root, known);
    }
  }
  return [...byRoot].map(([root, sources]) => ({ root, sources }));
}

export type ReadRow = { root: string; source: string; cursor: string; readAt: number | null; readUntil: number | null; count: number; error: string };

const readOf = (row: Record<string, unknown>): ReadRow => ({
  root: String(row.root), source: String(row.source), cursor: String(row.cursor), readAt: (row.read_at as number | null) ?? null, readUntil: (row.read_until as number | null) ?? null, count: Number(row.count), error: String(row.error),
});

export function listReads(db: DatabaseSync, root: string): ReadRow[] {
  return (db.prepare('SELECT * FROM source_reads WHERE root = ? ORDER BY source').all(root) as Record<string, unknown>[]).map(readOf);
}

// The items of ROOT in the buffer, the latest first; waiting: those no chain took yet.
export function sourceItems(db: DatabaseSync, root: string, { source, waiting = false }: { source?: string; waiting?: boolean } = {}): BufferedItem[] {
  const where = ['root = ?', ...(source ? ['source = ?'] : []), ...(waiting ? ['taken_at IS NULL'] : [])].join(' AND ');
  const rows = db.prepare(`SELECT * FROM source_items WHERE ${where} ORDER BY at DESC, id DESC`).all(root, ...(source ? [source] : [])) as Record<string, unknown>[];
  return rows.map(bufferedOf);
}

export type BufferedItem = SourceItem & { id: number; readAt: number };

const bufferedOf = (row: Record<string, unknown>): BufferedItem => ({
  id: Number(row.id), source: String(row.source), externalId: String(row.external_id), lastId: String(row.last_id), link: String(row.link), subject: String(row.subject),
  lastFrom: String(row.last_from), addressed: String(row.addressed), at: Number(row.at), text: String(row.text), readAt: Number(row.read_at), labels: labelsOf(row.labels),
});

// A row's labels (a JSON list of names), [] when it holds none or anything else.
export function labelsOf(text: unknown): string[] {
  try {
    const value = JSON.parse(String(text ?? '[]'));
    return Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [];
  } catch {
    return [];
  }
}

// The items of ROOT from these SOURCES no chain took yet, the oldest first, LIMIT at most (#1582).
export function waitingItems(db: DatabaseSync, root: string, sources: string[], limit: number): BufferedItem[] {
  if (!sources.length) return [];
  const rows = db.prepare(`SELECT * FROM source_items WHERE root = ? AND taken_at IS NULL AND source IN (${sources.map(() => '?').join(', ')}) ORDER BY at, id LIMIT ?`)
    .all(root, ...sources, limit) as Record<string, unknown>[];
  return rows.map(bufferedOf);
}

export function itemsById(db: DatabaseSync, ids: number[]): BufferedItem[] {
  if (!ids.length) return [];
  const rows = db.prepare(`SELECT * FROM source_items WHERE id IN (${ids.map(() => '?').join(', ')}) ORDER BY at, id`).all(...ids) as Record<string, unknown>[];
  return rows.map(bufferedOf);
}

// The items a chain's agent was handed, taken once its run and its output ended well: no chain hands them again.
export function takeItems(db: DatabaseSync, ids: number[], now: number): void {
  const take = db.prepare('UPDATE source_items SET taken_at = ? WHERE id = ? AND taken_at IS NULL');
  for (const id of ids) take.run(now, id);
}

const instantText = (at: number) => new Date(Math.floor(at) * 1000).toISOString().replace(/\.000Z$/, 'Z');

// The items as a chain's agent reads them in its prompt: one block each, its fields and an excerpt of its text.
export function itemsBrief(items: BufferedItem[]): string {
  const lines = [`## The new items (${items.length})`, ''];
  for (const item of items) {
    lines.push(`- source: ${item.source}`, `  id: ${item.externalId}`, `  last_id: ${item.lastId}`, `  at: ${instantText(item.at)}`);
    if (item.subject) lines.push(`  subject: ${item.subject}`);
    if (item.lastFrom) lines.push(`  last_from: ${item.lastFrom}`);
    if (item.addressed) lines.push(`  addressed: ${item.addressed}`);
    if (item.link) lines.push(`  link: ${item.link}`);
    if (item.labels?.length) lines.push(`  labels: ${item.labels.join(', ')}`);
    if (item.text) lines.push(`  text: ${item.text.replace(/\s+/g, ' ')}`);
  }
  return lines.join('\n');
}

// The items kept in the buffer, those already there for the same last message left: the number of new ones.
export function keepItems(db: DatabaseSync, root: string, items: SourceItem[], now: number): number {
  const insert = db.prepare(`INSERT OR IGNORE INTO source_items (root, source, external_id, last_id, link, subject, last_from, addressed, at, text, read_at, labels)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  let added = 0;
  for (const item of items) added += Number(insert.run(root, item.source, item.externalId, item.lastId, item.link, item.subject, item.lastFrom, item.addressed, item.at, item.text, now, JSON.stringify(item.labels ?? [])).changes);
  return added;
}

// A read that went through moves read_until on, even with an ERROR that is only its warning (WENT_THROUGH).
function writeRead(db: DatabaseSync, root: string, source: string, cursor: string, now: number, count: number, error: string, wentThrough = !error) {
  db.prepare(`INSERT INTO source_reads (root, source, cursor, read_at, read_until, count, error) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (root, source) DO UPDATE SET cursor = excluded.cursor, read_at = excluded.read_at, read_until = COALESCE(excluded.read_until, read_until),
    count = excluded.count, error = excluded.error`)
    .run(root, source, cursor, now, wentThrough ? now : null, count, error.slice(0, 500));
}

// Why a read failed, as a screen says it in the user's words: the access refused or run out, the service asking to wait, or
// no answer from it.
export type FailureCause = 'refused' | 'quota' | 'unreachable';
export function failureCause(error: unknown): FailureCause {
  if (error instanceof CredentialUnavailable) return 'refused';
  const status = error instanceof SourceError ? error.status : 0;
  return status === 401 || status === 403 ? 'refused' : status === 429 ? 'quota' : 'unreachable';
}

// Why a source of either kind failed: Claude's connectors have causes of their own, said in other words.
export type ReadCause = FailureCause | ClaudeCause;
export const readCause = (error: unknown): ReadCause => (error instanceof ConnectorError ? error.cause : failureCause(error));

// ── Claude's connectors (#2130) ─────────────────────────────────────────────

// events: the calendar's coming days as the last read left them; readAt: when one last went through, null before; cause and
// error: why the last one did not, '' when it did.
export type ConnectorRow = { source: ConnectorCard; account: string; labels: string[]; events: DayEvent[]; confirmedAt: number; toldAt: number | null; readAt: number | null; cause: ClaudeCause | ''; error: string; tokens: number };

function eventsIn(text: unknown): DayEvent[] {
  const value = JSON.parse(String(text)) as unknown;
  return Array.isArray(value) ? (value as DayEvent[]) : [];
}

// The connector SOURCE of ROOT is read through, whatever the vault holds; null when Claude never said it is there.
export function connectorRow(db: DatabaseSync, root: string, source: string): ConnectorRow | null {
  const row = db.prepare(`SELECT connectors.*, reads.read_until, reads.error FROM source_connectors connectors
    LEFT JOIN source_reads reads ON reads.root = connectors.root AND reads.source = connectors.source WHERE connectors.root = ? AND connectors.source = ?`).get(root, source) as Record<string, unknown> | undefined;
  if (!row || !isConnectorCard(source)) return null;
  const readAt = (row.read_until as number | null) ?? null;
  return {
    source, account: String(row.account), labels: labelsOf(row.labels), events: eventsIn(row.events), confirmedAt: Number(row.confirmed_at),
    toldAt: (row.told_at as number | null) ?? null, readAt, cause: String(row.cause) as ConnectorRow['cause'], error: String(row.error ?? ''), tokens: Number(row.tokens),
  };
}

// The connector SOURCE of ROOT is read through: only without an account of the vault's, one expired included (the user
// reconnects it; its mails never come from another account meanwhile).
export const connectorOf = (db: DatabaseSync, root: string, source: string): ConnectorRow | null =>
  (isConnectorCard(source) && !credentialFor(db, root, CARD_CREDENTIAL[source]) ? connectorRow(db, root, source) : null);

// Claude just said these are connected for ROOT.
export function confirmConnectors(db: DatabaseSync, root: string, sources: ConnectorCard[], now: number): void {
  const confirm = db.prepare('INSERT INTO source_connectors (root, source, confirmed_at) VALUES (?, ?, ?) ON CONFLICT (root, source) DO UPDATE SET confirmed_at = excluded.confirmed_at, cause = CASE cause WHEN \'claude_refused\' THEN \'\' ELSE cause END');
  for (const source of sources) confirm.run(root, source, now);
}

// run: the calls made by Claude; check: whether Claude has these connectors, asked without any model (null: it did not say).
export type ClaudeHands = { run: ClaudeRun; check: (root: string, names: string[]) => Promise<Map<string, string> | null> };
const READ_SECONDS = 150;
const CLAUDE: ClaudeHands = {
  run: async (root, calls) => {
    const { omac } = await import('@omac/base/state.ts');
    const { code, out, stdout } = await omac(['routine', 'read', root], { stdin: JSON.stringify(calls), timeout: READ_SECONDS });
    return { code, out: code === 0 ? stdout ?? out : out };
  },
  check: (root, names) => askConnectors(root, names),
};

// What `omac project connectors ROOT --check NAME…` prints, by name: connected, absent or unknown.
export const parseConnectors = (out: string): Map<string, string> => new Map(out.split('\n').map((line) => line.split('\t')).filter(([, state]) => !!state).map(([name, state]) => [name, state]));
export async function askConnectors(root: string, names: string[]): Promise<Map<string, string> | null> {
  const { omac } = await import('@omac/base/state.ts');
  // One name alone prints its state alone: a second makes it say which.
  const { code, out } = await omac(['project', 'connectors', root, '--check', ...names, ...(names.length === 1 ? names : [])], { timeout: 120, data: true });
  return code === 0 ? parseConnectors(out) : null;
}

export type ConnectorState = 'connected' | 'absent' | 'unknown';
const checking = new Map<string, Promise<Record<ConnectorCard, ConnectorState>>>();

// Whether Claude has Gmail and the calendar for ROOT, asked now (about ten seconds, no model), several at once being one: what
// it says is connected is read from then on; what it did not say is unknown, never supposed.
export function checkConnectors(db: DatabaseSync, root: string, now: number, ask: ClaudeHands['check'] = CLAUDE.check): Promise<Record<ConnectorCard, ConnectorState>> {
  const under = checking.get(root);
  if (under) return under;
  const asked = (async () => {
    const said = await ask(root, Object.values(CONNECTORS));
    const stateOf = (card: ConnectorCard): ConnectorState => {
      const state = said?.get(CONNECTORS[card]);
      return state === 'connected' || state === 'absent' ? state : 'unknown';
    };
    const states = { gmail: stateOf('gmail'), calendar: stateOf('calendar') };
    confirmConnectors(db, root, (['gmail', 'calendar'] as const).filter((card) => states[card] === 'connected'), now);
    return states;
  })().finally(() => checking.delete(root));
  checking.set(root, asked);
  return asked;
}

// The projects whose mails or calendar no account of the vault's reads, and what Claude gives in its place: '' for what it
// never said it has, else how its last read went.
export type ClaudeAccess = { root: string; gmail: ClaudeAccessState; calendar: ClaudeAccessState; account: string };
export type ClaudeAccessState = '' | 'connected' | ClaudeCause;
export function claudeAccesses(db: DatabaseSync): ClaudeAccess[] {
  return projectSources(db).filter(({ root, sources }) => sources.some(({ name }) => isConnectorCard(name)) && !credentialFor(db, root, 'google')).map(({ root }) => {
    const [gmail, calendar] = (['gmail', 'calendar'] as const).map((card) => connectorRow(db, root, card));
    const stateOf = (row: ConnectorRow | null): ClaudeAccessState => (row ? row.cause || 'connected' : '');
    return { root, gmail: stateOf(gmail), calendar: stateOf(calendar), account: gmail?.account ?? '' };
  });
}

// How far back a read goes over the last one: a mail that arrived while it ran, a clock a little off.
const CONNECTOR_MARGIN_SECONDS = 3600;
export const TOLD_AFTER_SECONDS = 3 * 3600;

// Those of SPECS read through Claude, all at once. What it refused last time is first asked for without any model: while
// it is not back, a read costs nothing.
async function readThroughClaude(root: string, specs: SourceSpec[], options: ReadOptions, now: number): Promise<Map<string, ConnectorRead | ConnectorError>> {
  const { db, claude = CLAUDE } = options;
  const read = new Map<string, ConnectorRead | ConnectorError>();
  const rows = specs.flatMap((spec) => {
    const row = connectorOf(db, root, spec.name);
    return row ? [{ row, spec: { ...spec, name: row.source } }] : [];
  });
  if (!rows.length) return read;
  const refused = rows.filter(({ row }) => row.cause === 'claude_refused');
  const said = refused.length ? await claude.check(root, refused.map(({ row }) => CONNECTORS[row.source])) : null;
  const asked = rows.filter(({ row }) => {
    if (row.cause !== 'claude_refused' || said?.get(CONNECTORS[row.source]) === 'connected') return true;
    read.set(row.source, new ConnectorError('claude_refused', row.error));
    return false;
  });
  const asks = asked.map(({ row, spec }) => ({ spec, account: row.account, since: options.from ?? (row.readAt === null ? now - FIRST_READ_SECONDS : row.readAt - CONNECTOR_MARGIN_SECONDS) }));
  if (!asks.length) return read;
  const { read: answered, tokens } = await readConnectors(root, asks, now, claude.run);
  for (const [source, one] of answered) {
    read.set(source, one);
    if (one instanceof ConnectorError) {
      db.prepare('UPDATE source_connectors SET cause = ?, tokens = ? WHERE root = ? AND source = ?').run(one.cause, tokens, root, source);
      continue;
    }
    db.prepare("UPDATE source_connectors SET account = ?, labels = COALESCE(?, labels), events = ?, cause = '', told_at = NULL, tokens = ? WHERE root = ? AND source = ?")
      .run(one.account, one.labels && JSON.stringify(one.labels), JSON.stringify(one.events), tokens, root, source);
  }
  return read;
}

// The failures of a read through Claude told in the inbox, once until a read goes through again: an access gone at once, any
// other after TOLD_AFTER_SECONDS without a read.
function tellFailures(db: DatabaseSync, root: string, failed: { source: string; cause: ReadCause }[], now: number): void {
  const due = failed.flatMap(({ source, cause }) => {
    const row = connectorOf(db, root, source);
    return row && row.toldAt === null && (cause === 'claude_refused' || now - Math.max(row.readAt ?? 0, row.confirmedAt) >= TOLD_AFTER_SECONDS) ? [{ source: row.source, cause }] : [];
  });
  if (!due.length) return;
  const words = wordsIn(spokenLang());
  const both = due.length > 1;
  const what = both ? words['connectors.both'] : due[0].source === 'gmail' ? words['connectors.gmail'] : words['connectors.calendar'];
  const refused = due.some(({ cause }) => cause === 'claude_refused');
  const [title, body] = refused ? [words['connectors.refused.title'], words['connectors.refused.body']] : [words['connectors.unread.title'], due[0].cause === 'claude_limit' ? words['connectors.limit.body'] : words['connectors.unread.body']];
  postMessage(db, { authorKind: 'omac', author: 'omac', root, title: title.replace('{what}', what), body: body.replace('{what}', what), important: true }, now);
  for (const { source } of due) db.prepare('UPDATE source_connectors SET told_at = ? WHERE root = ? AND source = ?').run(now, root, source);
}

// FROM: read again from that instant, whatever the cursor (the first triage of the guided first start, #1896); what the
// buffer already holds stays once.
export type ReadOptions = Vault & { only?: string; names?: string[]; by?: number; env?: NodeJS.ProcessEnv; from?: number; claude?: ClaudeHands };
export type ReadOutcome = { source: string; count: number; error: string; cause?: ReadCause };

// One read of ROOT's sources (ONLY, one of them): each from its cursor with its credential, the others going on when one fails.
export async function readSources(root: string, options: ReadOptions): Promise<ReadOutcome[]> {
  const { db } = options;
  const project = projectSources(db).find((one) => one.root === root);
  if (!project) throw new Refused(`no source for ${root}: its bot metier has no triage block`);
  const specs = project.sources.filter((spec) => (!options.only || spec.name === options.only) && (!options.names || options.names.includes(spec.name)));
  if (!specs.length) throw new Refused(`no source ${options.only} for ${root}`);
  const outcomes: ReadOutcome[] = [];
  const clock = options.now ?? (() => Date.now() / 1000);
  const claude = await readThroughClaude(root, specs, options, clock());
  for (const spec of specs) {
    if (!isCard(spec.name)) continue;
    const now = clock();
    const known = listReads(db, root).find((row) => row.source === spec.name);
    const cursor = known?.cursor ?? '';
    try {
      const said = claude.get(spec.name);
      if (said instanceof ConnectorError) throw said;
      const read = said ? { items: said.items, cursor: '', warning: said.warning } : await READERS[spec.name]({ token: await credential(root, CARD_CREDENTIAL[spec.name], { ...options, env: options.env }), spec, cursor: options.from === undefined ? cursor : '', since: options.from ?? (known?.readUntil ?? now) - FIRST_READ_SECONDS, now, fetcher: options.fetcher ?? fetch });
      const count = transaction(db, () => {
        const added = keepItems(db, root, read.items.map((item) => ({ ...item, source: spec.name })), now);
        writeRead(db, root, spec.name, read.cursor || cursor, now, added, read.warning ?? '', true);
        return added;
      });
      outcomes.push({ source: spec.name, count, error: read.warning ?? '' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      writeRead(db, root, spec.name, cursor, now, 0, message);
      outcomes.push({ source: spec.name, count: 0, error: message, cause: readCause(error) });
    }
  }
  tellFailures(db, root, outcomes.flatMap(({ source, cause }) => (claude.has(source) && cause ? [{ source, cause }] : [])), clock());
  return outcomes;
}

// The sources of ROOT Claude confirmed and that no read went through yet, or not since they were refused: read at once, so
// that the labels and the agenda are there before the next pass; one under way is waited for.
const confirming = new Map<string, Promise<void>>();
export function readConfirmed(vault: ReadOptions, root: string): Promise<void> {
  const under = confirming.get(root) ?? readUnread(vault, root).finally(() => confirming.delete(root));
  confirming.set(root, under);
  return under;
}

async function readUnread(vault: ReadOptions, root: string): Promise<void> {
  const names = (['gmail', 'calendar'] as const).filter((card) => {
    const row = connectorOf(vault.db, root, card);
    return row && (row.readAt === null || row.error !== '');
  });
  if (names.length) await readSources(root, { ...vault, names });
}

// ── Webhooks ────────────────────────────────────────────────────────────────

export const HOOK_PATH = '/api/hooks/source/';
export const HOOK_ITEMS_MAX = 100;
const HOOK_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const hookSource = (name: string) => `webhook:${name}`;

export type Webhook = { id: number; root: string; name: string; source: string; createdAt: number; lastAt: number | null; count: number };

const webhookOf = (row: Record<string, unknown>): Webhook => ({
  id: Number(row.id), root: String(row.root), name: String(row.name), source: hookSource(String(row.name)), createdAt: Number(row.created_at), lastAt: (row.last_at as number | null) ?? null, count: Number(row.count),
});

export function listWebhooks(db: DatabaseSync, root?: string): Webhook[] {
  const rows = root === undefined ? db.prepare('SELECT * FROM source_webhooks ORDER BY root, name').all() : db.prepare('SELECT * FROM source_webhooks WHERE root = ? ORDER BY name').all(root);
  return (rows as Record<string, unknown>[]).map(webhookOf);
}

const newToken = () => `omh_${randomBytes(24).toString('base64url')}`;

export function createWebhook(vault: Vault, root: unknown, name: unknown): { webhook: Webhook; token: string } {
  if (typeof root !== 'string' || !root.startsWith('/')) throw new Refused('root: a project');
  const text = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (!HOOK_NAME.test(text)) throw new Refused('name: lowercase letters, digits, - or _, 40 at most');
  if (vault.db.prepare('SELECT 1 FROM source_webhooks WHERE root = ? AND name = ?').get(root, text)) throw new Refused(`a webhook ${text} already exists in this project`);
  const token = newToken();
  const id = Number(vault.db.prepare('INSERT INTO source_webhooks (root, name, secret, created_at) VALUES (?, ?, ?, ?)').run(root, text, seal(vault.stateDir, { token }), (vault.now ?? (() => Date.now() / 1000))()).lastInsertRowid);
  return { webhook: mustWebhook(vault.db, id), token };
}

function mustWebhook(db: DatabaseSync, id: number): Webhook {
  const row = db.prepare('SELECT * FROM source_webhooks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Refused(`no webhook ${id}`);
  return webhookOf(row);
}

export function revealWebhook(vault: Vault, id: number): string {
  mustWebhook(vault.db, id);
  const row = vault.db.prepare('SELECT secret FROM source_webhooks WHERE id = ?').get(id) as { secret: string };
  return unseal<{ token: string }>(vault.stateDir, row.secret).token;
}

export function regenerateWebhook(vault: Vault, id: number): string {
  mustWebhook(vault.db, id);
  const token = newToken();
  vault.db.prepare('UPDATE source_webhooks SET secret = ? WHERE id = ?').run(seal(vault.stateDir, { token }), id);
  return token;
}

export function deleteWebhook(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM source_webhooks WHERE id = ?').run(id);
}

const instant = z.union([z.number(), z.string().min(1)]).transform((value, context) => {
  const number = typeof value === 'number' ? value : /^\d+(\.\d+)?$/.test(value) ? Number(value) : Date.parse(value) / 1000;
  const at = number > 1e11 ? number / 1000 : number;
  if (!Number.isFinite(at)) {
    context.addIssue({ code: 'custom', message: `not a date: ${value}` });
    return z.NEVER;
  }
  return at;
});
const text = (max: number) => z.string().trim().max(max).default('');
const HookItem = z.object({
  id: z.union([z.string(), z.number()]).transform(String).pipe(z.string().trim().min(1).max(300)),
  last_id: z.union([z.string(), z.number()]).transform(String).pipe(z.string().trim().max(300)).optional(),
  subject: text(200),
  from: text(300),
  link: text(2000),
  addressed: z.enum(['to', 'cc', 'none', '']).default(''),
  at: instant.optional(),
  text: text(2000),
});
const HookBody = z.union([z.object({ items: z.array(HookItem).min(1).max(HOOK_ITEMS_MAX) }), HookItem.transform((item) => ({ items: [item] }))]);

const digest = (value: string) => createHash('sha256').update(value).digest();

// What another tool pushes to webhook ID, with its token as `Authorization: Bearer …`: HookRefused without it or with
// another; Refused for a body that is not one item or {items: […]}. Each item kept once per last message (its at, else now).
export function receiveHook(vault: Vault, id: number, authorization: string | undefined, body: unknown): { received: number; added: number } {
  const row = vault.db.prepare('SELECT * FROM source_webhooks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  const given = /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? '')?.[1] ?? '';
  if (!row || !given) throw new HookRefused('a webhook token is required');
  const expected = unseal<{ token: string }>(vault.stateDir, String(row.secret)).token;
  if (!timingSafeEqual(digest(given), digest(expected))) throw new HookRefused('a webhook token is required');
  const parsed = HookBody.safeParse(body);
  if (!parsed.success) throw new Refused(`body: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')}`);
  const now = (vault.now ?? (() => Date.now() / 1000))();
  const hook = webhookOf(row);
  const items: SourceItem[] = parsed.data.items.map((item) => {
    const at = item.at ?? now;
    return { source: hook.source, externalId: item.id, lastId: item.last_id || String(at), link: item.link, subject: item.subject, lastFrom: item.from, addressed: item.addressed || 'none', at, text: item.text };
  });
  const added = transaction(vault.db, () => {
    const count = keepItems(vault.db, hook.root, items, now);
    vault.db.prepare('UPDATE source_webhooks SET last_at = ?, count = ? WHERE id = ?').run(now, count, id);
    return count;
  });
  return { received: items.length, added };
}

// ── What the cockpit shows ──────────────────────────────────────────────────

// connector: read through Claude, without an account of the vault's, and what its last read cost.
export type SourceCardView = { name: string; credentialType: string; credential: Credential | null; connector: { account: string; tokens: number } | null; filters: Omit<SourceSpec, 'name'>; cursor: string; readAt: number | null; readUntil: number | null; count: number; error: string; waiting: number };
export type SourcesView = { projects: { root: string; sources: SourceCardView[]; webhooks: (Webhook & { waiting: number })[] }[] };

const waitingOf = (db: DatabaseSync, root: string, source: string) =>
  Number((db.prepare('SELECT COUNT(*) AS n FROM source_items WHERE root = ? AND source = ? AND taken_at IS NULL').get(root, source) as { n: number }).n);

// Every project's sources and webhooks, never a secret: the credential each card uses, its cursor, its last read.
export function sourcesView(db: DatabaseSync): SourcesView {
  const projects = new Map<string, SourcesView['projects'][number]>();
  for (const project of projectSources(db)) {
    const reads = new Map(listReads(db, project.root).map((row) => [row.source, row]));
    projects.set(project.root, {
      root: project.root,
      webhooks: [],
      sources: project.sources.filter((spec) => isCard(spec.name)).map(({ name, ...filters }) => {
        const read = reads.get(name);
        const type = CARD_CREDENTIAL[name as keyof typeof CARD_CREDENTIAL];
        const connector = connectorOf(db, project.root, name);
        return { name, credentialType: type, credential: credentialFor(db, project.root, type), connector: connector && { account: connector.account, tokens: connector.tokens }, filters, cursor: read?.cursor ?? '', readAt: read?.readAt ?? null, readUntil: read?.readUntil ?? null, count: read?.count ?? 0, error: read?.error ?? '', waiting: waitingOf(db, project.root, name) };
      }),
    });
  }
  for (const hook of listWebhooks(db)) {
    const project = projects.get(hook.root) ?? { root: hook.root, sources: [], webhooks: [] };
    project.webhooks.push({ ...hook, waiting: waitingOf(db, hook.root, hook.source) });
    projects.set(hook.root, project);
  }
  return { projects: [...projects.values()].sort((a, b) => a.root.localeCompare(b.root)) };
}
