// omac — the decisions that wait on the user, and the companion relaying them (#1249, docs/COCKPIT.md « Le compagnon, point de validation unique »). A point is
// a plan, a question, a permission or a blocked report of a task; `decisions` lists them, `relay_decision` answers one, but
// only on the proof of the user's own words: a text they sent the companion from the cockpit's chat (companion_said, kept
// by withDigest in packages/cockpit/core/api.ts before omac adds its digest or the agents' facts), after the point arrived, less than a day
// ago, about that point (decisionWords.ts: its number, or the direct answer to a question on it alone). A critical point (a risky command, a secret, a deployment) is never relayed. Every call,
// accepted or refused, is a row of user_decisions. The pass (decisionsPass) tells the companion, once per point, what
// waits, in one message for the points that arrive together. Sole writer of companion_said, user_decisions and
// decision_points and decision_asked. The user may also decide a point by a click on its card in the companion's chat
// (decideOnCard, #1513): no quote, a critical point too, the companion's opinion beside it. A point asked again (the same task, kind and question text, under a new id) is the
// same decision: its old id and the user's words since it first arrived, less than an hour ago, still count (#1325).

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { analyzeBash } from '@omac/agents/bashTree.ts';
import { HELD_LIST_MAX, atMost } from '@omac/agents/held.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import { answersPoint, namesPoint, saysIn, type Asked } from './decisionWords.ts';

export type Row = Record<string, string>;
export type Kind = 'plan' | 'question' | 'permission' | 'report';
export type Menu = { context: string[]; question: string; choices: { key: string; label: string; keys: string }[] };
export type Report = { question?: string; options?: string[]; thread?: string; secrets?: unknown[]; at?: number } | null;
export type Point = {
  id: string;
  path: string;
  root: string;
  number: number;
  title: string;
  agent: string;
  kind: Kind;
  text: string;
  choices: string[];
  since: number;
  critical: string;
  answer?: (relay: Relay) => Answer;
};
export type Answer = { verb: string; args: string[]; outcome: string; sent?: string };
// project: the project of a task's checkout (a project's other repo has its own checkout as root); itself when omitted.
export type Readers = { menu: (target: string) => Promise<Menu | null>; plan: (path: string) => Promise<string>; report: (path: string) => Report; project?: (checkout: string) => string };
export type Verb = (name: string, args: string[]) => Promise<string>;
// A source of points beside the tasks' rows (#1412): a brick above declares the points it owns (code: the blocked items of
// a batch), each answered by its own `answer`. The report point of a task whose path one of them holds is that point.
export type PointSource = (db: DatabaseSync, denies: RegExp[]) => Point[];
const SOURCES: PointSource[] = [];
export const registerPointSource = (source: PointSource) => void SOURCES.push(source);
export const sourcePoints = (db: DatabaseSync, denies: RegExp[] = []) => SOURCES.flatMap((source) => source(db, denies));

export const PLAN_QUESTION = 'Approve this plan?';
export const QUOTE_MAX_AGE = 86400;
export const REASKED_MAX_AGE = 3600;
// The user's delegation for some hours ("délégation 8h", "delegate 8h"): the companion decides every point, critical ones aside.
const DELEGATION = /\b(?:d[ée]l[ée]gation|delegate)\s+([0-9]{1,2})\s*h\b/i;
export const DEFAULT_DELAY = 60;
export const SAID_KEY = 'decisions.key';
const DECISIONS: Record<Kind, string[]> = { plan: ['approve', 'refuse'], question: ['answer'], report: ['answer'], permission: ['allow', 'deny'] };
const RISKY_WORDS = /\b(deploy\w*|d[ée]ploi\w*|prod|production|delet\w*|supprim\w*|remov\w*|drop|push\w*|force\w*|rm -rf|reset --hard)\b/i;
const SECRET_WORDS = /\b(password|passwd|passphrase|secret|token|api[ _-]?key|private key|credential\w*|mot de passe)\b|\.env\b|\.pem\b|\.key\b|\/\.ssh\//i;

const present = (value: string | undefined) => !!value && value !== '-';
const spaced = (text: string) => text.replace(/\s+/g, ' ').trim();
const folded = (text: string) => spaced(text).toLowerCase();

export function parseMenu(output: string): Menu {
  const menu: Menu = { context: [], question: '', choices: [] };
  for (const line of output.split('\n')) {
    const [kind, first = '', second = '', third = ''] = line.split('\t');
    if (kind === 'context') menu.context.push(first);
    else if (kind === 'question') menu.question = first;
    else if (kind === 'choice') menu.choices.push({ key: first, label: second, keys: third || first });
  }
  return menu;
}

// The loop rows in autopilot: their plan is approved as it arrives, it never waits on the user. The hook answers it by the
// same rule (sess_plan_autopilot, packages/agents/lib/sess.sh): a loop row merge=auto, or its session started in autopilot, which
// enrols its row merge=auto (loop_autopilot_enroll).
export const autopilotOf = (loop: Row[]) => new Set(loop.filter((row) => row.merge === 'auto').map((row) => `${row.root}#${row.number}`));

// A plan the autopilot approves itself is no point; one its agent really waits on (blocked, attention plan, left to you:
// held by the gate's open points, or a session that missed the autopilot) always is (#1359).
const planBlocks = (task: Row) => task.agent_status === 'blocked' && task.attention === 'plan' && task.attention_actor === 'you';
const autopilotPlan = (task: Row, kind: Kind | null, autopilot: Set<string>) =>
  kind === 'plan' && !planBlocks(task) && autopilot.has(`${task.root}#${numberOf(task)}`);

// What a task waits on (#1357): the kind its row's attention says, as the agent's hook saw it (plan, permission, question)
// or its report asks (report, even while its agent is blocked of unknown kind, #1359), never guessed from the agent's words. A blocked agent of unknown kind (attention blocked)
// is read from its menu's shape when there is one: a permission has a context, the stream's plan its own question. A companion
// waits as a point by its blocked report only: its menus are answered in its own chat.
export function kindOf(task: Row, menu?: Menu | null): Kind | null {
  if (task.stage !== 'toi') return null;
  if (task.orchestrator === '1') return task.source === 'report' && present(task.asks) ? 'report' : null;
  if (task.agent_status === 'blocked') {
    if (task.attention === 'plan' || task.attention === 'permission' || task.attention === 'question' || task.attention === 'report') return task.attention;
    if (menu?.question === PLAN_QUESTION) return 'plan';
    if (menu && menu.context.length) return 'permission';
    return 'question';
  }
  if (task.attention === 'report' || (task.source === 'report' && present(task.asks))) return 'report';
  return null;
}

const numberOf = (task: Row) => Number(task.issue) || 0;
export const fingerprint = (parts: (string | number)[]) => createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 12);

const heldBy = (sourced: Point[]) => new Set(sourced.map((point) => point.path));

// The points of the tasks, from their rows, and those of the sources: what the pass counts, a companion's own question
// aside, since the pass tells the companion. A task in autopilot
// has no plan point, but for a plan that blocks (planBlocks).
export function waitingPoints(tasks: Row[], loop: Row[], sourced: Point[] = []): { id: string; root: string; path: string; number: number; kind: Kind }[] {
  const autopilot = autopilotOf(loop);
  const held = heldBy(sourced);
  return [
    ...tasks.flatMap((task) => {
      const kind = kindOf(task);
      if (!kind || task.orchestrator === '1' || autopilotPlan(task, kind, autopilot) || (kind === 'report' && held.has(task.path))) return [];
      return [{ id: fingerprint([task.path, task.since ?? '', kind, task.asks ?? '']), root: task.root, path: task.path, number: numberOf(task), kind }];
    }),
    ...sourced.map(({ id, root, path, number, kind }) => ({ id, root, path, number, kind })),
  ];
}

// The Bash command a permission asks for, from its menu's context: `Bash CMD` (the stream bridge), or the line under
// `Bash command` (the screen).
export function permissionCommand(context: string[]): string {
  const first = context[0] ?? '';
  if (/^Bash\s/.test(first)) return first.replace(/^Bash\s+/, '').replace(/^\((.*)\)$/, '$1');
  const header = context.findIndex((line) => /^\s*Bash command\s*$/i.test(line));
  return header >= 0 ? (context.slice(header + 1).find((line) => line.trim()) ?? '').trim() : '';
}

// A Bash deny rule of the Supervisor (supervise/rules.default and supervise.local): the glob of `case`, `*` across `/`.
export function bashDenies(files: string[], home = process.env.OMAC_HOME ?? ''): RegExp[] {
  const globs: RegExp[] = [];
  for (const file of files) {
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      const [action, tool, glob] = line.split('\t');
      if (action !== 'deny' || tool !== 'Bash' || !glob) continue;
      const pattern = glob.replaceAll('$OMAC_HOME', home).replace(/[.+^${}()|\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.');
      globs.push(new RegExp(`^${pattern}$`, 's'));
    }
  }
  return globs;
}

// Why a point is never relayed, '' when it may be: a risky or denied command, a secret, a deployment, a push, a deletion.
export function criticalOf(kind: Kind, text: string, choices: string[], report: Report, denies: RegExp[], command = ''): string {
  if (kind === 'plan') return '';
  if (report && Array.isArray(report.secrets) && report.secrets.length) return 'asks for a secret: the user types it on the card';
  if (kind === 'permission' && command) {
    const analysis = analyzeBash(command);
    if (analysis.risk === 'high') return `a high-risk command (${analysis.reason})`;
    if ([command, ...analysis.deny].some((one) => denies.some((deny) => deny.test(one)))) return 'a command a Supervisor deny rule refuses';
  }
  const said = [text, ...choices].join('\n');
  if (SECRET_WORDS.test(said)) return 'touches a secret or a .env file';
  if (RISKY_WORDS.test(said)) return 'speaks of a deployment, production, a deletion, a push or a force';
  return '';
}

// Each point that waits on the user in the project of ROOT, read as the card reads it: the menu, the plan, the report.
export async function readPoints(tasks: Row[], loop: Row[], root: string, readers: Readers, denies: RegExp[], sourced: Point[] = []): Promise<Point[]> {
  const autopilot = autopilotOf(loop);
  const held = heldBy(sourced);
  const points: Point[] = [];
  for (const task of tasks) {
    const project = readers.project?.(task.root) ?? task.root;
    if (project !== root || !kindOf(task)) continue;
    const target = present(task.agent) ? task.agent : task.pane;
    const report = readers.report(task.path);
    const menu = task.agent_status === 'blocked' && present(target) ? await readers.menu(target) : null;
    const kind = kindOf(task, menu);
    if (!kind || autopilotPlan(task, kind, autopilot)) continue;
    if (kind !== 'report' && !menu?.choices.length && kind !== 'question') continue;
    if (kind === 'report' && held.has(task.path)) continue;
    let text = '';
    let choices: string[] = [];
    let command = '';
    if (kind === 'plan') {
      text = (await readers.plan(task.path)) || task.asks || PLAN_QUESTION;
      choices = menu!.choices.map((choice) => choice.label);
    } else if (kind === 'report') {
      text = report?.question || task.asks;
      choices = report?.options ?? [];
    } else {
      command = kind === 'permission' ? permissionCommand(menu?.context ?? []) : '';
      text = [kind === 'permission' ? (menu?.context ?? []).join('\n') : '', menu?.question || task.asks].filter(Boolean).join('\n');
      choices = (menu?.choices ?? []).map((choice) => choice.label);
    }
    const since = Number(task.since) || 0;
    points.push({
      id: fingerprint([task.path, since, kind, text, choices.join('\u0001')]),
      path: task.path, root: project, number: numberOf(task), title: task.title || (task.orchestrator === '1' ? task.project : '') || '', agent: target ?? '',
      kind, text, choices, since, critical: criticalOf(kind, text, choices, kind === 'report' ? report : null, denies, command),
    });
  }
  points.push(...sourced.filter((point) => point.root === root));
  return points;
}

// The points still to decide (#1792): a plan the user already decided since its task last blocked is no point, though its
// row still says blocked on it until the agent's hook (or a worker's relay) catches up. Its text then falls back to the bare
// question once the chat moved past the ExitPlanMode, under a new id: without this rule, a second card.
export function undecided(db: DatabaseSync, points: Point[]): Point[] {
  const decided = db.prepare("SELECT 1 FROM user_decisions WHERE path = ? AND kind = 'plan' AND outcome = 'sent' AND at >= ? LIMIT 1");
  return points.filter((point) => point.kind !== 'plan' || point.answer || !decided.get(point.path, point.since));
}

// The key that signs the user's words: made once by the first that needs it (mode 600), read by the server that signs and
// by relay_decision that checks. The Supervisor denies its Read to the agents as any *.key (supervise/rules.default).
export function saidKey(file: string): string {
  try {
    fs.writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const key = fs.readFileSync(file, 'utf8').trim();
  if (key.length < 32) throw new Error(`${file}: no signing key`);
  return key;
}

const signed = (key: string, root: string, at: number, text: string, asked: Asked | null) =>
  createHmac('sha256', key).update(JSON.stringify([root, at, text, ...(asked ? [asked.text, asked.at] : [])])).digest('hex');
const askedIn = (row: Said): Asked | null => (row.asked && row.asked_at !== null ? { text: row.asked, at: row.asked_at } : null);
const holds = (key: string, row: Said) => {
  const want = Buffer.from(signed(key, row.root, row.at, row.text, askedIn(row)));
  const given = Buffer.from(row.sig ?? '');
  return given.length === want.length && timingSafeEqual(given, want);
};

// The user's text to the companion of ROOT, as they typed it in the cockpit's chat, signed with KEY. ASKED: the companion's
// message it answers straight away (questionAnswered); a second text sent before the companion spoke again answers nothing.
export function companionSaid(db: DatabaseSync, root: string, text: string, at: number, key: string, asked: Asked | null = null): number {
  const answered = asked && db.prepare('SELECT 1 FROM companion_said WHERE root = ? AND asked_at = ? AND asked = ? LIMIT 1').get(root, asked.at, asked.text);
  const direct = answered ? null : asked;
  return Number(db.prepare('INSERT INTO companion_said (root, at, text, sig, asked, asked_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(root, at, text, signed(key, root, at, text, direct), direct?.text ?? '', direct?.at ?? null).lastInsertRowid);
}

export type Relay = { id: string; decision: string; choice?: string; text?: string; quote: string };
export type CardDecision = { id: string; decision: string; choice?: string; text?: string };
export type DecidedBy = 'companion' | 'user';
type Said = { id: number; root: string; at: number; text: string; sig: string; asked: string; asked_at: number | null };

export class Refusal extends Error {}

const askedOf = (point: Point) => fingerprint([point.path, point.kind, folded(point.text)]);

// The points read, each kept with its question (decision_asked), so that one asked again under a new id stays the same decision.
export function notePoints(db: DatabaseSync, points: Point[], at: number): Point[] {
  db.prepare('DELETE FROM decision_asked WHERE seen_at < ?').run(at - QUOTE_MAX_AGE);
  const note = db.prepare('INSERT INTO decision_asked (id, asked, since, seen_at, path) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET seen_at = excluded.seen_at');
  for (const point of points) note.run(point.id, askedOf(point), point.since, at, point.path);
  return points;
}

// The point of ID now: itself, else the point that asks again the question ID asked.
function pointNow(db: DatabaseSync, points: Point[], id: string): Point | undefined {
  const found = points.find((one) => one.id === id);
  if (found) return found;
  const row = db.prepare('SELECT asked FROM decision_asked WHERE id = ?').get(id) as { asked: string } | undefined;
  return row ? points.find((one) => askedOf(one) === row.asked) : undefined;
}

// When the question of POINT first arrived, as decision_asked remembers it.
const firstAsked = (db: DatabaseSync, point: Point) => {
  const row = db.prepare('SELECT MIN(since) AS since FROM decision_asked WHERE asked = ?').get(askedOf(point)) as { since: number | null };
  return Math.min(point.since, row.since ?? point.since);
};

// The message of companion_said that proves QUOTE for POINT: the reason it is refused, else the message. A row whose
// signature does not hold under KEY was not written by the server: it is not the user's. POINTS: all that wait now.
export function provenBy(db: DatabaseSync, points: Point[], point: Point, quote: string, at: number, key: string): Said {
  if (!folded(quote)) throw new Refusal('quote: the user\'s words, exactly as written in the companion\'s chat');
  const said = (db.prepare('SELECT id, root, at, text, sig, asked, asked_at FROM companion_said WHERE root = ? ORDER BY at DESC').all(point.root) as Said[]).filter((row) => holds(key, row) && saysIn(row.text, quote));
  const delegation = said.find((row) => {
    const hours = DELEGATION.exec(row.text)?.[1];
    return hours !== undefined && DELEGATION.test(quote) && row.at <= at && at - row.at <= Number(hours) * 3600;
  });
  if (delegation) return delegation;
  if (!said.length) throw new Refusal("no such words of the user: write your decision in the companion's chat (the terminal does not count), then quote it exactly");
  const asked = firstAsked(db, point);
  const decided = db.prepare("SELECT number FROM user_decisions WHERE root = ? AND outcome = 'sent' AND number != ? AND at >= ?");
  const about = said.filter((row) => {
    if (namesPoint(row.text, quote, point.number)) return true;
    if (row.asked_at === null || row.asked_at < asked) return false;
    const others = [...points.filter((one) => one.id !== point.id), ...(decided.all(point.root, point.number, row.at) as { number: number }[])];
    return answersPoint(row, point.number, others.map((one) => one.number).filter(Boolean));
  });
  if (!about.length) {
    const number = `#${point.number || '?'}`;
    throw new Refusal(`the quote does not name ${number}, nor directly answer a question of yours on ${number} alone: ask the user one question that names ${number} and no other point, then quote their reply`);
  }
  const fresh = about.find((row) => (row.at >= point.since && at - row.at < QUOTE_MAX_AGE) || (row.at >= asked && at - row.at < REASKED_MAX_AGE));
  if (!fresh) throw new Refusal(about.some((row) => row.at < point.since) ? 'the quote was written before this point arrived: the user must decide it after seeing it' : 'the quote is more than a day old');
  return fresh;
}

const pick = (menu: Menu, label: string | undefined, fallback: 'first' | 'last' | RegExp) => {
  if (label) {
    const asked = folded(label);
    const found = menu.choices.find((choice) => folded(choice.label) === asked) ?? menu.choices.find((choice) => folded(choice.label).startsWith(asked));
    if (!found) throw new Refusal(`no choice "${label}": the choices are ${menu.choices.map((choice) => `"${choice.label}"`).join(', ')}`);
    return found;
  }
  if (fallback instanceof RegExp) return menu.choices.find((choice) => fallback.test(choice.label));
  return fallback === 'first' ? menu.choices[0] : menu.choices.at(-1);
};

// What to send for the decision: the cockpit's verb and its arguments, the keys read in the menu of the moment.
export function answerFor(point: Point, menu: Menu | null, relay: Relay, plan: string): Answer {
  if (!DECISIONS[point.kind].includes(relay.decision)) throw new Refusal(`a ${point.kind} takes ${DECISIONS[point.kind].join(' or ')}`);
  const text = (relay.text ?? '').trim();
  const target = point.agent;
  if (point.answer) return point.answer(relay);
  const keys = (choice: Menu['choices'][number] | undefined, outcome: string) => {
    if (!choice) throw new Refusal('the menu has no such choice now: read decisions again');
    return { verb: 'keys', args: [target, choice.keys], outcome };
  };
  if (point.kind === 'report') {
    const answer = relay.choice || text;
    if (!answer) throw new Refusal('answer: give the choice or the text of the answer');
    return { verb: 'reply', args: [target || point.path, relay.choice && text ? `${relay.choice}: ${text}` : answer], outcome: 'question answered' };
  }
  if (!menu?.choices.length) {
    if (point.kind !== 'question' || !text) throw new Refusal('the decision changed, read decisions again');
    return { verb: 'reply', args: [target, text], outcome: 'question answered' };
  }
  if (point.kind === 'plan') {
    if (relay.decision === 'refuse') return text ? { verb: 'reply', args: [target, text], outcome: 'plan refused' } : keys(menu.choices.at(-1), 'plan refused');
    const launch = menu.choices.length > 1 ? { ...menu, choices: menu.choices.slice(0, -1) } : menu;
    const choice = pick(launch, relay.choice, 'first');
    if (!choice) throw new Refusal('the menu has no such choice now: read decisions again');
    return text ? { verb: 'plan', args: [target, choice.keys, `${plan}\n\n${text}`], outcome: 'plan approved' } : keys(choice, 'plan approved');
  }
  if (point.kind === 'permission') {
    return relay.decision === 'allow' ? keys(pick(menu, relay.choice, /^yes\b/i) ?? menu.choices[0], 'permission allowed') : keys(pick(menu, undefined, /^no\b/i) ?? menu.choices.at(-1), 'permission denied');
  }
  if (relay.choice) return keys(pick(menu, relay.choice, 'first'), 'question answered');
  if (!text) throw new Refusal('answer: give the choice or the text of the answer');
  return { verb: 'reply', args: [target, text], outcome: 'question answered' };
}

function logDecision(db: DatabaseSync, at: number, root: string, point: Point | undefined, relay: Relay, said: number | null, sent: string, outcome: string, reason: string, by: DecidedBy = 'companion') {
  db.prepare('INSERT INTO user_decisions (at, root, path, number, point, kind, decision, choice, quote, said_id, sent, outcome, reason, decided_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(at, root, point?.path ?? '', point?.number ?? null, relay.id, point?.kind ?? '', relay.decision, relay.choice ?? (by === 'user' ? (relay.text ?? '') : ''), relay.quote, said, sent, outcome, reason, by);
}

// relay_decision: the point of ID answered with the decision the user wrote, or refused with the reason. Each call is logged.
export async function relayDecision(db: DatabaseSync, root: string, points: Point[], relay: Relay, readers: Readers, verb: Verb, at: number, options: { key: string; interventions?: string }): Promise<string> {
  notePoints(db, points, at);
  const point = pointNow(db, points, relay.id);
  let said: number | null = null;
  let sent = '';
  try {
    if (!point) throw new Refusal('the decision changed, read decisions again');
    said = provenBy(db, points, point, relay.quote, at, options.key).id;
    if (point.critical) throw new Refusal(`#${point.number} is to be decided on its card: ${point.critical}`);
    const menu = point.kind === 'report' || point.answer ? null : await readers.menu(point.agent);
    const answer = answerFor(point, menu, relay, point.kind === 'plan' ? point.text : '');
    sent = answer.sent ?? `${answer.verb} ${answer.args.slice(1).join(' ')}`.trim();
    await verb(answer.verb, answer.args);
    logDecision(db, at, root, point, relay, said, sent, 'sent', answer.outcome);
    if (options.interventions) noteIntervention(options.interventions, point, at);
    return `#${point.number}: ${answer.outcome}`;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logDecision(db, at, root, point, relay, said, sent, error instanceof Refusal ? 'refused' : 'failed', reason);
    throw new Error(reason);
  }
}

// A decision the user takes by a click on a point's card in the companion's chat (#1513): sent by the same verbs as a relay
// (answerFor: keys, plan, reply), with no quote to prove since the user clicked it, a critical point too. A point gone or
// changed is refused. Each click is a row of user_decisions, decided_by 'user'. A plan refused with a text is sent back
// (sentBack): its companion is told, with that text (#1993).
export type SentBack = { root: string; path: string; number: number; title: string; text: string };
export async function decideOnCard(db: DatabaseSync, root: string, points: Point[], card: CardDecision, readers: Readers, verb: Verb, at: number): Promise<{ number: number; outcome: string; sentBack?: SentBack }> {
  notePoints(db, points, at);
  const point = pointNow(db, points, card.id);
  const relay: Relay = { ...card, quote: '' };
  let sent = '';
  try {
    if (!point || point.root !== root) throw new Refusal('the decision changed: it was decided elsewhere or asked again');
    const menu = point.kind === 'report' || point.answer ? null : await readers.menu(point.agent);
    const answer = answerFor(point, menu, relay, point.kind === 'plan' ? point.text : '');
    sent = answer.sent ?? `${answer.verb} ${answer.args.slice(1).join(' ')}`.trim();
    await verb(answer.verb, answer.args);
    logDecision(db, at, root, point, relay, null, sent, 'sent', answer.outcome, 'user');
    const text = point.kind === 'plan' && relay.decision === 'refuse' ? (relay.text ?? '').trim() : '';
    return { number: point.number, outcome: answer.outcome, ...(text ? { sentBack: { root: point.root, path: point.path, number: point.number, title: point.title, text } } : {}) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logDecision(db, at, root, point, relay, null, sent, error instanceof Refusal ? 'refused' : 'failed', reason, 'user');
    throw error instanceof Refusal ? error : new Error(reason);
  }
}

const OPINION_MAX = 300;

// The companion's short opinion on a point (the tool decision_opinion), shown on its card; '' clears it. FEEDBACK: for a
// plan it would correct, the whole text its agent gets once the user sends it back from the card (#1993).
export function noteOpinion(db: DatabaseSync, points: Point[], id: string, opinion: string, at: number, feedback = ''): string {
  notePoints(db, points, at);
  const point = pointNow(db, points, id);
  if (!point) throw new Refusal('the decision changed, read decisions again');
  const text = spaced(opinion).slice(0, OPINION_MAX);
  const correction = feedback.trim();
  if (correction && point.kind !== 'plan') throw new Refusal('feedback: for a plan only');
  if (correction && !text) throw new Refusal('opinion: say in one sentence what the feedback corrects');
  db.prepare('UPDATE decision_asked SET opinion = ?, feedback = ?, opined_at = ? WHERE id = ?').run(text, correction, text ? at : null, point.id);
  if (!text) db.prepare("UPDATE decision_asked SET opinion = '', feedback = '' WHERE asked = ?").run(askedOf(point));
  return point.id;
}

// Whether the companion gave its opinion on a point of the task at PATH since SINCE (#1852: an ending blocked on a
// question has its card).
export const opinedSince = (db: DatabaseSync, path: string, since: number): boolean =>
  !!db.prepare("SELECT 1 FROM decision_asked WHERE path = ? AND opinion != '' AND opined_at >= ? LIMIT 1").get(path, since);

// The opinion and its correction, kept when the same point is asked again. A plan whose text could not be read shows the
// bare question, the same for every plan: only its own id keeps them then.
function opinionOf(db: DatabaseSync, point: Point): { opinion: string; feedback: string } {
  const unread = point.kind === 'plan' && folded(point.text) === folded(PLAN_QUESTION);
  const row = db.prepare(`SELECT opinion, feedback FROM decision_asked WHERE ${unread ? 'id' : 'asked'} = ? AND opinion != '' ORDER BY seen_at DESC, opined_at DESC LIMIT 1`)
    .get(unread ? point.id : askedOf(point)) as { opinion: string; feedback: string } | undefined;
  return { opinion: row?.opinion ?? '', feedback: row?.feedback ?? '' };
}

export type CardPoint = Omit<Point, 'answer'> & { opinion: string; feedback: string };
export type CardDecided = { id: number; point: string; number: number | null; kind: string; decision: string; choice: string; quote: string; by: DecidedBy; at: number; reason: string };

// What the cards of the companion's chat show (#1513): the points that wait on the user, each with the companion's opinion,
// and the decisions sent for the project since SINCE, by whom.
export function decisionCards(db: DatabaseSync, root: string, points: Point[], at: number, since = at - QUOTE_MAX_AGE): { points: CardPoint[]; decided: CardDecided[] } {
  notePoints(db, points, at);
  const waiting = points.filter((point) => point.root === root).map(({ answer: _answer, ...point }) => ({ ...point, ...opinionOf(db, point) }));
  const decided = (db.prepare("SELECT id, point, number, kind, decision, choice, quote, decided_by AS by, at, reason FROM user_decisions WHERE root = ? AND outcome = 'sent' AND at >= ? ORDER BY at").all(root, since) as CardDecided[]);
  return { points: waiting, decided };
}

// The line packages/code/lib/interventions.sh sums (`omac loop interventions`): a decision relayed by the companion.
function noteIntervention(file: string, point: Point, at: number) {
  const project = point.root.split('/').filter(Boolean).at(-1) ?? '-';
  try {
    fs.appendFileSync(file, `${Math.trunc(at)}\t${project}\t${point.number || '-'}\trelay-decision\torchestrator\t0\t0\n`);
  } catch {}
}

// The lines omac shows in a task's chat for the decisions relayed to it: what the user wrote, and what it did.
export function decisionMessages(db: DatabaseSync, path: string, since: number | null): Record<string, unknown>[] {
  const rows = db.prepare("SELECT id, at, quote, choice, reason, decided_by FROM user_decisions WHERE path = ? AND outcome = 'sent' AND at >= ? ORDER BY at").all(path, since ?? 0) as { id: number; at: number; quote: string; choice: string; reason: string; decided_by: DecidedBy }[];
  return rows.map((row) => ({
    id: `decision-${row.id}`, role: 'omac', time: row.at,
    text: row.decided_by === 'user'
      ? `Decided by the user on the card in the companion's chat${row.choice ? `: “${spaced(row.choice)}”` : ''} (${row.reason})`
      : `Decided in the companion's chat: “${spaced(row.quote)}” (${row.reason})`,
  }));
}

export type Summary = { root: string; path: string; points: string; ids: string[]; group: string };

// What the companion is told of a plan the user sent back from its card (prompts/plan-sent-back.md).
export const sentBackText = (template: string, sent: SentBack) =>
  template.replace(/\{(number|title|text)\}/g, (_, name: 'number' | 'title' | 'text') => String(sent[name])).trim();

export const summaryText = (template: string, summary: Summary) => template.replaceAll('{points}', summary.points).trim();

// The pass: each point that waits is noted once seen; DELAY seconds after the first point of a project not told yet, one
// message tells the companion all of its project's points not told yet, then they are marked told. A point settled before
// that leaves the table and the message. Off: nothing queued. `next`: when to pass again for a point still in its delay.
// `groupOf`: a task's group by its path, a message for each ('' the project's own).
export function decisionsPass(db: DatabaseSync, tasks: Row[], loop: Row[], at: number, options: { enabled: boolean; delay: number; groupOf?: (path: string) => string }): { summaries: Summary[]; next: number | null } {
  const waiting = waitingPoints(tasks, loop, sourcePoints(db));
  const ids = new Set(waiting.map((point) => point.id));
  for (const row of db.prepare('SELECT id FROM decision_points').all() as { id: string }[]) if (!ids.has(row.id)) db.prepare('DELETE FROM decision_points WHERE id = ?').run(row.id);
  if (!options.enabled) return { summaries: [], next: null };
  const insert = db.prepare('INSERT OR IGNORE INTO decision_points (id, root, path, number, kind, seen_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const point of waiting) insert.run(point.id, projectOf(db, point.root), point.path, point.number || null, point.kind, at);
  const companions = new Map(tasks.filter((task) => task.orchestrator === '1').map((task) => [task.root, task.path]));
  const untold = db.prepare('SELECT id, root, path, number, kind, seen_at FROM decision_points WHERE told_at IS NULL ORDER BY seen_at, number').all() as { id: string; root: string; path: string; number: number | null; kind: string; seen_at: number }[];
  const groups = new Map<string, typeof untold>();
  for (const row of untold) {
    const group = `${row.root}\n${options.groupOf?.(row.path) ?? ''}`;
    groups.set(group, [...(groups.get(group) ?? []), row]);
  }
  const summaries: Summary[] = [];
  let next: number | null = null;
  for (const rows of groups.values()) {
    const { root } = rows[0];
    const companion = companions.get(root);
    if (!companion) continue;
    const due = Math.min(...rows.map((row) => row.seen_at)) + options.delay;
    if (due > at) {
      next = next === null ? due : Math.min(next, due);
      continue;
    }
    const listed = atMost(rows.map((row) => `${row.number ? `#${row.number}` : 'a task'} ${row.kind}`), HELD_LIST_MAX, (left) => `and ${left} more: call \`decisions\``).join(', ');
    const mark = db.prepare('UPDATE decision_points SET told_at = ? WHERE id = ?');
    for (const row of rows) mark.run(at, row.id);
    summaries.push({ root, path: companion, points: listed, ids: rows.map((row) => row.id), group: options.groupOf?.(rows[0].path) ?? '' });
  }
  return { summaries, next };
}
