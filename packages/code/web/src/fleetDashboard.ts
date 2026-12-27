// omac — what the Dashboard (#1768, FleetDashboard.tsx) reads of GET /api/activity/fleet, pure: the Activity card's columns
// stacked by project in its colour order, its axis and its legend, the numbers of the period and their trend on the
// period before, the curves of the numbers, the rows of what was merged, how busy the machines are, each Claude account's
// pace. One source for each figure: Merged is the list of merged pull requests (its length, the Activity card's merges),
// Waiting on you is the To-do count; the Activity's turns are the sum of its columns.

export type LoadTone = 'good' | 'warn' | 'bad' | 'off';

const WARN_FROM = 0.6;
const BAD_FROM = 0.85;

// The colour of a bar: green under 60 %, orange under 85 %, red beyond, grey when the machine is off or says nothing.
export function loadTone(ratio: number | null | undefined, online = true): LoadTone {
  if (!online || ratio === null || ratio === undefined || !Number.isFinite(ratio)) return 'off';
  return ratio < WARN_FROM ? 'good' : ratio < BAD_FROM ? 'warn' : 'bad';
}

export type FleetPeriod = '1h' | 'today' | '7d' | '30d';
export type FleetBucket = { at: number; turns: number; deliveries: number; merges: number; agents: number; projects: Record<string, number> };
export type FleetTotals = { turns: number; deliveries: number; merges: number };
export type MergedPr = { root: string; number: number; title: string; at: number };
export type FleetAnswer = { period: FleetPeriod; buckets: FleetBucket[]; previous: FleetTotals; merged: MergedPr[] };

// A project's name from its root ('' when the turn's task is not known: it keeps its own slice, unnamed).
export type NameOf = (root: string) => string;

// A root's project name: the label the state gives it (its tasks, issues, PRs, repo), else its project's when it is a repo
// of a project whose folder is elsewhere (projects.tsv kind repo, #1526), the folder and its repos sharing one, else its
// folder's name.
export type KnownProject = { root: string; project: string };
export type ProjectRow = { kind?: string; root?: string; project?: string };
export function rootNamer(known: KnownProject[], projects: ProjectRow[]): NameOf {
  const labels = new Map<string, string>();
  for (const one of known) if (one.root && one.project && !labels.has(one.root)) labels.set(one.root, one.project);
  const folder = (root: string) => root.split('/').filter(Boolean).pop() ?? root;
  const owners = new Map<string, string>();
  for (const row of projects) if (row.root && row.project) owners.set(row.root, row.project);
  const byOwner = new Map<string, string>();
  for (const row of projects) {
    const label = row.root ? labels.get(row.root) : undefined;
    if (label && row.project && !byOwner.has(row.project)) byOwner.set(row.project, label);
  }
  return (root) => labels.get(root) ?? byOwner.get(owners.get(root) ?? '') ?? owners.get(root) ?? folder(root);
}

export type Slice = { project: string; count: number };
export type Column = { at: number; count: number; slices: Slice[]; now: boolean; future: boolean };
export type LegendItem = { project: string; total: number };

// The turns of each project over the period, the busiest first; the ones whose project is unknown last.
export function legendOf(buckets: FleetBucket[], nameOf: NameOf): LegendItem[] {
  const totals = new Map<string, number>();
  for (const bucket of buckets) for (const [root, count] of Object.entries(bucket.projects ?? {})) {
    const project = root ? nameOf(root) : '';
    totals.set(project, (totals.get(project) ?? 0) + count);
  }
  return [...totals].map(([project, total]) => ({ project, total })).filter((item) => item.total > 0)
    .sort((a, b) => Number(!a.project) - Number(!b.project) || b.total - a.total || a.project.localeCompare(b.project));
}

// The columns: per bucket its turns as slices in the legend's order (the busiest project at the bottom), the bucket now
// marked, those to come (the rest of today) as future.
export function columnsOf(buckets: FleetBucket[], nameOf: NameOf, now: number): Column[] {
  const order = legendOf(buckets, nameOf).map((item) => item.project);
  const current = buckets.reduce((found, bucket, index) => (bucket.at <= now ? index : found), -1);
  return buckets.map((bucket, index) => {
    const byProject = new Map<string, number>();
    for (const [root, count] of Object.entries(bucket.projects ?? {})) {
      const project = root ? nameOf(root) : '';
      byProject.set(project, (byProject.get(project) ?? 0) + count);
    }
    const slices = order.filter((project) => byProject.get(project)).map((project) => ({ project, count: byProject.get(project) ?? 0 }));
    return { at: bucket.at, count: bucket.turns, slices, now: index === current, future: index > current };
  });
}

// The scale's top: the busiest column, at least 1; its half on the middle line.
export const peakOf = (columns: Column[]) => Math.max(1, ...columns.map((column) => column.count));

// Which columns carry a label under the axis: today the round hours (00h, 06h, 12h, 18h of the browser's day), else every
// few (15 minutes, each of 7 days, each week of 30), and the current one ("now", centred under it); a label too close to
// it, before or after, is dropped: now would cover it.
export function tickIndexes(period: FleetPeriod, columns: Column[]): number[] {
  const step = period === 'today' ? 6 : period === '1h' ? 3 : period === '7d' ? 1 : 7;
  const room = step === 1 ? 1 : Math.max(2, Math.ceil(step / 3));
  const current = columns.findIndex((column) => column.now);
  const marked = (column: Column, index: number) => (period === 'today' ? new Date(column.at * 1000).getHours() % step === 0 : index % step === 0);
  const ticks = columns.flatMap((column, index) => (marked(column, index) && (current < 0 || Math.abs(index - current) >= room) ? [index] : []));
  if (current >= 0) ticks.push(current);
  return ticks.sort((a, b) => a - b);
}

// The period's figures, each from one source so they agree with one another and with the page.
export function figuresOf(answer: FleetAnswer | null) {
  const buckets = answer?.buckets ?? [];
  const sum = (field: 'turns' | 'deliveries') => buckets.reduce((total, bucket) => total + (bucket[field] ?? 0), 0);
  return { merged: answer?.merged?.length ?? 0, turns: sum('turns'), deliveries: sum('deliveries') };
}

// A trend on the period before: +N, −N or the same.
export function trendOf(current: number, previous: number): { delta: number; dir: 'up' | 'down' | 'same' } {
  const delta = current - previous;
  return { delta, dir: delta > 0 ? 'up' : delta < 0 ? 'down' : 'same' };
}

// A curve of 96 × 28 over the values (the buckets up to now): the line's points, the area under it.
export function sparkPoints(values: number[], width = 96, height = 28): { line: string; area: string } | null {
  if (values.length < 2) return null;
  const top = Math.max(1, ...values);
  const points = values.map((value, index) => `${((index / (values.length - 1)) * width).toFixed(1)},${(2 + (1 - value / top) * (height - 4)).toFixed(1)}`);
  return { line: points.join(' '), area: `0,${height} ${points.join(' ')} ${width},${height}` };
}

// A curve's values: the buckets averaged into 8 points at most (from the first), so it reads as a trend, not as noise;
// the last group, shorter, is not a dip.
export function sparkSeries(values: number[], points = 8): number[] {
  if (values.length <= points) return values;
  const size = Math.ceil(values.length / points);
  const sums: number[] = [];
  for (let start = 0; start < values.length; start += size) {
    const group = values.slice(start, start + size);
    sums.push(group.reduce((sum, value) => sum + value, 0) / group.length);
  }
  return sums;
}

// The buckets up to now, for the curves (the rest of today is not yet a zero).
export const pastBuckets = (buckets: FleetBucket[], now: number) => buckets.filter((bucket) => bucket.at <= now);

// The merged pull requests shown, the last first, and how many more.
export function shippedRows(merged: MergedPr[], limit = 10): { rows: MergedPr[]; more: number } {
  const sorted = [...merged].sort((a, b) => b.at - a.at || b.number - a.number);
  return { rows: sorted.slice(0, limit), more: Math.max(0, sorted.length - limit) };
}

export type MachineLoad = { name: string; label: string; online: boolean; load: number | null };

// Who works where: how many machines have an agent at work, and the busiest one online with its load.
export function busiestOf(machines: MachineLoad[], workingOn: string[]): { machines: number; busiest: MachineLoad | null } {
  const busy = new Set(workingOn);
  const busiest = machines.filter((machine) => machine.online && machine.load !== null).sort((a, b) => (b.load ?? 0) - (a.load ?? 0))[0] ?? null;
  return { machines: busy.size, busiest };
}

// An account's weekly pace in points: on time within a point, ahead when it used less than planned, over otherwise.
export function paceOf(gap: number | null | undefined): { kind: 'on_time' | 'ahead' | 'over'; points: number } | null {
  if (gap === null || gap === undefined || !Number.isFinite(gap)) return null;
  const points = Math.round(Math.abs(gap));
  if (points < 1) return { kind: 'on_time', points: 0 };
  return { kind: gap < 0 ? 'ahead' : 'over', points };
}
