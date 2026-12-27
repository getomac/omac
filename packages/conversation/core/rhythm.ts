// omac — a request the user makes again and again becomes a proposal ready to accept (#1541, #2062). Once a project's user
// has written to its companion, a light routine (Haiku, handler `rhythm`, prompt rhythm-watch.md) is created for it, once
// (rhythm_watch: one the user deletes is not put back). Its brief lists the user's messages of the last weeks (briefedSaid),
// what is already in place and what was already offered; the agent groups the messages that ask the same thing, whatever
// their words and their hour, and writes one text that does it. Its finish decides (proposeRepeated): made on three days at
// least, on a rhythm (rhythmOf: the same moment within RHYTHM_SPAN minutes, each day or each week) it is a routine (kind
// routine: name, cron, agent, model and prompt filled, changeable; accepted, saveRoutine writes it, routines/<name>.md in a
// project folder), else a skill (skillProposal.ts). A request already offered in the project, waiting, accepted or refused,
// is not offered again. The run leaves no message: a line in Settings › Routines says what it read and found (tallySaid).
// The only writer of rhythm_watch.

import type { DatabaseSync } from 'node:sqlite';
import { Refused, propose, registerProposalKind } from './agentProposals.ts';
import { envValues, maskSecrets } from './conversation/secrets.ts';
import { listLessons, looksLikeSecret, similarity } from './lessons.ts';
import { Invalid, registerRoutineHandler, saveRoutine, validRoutine, type Routine, type RunResult, type Said as RunSaid } from './routines.ts';
import { installedSkills } from './skillProposal.ts';

export const RHYTHM_SPAN = 90;
export const RHYTHM_WINDOW_DAYS = 42;
export const RHYTHM_MIN = 3;
export const WATCH_NAME = 'Repeated requests';
export const WATCH_CRON = '30 20 * * 0';
export const WATCH_MODEL = 'haiku';
export const ROUTINE_MODEL = 'sonnet';
// The most a brief says of the user's messages, in characters: at two characters a token (dates, ids), a run stays under the
// 100,000 tokens past which Haiku costs five times more.
export const BRIEF_MAX = 100_000;
const TEXT_LIMITS = [600, 400, 280, 200, 120];
const SHORT = 3;
const LISTED = 60;
const LISTED_TEXT = 200;
const SOURCE_MAX = 30;
export const OFFERED_MAX = 2;
const SAME_MESSAGES = 2;
const SAME_WORDS = 0.7;
const QUIET_DAYS = 7;
const DAY = 86_400;
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export type Every = 'day' | 'workday' | 'week';
export type Rhythm = { every: Every; weekday: number; minute: number; cron: string; label: string; times: number[] };
export type Said = { id: number; at: number; text: string };
type Point = { at: number; day: number; weekday: number; minute: number };

const pointOf = (at: number): Point => {
  const date = new Date(at * 1000);
  return { at, day: Math.floor((at * 1000 - date.getTimezoneOffset() * 60_000) / (DAY * 1000)), weekday: date.getDay(), minute: date.getHours() * 60 + date.getMinutes() };
};

// The largest set of POINTS whose times of day lie within RHYTHM_SPAN minutes of one another, one per day.
function closest(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.minute - b.minute);
  let best: Point[] = [];
  for (let start = 0; start < sorted.length; start++) {
    const within = sorted.filter((point) => point.minute >= sorted[start].minute && point.minute - sorted[start].minute <= RHYTHM_SPAN);
    const days = [...new Map(within.sort((a, b) => a.at - b.at).map((point) => [point.day, point])).values()];
    if (days.length > best.length) best = days;
  }
  return best.sort((a, b) => a.day - b.day);
}

// The longest run of POINTS (by day) where no two following ones are more than GAP days apart.
function longestRun(points: Point[], gap: number): Point[] {
  let best: Point[] = [];
  let run: Point[] = [];
  for (const point of points) {
    run = run.length && point.day - run[run.length - 1].day > gap ? [point] : [...run, point];
    if (run.length > best.length) best = run;
  }
  return best;
}

const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

function rhythmFrom(every: Every, points: Point[]): Rhythm {
  const minute = Math.floor(Math.min(...points.map((point) => point.minute)) / 15) * 15;
  const weekday = every === 'week' ? points[0].weekday : -1;
  const days = every === 'week' ? String(weekday) : every === 'workday' ? '1-5' : '*';
  const label = `${every === 'week' ? WEEKDAYS[weekday] : every === 'workday' ? 'workdays' : 'daily'} ${clock(minute)}`;
  return { every, weekday, minute, cron: `${minute % 60} ${Math.floor(minute / 60)} * * ${days}`, label, times: points.map((point) => point.at) };
}

// The rhythm of the times (epoch seconds) a request was made, or null: three days at least at the same moment of the day
// (within RHYTHM_SPAN minutes), following days (a weekend skipped) for each day, the same weekday at most two weeks apart
// for each week. Local time, as the routines' crons.
export function rhythmOf(times: number[]): Rhythm | null {
  const points = times.map(pointOf);
  const daily = longestRun(closest(points), 3);
  if (daily.length >= RHYTHM_MIN) return rhythmFrom(daily.every((point) => point.weekday >= 1 && point.weekday <= 5) ? 'workday' : 'day', daily);
  let weekly: Point[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    const run = longestRun(closest(points.filter((point) => point.weekday === weekday)), 14);
    if (run.length > weekly.length) weekly = run;
  }
  return weekly.length >= RHYTHM_MIN ? rhythmFrom('week', weekly) : null;
}

export function saidOf(db: DatabaseSync, root: string, now: number): Said[] {
  return db.prepare('SELECT id, at, text FROM companion_said WHERE root = ? AND at > ? ORDER BY at').all(root, now - RHYTHM_WINDOW_DAYS * DAY) as Said[];
}

const flat = (text: string, limit: number) => {
  const spaced = text.replace(/\s+/g, ' ').trim();
  return spaced.length > limit ? `${spaced.slice(0, limit - 1)}…` : spaced;
};
const pad = (value: number) => String(value).padStart(2, '0');
const dateOf = (at: number) => {
  const date = new Date(at * 1000);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const stamp = (at: number) => {
  const date = new Date(at * 1000);
  return `${WEEKDAYS[date.getDay()]} ${dateOf(at)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const STAMP = /^[a-z]{3} \d{4}-\d{2}-\d{2} \d{2}:\d{2}/gm;
const lineOf = (one: Said) => `#${one.id} ${stamp(one.at)} ${one.text}`;

// The words of a go-ahead or of a decision: a message made of them alone (« ok fusionne la 12 ») asks for nothing to do again.
const GO_AHEAD = new Set(`oui non ouais ok okay d accord go yes no yep yeah sure thanks thank you merci beaucoup stp svp please parfait
  super top nickel bien tres good great perfect cool vas y allez allons c est bon ca ça marche tout valide je j on tu merge merged fusionne
  fusionner lance lancer demarre demarrer start approve approved approuve refuse accepte accept stop continue continuer attends annule
  cancel plus tard later le la les l it that this a the pr et and puis then moi pour me for`.split(/\s+/));
const wordsOf = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// The messages of SAID that may ask for something: neither a go-ahead, nor a message of less than SHORT words, unless the
// very same one came back on RHYTHM_MIN days (« résumé pipeline »).
function mayAsk(said: Said[]): Said[] {
  const read = said.map((one) => ({ one, words: wordsOf(one.text) }));
  const days = new Map<string, Set<number>>();
  for (const { one, words } of read) {
    const key = words.join(' ');
    days.set(key, (days.get(key) ?? new Set()).add(pointOf(one.at).day));
  }
  return read.filter(({ words }) => words.some((word) => !GO_AHEAD.has(word) && !/^\d+$/.test(word)) && (words.length >= SHORT || days.get(words.join(' '))!.size >= RHYTHM_MIN)).map(({ one }) => one);
}

const sizeOf = (said: Said[]) => said.reduce((sum, one) => sum + lineOf(one).length + 1, 0);

// COUNT of SAID at regular intervals.
const spreadOver = (said: Said[], count: number) => Array.from({ length: count }, (_, index) => said[Math.floor((index * said.length) / count)]);

export type Briefed = { said: Said[]; total: number };

// What the agent reads of SAID (their texts masked already): every message that may ask for something, over the whole window,
// within MAX characters. Too much, the texts are cut shorter, all alike; still too much, each day keeps an equal share of the
// room, its messages taken at regular intervals: the oldest days are never the ones left out.
export function briefedSaid(said: Said[], max = BRIEF_MAX): Briefed {
  const asking = mayAsk(said);
  let cut: Said[] = [];
  for (const limit of TEXT_LIMITS) {
    cut = asking.map((one) => ({ ...one, text: flat(one.text, limit) }));
    if (sizeOf(cut) <= max) return { said: cut, total: cut.length };
  }
  const days = [...Map.groupBy(cut, (one) => pointOf(one.at).day).values()].sort((a, b) => sizeOf(a) - sizeOf(b));
  const kept: Said[] = [];
  let room = max;
  days.forEach((day, index) => {
    const share = Math.floor(room / (days.length - index));
    let count = day.length;
    while (count > 0 && sizeOf(spreadOver(day, count)) > share) count--;
    const taken = spreadOver(day, count);
    room -= sizeOf(taken);
    kept.push(...taken);
  });
  return { said: kept.sort((a, b) => a.at - b.at || a.id - b.id), total: cut.length };
}

// The user's messages of the window, their secrets masked; one that still looks like it holds one is left out.
function maskedSaid(db: DatabaseSync, root: string, now: number): Said[] {
  const values = envValues(root);
  return saidOf(db, root, now).map((one) => ({ ...one, text: maskSecrets(one.text, values) })).filter((one) => !looksLikeSecret(one.text));
}

type Past = { id: number; state: string; name: string; request: string; stamps: Set<string> };

// What was proposed in ROOT for a request that comes back, a routine or a skill: waiting, accepted or refused.
function pastRequests(db: DatabaseSync, root: string): Past[] {
  const rows = db.prepare("SELECT id, state, fields, source FROM agent_proposals WHERE root = ? AND kind IN ('routine', 'skill') AND state NOT IN ('failed', 'replaced') ORDER BY id DESC").all(root) as { id: number; state: string; fields: string; source: string }[];
  return rows.map((row) => {
    const fields = JSON.parse(row.fields) as Record<string, string>;
    return { id: row.id, state: row.state, name: fields.name ?? '', request: fields.request ?? '', stamps: new Set(row.source.match(STAMP) ?? []) };
  });
}

// The same request as PAST's, whatever its words now: two of its messages are already on that card, or it reads the same.
const sameRequest = (past: Past, request: string, messages: Said[]) =>
  messages.filter((one) => past.stamps.has(stamp(one.at))).length >= SAME_MESSAGES || (!!past.request && similarity(past.request, request) >= SAME_WORDS);

// What already answers a request in ROOT: its skills, its routines, its lessons.
function inPlace(db: DatabaseSync, root: string): string[] {
  const routines = db.prepare("SELECT name, prompt, prompt_file FROM routines WHERE root = ? AND handler != 'rhythm' ORDER BY id").all(root) as { name: string; prompt: string; prompt_file: string }[];
  return [
    ...installedSkills(db, root).map((skill) => `skill ${skill.name}: ${skill.description}`),
    ...routines.map((routine) => `routine ${routine.name}: ${routine.prompt || routine.prompt_file}`),
    ...listLessons(db, root, ['active']).map((lesson) => `lesson: ${lesson.text}`),
  ].slice(0, LISTED).map((line) => `- ${flat(line, LISTED_TEXT)}`);
}

export function rhythmBrief(db: DatabaseSync, root: string, now: number): string {
  const { said } = briefedSaid(maskedSaid(db, root, now));
  if (!said.length) return 'No message: answer [].';
  const place = inPlace(db, root);
  const past = pastRequests(db, root).slice(0, LISTED).map((one) => `- proposal ${one.id} (${one.state}): ${flat(one.request || one.name, LISTED_TEXT)}`);
  return [
    ...(place.length ? ['Already in place:', ...place, ''] : []),
    ...(past.length ? ['Already offered to the user, a refusal holding for good:', ...past, ''] : []),
    'The user\'s messages (id, day, time, text):', ...said.map(lineOf),
  ].join('\n');
}

type Group = { ids?: unknown; name?: unknown; request?: unknown; why?: unknown; prompt?: unknown; skill?: unknown; when?: unknown; covered_by?: unknown };

function groupsOf(text: string): Group[] {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('its answer has no JSON array');
  const value = JSON.parse(text.slice(start, end + 1)) as unknown;
  if (!Array.isArray(value)) throw new Error('its answer is not a JSON array');
  return value.filter((one): one is Group => !!one && typeof one === 'object');
}

// What a run read and found: the messages read, out of those that may ask for something, the day of the oldest read; the
// requests that come back, those already offered or covered, those offered now (the ids of the proposals).
export type Tally = { read: number; total: number; since: number | null; found: number; known: number; made: number[] };

// The groups of the agent's answer kept: messages of the user in ROOT, on RHYTHM_MIN days at least, asking for what neither a
// skill, a routine nor a lesson answers and what was never offered. OFFERED_MAX at most are proposed, the most frequent
// first: a routine when most of their days follow a rhythm, else a skill.
export function proposeRepeated(db: DatabaseSync, root: string, answer: string, now: number): Tally {
  const all = maskedSaid(db, root, now);
  const said = new Map(all.map((one) => [one.id, one]));
  const { said: read, total } = briefedSaid(all);
  const values = envValues(root);
  const written = (value: unknown) => maskSecrets(String(value ?? '').trim(), values);
  const groups = groupsOf(answer).map((group) => {
    const messages = [...new Set(Array.isArray(group.ids) ? group.ids.map(Number) : [])].map((id) => said.get(id)).filter((one): one is Said => !!one).sort((a, b) => a.at - b.at);
    return { group, messages, days: new Set(messages.map((one) => pointOf(one.at).day)).size };
  }).filter(({ days }) => days >= RHYTHM_MIN).sort((a, b) => b.days - a.days || b.messages.length - a.messages.length);
  const tally: Tally = { read: read.length, total, since: read.length ? read[0].at : null, found: groups.length, known: 0, made: [] };
  for (const { group, messages, days } of groups) {
    const request = flat(written(group.request), 120);
    if (written(group.covered_by) || pastRequests(db, root).some((past) => sameRequest(past, request, messages))) {
      tally.known++;
      continue;
    }
    if (tally.made.length >= OFFERED_MAX) continue;
    const found = rhythmOf(messages.map((one) => one.at));
    const rhythm = found && found.times.length * 2 > days ? found : null;
    const prompt = written(group.prompt);
    const name = flat(written(group.name), 60).replace(/[\\/]/g, '-');
    const card = rhythm
      ? { kind: 'routine', fields: { name, cron: rhythm.cron, agent: 'claude', model: ROUTINE_MODEL, prompt, request, rhythm: rhythm.label } }
      : { kind: 'skill', fields: { name: written(group.skill) || name, description: written(group.when) || request, body: prompt, request } };
    const seen = rhythm ? messages.filter((one) => rhythm.times.includes(one.at)) : messages.slice(-SOURCE_MAX);
    try {
      if (looksLikeSecret(prompt)) throw new Refused('its text holds a secret');
      if (rhythm) validRoutine({ ...card.fields, root });
      tally.made.push(propose(db, {
        ...card, why: flat(written(group.why), 280) || request || name, root, group: `rhythm@${root}@${now}`,
        source: seen.map((one) => `${stamp(one.at)} ${flat(one.text, 200)}`).join('\n'),
      }, now));
    } catch (error) {
      if (!(error instanceof Invalid || error instanceof Refused)) throw error;
    }
  }
  return tally;
}

// The run in a line, for Settings › Routines: what it read, over which days when they are fewer than the window, what it found.
export function tallySaid(tally: Tally, now: number): RunSaid[] {
  const { read, total, since, found, known, made } = tally;
  const say = (key: string, params: Record<string, string> = {}): RunSaid => ({ key, params });
  if (!read || since === null) return [say('routine.said.nothing')];
  const n = String(read);
  const late = now - since < (RHYTHM_WINDOW_DAYS - QUIET_DAYS) * DAY;
  const said = [
    read < total ? say('routine.said.read_of', { n, total: String(total) }) : read === 1 ? say('routine.said.read_one') : say('routine.said.read', { n }),
    ...(late ? [say('routine.said.since', { date: dateOf(since) })] : []),
  ];
  if (!found) return [...said, say('routine.said.none')];
  said.push(found === 1 ? say('routine.said.found_one') : say('routine.said.found', { n: String(found) }));
  if (made.length) said.push(made.length === 1 ? say('routine.said.offered_one') : say('routine.said.offered', { n: String(made.length) }));
  if (known) said.push(known === 1 ? say('routine.said.known_one') : say('routine.said.known', { n: String(known) }));
  const left = found - known - made.length;
  if (left) said.push(left === 1 ? say('routine.said.left_one') : say('routine.said.left', { n: String(left) }));
  return said;
}

// Each project whose user wrote to its companion RHYTHM_MIN times in the window gets its watch, once. The ids created.
export function seedRhythmWatch(db: DatabaseSync, now: number): number[] {
  // Only a declared project: the messages kept under a path a project left (omac project move) are no project of their own.
  const roots = db.prepare('SELECT root FROM companion_said WHERE at > ? AND root IN (SELECT root FROM project_settings) AND root NOT IN (SELECT root FROM rhythm_watch) GROUP BY root HAVING COUNT(*) >= ?').all(now - RHYTHM_WINDOW_DAYS * DAY, RHYTHM_MIN) as { root: string }[];
  const created: number[] = [];
  for (const { root } of roots) {
    let id: number | null = null;
    try {
      id = saveRoutine(db, { name: WATCH_NAME, root, promptFile: 'rhythm-watch.md', agent: 'claude', model: WATCH_MODEL, cron: WATCH_CRON, handler: 'rhythm' }, now);
      created.push(id);
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
    }
    db.prepare('INSERT INTO rhythm_watch (root, routine_id, at) VALUES (?, ?, ?)').run(root, id, now);
  }
  return created;
}

registerRoutineHandler('rhythm', {
  brief: (db: DatabaseSync, routine: Routine, now: number) => rhythmBrief(db, routine.root, now),
  finish: (db: DatabaseSync, routine: Routine, result: RunResult, now: number) => {
    if (!result.ok) throw new Error(result.reason || 'the run failed');
    return { messageId: null, said: tallySaid(proposeRepeated(db, routine.root, String(result.text ?? ''), now), now) };
  },
  timeoutSeconds: 300,
});

// The routine proposed: accepted, saved as the user left it.
registerProposalKind('routine', {
  title: 'routine',
  key: 'proposal.kind.routine',
  fields: {
    name: { label: 'name', key: 'proposal.field.routine.name', editable: true, required: true },
    cron: { label: 'cron', key: 'proposal.field.routine.cron', editable: true, required: true },
    agent: { label: 'agent', key: 'proposal.field.routine.agent', required: true },
    model: { label: 'model', key: 'proposal.field.routine.model', editable: true },
    prompt: { label: 'prompt', key: 'proposal.field.routine.prompt', editable: true, multiline: true, required: true },
    request: { label: 'request', key: 'proposal.field.routine.request' },
    rhythm: { label: 'rhythm', key: 'proposal.field.routine.rhythm' },
  },
  check: (fields) => {
    try {
      validRoutine({ ...fields, root: '-' });
    } catch (error) {
      if (error instanceof Invalid) throw new Refused(error.message);
      throw error;
    }
    return fields;
  },
  interrupted: async (fields, { db, root }) => {
    const saved = db?.prepare('SELECT id FROM routines WHERE root = ? AND name = ?').get(root, fields.name) as { id: number } | undefined;
    return saved ? { how: 'done', result: `routine ${saved.id} created: ${fields.name} (${fields.cron})` } : { how: 'again' };
  },
  run: async (fields, context) => {
    if (!context.db) throw new Error('no database to save the routine in');
    const id = saveRoutine(context.db, { name: fields.name, root: context.root, prompt: fields.prompt, agent: fields.agent, model: fields.model, cron: fields.cron }, Date.now() / 1000);
    return { ok: true, result: `routine ${id} created: ${fields.name} (${fields.cron})` };
  },
});
