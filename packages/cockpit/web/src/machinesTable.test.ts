import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bandOf, barTone, defaultMachine, lateMachines, machineState, panelAgents, poolGap, poolView, workingAgents, workersAlert, type MachineFacts, type PoolOrder, type PoolStatus } from './machinesTable.ts';

const row = (id: string, fields: Partial<MachineFacts> = {}): MachineFacts => ({ id, name: id || 'vps', state: 'online', seenAt: 1000, late: false, blocked: false, ...fields });

test('a bar is green under 65 %, orange from 65 %, red from 85 %', () => {
  const cases: [number | null, string][] = [[0, 'good'], [0.649, 'good'], [0.65, 'warn'], [0.849, 'warn'], [0.85, 'bad'], [1, 'bad'], [null, 'good']];
  for (const [ratio, tone] of cases) assert.equal(barTone(ratio), tone, String(ratio));
});

test('a machine is lost off its heartbeat, loaded from an orange resource or no room, else online', () => {
  assert.equal(machineState({ live: false, gauges: [0.1, 0.1, 0.1], full: false }), 'lost');
  assert.equal(machineState({ live: false, gauges: [0.9], full: true }), 'lost');
  assert.equal(machineState({ live: true, gauges: [0.73, 0.51, 0.71], full: false }), 'loaded');
  assert.equal(machineState({ live: true, gauges: [0.42, 0.15, 0.07], full: true }), 'loaded');
  assert.equal(machineState({ live: true, gauges: [0.42, null, 0.07], full: false }), 'online');
});

test("the panel shows the workspace's machine while it is up, else the first with a problem, else the first", () => {
  const rows = [row('', { state: 'loaded' }), row('ax-perso'), row('vps-annexe'), row('mac-atelier', { state: 'lost', late: true })];
  assert.equal(defaultMachine(rows, 'ax-perso'), 'ax-perso');
  assert.equal(defaultMachine(rows, 'mac-atelier'), '');
  assert.equal(defaultMachine(rows, 'gone'), '');
  assert.equal(defaultMachine([row(''), row('a'), row('b', { late: true })], 'x'), 'b');
  assert.equal(defaultMachine([row(''), row('a')], 'x'), '');
  assert.equal(defaultMachine([], ''), '');
});

const WARN = 96 * 3600;
const NOW = 1000 + 97 * 3600;

test('the band names the machine offline longest past 96 h, since when and where its tasks go; else a blocked one; else nothing', () => {
  const rows = [row(''), row('ax-perso'), row('mac-atelier', { state: 'lost', seenAt: 500 }), row('old', { state: 'lost', seenAt: 0 })];
  assert.deepEqual(bandOf(rows, 'ax-perso', NOW, WARN), { kind: 'lost', id: 'mac-atelier', name: 'mac-atelier', since: 500, goesTo: 'ax-perso' });
  assert.deepEqual(bandOf(rows, 'mac-atelier', NOW, WARN), { kind: 'lost', id: 'mac-atelier', name: 'mac-atelier', since: 500, goesTo: '' });
  assert.deepEqual(bandOf([...rows, row('pc', { state: 'lost', seenAt: 800 })], '', NOW, WARN), { kind: 'lost', id: 'pc', name: 'pc', since: 800, goesTo: '' });
  assert.deepEqual(bandOf([row(''), row('a', { blocked: true })], '', NOW, WARN), { kind: 'blocked', id: 'a', name: 'a' });
  assert.equal(bandOf([row(''), row('a', { late: true }), row('old', { state: 'lost', seenAt: 0 })], '', NOW, WARN), null);
});

test('a machine switched off 2 h ago is only offline: no band, no menu dot, even late; past 96 h it is warned of (#1816)', () => {
  const twoHours = [row(''), row('mac-atelier', { state: 'lost', seenAt: NOW - 2 * 3600, late: true })];
  assert.equal(bandOf(twoHours, 'vps', NOW, WARN), null);
  assert.deepEqual(workersAlert([{ name: 'mac-atelier', seenAt: NOW - 2 * 3600, live: false, late: true }], NOW, WARN), { away: '', late: 0 });
  const days = [row(''), row('mac-atelier', { state: 'lost', seenAt: NOW - 97 * 3600 })];
  assert.deepEqual(bandOf(days, '', NOW, WARN), { kind: 'lost', id: 'mac-atelier', name: 'mac-atelier', since: NOW - 97 * 3600, goesTo: '' });
  assert.deepEqual(workersAlert([{ name: 'mac-atelier', seenAt: NOW - 97 * 3600, live: false, late: false }, { name: 'ax', seenAt: NOW, live: true, late: true }], NOW, WARN), { away: 'mac-atelier', late: 1 });
});

test('Update all names the late machines, those lost on their return', () => {
  assert.deepEqual(lateMachines([row(''), row('a', { late: true }), row('b', { state: 'lost', late: true }), row('c', { blocked: true })]),
    [{ name: 'a', away: false }, { name: 'b', away: true }, { name: 'c', away: false }]);
});

test('a machine counts its tasks, free sessions and companions running, never a companion asleep', () => {
  const agents = [{}, { companion: true }, { companion: true, asleep: true }, { asleep: true }, {}];
  assert.equal(workingAgents(agents), 4);
  assert.equal(workingAgents(Array.from({ length: 19 }, () => ({ companion: true, asleep: true })).concat([{}, {}])), 2);
  assert.equal(workingAgents([]), 0);
});

test("the panel lists the agents at work first, then the companions asleep apart, each in its order", () => {
  const a = { id: 'a' }, b = { id: 'b', companion: true, asleep: true }, c = { id: 'c', companion: true }, d = { id: 'd', companion: true, asleep: true };
  assert.deepEqual(panelAgents([b, a, d, c]), { working: [a, c], asleep: [b, d] });
});


test("a worker's pool: aligning while Align waits, else its last outcome; nothing for an omac from before the pool (#1813)", () => {
  const ok: PoolStatus = { state: 'ok', missing: [], failed: [], kept: [{ item: 'skill impeccable', path: '/h/.claude/skills/impeccable' }, { item: 'skill impeccable', path: '/h/.claude-x/skills/impeccable' }] };
  const failed: PoolStatus = { state: 'failed', missing: ['skill audit-tracking'], failed: [{ item: 'plugin frontend-design@official', reason: 'not found' }], kept: [] };
  const cases: [PoolStatus | null | undefined, PoolOrder | null, string | null][] = [
    [undefined, null, null],
    [null, null, 'never'],
    [ok, null, 'ok'],
    [failed, null, 'failed'],
    [{ ...failed, state: 'missing', failed: [] }, null, 'missing'],
    [failed, { state: 'pending', code: null, out: '' }, 'aligning'],
    [undefined, { state: 'pending', code: null, out: '' }, 'aligning'],
    [failed, { state: 'done', code: 0, out: '' }, 'failed'],
  ];
  for (const [pool, order, state] of cases) assert.equal(poolView(pool, order)?.state ?? null, state, JSON.stringify([pool?.state, order?.state]));
  assert.deepEqual(poolView(ok, null)?.kept, ['skill impeccable'], 'a skill kept in two accounts is said once');
  assert.equal(poolGap(failed), 'frontend-design@official, audit-tracking');
  assert.equal(poolGap(ok), '');
  assert.equal(poolGap(undefined), '');
});
