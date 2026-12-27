// omac — the subscription pool (#974): an ordered list of `agent:folder` entries, one per account.
// Pure decisions, the bash (packages/agents/lib/pool.sh) prepares the inputs and runs the answer:
//   resolve  which entries a project uses (its own pool, or its Claude account first, then the global pool)
//   pick     the first entry whose windows are all under the stop level, for a task that starts
//   next     the entry a running task moves to when its own account is out, with the reason
//   resolveAll, pickAll  resolve and pick for every project in one call (the queue's pass, #1655)

import fs from 'node:fs';
import { runAsCommand } from '@omac/base/main.ts';

export type Entry = { agent: string; dir: string; id: string; active: boolean };
type Limit = { label: string; percent: number; resetsAt?: string };
type Record = { id: string; limits?: Limit[]; signinRefused?: boolean };
type Env = { home: string; defaults: { [agent: string]: string } };

const cleanDir = (raw: string, env: Env, agent: string): string => {
  let dir = raw.trim();
  if (dir === '~') dir = env.home;
  else if (dir.startsWith('~/')) dir = `${env.home}/${dir.slice(2)}`;
  while (dir.length > 1 && dir.endsWith('/')) dir = dir.slice(0, -1);
  return dir === (env.defaults[agent] ?? '') ? '' : dir;
};

// The id omac keeps the account's usage record under: `claude`, `claude-perso`, `claude-pro`.
export function accountId(agent: string, dir: string): string {
  if (!dir) return agent;
  const name = (dir.split('/').pop() ?? '').replace(/^\./, '');
  const base = name.startsWith(`${agent}-`) ? name : `${agent}-${name}`;
  return base.replace(/[^A-Za-z0-9_-]/g, '-');
}

// One entry per line, `agent:folder`; a `!` in front switches it off; blank lines and `#` are skipped.
export function parsePool(text: string, env: Env): Entry[] {
  const entries: Entry[] = [];
  for (const raw of text.split('\n')) {
    let line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const active = !line.startsWith('!');
    if (!active) line = line.slice(1).trim();
    const colon = line.indexOf(':');
    const agent = (colon < 0 ? line : line.slice(0, colon)).trim();
    if (!/^[a-z][a-z0-9-]*$/.test(agent)) continue;
    const dir = colon < 0 ? '' : cleanDir(line.slice(colon + 1), env, agent);
    entries.push({ agent, dir, id: accountId(agent, dir), active });
  }
  return entries;
}

// The project's pool: its own (PROJECT_AGENT_POOL); else its Claude account alone, never moved to another
// one (its claude.ai connectors are that account's: the agency's triage read a personal Gmail once the global
// pool moved it, 2/12); else the global pool; empty when there is none (the project's agent, as before).
export function resolvePool(input: { project: string; global: string; claudeDir: string }, env: Env): Entry[] {
  const own = parsePool(input.project, env);
  if (own.length) return own;
  const global = parsePool(input.global, env);
  const claudeDir = cleanDir(input.claudeDir, env, 'claude');
  if (!claudeDir) return global;
  const head: Entry = { agent: 'claude', dir: claudeDir, id: accountId('claude', claudeDir), active: true };
  const sameHead = global.find((entry) => entry.id === head.id);
  return [sameHead && !sameHead.active ? sameHead : head];
}

type Hot = { label: string; percent: number; resets: number | null };
const hotWindows = (limits: Limit[] | undefined, stop: number, now: number): Hot[] => (limits ?? [])
  .map((limit) => ({ label: limit.label, percent: Math.round(limit.percent * 100), resets: limit.resetsAt ? Date.parse(limit.resetsAt) / 1000 : null }))
  .filter((window) => window.percent >= stop && !(window.resets !== null && Number.isFinite(window.resets) && window.resets <= now));

type PickInput = { entries: Entry[]; records: Record[]; ready: string[]; stop: number; now: number; agent?: string };
// `agent`: only the entries of that agent count (an orchestrator runs on Claude's accounts).
const only = (input: PickInput): PickInput => (input.agent ? { ...input, entries: input.entries.filter((entry) => entry.agent === input.agent) } : input);
// Why an entry cannot start a session (#1605): `signed-out`, no sign-in in its folder or one expired with nothing to renew it
// (the bash's `ready`); `refused`, Anthropic refused its token at the last read of the limits. The default account (no folder)
// may run on CLAUDE_CODE_OAUTH_TOKEN rather than its folder's sign-in: only its `ready` counts.
const signinProblem = (entry: Entry, input: PickInput): 'signed-out' | 'refused' | null => {
  if (!input.ready.includes(entry.id)) return 'signed-out';
  if (entry.dir && input.records.find((record) => record.id === entry.id)?.signinRefused) return 'refused';
  return null;
};
const available = (entry: Entry, input: PickInput) => entry.active && !signinProblem(entry, input)
  && !hotWindows(input.records.find((record) => record.id === entry.id)?.limits, input.stop, input.now).length;

const freesAt = (entry: Entry, input: PickInput): number | null => {
  const hot = hotWindows(input.records.find((record) => record.id === entry.id)?.limits, input.stop, input.now);
  const resets = hot.map((window) => window.resets).filter((value): value is number => value !== null && Number.isFinite(value));
  return resets.length ? Math.max(...resets) : null;
};

export function pick(raw: PickInput) {
  const input = only(raw);
  const entry = input.entries.find((candidate) => available(candidate, input));
  if (entry) return { state: 'ok', entry };
  const dates = input.entries.filter((candidate) => candidate.active && !signinProblem(candidate, input))
    .map((candidate) => freesAt(candidate, input)).filter((value): value is number => value !== null);
  return { state: 'exhausted', entry: null, resetAt: dates.length ? Math.min(...dates) : null, excluded: excluded(input) };
}

// The active entries set aside for their sign-in, with why: told in pool.tsv when an agent stays for want of another.
export type Excluded = { id: string; reason: 'signed-out' | 'refused' };
const excluded = (input: PickInput, current = ''): Excluded[] => input.entries
  .filter((entry) => entry.active && entry.id !== current)
  .flatMap((entry) => { const reason = signinProblem(entry, input); return reason ? [{ id: entry.id, reason }] : []; });

// `limited`: the account's own agent said it hit its limit (screen or stream), whatever the usage reads.
export function next(raw: PickInput & { current: string; limited: boolean }) {
  const input = { ...only(raw), current: raw.current, limited: raw.limited };
  const at = input.entries.findIndex((entry) => entry.id === input.current);
  const hot = hotWindows(input.records.find((record) => record.id === input.current)?.limits, input.stop, input.now)[0];
  if (!input.limited && !hot) return { state: 'stay', entry: null, reason: null };
  const reason = hot ? { kind: 'window', label: hot.label, percent: hot.percent } : { kind: 'limit', label: '', percent: 0 };
  const order = at < 0 ? input.entries : [...input.entries.slice(at + 1), ...input.entries.slice(0, at)];
  const entry = order.find((candidate) => candidate.id !== input.current && available(candidate, input));
  if (entry) return { state: 'switch', entry, reason };
  return { state: 'none', entry: null, reason, resetAt: pick(input).resetAt, excluded: excluded(input, input.current) };
}

// Every project's pool at once, by root: the queue asks for all of them on each pass (#1655).
type ProjectPool = { root: string; project: string; claudeDir: string };
export function resolveAll(input: { projects: ProjectPool[]; global: string }, env: Env): { [root: string]: Entry[] } {
  return Object.fromEntries(input.projects.map((project) => [project.root, resolvePool({ ...project, global: input.global }, env)]));
}

// What a new task of each project would start on, by root; a project without a pool gets no answer (its own agent counts).
export function pickAll(input: Omit<PickInput, 'entries' | 'agent'> & { pools: { [root: string]: Entry[] } }) {
  const answers: { [root: string]: { state: string; resetAt: number | null } } = {};
  for (const [root, entries] of Object.entries(input.pools)) {
    if (!entries.length) continue;
    const answer = pick({ ...input, entries });
    answers[root] = { state: answer.state, resetAt: answer.resetAt ?? null };
  }
  return answers;
}

export type Option = { id: string; agent: string; current: boolean; state: 'ok' | 'off' | 'signed-out' | 'window'; label: string; percent: number };

// What the cockpit's account menu shows: each entry (those of `agent` only for an orchestrator) with why it cannot be chosen, if it cannot.
export function options(raw: PickInput & { current: string }): Option[] {
  const input = only(raw);
  return input.entries.map((entry) => {
    const hot = hotWindows(input.records.find((record) => record.id === entry.id)?.limits, input.stop, input.now)[0];
    const state = !entry.active ? 'off' : signinProblem(entry, input) ? 'signed-out' : hot ? 'window' : 'ok';
    return { id: entry.id, agent: entry.agent, current: entry.id === raw.current, state, label: hot?.label ?? '', percent: hot?.percent ?? 0 };
  });
}

if (runAsCommand(import.meta)) {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const env: Env = { home: input.home ?? '', defaults: input.defaults ?? {} };
  const out = input.op === 'resolve' ? resolvePool(input, env) : input.op === 'resolveAll' ? resolveAll(input, env) : input.op === 'pickAll' ? pickAll(input) : input.op === 'next' ? next(input) : input.op === 'pick' ? pick(input) : input.op === 'options' ? options(input) : parsePool(input.text ?? '', env);
  process.stdout.write(JSON.stringify(out) + '\n');
}
