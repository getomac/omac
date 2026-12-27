import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sparkSeries, busiestOf, columnsOf, type FleetAnswer, type FleetBucket, figuresOf, legendOf, loadTone, paceOf, pastBuckets, peakOf, rootNamer, shippedRows, sparkPoints, tickIndexes, trendOf } from './fleetDashboard.ts';

const bucket = (at: number, projects: Record<string, number>, extra: Partial<FleetBucket> = {}): FleetBucket =>
  ({ at, turns: Object.values(projects).reduce((sum, n) => sum + n, 0), deliveries: 0, merges: 0, agents: 0, projects, ...extra });
const NAMES: Record<string, string> = { '/p/omac': 'OMA suite', '/p/agence': 'Agence', '/p/agence-2': 'Agence', '/p/lbe': 'La Boutique Éphémère' };
const nameOf = (root: string) => NAMES[root] ?? root;

test('the legend: each project its turns over the period, the busiest first, two roots of one project together, the unknown last', () => {
  const buckets = [bucket(0, { '/p/omac': 3, '/p/agence': 1, '': 2 }), bucket(3600, { '/p/omac': 5, '/p/agence-2': 1, '/p/lbe': 2 })];
  assert.deepEqual(legendOf(buckets, nameOf), [
    { project: 'OMA suite', total: 8 }, { project: 'Agence', total: 2 }, { project: 'La Boutique Éphémère', total: 2 }, { project: '', total: 2 },
  ]);
});

test('the legend names a project, not its folder: its two roots (the folder, its repo) one total (#1779)', () => {
  const projects = [
    { kind: 'declared', root: '/p/oma-suite', project: 'oma-suite' },
    { kind: 'repo', root: '/p/oma-suite/dev/omac', project: 'oma-suite' },
    { kind: 'declared', root: '/p/lbe', project: 'lbe' },
  ];
  const named = rootNamer([{ root: '/p/oma-suite/dev/omac', project: 'OMA suite' }], projects);
  assert.equal(named('/p/oma-suite'), 'OMA suite');
  assert.equal(named('/p/lbe'), 'lbe', 'no label known: its folder');
  assert.equal(named('/elsewhere/shop'), 'shop');
  assert.deepEqual(legendOf([bucket(0, { '/p/oma-suite': 2, '/p/oma-suite/dev/omac': 3, '/p/lbe': 1 })], named), [{ project: 'OMA suite', total: 5 }, { project: 'lbe', total: 1 }]);
});

test('a bucket without its projects (an answer read while the server restarts) is a column without slices, never a crash (#1779)', () => {
  const partial = [{ at: 0, turns: 2, deliveries: 0, merges: 0, agents: 0 } as unknown as FleetBucket];
  assert.deepEqual(legendOf(partial, nameOf), []);
  assert.deepEqual(columnsOf(partial, nameOf, 10)[0].slices, []);
  assert.deepEqual(figuresOf({ period: 'today' } as unknown as FleetAnswer), { merged: 0, turns: 0, deliveries: 0 });
});

test('the columns: stacked in the legend order, the busiest at the bottom, the current hour marked, the rest of today to come', () => {
  const buckets = [bucket(0, { '/p/lbe': 1, '/p/omac': 2 }), bucket(3600, { '/p/omac': 4 }), bucket(7200, {}), bucket(10800, {})];
  const columns = columnsOf(buckets, nameOf, 7300);
  assert.deepEqual(columns[0].slices, [{ project: 'OMA suite', count: 2 }, { project: 'La Boutique Éphémère', count: 1 }]);
  assert.deepEqual(columns.map((column) => [column.count, column.now, column.future]), [[3, false, false], [4, false, false], [0, true, false], [0, false, true]]);
  assert.equal(peakOf(columns), 4);
  assert.equal(peakOf(columnsOf([bucket(0, {})], nameOf, 10)), 1, 'an empty chart keeps a scale');
});

test('the axis, today: 00h, 06h, 12h, 18h by the hour, now under its column, the label next to it dropped (#1779)', () => {
  const midnight = new Date(2026, 11, 10).getTime() / 1000;
  const day = Array.from({ length: 24 }, (_, hour) => bucket(midnight + hour * 3600, {}));
  const at = (hour: number) => tickIndexes('today', columnsOf(day, nameOf, midnight + hour * 3600 + 5));
  assert.deepEqual(at(1), [1, 6, 12, 18], 'at 1 am, now covers 00h');
  assert.deepEqual(at(22), [0, 6, 12, 18, 22], 'as the mockup: 18h and now at 22h');
  assert.deepEqual(at(13), [0, 6, 13, 18]);
  assert.deepEqual(at(18), [0, 6, 12, 18]);
  const shifted = Array.from({ length: 24 }, (_, hour) => bucket(midnight + (hour - 19) * 3600, {}));
  assert.deepEqual(tickIndexes('today', columnsOf(shifted, nameOf, midnight + 3600 + 5)).map((index) => new Date(shifted[index].at * 1000).getHours()), [6, 12, 18, 1],
    'a day that does not start at midnight still marks the round hours');
  const week = Array.from({ length: 7 }, (_, day) => bucket(day * 86400, {}));
  assert.deepEqual(tickIndexes('7d', columnsOf(week, nameOf, 6 * 86400 + 5)), [0, 1, 2, 3, 4, 5, 6]);
});

test('the numbers agree: Merged is the list of merged PRs, the turns the sum of the columns', () => {
  const answer: FleetAnswer = {
    period: 'today',
    buckets: [bucket(0, { '/p/omac': 3 }, { deliveries: 1, merges: 1 }), bucket(3600, { '/p/omac': 2, '': 1 }, { deliveries: 2, merges: 1 })],
    previous: { turns: 2, deliveries: 0, merges: 4 },
    merged: [{ root: '/p/omac', number: 2, title: 'b', at: 3700 }, { root: '/p/omac', number: 1, title: 'a', at: 100 }],
  };
  const figures = figuresOf(answer);
  assert.deepEqual(figures, { merged: 2, turns: 6, deliveries: 3 });
  assert.equal(figures.turns, columnsOf(answer.buckets, nameOf, 4000).reduce((sum, column) => sum + column.count, 0));
  assert.equal(figures.turns, legendOf(answer.buckets, nameOf).reduce((sum, item) => sum + item.total, 0));
  assert.equal(figures.merged, answer.buckets.reduce((sum, one) => sum + one.merges, 0));
  assert.deepEqual(figuresOf(null), { merged: 0, turns: 0, deliveries: 0 });
});

test('a trend on the period before: up, down or the same', () => {
  assert.deepEqual(trendOf(22, 16), { delta: 6, dir: 'up' });
  assert.deepEqual(trendOf(3, 5), { delta: -2, dir: 'down' });
  assert.deepEqual(trendOf(0, 0), { delta: 0, dir: 'same' });
});

test('a curve: the top value at the top, zero at the bottom, none under two points; the rest of today is not drawn', () => {
  assert.deepEqual(sparkPoints([0, 4, 2]), { line: '0.0,26.0 48.0,2.0 96.0,14.0', area: '0,28 0.0,26.0 48.0,2.0 96.0,14.0 96,28' });
  assert.equal(sparkPoints([5]), null);
  assert.deepEqual(sparkSeries([1, 2, 3]), [1, 2, 3]);
  assert.deepEqual(sparkSeries([...Array.from({ length: 21 }, () => 3), 6]), [3, 3, 3, 3, 3, 3, 3, 6], '22 hours in 8 points of 3 hours, the last one shorter');
  assert.deepEqual(pastBuckets([bucket(0, {}), bucket(3600, {}), bucket(7200, {})], 3600).map((one) => one.at), [0, 3600]);
});

test('what was merged: the last first, ten then how many more', () => {
  const merged = Array.from({ length: 13 }, (_, index) => ({ root: '/p/omac', number: 100 + index, title: '', at: 1000 + index }));
  const shown = shippedRows(merged);
  assert.deepEqual([shown.rows.length, shown.rows[0].number, shown.more], [10, 112, 3]);
  assert.deepEqual(shippedRows(merged.slice(0, 2)).more, 0);
});

test('who works where: the machines with an agent at work, the busiest machine online', () => {
  const machines = [
    { name: 'vps', label: 'vps', online: true, load: 0.4 },
    { name: 'ax', label: 'ax-perso', online: true, load: 0.77 },
    { name: 'mac', label: 'mac', online: false, load: 0.99 },
  ];
  assert.deepEqual(busiestOf(machines, ['vps', 'ax', 'ax']), { machines: 2, busiest: machines[1] });
  assert.deepEqual(busiestOf([], []), { machines: 0, busiest: null });
});

test("an account's pace: on time within a point, ahead when under the plan, over beyond it", () => {
  assert.deepEqual(paceOf(0.4), { kind: 'on_time', points: 0 });
  assert.deepEqual(paceOf(-4.2), { kind: 'ahead', points: 4 });
  assert.deepEqual(paceOf(7.6), { kind: 'over', points: 8 });
  assert.equal(paceOf(null), null);
});

test('a bar is green under 60 %, orange under 85 %, red beyond, grey off or unknown', () => {
  assert.deepEqual([0, 0.59, 0.6, 0.849, 0.85, 1].map((ratio) => loadTone(ratio)), ['good', 'good', 'warn', 'warn', 'bad', 'bad']);
  assert.equal(loadTone(0.2, false), 'off');
  assert.equal(loadTone(null), 'off');
});
