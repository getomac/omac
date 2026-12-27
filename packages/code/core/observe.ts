// omac — the state observed (#1378): the Core computes the rows of tasks, task-facts, queue and checkouts from what
// the bash read of tmux, git and the GitHub caches (state_observe_facts, packages/code/lib/state.sh), and writes them into omac.db in
// one go, then their projections. The bash only reads; the rules that make a task's stage and who it waits on (turn_read,
// task_stage, task_attention…, docs/COCKPIT.md) are here. The scheduler's observe worker runs it in the server
// (packages/base/core/scheduler.ts); `node packages/code/core/observe.ts STATE_DIR < FACTS` is the same for a bash caller without it (state_tasks,
// state_queue), and `node packages/code/core/observe.ts --turn < LINES` replays one agent's turn (tests/fixtures/turn/).
//
// The facts are one line each, TYPE<TAB>FIELDS: the global ones (agent, since, seen, prompt, hookask, session,
// loophandle, port, dev, fenv, startmode, freetitle, startat, account, admin, held, parked, asleep, batchblocked,
// stream, remote, served, fronthost, seq, incomplete, limit, blocked, blockedroot, only), then each project
// (project) followed by its own (pr, issue, merged, mergedat, wtpath, wt, fact, checkout).

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { applyRows, tableRows, HEADLESS, type Row } from '@omac/base/store.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { frontUrl } from './frontUrl.ts';
import { AGENT_GONE } from '@omac/agents/held.ts';
import { isStarting } from './settled.ts';
import { START_STALL_SECONDS } from '@omac/workers/workers.ts';

export const TASK_COLUMNS = ['stage', 'project', 'root', 'path', 'branch', 'issue', 'title', 'agent', 'agent_status', 'since', 'pane', 'ahead', 'added', 'removed', 'dirty', 'pr', 'pr_url', 'ci', 'review', 'mergeable', 'draft', 'port', 'unpushed', 'upstream', 'main', 'asks', 'orchestrator', 'fresh', 'front', 'signin', 'dev', 'env', 'envs', 'held', 'report', 'source', 'base', 'checks', 'admin', 'pages', 'head', 'pr_head', 'paused', 'stream', 'mode', 'seen_stage', 'started_at', 'merged_at', 'account', 'session', 'turn', 'attention', 'attention_actor', 'attention_ack', 'worker', 'front_note', 'target', 'front_env', 'after_merge'];

export const QUEUE_COLUMNS = ['project', 'root', 'running', 'limit', 'number', 'title', 'next_project', 'next_root', 'blocked'];

// A field as awk reads a number: its leading number, 0 without one.
const num = (value: string | undefined): number => {
  const parsed = parseFloat((value ?? '').trimStart());
  return Number.isNaN(parsed) ? 0 : parsed;
};
const numText = (value: number) => String(value);
const set = (value: string | undefined) => value !== undefined && value !== '' && value !== '-';
const clean = (value: string | undefined) => {
  const text = (value ?? '').replace(/[\t\n\r]/g, ' ');
  return text === '' ? '-' : text;
};

// ── What an agent's turn says, and the stage it gives its task ────────────────────────────────────────────────────

export type Turn = { report: string; source: string; asks: string; waits: boolean; seen: boolean; rasks: boolean };

export const NO_TURN: Turn = { report: '-', source: '-', asks: '', waits: false, seen: false, rasks: false };

// turn_read: the agent's status, when its last turn began ('' unknown), when it entered its status, when you last looked
// at it ('' never), its report.json (at, status, question; '-' without), and when you last wrote to it ('' unknown).
export function turnRead(astat: string, turn: string, since: string, looked: string, rat: string, rstatus: string, rquestion: string, prompt: string): Turn {
  let report = '-';
  let source = '-';
  let asks = '';
  const atKnown = rat !== '-' && rat !== '';
  const question = rquestion !== '-' && rquestion !== '';
  const during = turn !== '' && atKnown && num(rat) + 10 >= num(turn);
  const unanswered = rstatus === 'blocked' && question && prompt !== '' && atKnown && num(rat) >= num(prompt);
  const rasks = rstatus === 'blocked' && question && (unanswered || during);
  if (astat === 'blocked') source = 'screen';
  else if (unanswered && (astat === 'working' || astat === 'done' || astat === 'idle')) {
    report = rstatus;
    source = 'report';
    asks = rquestion;
  } else if ((astat === 'done' || astat === 'idle') && during) {
    report = rstatus;
    source = 'report';
    if (question) asks = rquestion;
  } else if (astat === 'done' && turn !== '') report = 'none';
  const waits = astat === 'blocked' || asks !== '';
  const seen = looked !== '' && (turn !== '' || since !== '') && num(looked) >= num(turn !== '' ? turn : since);
  return { report, source, asks, waits, seen, rasks };
}

// An orchestrator that stopped waits on you (toi) until you look at its answer.
export const answerStage = (stage: string, ismain: boolean, orchestrator: boolean, astat: string, seen: boolean) =>
  ismain && orchestrator && stage === 'main' && astat === 'done' && !seen ? 'toi' : stage;

// What the task waits on (#1357), as the tool or event of Claude Code said it: a blocked agent's kind as its hook or
// stream bridge wrote it, else a question its report asks (rasks, #1359); '' when unknown.
export function waitKind(astat: string, hookwait: string, turn: Turn): string {
  if (astat === 'blocked') return hookwait === 'plan' || hookwait === 'permission' || hookwait === 'question' ? hookwait : turn.rasks ? 'report' : '';
  return turn.source === 'report' && turn.asks !== '' ? 'report' : '';
}

export type Attention = { why: string; actor: string; ack: string };

// Needs you (#1060), from what the task shows now; a look since its turn began (seen) takes it out, a question, a
// blocked agent or a failed start stays until answered.
export function taskAttention(held: string, asking: boolean, astat: string, stage: string, pr: string, mergeable: string, ci: string, review: string, seen: boolean, waitkind: string): Attention {
  if (held === 'setup' || held.startsWith('start-stalled:')) return { why: 'setup', actor: 'you', ack: 'answer' };
  if (asking || astat === 'blocked') return { why: waitkind !== '' ? waitkind : asking ? 'question' : 'blocked', actor: 'you', ack: 'answer' };
  const none = { why: '-', actor: '-', ack: '-' };
  if (astat === 'working' || held.startsWith('asleep:') || !['toi', 'merge', 'ship', 'review', 'idle'].includes(stage)) return none;
  if ((pr !== '-' && ci === 'pending') || (pr === '-' && stage === 'review')) return none;
  let why: string;
  if (stage === 'merge') why = 'merge';
  else if (stage === 'ship') why = 'ship';
  else if (pr !== '-') why = mergeable === 'conflicting' ? 'conflict' : ci === 'fail' ? 'ci' : review === 'changes_requested' ? 'changes' : stage === 'review' ? 'review' : 'toi';
  else if (stage === 'idle') why = 'idle';
  else why = astat === 'done' ? 'finished' : 'toi';
  return seen ? none : { why, actor: 'you', ack: 'look' };
}

// A Start mark gives way to the agent once it works; one whose agent wrote a status (started) as soon as the agents read
// show that agent.
export function startHeld(held: string, seen: boolean, astat: string): string {
  if (held.startsWith('start') && astat === 'working') return '-';
  if (held === 'started' && seen) return '-';
  return held;
}

// A task a worker starts, no turn of its agent heard yet (#1935): starting, as a local Start mark says it, and start-stalled
// past the same delay (agent_start_list, packages/code/lib/starting.sh), since the worker answered its task-start (#1971).
export function remoteStartHeld(since: number, now: number, worker: string): string {
  return now - since >= START_STALL_SECONDS ? `start-stalled:its agent on ${worker} gave no status since its start` : 'starting';
}

// A task whose agent on a worker died in its turn (#1964): it waits on you, who relaunches it.
// The stage a hold gives, '' when it gives none.
export function heldStage(held: string, waits: boolean, astat: string): string {
  if (held === 'parked') return astat === 'working' ? 'working' : 'parked';
  if (held === 'setup' || held === 'worker-lost' || held === AGENT_GONE || held.startsWith('start-stalled:')) return 'toi';
  if (isStarting(held)) return astat === 'blocked' ? 'toi' : 'working';
  if (held.startsWith('stack:')) return waits ? 'toi' : 'working';
  return '';
}

// A merge confirmed ends its generation (#1010): only work after the merge is a resumption.
export function resumedAfter(merged: string, rat: string, turn: string): boolean {
  if (merged === '' || merged === '-') return true;
  return (rat !== '-' && rat !== '' && num(rat) >= num(merged)) || (turn !== '' && num(turn) >= num(merged));
}

// What a task's branch still holds once GitHub merged its PR (#2046): dirty (changes not committed), commits (its head is not
// the PR's, with commits its base lacks), resumed (its agent went on after the merge), else clean; - for a PR not merged.
export type AfterMerge = 'clean' | 'dirty' | 'commits' | 'resumed' | '-';
export function afterMerge(s: { merged: string; tip: string; head: string; ahead: number; dirty: number; rat: string; turn: string }): AfterMerge {
  if (!set(s.merged)) return '-';
  if (s.dirty === 1) return 'dirty';
  if (s.ahead > 0 && !(set(s.tip) && s.tip === s.head)) return 'commits';
  return resumedAfter(s.merged, s.rat, s.turn) ? 'resumed' : 'clean';
}

// A project without CI (cioff): the checks of its PR are information only.
export const heededCi = (ci: string, cioff: boolean) => (cioff ? 'not_required' : ci);
export const heededMergeok = (mergeok: string, cioff: boolean) => (cioff && mergeok.startsWith('ci_') ? 'ok' : mergeok);

// Who acts on a task task_attention left to you, when a loop row holds it.
export function loopActor(step: string, merge: string, stage: string, asking: boolean, astat: string, held: string): string {
  const onyou = held === 'setup' || held === AGENT_GONE || held.startsWith('start-stalled:');
  if (step === '' || step === 'needs' || step === 'done' || step === 'queued') return 'you';
  if (step === 'merged' && ['toi', 'idle', 'merge', 'ship'].includes(stage)) return onyou ? 'you' : 'loop';
  if (stage === 'merge' || stage === 'ship') return merge === 'auto' || merge === '1' ? 'loop' : 'you';
  if (stage === 'toi' || stage === 'idle' || stage === 'review') return !asking && astat !== 'blocked' && !onyou ? 'loop' : 'you';
  return 'you';
}

// A PR the loop has taken back is not yours: it shows in review while the loop drives it.
export const loopHeldStage = (stage: string, actor: string, pr: string) => (actor === 'loop' && stage === 'toi' && pr !== '-' ? 'review' : stage);

export type StageInput = {
  ismain: boolean; astat: string; waits: boolean; asks: boolean; pr: string; gone: boolean; mine: boolean; mergeable: string; ci: string;
  review: string; draft: string; ahead: number; dirty: number; upstream: string; mergeok: string; wtree: string; prtip: string; resumed: boolean;
};

export function taskStage(s: StageInput): string {
  if (s.ismain) return s.astat === 'blocked' || s.asks ? 'toi' : s.astat === 'working' ? 'working' : 'main';
  if (s.pr === '-' && s.gone && s.astat !== 'blocked' && s.astat !== 'working' && !(s.asks && s.resumed)) return 'cleanup';
  if (s.waits) return 'toi';
  if (s.astat === 'working') return 'working';
  if (s.pr !== '-' && s.mine && (s.mergeable === 'conflicting' || s.ci === 'fail' || s.review === 'changes_requested')) return 'toi';
  // Ready: canMerge (packages/code/core/merge.ts) as written in prs-full's last column, else the same criteria read here; the head of
  // the worktree must be the head of the PR.
  if (s.pr !== '-') {
    let can = s.mergeok !== '' ? s.mergeok === 'ok'
      : s.mergeable === 'mergeable' && (s.ci === 'pass' || s.ci === 'not_required') && s.draft !== 'true' && s.review !== 'changes_requested' && s.review !== 'review_required';
    if (can && set(s.wtree) && set(s.prtip) && s.wtree !== s.prtip) can = false;
    return can ? 'merge' : 'review';
  }
  // No PR known yet: pushed whole, it is in review until the next GitHub read finds the PR; anything not on GitHub waits on you.
  if (s.ahead > 0 || s.dirty === 1) return s.dirty === 0 && s.upstream === '0' ? 'review' : 'toi';
  return 'idle';
}

// A report.json as state_report_fields reads it: at, status, question ('-' each one missing).
export function reportFields(text: string): [string, string, string] {
  try {
    const report = JSON.parse(text);
    if (report === null || typeof report !== 'object' || Array.isArray(report)) return ['-', '-', '-'];
    const at = report.at === undefined || report.at === null || report.at === false ? '-' : typeof report.at === 'string' ? report.at : JSON.stringify(report.at);
    const status = report.status === undefined || report.status === null || report.status === false ? 'done' : String(report.status);
    const raw = report.question === undefined || report.question === null || report.question === false ? '' : report.question;
    if (typeof raw !== 'string') return ['-', '-', '-'];
    const question = raw.replace(/[\t\n\r]+/g, ' ');
    return [at, status, question === '' ? '-' : question];
  } catch {
    return ['-', '-', '-'];
  }
}

// A turn replayed (tests/fixtures/turn/): `key: value` lines, # a comment; prints what tasks.tsv says of it.
export function replayTurn(text: string): string {
  const v: Record<string, string> = { agent: '-', turn: '-', since: '-', seen: '-', prompt: '-', report: 'none', main: '0', orchestrator: '0', pr: '-', gone: '0', mine: '0',
    mergeable: '-', ci: '-', review: '-', draft: '-', ahead: '0', dirty: '0', upstream: '-', held: '-', mergeok: '', wtree: '', prtip: '', merged: '', cioff: '', loop: '', loopmerge: '', wait: '' };
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    const at = line.indexOf(':');
    const key = at < 0 ? line : line.slice(0, at);
    const value = at < 0 ? line : line.slice(at + 1).replace(/^ /, '');
    if (!(key in v)) return `unknown key: ${key}\n`;
    v[key] = value;
  }
  const [rat, rstatus, rquestion] = v.report === 'none' ? ['-', '-', '-'] : reportFields(v.report);
  const strip = (value: string) => (value.startsWith('-') ? value.slice(1) : value);
  const astat = v.agent;
  const cioff = num(v.cioff) === 1 && v.cioff !== '';
  const ismain = v.main !== '' && num(v.main) === 1;
  const turn = astat === '-' ? NO_TURN : turnRead(astat, strip(v.turn), strip(v.since), strip(v.seen), rat, rstatus, rquestion, strip(v.prompt));
  const held = startHeld(v.held, astat !== '-', astat);
  let stage = heldStage(held, turn.waits, astat);
  if (stage === '') {
    stage = taskStage({ ismain, astat, waits: turn.waits, asks: turn.asks !== '', pr: v.pr, gone: v.gone !== '' && num(v.gone) === 1, mine: v.mine !== '' && num(v.mine) === 1, mergeable: v.mergeable,
      ci: heededCi(v.ci, cioff), review: v.review, draft: v.draft, ahead: num(v.ahead), dirty: num(v.dirty), upstream: v.upstream, mergeok: heededMergeok(v.mergeok, cioff),
      wtree: v.wtree, prtip: v.prtip, resumed: resumedAfter(v.merged, rat, strip(v.turn)) });
  }
  stage = answerStage(stage, ismain, v.orchestrator !== '' && num(v.orchestrator) === 1, astat, turn.seen);
  const attention = taskAttention(held, turn.asks !== '', astat, stage, v.pr, v.mergeable, heededCi(v.ci, cioff), v.review, turn.seen, waitKind(astat, v.wait, turn));
  if (attention.actor === 'you' && v.loop !== '') attention.actor = loopActor(v.loop, v.loopmerge, stage, turn.asks !== '', astat, held);
  stage = loopHeldStage(stage, attention.actor, v.pr);
  const said = turn.report === 'none' ? 'stopped without a report'
    : turn.asks !== '' ? `asks: ${turn.asks}`
    : turn.source === 'screen' ? 'waits on what its screen shows'
    : turn.source === 'report' ? `reported ${turn.report}`
    : astat === '-' ? 'no agent' : astat;
  return [`report: ${turn.report}`, `source: ${turn.source}`, `asks: ${turn.asks === '' ? '-' : turn.asks}`, `stage: ${stage}`,
    `needs: ${attention.actor}${attention.actor === '-' ? '' : ` (${attention.why})`}`, `state: ${said}`].map((line) => line + '\n').join('');
}

// ── The facts the bash read ──────────────────────────────────────────────────────────────────────────────────────

export type Project = {
  label: string; root: string; mine: string; orchestrator: boolean; paused: boolean; refused: string; fresh: string; cioff: boolean; urlpath: string; envs: string; base: string; nofront: boolean;
  prs: string[][]; issues: string[][]; merged: string[]; mergedats: string[][]; wtpaths: string[]; wts: string[][]; facts: string[][]; checkouts: string[][];
};

export type Facts = {
  global: Map<string, string[][]>;
  projects: Project[];
  seq?: number;
  incomplete: string[];
  only: string;
};

const PROJECT_TYPES: Record<string, keyof Project> = { pr: 'prs', issue: 'issues', merged: 'merged', mergedat: 'mergedats', wtpath: 'wtpaths', wt: 'wts', fact: 'facts', checkout: 'checkouts' };

export function parseFacts(text: string): Facts {
  const facts: Facts = { global: new Map(), projects: [], incomplete: [], only: '' };
  let project: Project | null = null;
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const tab = line.indexOf('\t');
    const type = tab < 0 ? line : line.slice(0, tab);
    const rest = tab < 0 ? '' : line.slice(tab + 1);
    const fields = rest.split('\t');
    if (type === 'project') {
      const [label = '', root = '', mine = '', orchestrator = '', paused = '', refused = '', fresh = '', cioff = '', urlpath = '', envs = '', base = '', nofront = ''] = fields;
      project = { label, root, mine, orchestrator: orchestrator !== '', paused: paused !== '', refused, fresh, cioff: cioff !== '', urlpath, envs, base, nofront: nofront !== '',
        prs: [], issues: [], merged: [], mergedats: [], wtpaths: [], wts: [], facts: [], checkouts: [] };
      facts.projects.push(project);
    } else if (type in PROJECT_TYPES) {
      if (!project) continue;
      const key = PROJECT_TYPES[type];
      if (key === 'merged' || key === 'wtpaths') (project[key] as string[]).push(rest);
      else (project[key] as string[][]).push(fields);
    } else if (type === 'seq') {
      if (/^[0-9]+$/.test(rest)) facts.seq = Number(rest);
    } else if (type === 'incomplete') facts.incomplete.push(rest);
    else if (type === 'only') facts.only = rest;
    else {
      const list = facts.global.get(type) ?? [];
      list.push(fields);
      facts.global.set(type, list);
    }
  }
  return facts;
}

const pairs = (facts: Facts, type: string, guard = true): Map<string, string> => {
  const map = new Map<string, string>();
  for (const f of facts.global.get(type) ?? []) if (!guard || (f[0] ?? '') !== '') map.set(f[0] ?? '', f[1] ?? '');
  return map;
};
const value = (facts: Facts, type: string) => facts.global.get(type)?.at(-1)?.join('\t') ?? '';

// The account a task's agent runs on, from project-account's kind:dir (packages/agents/lib/pool.sh): the folder's name, kind-prefixed.
export function accountName(spec: string): string {
  const at = spec.indexOf(':');
  const kind = at < 0 ? '' : spec.slice(0, at);
  let dir = at < 0 ? spec : spec.slice(at + 1);
  dir = dir.replace(/\/+$/, '').replace(/^.*\//, '').replace(/^\./, '');
  if (dir === '') return kind;
  return dir.startsWith(kind + '-') ? dir : `${kind}-${dir}`;
}

const STAGE_ORDER: Record<string, number> = { toi: 1, working: 2, ship: 3, review: 4, merge: 5, cleanup: 6, main: 7, idle: 8, parked: 9 };
const AGENT_RANK: Record<string, number> = { blocked: 1, working: 2, done: 3, idle: 4 };

// The rows of tasks, in the order of the cockpit: stage, then since, as state_tasks sorted them.
export function buildTasks(facts: Facts, now = Date.now() / 1000): string[][] {
  const agents = facts.global.get('agent') ?? [];
  const served = new Map<string, { tailnet: string; scheme: string }>();
  for (const entry of value(facts, 'served').split(' ').filter(Boolean)) {
    const [port = '', tailnet = '', scheme = ''] = entry.split(':');
    served.set(port, { tailnet, scheme });
  }
  const fronthost = value(facts, 'fronthost');
  const prompts = pairs(facts, 'prompt');
  const hookask = new Map<string, string>();
  const hookwait = new Map<string, string>();
  for (const f of facts.global.get('hookask') ?? []) {
    const [name = '', question = '', wait = ''] = f;
    if (name !== '' && question !== '') hookask.set(name, question);
    if (name !== '' && wait !== '' && !hookwait.has(name)) hookwait.set(name, wait);
  }
  const sessions = new Map<string, { session: string; turn: string }>();
  for (const f of facts.global.get('session') ?? []) if ((f[0] ?? '') !== '') sessions.set(f[0], { session: f[1] ?? '', turn: f[2] ?? '' });
  const loops = new Map<string, { step: string; merge: string }>();
  for (const f of facts.global.get('loophandle') ?? []) if ((f[0] ?? '') !== '') loops.set(f[0], { step: f[1] ?? '', merge: f[2] ?? '' });
  const ports: { cwd: string; port: string }[] = [];
  for (const f of facts.global.get('port') ?? []) if ((f[3] ?? '') !== '') ports.push({ cwd: f[3], port: f[1] ?? '' });
  const devs = pairs(facts, 'dev');
  const fenvs = pairs(facts, 'fenv');
  const holds = pairs(facts, 'held');
  const parked = new Set((facts.global.get('parked') ?? []).map((f) => f[0] ?? '').filter(Boolean));
  const asleep = pairs(facts, 'asleep');
  const batchblocked = new Map<string, string>();
  for (const f of facts.global.get('batchblocked') ?? []) {
    if ((f[0] ?? '') === '') continue;
    const was = batchblocked.get(f[0]);
    batchblocked.set(f[0], (was !== undefined ? `${was}, #` : '#') + (f[1] ?? ''));
  }
  const admins = pairs(facts, 'admin');
  const startmodes = pairs(facts, 'startmode');
  const freetitles = pairs(facts, 'freetitle');
  const startats = pairs(facts, 'startat');
  const accounts = new Map<string, string>();
  for (const f of facts.global.get('account') ?? []) if ((f[0] ?? '') !== '' && (f[1] ?? '') !== '') accounts.set(f[0], accountName(f[1]));
  const streams = pairs(facts, 'stream');
  const remote = new Map<string, { worker: string; lease: string; front?: string; dev?: string; stack?: string; unpublished?: string; free: boolean; title: string; since: number; died: boolean }>();
  for (const f of facts.global.get('remote') ?? []) {
    if ((f[0] ?? '') === '') continue;
    remote.set(f[0], {
      worker: f[4] ?? '', lease: f[6] ?? '',
      front: /^https?:\/\//.test(f[15] ?? '') ? f[15] : undefined,
      dev: f[16] === 'up' || f[16] === 'down' ? f[16] : undefined,
      stack: /^stack(-failed)?:/.test(f[17] ?? '') ? f[17] : undefined,
      unpublished: set(f[19]) ? f[19] : undefined,
      // A start its worker has not answered yet (waiting, #1971) has no delay running: it began at Infinity.
      // A free session a worker runs (#1904): its lease's key ends in #free-…, its title the lease's.
      free: /^free-/.test(f[3] ?? ''), title: set(f[20]) ? f[20] : '', since: f[21] === 'waiting' ? Infinity : num(f[21]), died: f[22] === 'died',
    });
  }

  const out: string[][] = [];
  for (const project of facts.projects) {
    // awk's arrays of one project: an agent's since and turn, read once, exist from then on, empty.
    const since = new Map<string, string>();
    const turns = new Map<string, string>();
    for (const f of facts.global.get('since') ?? []) {
      since.set(f[0] ?? '', f[2] ?? '');
      turns.set(f[0] ?? '', f[3] ?? '');
    }
    const looked = new Map<string, string>();
    for (const f of facts.global.get('seen') ?? []) looked.set(f[0] ?? '', f[1] ?? '');
    const prow = new Map<string, string[]>();
    const tgone = new Set<string>();
    const tsha = new Map<string, string>();
    const tmerged = new Map<string, string>();
    const tmergedurl = new Map<string, string>();
    for (const f of project.prs) {
      const branch = f[2] ?? '';
      if (branch === '' || f[9] === 'true') continue;
      if (f[15] === 'merged' || f[15] === 'closed') {
        if (!tgone.has(branch)) {
          tgone.add(branch);
          tsha.set(branch, f[12] ?? '');
          if (f[15] === 'merged') {
            tmerged.set(branch, f[18] ?? '');
            if ((f[7] ?? '') !== '') tmergedurl.set(branch, f[7]);
          }
        }
      } else prow.set(branch, f);
    }
    const titles = new Map<string, string>();
    for (const f of project.issues) titles.set(f[0] ?? '', f[1] ?? '');
    const gone = new Set(project.merged.filter((branch) => branch !== ''));
    const mergedat = new Map<string, string>();
    for (const f of project.mergedats) if ((f[0] ?? '') !== '') mergedat.set(f[0], f[1] ?? '');
    const wtpaths = project.wtpaths;

    for (const w of project.wts) {
      const [, root = '', wpath = '', branch = '', aheadText = '', added = '', removed = '', dirty = '', unpushed = '', upstream = '', mainField = '', own = '', rat = '', rstatus = '', rquestion = '', pages = '', head = ''] = w;
      const label = w[0] ?? '';
      const ahead = num(aheadText);
      const ismain = mainField === 'main';
      let an = '';
      let best = 99;
      let astat = '-';
      let apane = '-';
      let asignin = false;
      for (const a of agents) {
        const [status = '', pane = '', cwd = '', , signin = '', name = ''] = a;
        if (status === '' || !(cwd + '/').startsWith(wpath + '/')) continue;
        if (ismain && wtpaths.some((inner) => inner !== '' && (cwd + '/').startsWith(inner + '/'))) continue;
        if (ismain && (cwd + '/').startsWith(`${wpath}/.omac/threads/`)) continue;
        const rank = AGENT_RANK[status] ?? 5;
        if (rank < best) {
          best = rank;
          astat = status;
          apane = pane;
          an = name !== '' ? name : pane;
          asignin = signin === 'signin';
        }
      }
      if (an === '' && ismain && !project.orchestrator) continue;
      if (an === '') {
        astat = '-';
        apane = '-';
        asignin = false;
      }
      const asince = an === '' ? '-' : since.has(an) ? since.get(an)! : '-';
      let issue = '-';
      let title = '-';
      const numbered = /^[0-9]+-/.exec(branch);
      if (numbered) {
        issue = numbered[0].slice(0, -1);
        if (titles.has(issue)) title = titles.get(issue)!;
      }
      let pr = '-', prhead = '-', mergeok = '', url = '-', ci = '-', review = '-', mergeable = '-', draft = '-', author = '-', checks = '-';
      if (!ismain && prow.has(branch)) {
        const f = prow.get(branch)!;
        pr = f[0] ?? ''; ci = f[3] ?? ''; review = f[4] ?? ''; mergeable = f[5] ?? ''; draft = f[6] ?? ''; url = f[7] ?? ''; author = f[8] ?? '';
        checks = (f[11] ?? '') === '' ? '-' : f[11];
        prhead = (f[12] ?? '') === '' ? '-' : f[12];
        mergeok = f[14] ?? '';
        if (title === '-') title = f[1] ?? '';
      }
      const far = remote.get(wpath);
      const startmode = far?.free ? 'free' : startmodes.get(wpath) ?? '';
      if (title === '-' && startmode === 'free' && (freetitles.get(wpath) ?? '') !== '') title = freetitles.get(wpath)!;
      if (title === '-' && far?.free && far.title) title = far.title;
      let port = '-';
      let plen = 0;
      for (const p of ports) if ((p.cwd + '/').startsWith(wpath + '/') && p.cwd.length > plen) { plen = p.cwd.length; port = p.port; }
      let front = port === '-' ? '-' : frontUrl(port, project.urlpath, fronthost, served);
      let dev = devs.has(wpath) ? devs.get(wpath)! : '-';
      if (far?.dev !== undefined) dev = far.dev;
      if (far?.front !== undefined) {
        front = far.front;
        dev = 'up';
      }
      const env = dev === '-' ? '-' : fenvs.has(wpath) ? fenvs.get(wpath)! : 'local';
      let turn = NO_TURN;
      if (an !== '') {
        if (!turns.has(an)) turns.set(an, '');
        if (!since.has(an)) since.set(an, '');
        turn = turnRead(astat, turns.get(an)!, since.get(an)!, looked.get(an) ?? '', rat, rstatus, rquestion, prompts.get(an) ?? '');
      }
      let asking = turn.asks !== '';
      let question = turn.asks;
      if (!asking && astat === 'blocked' && hookask.has(an)) {
        asking = true;
        question = hookask.get(an)!;
      }
      const tip = tsha.get(branch) ?? '';
      const isgone = gone.has(branch) || (tgone.has(branch) && (tip === '' || tip === '-' || head === '' || head === '-' || head === tip));
      const resumed = resumedAfter(tmerged.get(branch) ?? '', rat, turns.get(an) ?? '');
      const hold = holds.get(wpath);
      let held = !ismain && hold !== undefined && (an === '' || /^(start|waking|stack-failed:)/.test(hold)) ? hold : '-';
      held = startHeld(held, an !== '', astat);
      if (!ismain && parked.has(wpath) && !(pr === '-' && isgone)) held = 'parked';
      if ((!ismain || project.orchestrator) && asleep.has(wpath) && an === '' && held === '-') held = `asleep:${asleep.get(wpath)}`;
      if (ismain && project.orchestrator && an === '' && project.refused !== '') held = `start-stalled:${project.refused}`;
      if (far?.stack !== undefined && an === '' && held === '-') held = far.stack;
      if (far && far.since > 0 && an === '' && held === '-' && /^(waiting|live)$/.test(far.lease)) held = remoteStartHeld(far.since, now, far.worker);
      if (far?.died && an === '' && held === '-' && !isgone) held = AGENT_GONE;
      if (far && /^(silent|lost|waited)$/.test(far.lease)) held = `worker-${far.lease}`;
      let stage = heldStage(held, turn.waits, astat);
      if (held === 'setup') { asking = true; question = 'The setup audit found points: start anyway, fix the setup first or cancel'; }
      else if (held.startsWith('start-stalled:')) { asking = true; question = `The agent did not start: ${held.slice(14)}. Open its session or start it again`; }
      else if (held === AGENT_GONE) { asking = true; question = `Its agent on ${far?.worker ?? ''} stopped in the middle of its turn: relaunch it, or write to it, which starts it again`; }
      else if (held === 'worker-lost') { asking = true; question = `The machine ${far?.worker ?? ''} stopped answering: wait for it, resume the task on another machine from its pushed branch, or abandon it`; }
      if (stage === '') {
        stage = taskStage({ ismain, astat, waits: turn.waits, asks: turn.asks !== '', pr, gone: isgone, mine: pr !== '-' && project.mine !== '' && author === project.mine,
          mergeable, ci: heededCi(ci, project.cioff), review, draft, ahead, dirty: num(dirty), upstream, mergeok: heededMergeok(mergeok, project.cioff), wtree: head, prtip: prhead, resumed });
      }
      // A batch with a blocked item waits on you (#1252), whatever its agent does on the next item.
      if (!ismain && batchblocked.has(wpath)) {
        stage = 'toi';
        if (!asking) { asking = true; question = `The batch waits on you, blocked on ${batchblocked.get(wpath)}: answer, retry or skip`; }
      }
      stage = answerStage(stage, ismain, project.orchestrator, astat, turn.seen);
      if (stage === 'toi' && !turn.waits && !asking && !ismain && pr === '-' && startmode !== 'free' && !['done', 'needs_review', 'dismissed', 'none'].includes(turn.report)) {
        asking = true;
        question = 'Not on GitHub yet, so no PR: ask its agent to push and open it, or Ship from the … menu';
      }
      const attention = taskAttention(held, asking, astat, stage, pr, mergeable, heededCi(ci, project.cioff), review, turn.seen, waitKind(astat, hookwait.get(an) ?? '', turn));
      const seenstage = attention.ack === 'look' && ismain ? 'main' : '-';
      if (attention.actor === 'you') {
        const key = loops.has(wpath) ? wpath : issue !== '-' && loops.has(`${root}#${issue}`) ? `${root}#${issue}` : '';
        if (key !== '') attention.actor = loopActor(loops.get(key)!.step, loops.get(key)!.merge, stage, asking, astat, held);
      }
      if (!ismain) stage = loopHeldStage(stage, attention.actor, pr);
      const orchestrated = ismain && project.orchestrator;
      const session = sessions.get(an);
      if (!ismain && pr === '-' && stage === 'cleanup' && tmergedurl.has(branch)) url = tmergedurl.get(branch)!;
      out.push([
        stage, clean(label), root, wpath, clean(branch), issue, clean(title), clean(an === '' ? '-' : an), astat, asince, apane,
        numText(ahead), added, removed, dirty, pr, url, ci, review, mergeable, draft, port, pr === '-' ? '-' : unpushed, upstream, ismain ? '1' : '-',
        asking ? clean(question) : '-', orchestrated ? '1' : '-', orchestrated && project.fresh !== '' ? clean(project.fresh) : '-', clean(front), asignin ? '1' : '-', dev, env, clean(project.envs),
        held, turn.report, turn.source, clean(own), checks, clean(admins.get(wpath)), clean(pages), clean(head), prhead, orchestrated && project.paused ? '1' : '-',
        streams.has(an) ? clean(streams.get(an)) : '-', startmodes.has(wpath) || far?.free ? clean(startmode) : '-', seenstage,
        startats.has(wpath) ? clean(startats.get(wpath)) : '-', !ismain && stage === 'cleanup' && mergedat.has(branch) ? clean(mergedat.get(branch)) : '-', accounts.has(wpath) ? clean(accounts.get(wpath)) : '-',
        session ? clean(session.session) : '-', session ? clean(session.turn) : '-', attention.why, attention.actor, attention.ack, far ? clean(far.worker) : '-',
        far?.unpublished !== undefined && far.front === undefined && dev === 'up' ? clean(far.unpublished) : '-',
        clean(own) !== '-' ? clean(own) : clean(project.base),
        project.nofront ? 'undeclared' : '-',
        ismain || pr !== '-' ? '-' : afterMerge({ merged: tmerged.get(branch) ?? '', tip, head, ahead, dirty: num(dirty), rat, turn: turns.get(an) ?? '' }),
      ]);
    }
  }
  const keyed = out.map((row) => ({ order: STAGE_ORDER[row[0]] ?? 0, since: row[9] === '-' ? 9999999999 : num(row[9]), line: row.join('\t'), row }));
  keyed.sort((a, b) => a.order - b.order || a.since - b.since || (a.line < b.line ? -1 : a.line > b.line ? 1 : 0));
  return keyed.map((entry) => entry.row);
}

// The queue (Next) from the tasks and the backlog: per project the issue to start when an agent frees up. `running` counts this
// server's agents only, against its limit OMAC_MAX_AGENTS (#1203): a worker has its own (docs/WORKERS.md § 7).
export function buildQueue(tasks: Row[], backlog: Row[], limit: string, blocked: string, blockedByRoot: Map<string, string>): string[][] {
  const order: string[] = [];
  const names = new Map<string, string>();
  const keep = (root: string | undefined, project: string | undefined) => {
    if (root && !names.has(root)) { order.push(root); names.set(root, project ?? ''); }
  };
  let running = 0;
  for (const row of tasks) {
    if (row.main === '1') continue;
    if (row.stage === 'parked') { keep(row.root, row.project); continue; }
    const elsewhere = !!row.worker && row.worker !== '-';
    if (!elsewhere && (row.stage === 'toi' || row.stage === 'working' || row.agent !== '-')) running += 1;
    keep(row.root, row.project);
  }
  const best = new Map<string, number>();
  const first = new Map<string, string[]>();
  for (const row of backlog) {
    keep(row.root, row.project);
    const rank = row.next ?? '';
    if (rank === '-') continue;
    if (!best.has(row.root) || num(rank) < best.get(row.root)!) {
      best.set(row.root, num(rank));
      first.set(row.root, [row.number ?? '', row.title ?? '']);
    }
  }
  const blockedFor = (root: string) => (blocked === '-' ? '-' : blockedByRoot.has(root) ? blockedByRoot.get(root)! : blocked);
  let any = ['-', '-', '-', '-'];
  let anyroot = '';
  for (const root of order) if (first.has(root)) { any = [...first.get(root)!, names.get(root)!, root]; anyroot = root; break; }
  const rows = order.map((root) => [names.get(root)!, root, String(running), limit, ...(first.has(root) ? [...first.get(root)!, names.get(root)!, root] : any), blockedFor(first.has(root) ? root : anyroot)]);
  rows.push(['-', '-', String(running), limit, ...any, blockedFor(anyroot)]);
  return rows;
}

// ── Into omac.db ─────────────────────────────────────────────────────────────────────────────────────────────────

const asRows = (columns: string[], rows: string[][]): Row[] => rows.map((fields) => Object.fromEntries(columns.map((column, i) => [column, fields[i] ?? '-'])));

// DOMAIN's rows taken in; false when an older collection than one applied (#1010).
function write(db: DatabaseSync, domain: string, columns: string[], rows: Row[], at: number, collect: { seq?: number; keepRoots?: string[] } = {}): boolean {
  return !applyRows(db, domain, rows, at, 'watch', process.env.OMAC_ACTION_ID || null, { ...collect, header: columns.join('\t') }).stale;
}

// The facts the bash read, computed and written: tasks (refused when an older collection than one applied, #1010),
// task-facts, checkouts and queue. With `only queue`, the queue alone, from the tasks omac.db has.
export function applyObserve(db: DatabaseSync, facts: Facts, at = Date.now() / 1000): { tasks: Row[] | null } {
  let taken: Row[] | null = null;
  if (facts.only !== 'queue') {
    const tasks = buildTasks(facts, at);
    const rows = asRows(TASK_COLUMNS, tasks);
    if (write(db, 'tasks', TASK_COLUMNS, rows, at, { seq: facts.seq, keepRoots: facts.incomplete })) taken = rows;
    const projectFacts = facts.projects.flatMap((project) => project.facts);
    write(db, 'task-facts', HEADLESS['task-facts'], asRows(HEADLESS['task-facts'], projectFacts), at);
    const mains = tasks.filter((row) => row[26] === '1').map((row) => row[2]);
    const checkouts = facts.projects.flatMap((project) => project.checkouts)
      .map((row, i) => ({ row, i, at: mains.indexOf(row[1] ?? '') }))
      .sort((a, b) => (a.at < 0 ? Infinity : a.at) - (b.at < 0 ? Infinity : b.at) || a.i - b.i)
      .filter((entry) => entry.at >= 0)
      .map((entry) => entry.row);
    write(db, 'checkouts', HEADLESS.checkouts, asRows(HEADLESS.checkouts, checkouts), at);
  }
  if (facts.global.has('limit')) {
    const blockedByRoot = new Map<string, string>();
    for (const f of facts.global.get('blockedroot') ?? []) if ((f[0] ?? '') !== '') blockedByRoot.set(f[0], (f[1] ?? '') === '' ? '-' : f[1]);
    const blocked = value(facts, 'blocked') || '-';
    const queue = buildQueue(tableRows(db, 'tasks'), tableRows(db, 'backlog'), value(facts, 'limit'), blocked, blockedByRoot);
    write(db, 'queue', QUEUE_COLUMNS, asRows(QUEUE_COLUMNS, queue), at);
  }
  return { tasks: taken };
}

if (runAsCommand(import.meta)) {
  const args = process.argv.slice(2);
  if (args[0] === '--turn') {
    process.stdout.write(replayTurn(fs.readFileSync(0, 'utf-8')));
  } else if (args[0]) {
    const dir = args[0];
    const db = openDatabase(path.join(dir, 'omac.db'));
    try {
      applyObserve(db, parseFacts(fs.readFileSync(0, 'utf-8')));
    } finally {
      db.close();
    }
  } else {
    console.error('usage: observe.ts STATE_DIR < FACTS | observe.ts --turn < LINES');
    process.exitCode = 2;
  }
}
