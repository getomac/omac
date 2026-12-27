// omac — the credentials vault (#1580): the accounts omac itself holds for the services its routines read, as n8n's
// Credentials but limited to a few: google (Gmail and Calendar, OAuth with a refresh token), slack (a bot or user token of
// our own Slack app), asana (a personal access token) and slack-bot (#1588: the bot of a project's companion, the pair of
// its bot token and its app-level token for Socket Mode, read by slackBot.ts through slackBotSecret), telegram-bot (#1925:
// the Telegram bot of a project's companion, its BotFather token, read by telegramBot.ts through telegramBotToken) and secret (#1878: one
// opaque value omac never tests nor shows again, given by `omac routine run` to the script of the routines the user binds it
// to, read through secretValues). Kept in omac.db (credentials), written here only. The secret is
// sealed with AES-256-GCM by a key kept out of the database (STATE/credentials.key, mode 600) and never leaves this module
// but through credential(), the access token the next bricks (sources, triage) call a service with: listCredentials, all
// the cockpit sees, never selects it.
//
// The Google flow is OMAP's (oma-suite/omap core/google-oauth.ts): an authorization code with PKCE, a state used once
// within ten minutes, a desktop OAuth client whose return is http://127.0.0.1:PORT/…, the access token renewed two
// minutes before it expires, one renewal at a time, invalid_grant meaning the access was withdrawn (the credential then
// says `expired`). As the cockpit is mostly opened from another device than omac's, that return often lands on a page
// that does not open: the user pastes its address and finishGoogle reads the code from it. The client's id and secret
// are GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET of omac's secrets file (STATE/secrets), else of OMAP's on the same
// machine.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { writeAtomic } from '@omac/base/writeAtomic.ts';

export const CREDENTIAL_TYPES = ['google', 'slack', 'asana', 'slack-bot', 'secret', 'telegram-bot'] as const;
export type CredentialType = (typeof CREDENTIAL_TYPES)[number];
export type CredentialStatus = 'untested' | 'ok' | 'error' | 'expired';

export class Refused extends Error {}
export class CredentialUnavailable extends Error {}

export type Vault = { db: DatabaseSync; stateDir: string; fetcher?: typeof fetch; now?: () => number };

export type Credential = {
  id: number;
  name: string;
  type: CredentialType;
  root: string;
  account: string;
  status: CredentialStatus;
  lastError: string;
  createdAt: number;
  lastUsedAt: number | null;
  lastTestedAt: number | null;
  usedBy: { id: number; name: string; env?: string }[];
  note: string;
};

type Row = {
  id: number; name: string; type: CredentialType; root: string; account: string; status: CredentialStatus; last_error: string;
  created_at: number; last_used_at: number | null; last_tested_at: number | null; used_by: string; note: string;
};

type TokenSecret = { token: string; appToken?: string; userId?: string };
type ValueSecret = { value: string };
export type SlackBotSecret = { bot: string; app: string; userId: string };
type GoogleSecret = { access: string; refresh: string; expiresAt: number };

const PUBLIC_COLUMNS = 'id, name, type, root, account, status, last_error, created_at, last_used_at, last_tested_at, used_by, note';
const NAME_MAX = 80;
const TOKEN_MAX = 4096;
const NOTE_MAX = 200;
const ERROR_MAX = 500;
export const RENEW_MARGIN_SECONDS = 120;
const FLOW_SECONDS = 600;

const seconds = () => Date.now() / 1000;
const nowOf = (vault: Vault) => (vault.now ?? seconds)();
const fetcherOf = (vault: Vault) => vault.fetcher ?? fetch;

// ── The key and the seal ────────────────────────────────────────────────────

export const keyFile = (stateDir: string) => path.join(stateDir, 'credentials.key');

export function vaultKey(stateDir: string): Buffer {
  const file = keyFile(stateDir);
  try {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  fs.chmodSync(file, 0o600);
  const key = fs.readFileSync(file);
  if (key.length !== 32) throw new Error(`${file} is not a 32-byte key`);
  return key;
}

export function seal(stateDir: string, value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', vaultKey(stateDir), iv);
  const sealed = Buffer.concat([cipher.update(JSON.stringify(value), 'utf-8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64');
}

export function unseal<T>(stateDir: string, sealed: string): T {
  const bytes = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', vaultKey(stateDir), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf-8')) as T;
}

// ── The rows ────────────────────────────────────────────────────────────────

function usedByOf(db: DatabaseSync, json: string): { id: number; name: string }[] {
  let ids: number[] = [];
  try {
    ids = (JSON.parse(json) as unknown[]).filter((id): id is number => Number.isInteger(id));
  } catch {}
  const named = db.prepare('SELECT name FROM routines WHERE id = ?');
  return ids.flatMap((id) => {
    const row = named.get(id) as { name: string } | undefined;
    return row ? [{ id, name: row.name }] : [];
  });
}

// A secret is used by the routines the user gave it to (routines.secrets), each with the variable its script reads.
function boundTo(db: DatabaseSync, id: number): { id: number; name: string; env: string }[] {
  const rows = db.prepare("SELECT id, name, secrets FROM routines WHERE secrets != '[]' ORDER BY name, id").all() as { id: number; name: string; secrets: string }[];
  return rows.flatMap((row) => {
    let bindings: { credential?: unknown; env?: unknown }[] = [];
    try {
      bindings = JSON.parse(row.secrets) as typeof bindings;
    } catch {}
    return bindings.filter((binding) => binding.credential === id).map((binding) => ({ id: row.id, name: row.name, env: String(binding.env ?? '') }));
  });
}

function toCredential(db: DatabaseSync, row: Row): Credential {
  return {
    id: row.id, name: row.name, type: row.type, root: row.root, account: row.account, status: row.status, lastError: row.last_error,
    createdAt: row.created_at, lastUsedAt: row.last_used_at, lastTestedAt: row.last_tested_at,
    usedBy: row.type === 'secret' ? boundTo(db, row.id) : usedByOf(db, row.used_by), note: row.note ?? '',
  };
}

export function listCredentials(db: DatabaseSync): Credential[] {
  return (db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM credentials ORDER BY type, name, id`).all() as Row[]).map((row) => toCredential(db, row));
}

export function getCredential(db: DatabaseSync, id: number): Credential | null {
  const row = db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM credentials WHERE id = ?`).get(id) as Row | undefined;
  return row ? toCredential(db, row) : null;
}

function mustGet(db: DatabaseSync, id: number): Credential {
  const found = getCredential(db, id);
  if (!found) throw new Refused(`no credential ${id}`);
  return found;
}

function secretOf<T>(vault: Vault, id: number): T {
  const row = vault.db.prepare('SELECT secret FROM credentials WHERE id = ?').get(id) as { secret: string } | undefined;
  if (!row) throw new Refused(`no credential ${id}`);
  return unseal<T>(vault.stateDir, row.secret);
}

function validName(name: unknown): string {
  const text = typeof name === 'string' ? name.trim() : '';
  if (!text || text.length > NAME_MAX || /[\r\n\t]/.test(text)) throw new Refused(`name: one line of ${NAME_MAX} characters at most`);
  return text;
}

function validToken(token: unknown): string {
  const text = typeof token === 'string' ? token.trim() : '';
  if (!text || text.length > TOKEN_MAX || /\s/.test(text)) throw new Refused('token: one word, without spaces');
  return text;
}

function validRoot(root: unknown): string {
  if (root === undefined || root === null || root === '') return '';
  if (typeof root !== 'string' || !path.isAbsolute(root) || /[\r\n\t]/.test(root)) throw new Refused('root: a project, or empty for all');
  return root;
}

export type TokenInput = { name?: unknown; type: unknown; root?: unknown; token: unknown; appToken?: unknown; userId?: unknown };

function validUserId(userId: unknown): string {
  if (userId === undefined || userId === null || userId === '') return '';
  if (typeof userId !== 'string' || !/^[UW][A-Z0-9]{2,30}$/.test(userId.trim())) throw new Refused('user: a Slack member id (U…), or empty');
  return userId.trim();
}

// A slack-bot's pair: its bot token (xoxb-) and its app-level token (xapp-), and the one Slack member it answers (empty:
// the member of the user's own Slack token, read when it connects).
function slackBotPair(input: { token: unknown; appToken?: unknown; userId?: unknown }): TokenSecret {
  const token = validToken(input.token);
  const appToken = validToken(input.appToken);
  if (!token.startsWith('xoxb-')) throw new Refused('bot token: it starts with xoxb-');
  if (!appToken.startsWith('xapp-')) throw new Refused('app-level token: it starts with xapp-');
  return { token, appToken, userId: validUserId(input.userId) };
}

// A Telegram bot's token as BotFather gives it: the bot's id, a colon, then its secret.
function telegramToken(token: unknown): string {
  const text = validToken(token);
  if (!/^\d{3,}:[\w-]{30,}$/.test(text)) throw new Refused("bot token: BotFather's, as 123456789:AAH…");
  return text;
}

const tokenSecret = (type: unknown, input: { token: unknown; appToken?: unknown; userId?: unknown }): TokenSecret =>
  type === 'slack-bot' ? slackBotPair(input) : { token: type === 'telegram-bot' ? telegramToken(input.token) : validToken(input.token) };

export function addTokenCredential(vault: Vault, input: TokenInput): number {
  if (input.type !== 'slack' && input.type !== 'asana' && input.type !== 'slack-bot' && input.type !== 'telegram-bot') throw new Refused('type: slack, asana, slack-bot or telegram-bot (google signs in)');
  const name = validName(input.name);
  const root = validRoot(input.root);
  if (input.type === 'slack-bot' && !root) throw new Refused("root: a Slack bot belongs to one project's companion");
  if (input.type === 'telegram-bot' && !root) throw new Refused("root: a Telegram bot belongs to one project's companion");
  const secret = seal(vault.stateDir, tokenSecret(input.type, input) satisfies TokenSecret);
  const result = vault.db.prepare('INSERT INTO credentials (name, type, root, secret, created_at) VALUES (?, ?, ?, ?, ?)').run(name, input.type, root, secret, nowOf(vault));
  return Number(result.lastInsertRowid);
}

export function replaceToken(vault: Vault, id: number, token: unknown, more: { appToken?: unknown; userId?: unknown } = {}): void {
  const found = mustGet(vault.db, id);
  if (found.type === 'google') throw new Refused('a Google credential reconnects by signing in');
  if (found.type === 'secret') throw new Refused('a secret is replaced by its own route');
  const secret = seal(vault.stateDir, tokenSecret(found.type, { token, ...more }) satisfies TokenSecret);
  vault.db.prepare("UPDATE credentials SET secret = ?, status = 'untested', last_error = '' WHERE id = ?").run(secret, id);
}

export function deleteCredential(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM credentials WHERE id = ?').run(id);
}

// ── Secrets (#1878) ─────────────────────────────────────────────────────────

export type SecretInput = { name?: unknown; note?: unknown; root?: unknown; value: unknown };

// A secret's value as given: any text but NUL (the separator `routines.ts secrets` writes), its final line break dropped.
function validValue(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/\r?\n$/, '') : '';
  if (!text.trim() || text.length > TOKEN_MAX || text.includes('\0')) throw new Refused(`value: some text, ${TOKEN_MAX} characters at most`);
  return text;
}

function validNote(note: unknown): string {
  const text = typeof note === 'string' ? note.trim() : '';
  if (text.length > NOTE_MAX || /[\r\n\t]/.test(text)) throw new Refused(`note: one line of ${NOTE_MAX} characters at most`);
  return text;
}

export function addSecret(vault: Vault, input: SecretInput): number {
  const name = validName(input.name);
  const note = validNote(input.note);
  const root = validRoot(input.root);
  const secret = seal(vault.stateDir, { value: validValue(input.value) } satisfies ValueSecret);
  const result = vault.db.prepare("INSERT INTO credentials (name, type, root, secret, note, status, created_at) VALUES (?, 'secret', ?, ?, ?, 'ok', ?)").run(name, root, secret, note, nowOf(vault));
  return Number(result.lastInsertRowid);
}

export function replaceSecret(vault: Vault, id: number, value: unknown): void {
  if (mustGet(vault.db, id).type !== 'secret') throw new Refused(`credential ${id} is not a secret`);
  vault.db.prepare('UPDATE credentials SET secret = ? WHERE id = ?').run(seal(vault.stateDir, { value: validValue(value) } satisfies ValueSecret), id);
}

// The values of the secrets IDS, for the script of the routine BY alone (`routines.ts secrets`): never sent to the cockpit
// nor to an agent. A missing one is unavailable, named by its id.
export function secretValues(vault: Vault, ids: number[], by?: number): Map<number, string> {
  const values = new Map<number, string>();
  for (const id of ids) {
    const found = getCredential(vault.db, id);
    if (found?.type !== 'secret') throw new CredentialUnavailable(`the secret ${id} no longer exists`);
    values.set(id, secretOf<ValueSecret>(vault, id).value);
  }
  const at = nowOf(vault);
  const used = vault.db.prepare('SELECT used_by FROM credentials WHERE id = ?');
  const mark = vault.db.prepare('UPDATE credentials SET last_used_at = ?, used_by = ? WHERE id = ?');
  for (const id of values.keys()) {
    const users = new Set<number>(JSON.parse((used.get(id) as { used_by: string }).used_by) as number[]);
    if (by !== undefined) users.add(by);
    mark.run(at, JSON.stringify([...users]), id);
  }
  return values;
}

// What the Slack bot of a companion connects with (slackBot.ts alone): never sent to the cockpit.
export function slackBotSecret(vault: Vault, id: number): SlackBotSecret {
  const stored = secretOf<TokenSecret>(vault, id);
  return { bot: stored.token, app: stored.appToken ?? '', userId: stored.userId ?? '' };
}

export const slackBots = (db: DatabaseSync): Credential[] => listCredentials(db).filter((found) => found.type === 'slack-bot' && found.root);

// What the Telegram bot of a companion connects with (telegramBot.ts alone): never sent to the cockpit.
export const telegramBotToken = (vault: Vault, id: number): string => secretOf<TokenSecret>(vault, id).token;

export const telegramBots = (db: DatabaseSync): Credential[] => listCredentials(db).filter((found) => found.type === 'telegram-bot' && found.root);

export function setOutcome(db: DatabaseSync, id: number, status: CredentialStatus, error: string, at: number | null, account?: string) {
  db.prepare('UPDATE credentials SET status = ?, last_error = ?, last_tested_at = COALESCE(?, last_tested_at), account = COALESCE(?, account) WHERE id = ?')
    .run(status, error.slice(0, ERROR_MAX), at, account ?? null, id);
}

// ── Google ──────────────────────────────────────────────────────────────────

const GOOGLE_AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
export const GOOGLE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/calendar.readonly'];
export const GOOGLE_REVOKED = 'Google no longer grants this access (revoked or expired): reconnect the account';

export type GoogleClient = { clientId: string; clientSecret: string };

export const omacSecretsFile = (stateDir: string) => path.join(stateDir, 'secrets');
const omapSecretsFile = (env: NodeJS.ProcessEnv) => path.join(env.OMAP_STATE ?? path.join(os.homedir(), '.local', 'state', 'omap'), 'secrets');

function readSecretLine(file: string, account: string): string {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch {
    return '';
  }
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab > 0 && line.slice(0, tab) === account) return line.slice(tab + 1).trim();
  }
  return '';
}

function writeSecretLines(file: string, values: Record<string, string>): void {
  let lines: string[] = [];
  try {
    lines = fs.readFileSync(file, 'utf-8').split('\n').filter((line) => line.indexOf('\t') > 0 && !(line.slice(0, line.indexOf('\t')) in values));
  } catch {}
  for (const [account, value] of Object.entries(values)) lines.push(`${account}\t${value}`);
  writeAtomic(file, `${lines.join('\n')}\n`, { mode: 0o600, mkdir: true });
}

export function googleClient(stateDir: string, env: NodeJS.ProcessEnv = process.env): GoogleClient {
  const find = (account: string) => readSecretLine(omacSecretsFile(stateDir), account) || readSecretLine(omapSecretsFile(env), account);
  return { clientId: find('GOOGLE_CLIENT_ID'), clientSecret: find('GOOGLE_CLIENT_SECRET') };
}

export function saveGoogleClient(stateDir: string, clientId: unknown, clientSecret: unknown): void {
  const id = validToken(clientId);
  const secret = validToken(clientSecret);
  if (!/\.apps\.googleusercontent\.com$/.test(id)) throw new Refused('client id: ends with .apps.googleusercontent.com');
  writeSecretLines(omacSecretsFile(stateDir), { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret });
}

type TokenAnswer = { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; error?: string; error_description?: string; scope?: string };

async function postForm(fetcher: typeof fetch, url: string, form: Record<string, string>): Promise<{ status: number; body: TokenAnswer }> {
  const response = await fetcher(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as TokenAnswer };
}

// The id_token comes straight from Google's token endpoint over TLS: its claims can be read without checking its signature.
function emailOf(idToken: string | undefined): string {
  try {
    const claims = JSON.parse(Buffer.from(idToken?.split('.')[1] ?? '', 'base64url').toString('utf-8')) as { email?: unknown };
    return typeof claims.email === 'string' ? claims.email : '';
  } catch {
    return '';
  }
}

class Revoked extends Error {}

export async function refreshGoogle(client: GoogleClient, stored: GoogleSecret, fetcher: typeof fetch, now: number): Promise<GoogleSecret> {
  const { status, body } = await postForm(fetcher, GOOGLE_TOKEN, { client_id: client.clientId, client_secret: client.clientSecret, grant_type: 'refresh_token', refresh_token: stored.refresh });
  if (status === 400 && body.error === 'invalid_grant') throw new Revoked(GOOGLE_REVOKED);
  if (status >= 400 || !body.access_token) throw new Error(`Google did not renew the access token (${body.error_description ?? body.error ?? `HTTP ${status}`})`);
  return { access: body.access_token, refresh: body.refresh_token || stored.refresh, expiresAt: now + (body.expires_in ?? 3600) };
}

type Pending = { verifier: string; redirect: string; at: number; name: string; root: string; replace: number | null; back: string };
const PENDING = new Map<string, Pending>();
// How each sign-in of the last ten minutes ended, by its state: the first start's screen (#1887), which opened Google in
// a tab of its own, reads it to say connected or refused, and the callback where to go back.
// partial: connected, but without one of the two accesses (REASON: gmail, calendar or both, space apart).
type Ended = { at: number; outcome: 'connected' | 'partial' | 'refused'; reason: string; back: string };
const ENDED = new Map<string, Ended>();

// BACK: the screen the sign-in started from, when it is not Settings (first-start: the guided first start).
export type GoogleStart = { name?: unknown; root?: unknown; replace?: number | null; redirect: string; back?: string };

export const googleBack = (state: string): string => PENDING.get(state)?.back ?? ENDED.get(state)?.back ?? '';

export function googleEnded(state: string): { outcome: Ended['outcome']; reason: string } | null {
  const ended = ENDED.get(state);
  return ended ? { outcome: ended.outcome, reason: ended.reason } : null;
}

export function startGoogle(vault: Vault, input: GoogleStart, env: NodeJS.ProcessEnv = process.env): string {
  const client = googleClient(vault.stateDir, env);
  if (!client.clientId || !client.clientSecret) throw new Refused('no Google OAuth client: give its id and secret first');
  const replace = input.replace ?? null;
  const existing = replace === null ? null : mustGet(vault.db, replace);
  if (existing && existing.type !== 'google') throw new Refused(`credential ${replace} is not a Google one`);
  const name = existing ? existing.name : validName(input.name);
  const root = existing ? existing.root : validRoot(input.root);
  const now = nowOf(vault);
  for (const [state, entry] of PENDING) if (now - entry.at > FLOW_SECONDS) PENDING.delete(state);
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  for (const [key, entry] of ENDED) if (now - entry.at > FLOW_SECONDS) ENDED.delete(key);
  PENDING.set(state, { verifier, redirect: input.redirect, at: now, name, root, replace, back: input.back === 'first-start' ? input.back : '' });
  const query = new URLSearchParams({
    client_id: client.clientId, redirect_uri: input.redirect, response_type: 'code', scope: GOOGLE_SCOPES.join(' '), state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
  });
  return `${GOOGLE_AUTHORIZE}?${query}`;
}

// What Google answered, read from the return's query or from the address the user pasted.
export function googleAnswerOf(text: string): { code: string; state: string; error: string } {
  const trimmed = text.trim();
  let query: URLSearchParams;
  try {
    query = new URL(trimmed).searchParams;
  } catch {
    query = new URLSearchParams(trimmed.replace(/^[^?]*\?/, ''));
  }
  return { code: query.get('code') ?? '', state: query.get('state') ?? '', error: query.get('error') ?? '' };
}

export async function finishGoogle(vault: Vault, answer: { code: string; state: string; error: string }, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const pending = answer.state ? PENDING.get(answer.state) : undefined;
  if (answer.state) PENDING.delete(answer.state);
  const now = nowOf(vault);
  if (!pending || now - pending.at > FLOW_SECONDS) throw new Refused('this sign-in is unknown or more than ten minutes old: start it again');
  try {
    const { id, missing } = await exchangeGoogle(vault, answer, pending, now, env);
    ENDED.set(answer.state, { at: now, outcome: missing.length ? 'partial' : 'connected', reason: missing.join(' '), back: pending.back });
    return id;
  } catch (error) {
    ENDED.set(answer.state, { at: now, outcome: 'refused', reason: (error as Error).message, back: pending.back });
    throw error;
  }
}

// The accesses omac asks for that Google's answer (SCOPE, the ones granted) left out: the user can untick one on Google's
// page. No SCOPE: Google gave what was asked.
const ACCESSES: [string, string][] = [['gmail', 'https://www.googleapis.com/auth/gmail.readonly'], ['calendar', 'https://www.googleapis.com/auth/calendar.readonly']];
export function googleMissing(scope: string | undefined): string[] {
  if (!scope) return [];
  const granted = new Set(scope.split(/\s+/));
  return ACCESSES.filter(([, wanted]) => !granted.has(wanted)).map(([name]) => name);
}

// The account kept even without an access (what it has still works), but in error, saying what is missing.
async function exchangeGoogle(vault: Vault, answer: { code: string; error: string }, pending: Pending, now: number, env: NodeJS.ProcessEnv): Promise<{ id: number; missing: string[] }> {
  if (answer.error) throw new Refused(`Google refused the sign-in (${answer.error})`);
  if (!answer.code) throw new Refused('no authorization code in this address');
  const client = googleClient(vault.stateDir, env);
  const { status, body } = await postForm(fetcherOf(vault), GOOGLE_TOKEN, {
    client_id: client.clientId, client_secret: client.clientSecret, grant_type: 'authorization_code', code: answer.code, code_verifier: pending.verifier, redirect_uri: pending.redirect,
  });
  if (status >= 400 || !body.access_token) throw new Refused(`Google refused the authorization code (${body.error_description ?? body.error ?? `HTTP ${status}`})`);
  if (!body.refresh_token) throw new Refused('Google gave no lasting access: remove omac from the Google account (Security › Third-party apps), then sign in again');
  const secret = seal(vault.stateDir, { access: body.access_token, refresh: body.refresh_token, expiresAt: now + (body.expires_in ?? 3600) } satisfies GoogleSecret);
  const account = emailOf(body.id_token);
  const missing = googleMissing(body.scope);
  let id: number;
  if (pending.replace !== null && getCredential(vault.db, pending.replace)) {
    vault.db.prepare("UPDATE credentials SET secret = ?, account = ?, status = 'untested', last_error = '' WHERE id = ?").run(secret, account, pending.replace);
    id = pending.replace;
  } else {
    id = Number(vault.db.prepare('INSERT INTO credentials (name, type, root, secret, account, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(pending.name, 'google', pending.root, secret, account, now).lastInsertRowid);
  }
  if (missing.length) {
    vault.db.prepare("UPDATE credentials SET status = 'error', last_error = ? WHERE id = ?")
      .run(`Google did not grant every access (missing: ${missing.join(', ')}): sign in again and allow both`, id);
  }
  return { id, missing };
}

const RENEWING = new Map<number, Promise<string>>();

async function googleAccess(vault: Vault, id: number, env: NodeJS.ProcessEnv): Promise<string> {
  const stored = secretOf<GoogleSecret>(vault, id);
  if (stored.expiresAt - nowOf(vault) >= RENEW_MARGIN_SECONDS) return stored.access;
  const running = RENEWING.get(id);
  if (running) return running;
  const renewal = (async () => {
    let next: GoogleSecret;
    try {
      next = await refreshGoogle(googleClient(vault.stateDir, env), stored, fetcherOf(vault), nowOf(vault));
    } catch (error) {
      setOutcome(vault.db, id, error instanceof Revoked ? 'expired' : 'error', (error as Error).message, null);
      throw new CredentialUnavailable((error as Error).message);
    }
    vault.db.prepare('UPDATE credentials SET secret = ? WHERE id = ?').run(seal(vault.stateDir, next), id);
    return next.access;
  })().finally(() => RENEWING.delete(id));
  RENEWING.set(id, renewal);
  return renewal;
}

// ── The access token, and the read that tests it ───────────────────────────

async function accessOf(vault: Vault, found: Credential, env: NodeJS.ProcessEnv): Promise<string> {
  return found.type === 'google' ? googleAccess(vault, found.id, env) : secretOf<TokenSecret>(vault, found.id).token;
}

type Probe = { status: CredentialStatus; error: string; account?: string };

async function readJson(response: Response): Promise<Record<string, any>> {
  return (await response.json().catch(() => ({}))) as Record<string, any>;
}

const SLACK_EXPIRED = new Set(['invalid_auth', 'not_authed', 'token_revoked', 'token_expired', 'account_inactive']);

async function probe(type: CredentialType, token: string, fetcher: typeof fetch, appToken = ''): Promise<Probe> {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const signal = AbortSignal.timeout(20_000);
  if (type === 'slack-bot') {
    const bot = await probe('slack', token, fetcher);
    if (bot.status !== 'ok') return bot;
    const opened = await readJson(await fetcher('https://slack.com/api/apps.connections.open', { method: 'POST', headers: { ...headers, Authorization: `Bearer ${appToken}` }, signal }));
    if (opened.ok !== true) {
      const error = String(opened.error ?? 'no answer');
      return { status: SLACK_EXPIRED.has(error) ? 'expired' : 'error', error: `Slack (Socket Mode): ${error}` };
    }
    return bot;
  }
  if (type === 'telegram-bot') {
    const response = await fetcher(`https://api.telegram.org/bot${token}/getMe`, { signal });
    const body = await readJson(response);
    if (body.ok === true) return { status: 'ok', error: '', account: body.result?.username ? `@${body.result.username}` : '' };
    return { status: response.status === 401 ? 'expired' : 'error', error: `Telegram: ${body.description ?? `HTTP ${response.status}`}` };
  }
  if (type === 'slack') {
    const body = await readJson(await fetcher('https://slack.com/api/auth.test', { method: 'POST', headers, signal }));
    if (body.ok === true) return { status: 'ok', error: '', account: [body.team, body.user].filter(Boolean).join(' · ') };
    const error = String(body.error ?? 'no answer');
    return { status: SLACK_EXPIRED.has(error) ? 'expired' : 'error', error: `Slack: ${error}` };
  }
  if (type === 'asana') {
    const response = await fetcher('https://app.asana.com/api/1.0/users/me', { headers, signal });
    const body = await readJson(response);
    if (response.ok && body.data) return { status: 'ok', error: '', account: [body.data.name, body.data.email].filter(Boolean).join(' · ') };
    const message = body.errors?.[0]?.message ?? `HTTP ${response.status}`;
    return { status: response.status === 401 ? 'expired' : 'error', error: `Asana: ${message}` };
  }
  const reads: [string, string][] = [
    ['Gmail', 'https://gmail.googleapis.com/gmail/v1/users/me/profile'],
    ['Google Calendar', 'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1'],
  ];
  let account = '';
  for (const [service, url] of reads) {
    const response = await fetcher(url, { headers, signal });
    const body = await readJson(response);
    if (!response.ok) return { status: response.status === 401 ? 'expired' : 'error', error: `${service}: ${body.error?.message ?? `HTTP ${response.status}`}` };
    if (typeof body.emailAddress === 'string') account = body.emailAddress;
  }
  return { status: 'ok', error: '', account };
}

export async function testCredential(vault: Vault, id: number, env: NodeJS.ProcessEnv = process.env): Promise<Credential> {
  const found = mustGet(vault.db, id);
  if (found.type === 'secret') throw new Refused('a secret is not tested: only the script it is given to reads it');
  const at = nowOf(vault);
  let outcome: Probe;
  try {
    const appToken = found.type === 'slack-bot' ? slackBotSecret(vault, id).app : '';
    outcome = await probe(found.type, await accessOf(vault, found, env), fetcherOf(vault), appToken);
  } catch (error) {
    const current = mustGet(vault.db, id);
    outcome = { status: error instanceof CredentialUnavailable && current.status === 'expired' ? 'expired' : 'error', error: (error as Error).message };
  }
  setOutcome(vault.db, id, outcome.status, outcome.error, at, outcome.account || undefined);
  return mustGet(vault.db, id);
}

export type CredentialOptions = Vault & { by?: number; env?: NodeJS.ProcessEnv };

const credentialRow = (db: DatabaseSync, root: string, type: CredentialType) =>
  db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM credentials WHERE type = ? AND root IN (?, '') ORDER BY root = '', status = 'expired', id LIMIT 1`).get(type, root) as Row | undefined;

// The credential credential() would take for TYPE in ROOT, as the cockpit sees it; null when there is none.
export function credentialFor(db: DatabaseSync, root: string, type: CredentialType): Credential | null {
  const row = credentialRow(db, root, type);
  return row ? toCredential(db, row) : null;
}

// A valid access token of TYPE for the project ROOT: the project's own credential first, else a common one; Google's
// renewed when it is about to expire. BY, a routine's id, is kept so that deleting the credential names it.
export async function credential(root: string, type: CredentialType, options: CredentialOptions): Promise<string> {
  const row = credentialRow(options.db, root, type);
  if (!row) throw new CredentialUnavailable(`no ${type} credential for ${root || 'all projects'}: add one in Settings › Credentials`);
  const found = toCredential(options.db, row);
  const token = await accessOf(options, found, options.env ?? process.env);
  const users = new Set<number>(JSON.parse(row.used_by) as number[]);
  if (options.by !== undefined) users.add(options.by);
  options.db.prepare('UPDATE credentials SET last_used_at = ?, used_by = ? WHERE id = ?').run(nowOf(options), JSON.stringify([...users]), row.id);
  return token;
}
