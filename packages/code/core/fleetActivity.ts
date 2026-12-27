// omac — the fleet's activity on the Dashboard (#1473, #1768): the agents' turns and the deliveries per bucket over the last
// hour (5 minutes each), today (each hour of the server's local day, those to come at zero), the last 7 or 30 days (a day
// each). A turn is a task's agent_status moving to done (transitions, kept 30 days), counted for the project of its task;
// a delivery a PR opened (task_events); a merge a pull request merged (prs.merged_at), the same
// ones the Dashboard lists as delivered. The same figures over the period before (the hour before, yesterday until the
// same time, the 7 or 30 days before) give the trends. bucketActivity is pure; fleetActivity reads omac.db.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export const PERIODS = ['1h', 'today', '7d', '30d'] as const;
export type Period = (typeof PERIODS)[number];
export type ActivityKind = 'turn' | 'delivery' | 'merge';
export type ActivityEvent = { kind: ActivityKind; at: number; root?: string; key?: string };
// A bucket: its start, its counts, the agents that ended a turn in it, the turns by project root ('' when unknown).
export type ActivityBucket = { at: number; turns: number; deliveries: number; merges: number; agents: number; projects: Record<string, number> };
export type ActivityTotals = { turns: number; deliveries: number; merges: number };
export type MergedPr = { root: string; number: number; title: string; at: number };
export type FleetActivity = { buckets: ActivityBucket[]; previous: ActivityTotals; merged: MergedPr[] };

const isPeriod = (value: string): value is Period => (PERIODS as readonly string[]).includes(value);
export const periodOf = (value: string | null | undefined): Period => (value && isPeriod(value) ? value : 'today');

const localMidnight = (seconds: number) => {
  const day = new Date(seconds * 1000);
  day.setHours(0, 0, 0, 0);
  return day.getTime() / 1000;
};
const daysAfter = (seconds: number, days: number) => {
  const day = new Date(seconds * 1000);
  day.setDate(day.getDate() + days);
  return day.getTime() / 1000;
};
const DAYS: Partial<Record<Period, number>> = { today: 1, '7d': 7, '30d': 30 };

// The starts of the period's buckets (seconds, oldest first) and where the period ends.
export function bucketStarts(period: Period, now: number): { starts: number[]; end: number } {
  if (period === '1h') {
    const current = Math.floor(now / 300) * 300;
    return { starts: Array.from({ length: 12 }, (_, index) => current - (11 - index) * 300), end: current + 300 };
  }
  const midnight = localMidnight(now);
  if (period !== 'today') {
    const days = DAYS[period] ?? 7;
    return { starts: Array.from({ length: days }, (_, index) => daysAfter(midnight, index - days + 1)), end: daysAfter(midnight, 1) };
  }
  const next = daysAfter(midnight, 1);
  const starts: number[] = [];
  for (let start = midnight; start < next; start += 3600) starts.push(start);
  return { starts, end: next };
}

// The period before, as long and ending at the same point of its own: the hour before, yesterday until now's time, the
// 7 or 30 days before until now's time.
export function previousSpan(period: Period, now: number): { from: number; to: number } {
  const from = bucketStarts(period, now).starts[0];
  if (period === '1h') return { from: from - 3600, to: now - 3600 };
  const days = DAYS[period] ?? 1;
  return { from: daysAfter(from, -days), to: daysAfter(now, -days) };
}

// The events counted in the period's buckets; an empty bucket is there, at zero.
export function bucketActivity(events: ActivityEvent[], period: Period, now: number): ActivityBucket[] {
  const { starts, end } = bucketStarts(period, now);
  const buckets: ActivityBucket[] = starts.map((at) => ({ at, turns: 0, deliveries: 0, merges: 0, agents: 0, projects: {} }));
  const agents = starts.map(() => new Set<string>());
  for (const event of events) {
    if (event.at < starts[0] || event.at >= end || event.at > now) continue;
    let index = starts.length - 1;
    while (index > 0 && starts[index] > event.at) index -= 1;
    const bucket = buckets[index];
    if (event.kind === 'turn') {
      bucket.turns += 1;
      const root = event.root ?? '';
      bucket.projects[root] = (bucket.projects[root] ?? 0) + 1;
      if (event.key) agents[index].add(event.key);
    } else if (event.kind === 'delivery') bucket.deliveries += 1;
    else bucket.merges += 1;
  }
  buckets.forEach((bucket, index) => (bucket.agents = agents[index].size));
  return buckets;
}

export function totalsOf(events: ActivityEvent[], from: number, to: number): ActivityTotals {
  const totals: ActivityTotals = { turns: 0, deliveries: 0, merges: 0 };
  for (const event of events) {
    if (event.at < from || event.at > to) continue;
    if (event.kind === 'turn') totals.turns += 1;
    else if (event.kind === 'delivery') totals.deliveries += 1;
    else totals.merges += 1;
  }
  return totals;
}

// A task's folder to its project root: the tasks known (their row, their events), a root itself, else the worktree's
// folder ~/.omac/worktrees/<project_id>/<branch>, project_id being the root's folder name, or followed by the first six
// characters of the sha256 of its real path when two projects share that name (project_id, packages/base/lib/project.sh).
export function projectRootResolver(known: Map<string, string>, roots: string[]): (key: string) => string {
  const byId = new Map<string, string>();
  for (const root of roots) {
    const name = path.basename(root);
    let real = root;
    try {
      real = fs.realpathSync(root);
    } catch {}
    byId.set(`${name}-${createHash('sha256').update(real).digest('hex').slice(0, 6)}`, root);
    if (!byId.has(name)) byId.set(name, root);
  }
  const rootSet = new Set(roots);
  return (key) => {
    const found = known.get(key);
    if (found) return found;
    if (rootSet.has(key)) return key;
    const id = /\/\.omac\/worktrees\/([^/]+)\//.exec(key)?.[1];
    return (id && byId.get(id)) || '';
  };
}

const isoAt = (seconds: number) => new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function fleetActivity(db: DatabaseSync, period: Period, now: number): FleetActivity {
  const since = Math.min(bucketStarts(period, now).starts[0], previousSpan(period, now).from);
  const known = new Map<string, string>();
  for (const row of db.prepare("SELECT key, json_extract(data, '$.root') AS root FROM state_rows WHERE domain = 'tasks'").all()) if (row.root) known.set(String(row.key), String(row.root));
  for (const row of db.prepare('SELECT DISTINCT path, root FROM task_events').all()) if (row.root && !known.has(String(row.path))) known.set(String(row.path), String(row.root));
  const roots = [...new Set([...known.values(), ...db.prepare('SELECT root FROM repos').all().map((row) => String(row.root))])];
  const rootOf = projectRootResolver(known, roots);
  const turns = db.prepare(`SELECT key, at FROM transitions WHERE domain = 'tasks' AND field = 'agent_status' AND after = 'done' AND at >= ?`).all(since)
    .map((row) => ({ kind: 'turn' as const, at: Number(row.at), key: String(row.key), root: rootOf(String(row.key)) }));
  const delivered = db.prepare("SELECT at FROM task_events WHERE kind = 'pr' AND at >= ?").all(since).map((row) => ({ kind: 'delivery' as const, at: Number(row.at) }));
  // A merged PR's title: its own, else the task's that opened it, else its issue's (the branch starts with its number).
  const prs = db.prepare(`SELECT p.root, p.number, p.merged_at, p.title, p.branch,
      (SELECT e.title FROM task_events e WHERE e.kind = 'pr' AND e.pr = p.number AND e.root = p.root AND e.title != '' LIMIT 1) AS event_title
    FROM prs p WHERE p.state = 'merged' AND p.merged_at >= ? ORDER BY p.merged_at DESC, p.number DESC`).all(isoAt(since));
  const issueTitle = db.prepare('SELECT title FROM issues WHERE root = ? AND number = ?');
  const allMerged = prs.map((row) => {
    const issue = /^(\d+)-/.exec(String(row.branch ?? ''))?.[1];
    const fromIssue = issue ? ((issueTitle.get(row.root, Number(issue)) as { title?: string } | undefined)?.title ?? '') : '';
    return { root: String(row.root), number: Number(row.number), title: String(row.title || row.event_title || fromIssue || row.branch || ''), at: Date.parse(String(row.merged_at)) / 1000 };
  }).filter((row) => Number.isFinite(row.at));
  const merges = allMerged.map((row) => ({ kind: 'merge' as const, at: row.at }));
  const events: ActivityEvent[] = [...turns, ...delivered, ...merges];
  const { starts, end } = bucketStarts(period, now);
  const previous = previousSpan(period, now);
  return {
    buckets: bucketActivity(events, period, now),
    previous: totalsOf(events, previous.from, previous.to),
    merged: allMerged.filter((row) => row.at >= starts[0] && row.at < end && row.at <= now),
  };
}
