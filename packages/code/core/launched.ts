// omac — the companion's chat in threads (#1745, #1767): each message of yours opens its thread, and what its turns
// launched goes in it: the things started (a task, a card of To do, a watch, a hotfix committed on main), each
// with its state now; the agents among them (a sub-agent, a task, the companion of another project) with their
// return once back, the return itself pulled into the thread when it comes later as a message of its own (a sub-agent's
// hand-back, the other companion's answer); a request another project's companion handed opens its thread too (#1877);
// omac's notices on the things a thread launched (#1799: a task named by its
// number, its PR or its path), with the companion's turn on them; and the thread's state. A notice on nothing
// a thread launched, and the companion's turn on it, stays out of every thread. Read from the transcript's tool calls (start, propose,
// cockpit_action, watch, companion_tell, Agent, a Bash `git commit` on main) and from omac's state, handed
// in as LOOKUP: pure, so the cockpit never matches a message with a task itself. Served by GET /api/launched
// (packages/code/core/routes.ts), drawn by packages/code/web/src/Launched.tsx.

import type { Row } from '@omac/base/state.ts';
import type { Proposal } from '@omac/conversation/agentProposals.ts';
import type { Summary } from '@omac/conversation/proposalSummary.ts';
import { taskKey } from './pilotRule.ts';
import { firstLine, replyTo, unquoted } from './threadReplies.ts';
import { taskHolds, type Watch } from './watches.ts';

export type LaunchedKind = 'task' | 'card' | 'watch' | 'commit';
export type Tone = 'accent' | 'warn' | 'good' | 'bad' | 'dim';
// RECAP: a task gone, whose recap is kept: it opens there.
export type Open = { path?: string; root?: string; issue?: number; recap?: true; proposal?: number; watch?: number; sha?: string };
export type Launched = {
  kind: LaunchedKind;
  key: string;
  label: string;
  // The card's sentence (packages/conversation/core/proposalSummary.ts), translated by the cockpit; else LABEL.
  say?: Summary | null;
  // The logo: a service (gmail, calendar, github…), or `project` (its planet, PROJECT naming it).
  service: string;
  project?: string;
  // A watch's event awaited (watch.event.* of i18n).
  event?: string;
  state: string;
  tone: Tone;
  waits: boolean;
  at: number | null;
  // When its PR was merged, for a task gone since (its recap).
  ended?: number;
  open: Open;
  // The tool call that launched it, where its thread shows it.
  from?: string;
  // A task's key (taskKey, pilotRule.ts): which thread drives it is read by it.
  task?: string;
};
export type AgentKind = 'subagent' | 'task' | 'companion';
export type AgentState = 'working' | 'waiting' | 'done' | 'failed';
export type Back = { at: number | null; text: string };
// An agent the thread launched: NAME and METIER for its card, PATH its session (a task, the other companion: its steps,
// its chat), CALL a sub-agent's (its live state), BACK what it handed back.
export type Agent = {
  kind: AgentKind; key: string; name: string; metier: string; project?: string; path?: string; call?: string;
  at: number | null; state: AgentState; ended: number | null; back: Back | null; open: Open; from?: string;
};
// live: an agent at work; waits: something waits on you; failed: an agent failed; back: every agent came back;
// answered: the companion answered, nothing launched; empty: nothing yet.
export type ThreadState = 'live' | 'waits' | 'failed' | 'back' | 'answered' | 'empty';
// SPANS: the runs of messages in the thread, first and last id in the transcript's order; a return that came later opens
// a span of its own.
// ASKED: the thread opened by a request another project's companion handed (#1877): that PROJECT, the request's first
// useful LINE (what a reply in it quotes) and its TEXT, without omac's mark.
export type Asked = { project: string; line: string; text: string };
export type Exchange = {
  items: Launched[]; replies: number; waits: boolean; last: number | null;
  agents: Agent[]; spans: [string, string][]; state: ThreadState; back: number | null; line: string; asked?: Asked;
};
export type Kept = { root: string; outcome: string; title: string; summary: string; pr: string; at: number };
export type Lookup = {
  // The companion's project root: where its hotfixes are committed.
  root: string;
  task: (root: string, issue: number, repo?: string) => Row | null;
  // Whether its worker has still to start it, or could not (#2119): it has no row.
  start?: (root: string, issue: number, repo?: string) => 'starting' | 'failed' | null;
  // The task at a path (a free session has no issue), and the checkout of a project's repo.
  at?: (path: string) => Row | null;
  checkout?: (root: string, repo: string) => string;
  proposal: (id: number) => Proposal | null;
  watch: (id: number) => Watch | null;
  // What is kept of a task gone since (its recap): how it ended (merged, closed, cleaned), when, and what it reported.
  recap: (root: string, issue: number, repo?: string) => Kept | null;
  // Another project's companion, by its name or its root, as companion_tell finds it.
  companion: (project: string) => Row | null;
  // What a task reported it did (its report's summary), '' when nothing.
  summary: (path: string) => string;
};
type Message = Record<string, any>;

const present = (value: string | undefined) => !!value && value !== '-';
const SERVICES: Record<string, string> = { mail: 'gmail', event: 'calendar', merge: 'github', slack: 'slack', asana: 'asana', task: 'project', cockpit: 'omac', routine: 'omac' };
const CARD_TONES: Record<string, Tone> = { pending: 'warn', accepted: 'accent', modified: 'accent', refused: 'dim', done: 'good', failed: 'bad', replaced: 'dim' };
const WATCH_TONES: Record<string, Tone> = { active: 'accent', fired: 'good', removed: 'dim' };
const COMMIT = /^\[(?:main|master)(?: \(root-commit\))? ([0-9a-f]{7,40})\] (.+)$/m;

const argsOf = (tool: Message): Record<string, any> => {
  try {
    const value = JSON.parse(String(tool.args ?? ''));
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
};
const idIn = (text: unknown, pattern: RegExp): number | null => {
  const found = pattern.exec(String(text ?? ''));
  return found ? Number(found[1]) : null;
};

// A task's state, from its row with its look (packages/code/core/taskLook.ts) and the watches' reading of it: merged,
// waiting on you, its PR ready, failed, else at work. A row gone: merged when its recap says so, else ended.
export function taskState(row: Row | null, outcome: string): { state: string; tone: Tone; waits: boolean } {
  if (!row) return outcome === 'merged' ? { state: 'merged', tone: 'good', waits: false } : { state: 'ended', tone: 'dim', waits: false };
  if (present(row.merged_at) || row.stage === 'cleanup') return { state: 'merged', tone: 'good', waits: false };
  if (row.waits_on_you === '1') return { state: 'waiting', tone: 'warn', waits: true };
  if (taskHolds('ready', row)) return { state: 'ready', tone: 'good', waits: false };
  if (taskHolds('failed', row)) return { state: 'failed', tone: 'bad', waits: false };
  return { state: 'working', tone: 'accent', waits: false };
}

function taskChip(lookup: Lookup, root: string, issue: number, at: number | null, repo?: string, title = ''): Launched {
  const row = lookup.task(root, issue, repo);
  const kept = row ? null : lookup.recap(root, issue, repo);
  const start = row ? null : lookup.start?.(root, issue, repo) ?? null;
  const said = start ? { state: start, tone: start === 'failed' ? 'bad' as const : 'accent' as const, waits: false } : taskState(row, kept?.outcome ?? '');
  const label = (row && present(row.title) ? row.title : title || kept?.title) || `#${issue}`;
  const task = row ? taskKey({ root: row.root, path: row.path, issue: String(issue) }) : `${kept?.root ?? ((repo && lookup.checkout?.(root, repo)) || root)}#${issue}`;
  return { kind: 'task', key: `task:${root}#${issue}`, task, label, service: 'project', project: row?.project || undefined, ...said, at, ...(kept ? { ended: kept.at } : {}), open: row ? { path: row.path } : kept ? { root: kept.root, issue, recap: true } : { root, issue } };
}

// The chip of a task no call of the thread launched: given to it by hand (#2040), by its KEY (taskKey).
export function givenChip(lookup: Lookup, key: string, title: string, at: number): Launched {
  const [, root, issue] = /^(.*)#([1-9][0-9]*)$/.exec(key) ?? [];
  if (issue) return taskChip(lookup, root, Number(issue), at, undefined, title);
  const row = lookup.at?.(key) ?? null;
  return { kind: 'task', key: `task:${key}`, task: key, label: row && present(row.title) ? row.title : title, service: 'project', project: row?.project || undefined, ...taskState(row, ''), at, open: { path: key } };
}

// A watch opens on what it watches: its task, its issue or its PR.
const watchOpen = (watch: Watch): Open => {
  if (watch.targetKind === 'task') return { path: watch.target };
  return Number(watch.target) > 0 ? { root: watch.root, issue: Number(watch.target) } : { watch: watch.id };
};

const cardLabel = (proposal: Proposal) => proposal.fields.title || proposal.fields.subject || proposal.fields.summary || proposal.why;

// What one tool call of the turn launched, if anything.
function launchedBy(tool: Message, lookup: Lookup): Launched | null {
  if (tool.status === 'failed' || tool.failed) return null;
  const name = String(tool.text ?? '');
  const at = typeof tool.time === 'number' ? tool.time : null;
  if (name === 'mcp__omac__start') {
    const { root, number } = argsOf(tool);
    return typeof root === 'string' && Number(number) > 0 ? taskChip(lookup, root, Number(number), at) : null;
  }
  if (name === 'mcp__omac__propose' || name === 'mcp__omac__cockpit_action') {
    const id = idIn(tool.result, /^(?:proposal|cockpit action) ([0-9]+):/);
    const proposal = id === null ? null : lookup.proposal(id);
    if (!proposal) return null;
    const started = proposal.kind === 'task' && ['accepted', 'modified', 'done'].includes(proposal.state) ? idIn(proposal.result, /^#([0-9]+) (?:started|waits)/) : null;
    if (started !== null) return taskChip(lookup, proposal.fields.project ?? proposal.root, started, at, proposal.fields.repo, proposal.fields.title);
    const state = proposal.state;
    return { kind: 'card', key: `card:${proposal.id}`, label: cardLabel(proposal), say: proposal.say, service: SERVICES[proposal.kind] ?? proposal.kind, project: proposal.kind === 'task' ? proposal.fields.label : undefined, state, tone: CARD_TONES[state] ?? 'dim', waits: state === 'pending', at, open: { proposal: proposal.id } };
  }
  if (name === 'mcp__omac__watch') {
    const id = idIn(tool.result, /^watching: ([0-9]+)\./);
    const watch = id === null ? null : lookup.watch(id);
    if (!watch) return null;
    const label = watch.label || `#${watch.target}`;
    return { kind: 'watch', key: `watch:${watch.id}`, label, service: 'watch', event: watch.event, state: watch.state, tone: WATCH_TONES[watch.state] ?? 'dim', waits: false, at, open: watchOpen(watch) };
  }
  if (name === 'Bash') {
    const commit = COMMIT.exec(String(tool.result ?? ''));
    if (!commit) return null;
    return { kind: 'commit', key: `commit:${commit[1]}`, label: commit[2].trim(), service: 'github', state: 'done', tone: 'good', waits: false, at, open: { root: lookup.root, sha: commit[1] } };
  }
  return null;
}

const AGENT_STATES: Record<string, AgentState> = {
  starting: 'working', working: 'working', waiting: 'waiting', ready: 'done', merged: 'done', ended: 'done', failed: 'failed',
};
// The sub-agent's id its hand-back comes under, when the Agent call did not return its words itself (a background one, or
// a report delivered as a message). A foreground one that returned its report ends with its agentId too: that one is done.
const HANDED = /delivered to you as a message from "([A-Za-z0-9_-]+)|Async agent launched[\s\S]*?agentId: ([A-Za-z0-9_-]+)/;
export const RETURN_FROM = /^From the companion of (.+?):\n/;
// The marks omac writes at the head of what another project's companion hands: a card « work for a project's companion »
// accepted (runHandoff of companionProposal.ts), always a request; companion_tell (mcpTools.ts), a request unless it
// answers one this chat told. LEGACY: a card's request before its mark, by the default prompt of the time.
export const REQUEST_FROM = /^Request from the companion of (.+?):\n/;
const LEGACY_HANDOFF = /^Work for .+?, handed to you from the incoming triage of (.+?), accepted by the user:\n/;

// The request a message of omac carries, if any: who sent it, whether it can be an answer to one told, its text.
export function requestIn(text: string): { from: string; told: boolean; text: string } | null {
  const marked = REQUEST_FROM.exec(text) ?? RETURN_FROM.exec(text);
  if (marked) return { from: marked[1].trim(), told: marked[0].startsWith('From'), text: text.slice(marked[0].length).trim() };
  const legacy = LEGACY_HANDOFF.exec(text);
  return legacy ? { from: legacy[1].trim(), told: false, text: text.trim() } : null;
}

// A request's first useful line: past a lead-in that ends with a colon (« Work for Acme Mobile, handed to you by… : »).
export function requestLine(text: string): string {
  const [head, ...rest] = text.split(/\n\s*\n/);
  const lead = head.trim().split('\n').length === 1 && head.trim().endsWith(':') && rest.some((one) => firstLine(one));
  return firstLine(lead ? rest.join('\n\n') : text);
}

// A task launched is an agent of the thread too: its card follows it and says what it handed back.
export function agentOfItem(item: Launched, lookup: Lookup): Agent | null {
  if (item.kind !== 'task') return null;
  const state = AGENT_STATES[item.state] ?? 'working';
  const path = item.open.path;
  const { root = '', issue = 0, recap } = item.open;
  const said = path && state === 'done' ? lookup.summary(path) : recap ? lookup.recap(root, issue)?.summary ?? '' : '';
  return {
    kind: item.kind, key: item.key, name: item.label, metier: /#([0-9]+)$/.exec(item.key)?.[0] ?? '',
    project: item.project, path, at: item.at, state, ended: null, back: said ? { at: null, text: said } : null, open: item.open, from: item.from,
  };
}

// ITEM met again in its thread: its latest state, a task still launched when it first was.
export const sameThing = (had: Launched, item: Launched): Launched => (item.kind === 'task' ? { ...item, at: had.at } : item);

// A sub-agent (Claude Code's Agent tool), or the companion of another project told something (companion_tell).
function agentOfTool(tool: Message, lookup: Lookup): (Agent & { handback?: string }) | null {
  if (tool.status === 'failed' || tool.failed) {
    if (!tool.spawn) return null;
  }
  const at = typeof tool.time === 'number' ? tool.time : null;
  if (tool.spawn) {
    const args = argsOf(tool);
    const result = String(tool.result ?? '');
    const match = HANDED.exec(result);
    const handed = match?.[1] ?? match?.[2];
    const ended = typeof tool.ended === 'number' ? tool.ended : null;
    const failed = tool.status === 'failed' || !!tool.failed;
    const done = !failed && !handed && ended !== null && result.trim() !== '';
    return {
      kind: 'subagent', key: `subagent:${tool.spawn}`, name: String(args.description ?? tool.detail ?? ''), metier: String(tool.spawnType ?? ''),
      call: String(tool.spawn), at, state: failed ? 'failed' : done ? 'done' : 'working', ended: done || failed ? ended : null,
      back: done ? { at: ended, text: result.trim() } : failed && result.trim() ? { at: ended, text: result.trim() } : null,
      open: {}, ...(handed ? { handback: handed } : {}),
    };
  }
  if (String(tool.text ?? '') !== 'mcp__omac__companion_tell') return null;
  const { project } = argsOf(tool);
  if (typeof project !== 'string' || !project.trim()) return null;
  const row = lookup.companion(project);
  const name = row?.project && row.project !== '-' ? row.project : project.trim();
  return {
    kind: 'companion', key: `companion:${name}:${tool.id}`, name, metier: '', project: name, path: row?.path, at,
    state: row ? (row.agent_status === 'working' ? 'working' : 'done') : 'done', ended: null, back: null, open: row ? { path: row.path } : {},
  };
}

// A message relayed by an app (Telegram, Slack: `via`) carries no quote: it goes on the last thread opened from the same
// app, unless that thread has been silent this long (seconds, as the transcript's times).
export const RELAYED_SILENCE = 3 * 3600;

/** Where a thread stands, from what it launched and what it said. */
export function threadState(exchange: Pick<Exchange, 'agents' | 'waits' | 'replies'>): { state: ThreadState; back: number | null } {
  const { agents } = exchange;
  if (agents.some((agent) => agent.state === 'failed')) return { state: 'failed', back: null };
  if (exchange.waits || agents.some((agent) => agent.state === 'waiting')) return { state: 'waits', back: null };
  if (agents.some((agent) => agent.state === 'working')) return { state: 'live', back: null };
  if (agents.length) {
    const times = agents.map((agent) => agent.back?.at ?? agent.ended).filter((at): at is number => typeof at === 'number');
    return { state: 'back', back: times.length ? Math.max(...times) : null };
  }
  return { state: exchange.replies ? 'answered' : 'empty', back: null };
}

// What an omac notice names, in its order: `#12`, `PR #90`, a task's path.
const NAMED = /PR #([0-9]+)|#([0-9]+)/g;
export function namedIn<T>(text: string, owners: Map<string, T>): T | null {
  const found: [number, T][] = [];
  for (const match of text.matchAll(NAMED)) {
    const key = match[1] ? `pr:${match[1]}` : `#${match[2]}`;
    const owner = owners.get(key);
    if (owner) found.push([match.index, owner]);
  }
  for (const [key, owner] of owners) {
    const at = key.startsWith('path:') ? text.indexOf(key.slice(5)) : -1;
    if (at >= 0) found.push([at, owner]);
  }
  return found.sort((a, b) => a[0] - b[0])[0]?.[1] ?? null;
}

// The names an item launched answers to in omac's notices: a task's number, its PR and its path, a watch's
// target.
export function namesOf(item: Launched, lookup: Lookup): string[] {
  if (item.kind === 'task') {
    const [, root, issue] = /^task:(.*)#([0-9]+)$/.exec(item.key) ?? [];
    if (!issue) return item.open.path ? [`path:${item.open.path}`] : [];
    const pr = (lookup.task(root, Number(issue)) ?? lookup.recap(item.open.root ?? root, Number(issue)))?.pr;
    return [`#${issue}`, ...(present(pr) ? [`pr:${pr}`] : []), ...(item.open.path ? [`path:${item.open.path}`] : [])];
  }
  if (item.kind === 'watch') {
    const { open } = item;
    return open.path ? [`path:${open.path}`] : open.issue ? [`#${open.issue}`] : [];
  }
  return [];
}

// Each message of yours, by its id, with its thread: what the companion launched and said until your next message or an
// omac notice on nothing it launched; the same thing launched twice (a card proposed again) is one chip, its latest state.
// A return that comes later (a sub-agent's hand-back, the answer of the companion told) goes back to the thread that
// launched it, with the companion's turn on it, as the CLI's notice that a sub-agent with no hand-back is over; so does an omac notice naming what a thread launched, the thread of the
// first thing it names, which is the first that launched it (#2073).
export function launchedOf(messages: Message[], lookup: Lookup): Record<string, Exchange> {
  const exchanges: Record<string, Exchange> = {};
  const handbacks = new Map<string, { exchange: Exchange; agent: Agent }>();
  const heads = new Map<string, string>();
  const owners = new Map<string, Exchange>();
  const relayed = new Map<string, string>();
  let current: Exchange | null = null;
  // The message of yours last read, or the request that opened a thread: what omac joined to it (`<id>.omacN`) is no notice.
  let sentId = '';
  let span: [string, string] | null = null;
  // The message omac's last block came in (`<id>.omacN`, omacBlocks): its other notices stay where that block went.
  let omacOf = '';
  const enter = (exchange: Exchange | null, id: string) => {
    if (exchange && exchange === current && span) {
      span[1] = id;
      return;
    }
    current = exchange;
    span = exchange ? [id, id] : null;
    if (exchange && span) exchange.spans.push(span);
  };
  for (const message of messages) {
    const id = String(message.id);
    const text = String(message.text ?? '');
    if (message.role === 'user' && !text.startsWith('! ')) {
      const via = typeof message.via === 'string' && message.via ? message.via : '';
      const time = typeof message.time === 'number' ? message.time : null;
      const before = via ? relayed.get(via) : undefined;
      const last = before ? exchanges[before].last : null;
      const quoted = replyTo(text, heads) ?? (before && time !== null && last !== null && time - last < RELAYED_SILENCE ? before : null);
      if (quoted) {
        if (time !== null) exchanges[quoted].last = Math.max(exchanges[quoted].last ?? 0, time);
        sentId = id;
        current = null;
        enter(exchanges[quoted], id);
        exchanges[quoted].replies += 1;
        exchanges[quoted].line = firstLine(unquoted(text));
        continue;
      }
      heads.set(id, firstLine(text));
      if (via) relayed.set(via, id);
      const opened: Exchange = { items: [], replies: 0, waits: false, last: typeof message.time === 'number' ? message.time : null, agents: [], spans: [], state: 'empty', back: null, line: '' };
      exchanges[id] = opened;
      sentId = id;
      current = null;
      enter(opened, id);
      continue;
    }
    if (message.role === 'omac' && !(current && id.startsWith(`${sentId}.omac`))) {
      const sent = /^(.+)\.omac[0-9]+$/.exec(id)?.[1] ?? '';
      const together = !!sent && sent === omacOf;
      omacOf = sent;
      const request = requestIn(text);
      const from = request?.told ? request.from : undefined;
      const told = from ? Object.values(exchanges).reverse().flatMap((exchange) => exchange.agents.filter((agent) => agent.kind === 'companion' && agent.name === from && !agent.back).map((agent) => ({ exchange, agent })))[0] : undefined;
      if (told) {
        told.agent.back = { at: typeof message.time === 'number' ? message.time : null, text: request!.text };
        told.agent.state = 'done';
        enter(told.exchange, id);
      } else if (request) {
        const row = lookup.companion(request.from);
        const asked: Asked = { project: row?.project && row.project !== '-' ? row.project : request.from, line: requestLine(request.text), text: request.text };
        heads.set(id, asked.line);
        exchanges[id] = { items: [], replies: 0, waits: false, last: typeof message.time === 'number' ? message.time : null, agents: [], spans: [], state: 'empty', back: null, line: '', asked };
        sentId = id;
        current = null;
        enter(exchanges[id], id);
      } else enter(namedIn(text, owners) ?? (together ? current : null), id);
      continue;
    }
    if (message.role === 'handback') {
      const known = handbacks.get(String(message.detail ?? ''));
      if (known) {
        known.agent.back = { at: typeof message.time === 'number' ? message.time : null, text: text.trim() };
        known.agent.state = 'done';
        known.agent.ended = known.agent.back.at;
        enter(known.exchange, id);
        continue;
      }
    }
    const over = message.role === 'note' ? handbacks.get(String(message.over?.task ?? '')) : undefined;
    if (over?.agent.state === 'working') {
      const at = typeof message.time === 'number' ? message.time : null;
      const said = String(message.over.result ?? '').trim();
      over.agent.state = message.over.status === 'failed' ? 'failed' : 'done';
      over.agent.ended = at;
      over.agent.back = said ? { at, text: said } : null;
      enter(over.exchange, id);
      continue;
    }
    const exchange = current as Exchange | null;
    if (!exchange) continue;
    enter(exchange, id);
    if (typeof message.time === 'number') exchange.last = Math.max(exchange.last ?? 0, message.time);
    if (message.role === 'agent' && text.trim()) {
      exchange.replies += 1;
      exchange.line = firstLine(text);
    }
    if (message.role !== 'tool') continue;
    const launched = agentOfTool(message, lookup);
    if (launched) {
      const { handback, ...rest } = launched;
      const agent = { ...rest, from: id };
      exchange.agents.push(agent);
      if (handback) handbacks.set(handback, { exchange, agent });
    }
    const found = launchedBy(message, lookup);
    if (!found) continue;
    const item = { ...found, from: id };
    const known = exchange.items.findIndex((one) => one.key === item.key);
    if (known >= 0) exchange.items[known] = sameThing(exchange.items[known], item);
    else exchange.items.push(item);
    exchange.waits ||= item.waits;
    for (const name of namesOf(item, lookup)) if (!owners.has(name)) owners.set(name, exchange);
    const agent = agentOfItem(item, lookup);
    if (!agent) continue;
    const had = exchange.agents.findIndex((one) => one.key === agent.key);
    if (had >= 0) exchange.agents[had] = { ...agent, at: exchange.agents[had].at };
    else exchange.agents.push(agent);
  }
  for (const exchange of Object.values(exchanges)) {
    Object.assign(exchange, threadState(exchange));
    if (!exchange.line) exchange.line = firstLine([...exchange.agents].reverse().find((agent) => agent.back)?.back?.text ?? '');
  }
  return exchanges;
}
