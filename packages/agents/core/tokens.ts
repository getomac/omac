// omac — the Claude accounts' setup-tokens (#1188, docs/WORKERS.md § 5): the VPS keeps one `claude setup-token` per account of
// its pool (packages/agents/lib/pool.sh pool_token_*, by secret_set, never in omac.db) and the day it was typed. A task on a worker runs on the
// account the VPS picks here, by the pool's own pick (packages/agents/core/pool.ts), among the accounts whose token is there and not past its
// year; the worker asks for that token for its lease only (POST /api/worker/token). A month before a token's year is out,
// the user is told so, once per token, by the notify the assembly gives (core/inbox.ts: the inbox).
//
//   node tokens.ts pick < JSON              {entries, records, tokens, stop, now}: {state: ok, id} or {state: none, reason}

import fs from 'node:fs';
import { runAsCommand } from '@omac/base/main.ts';
import { pick, type Entry } from './pool.ts';

export type Token = { id: string; created: string };
type Limit = { label: string; percent: number; resetsAt?: string };
type Input = { entries: Entry[]; records: { id: string; limits?: Limit[] }[]; tokens: Token[]; stop: number; now: number };

const DAY = 86_400;
export const TOKEN_DAYS = 365;
export const WARN_DAYS = 30;

const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

// When a token typed on CREATED (YYYY-MM-DD) is out: a year later. Null for a date omac cannot read.
export function tokenExpires(created: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(created)) return null;
  const at = Date.parse(`${created}T00:00:00Z`);
  return Number.isFinite(at) ? at / 1000 + TOKEN_DAYS * DAY : null;
}

export function tokenState(created: string, now: number): 'ok' | 'expiring' | 'expired' {
  const expires = tokenExpires(created);
  if (expires === null) return 'ok';
  return expires <= now ? 'expired' : expires - now <= WARN_DAYS * DAY ? 'expiring' : 'ok';
}

// Why the account ID cannot take a task on a worker: no token, or one past its year; empty when it can.
function tokenRefusal(id: string, tokens: Token[], now: number): string {
  const token = tokens.find((one) => one.id === id);
  if (!token) return `${id}: no setup-token (Settings › Accounts)`;
  if (tokenState(token.created, now) === 'expired') return `${id}: its setup-token expired on ${day(tokenExpires(token.created)!)}`;
  return '';
}

// The Claude account of the pool a task on a worker starts on: the pool's pick (its order, OMAC_USAGE_STOP) among the accounts
// with a token still valid. None, with every account's reason, when no account can.
export function workerPick(input: Input): { state: 'ok'; id: string } | { state: 'none'; reason: string } {
  const claude = input.entries.filter((entry) => entry.agent === 'claude' && entry.active);
  const ready = claude.filter((entry) => !tokenRefusal(entry.id, input.tokens, input.now)).map((entry) => entry.id);
  const picked = pick({ entries: claude, records: input.records, ready, stop: input.stop, now: input.now, agent: 'claude' });
  if (picked.state === 'ok' && picked.entry) return { state: 'ok', id: picked.entry.id };
  if (!claude.length) return { state: 'none', reason: 'no Claude account in the pool of this project' };
  const reasons = claude.map((entry) => tokenRefusal(entry.id, input.tokens, input.now) || `${entry.id}: past OMAC_USAGE_STOP`);
  const resets = 'resetAt' in picked && picked.resetAt ? ` (free again on ${new Date(picked.resetAt * 1000).toISOString()})` : '';
  return { state: 'none', reason: `no Claude account can take a task on a worker: ${reasons.join('; ')}${resets}` };
}

const warnTitle = (token: Token) => `The setup-token of ${token.id} expires on ${day(tokenExpires(token.created)!)}`;

// Tells the user TITLE and BODY once: false when that title was already said (read, archived or not).
export type Notify = (title: string, body: string) => boolean;

// A notice for each token whose year ends within WARN_DAYS, by NOTIFY, once per title; a new token has another date, so
// another title. How many were said.
export function warnExpiring(tokens: Token[], now: number, notify: Notify): number {
  let said = 0;
  for (const token of tokens) {
    if (tokenState(token.created, now) !== 'expiring') continue;
    const body = `Tasks on a worker stop taking this account once it expires. Run \`claude setup-token\` with this account, then replace its token in Settings › Accounts.`;
    if (notify(warnTitle(token), body)) said++;
  }
  return said;
}

if (runAsCommand(import.meta)) {
  const args = process.argv.slice(2);
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (args[0] === 'pick') {
    process.stdout.write(JSON.stringify(workerPick(input)) + '\n');
  } else {
    process.stderr.write('usage: node tokens.ts pick  (JSON on stdin)\n');
    process.exit(2);
  }
}
