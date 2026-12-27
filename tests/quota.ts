import assert from 'node:assert/strict';
import { leftPercent, quotaOf, toneOf } from '../packages/cockpit/web/src/quota.ts';

const NOW = Date.parse('2026-10-23T12:00:00Z');
const SESSION = 'Session (5-hour)';
const WEEKLY = 'Weekly (7-day)';
const record = (id: string, limits: any[], extra: any = {}) => ({ id, limits, limitsFetchedAt: NOW - 60000, ...extra });

const full = quotaOf(record('claude', [{ label: SESSION, percent: 0, resetsAt: 'a' }, { label: WEEKLY, percent: 0, resetsAt: 'b' }]), NOW);
assert.equal(leftPercent(full.short), 100);
assert.equal(leftPercent(full.week), 100);
assert.equal(toneOf(full.short!.left), 'ok');
assert.equal(full.stale, false);

const partial = quotaOf(record('claude', [{ label: SESSION, percent: 0.42, resetsAt: 'a' }, { label: WEEKLY, percent: 0.11, resetsAt: 'b' }]), NOW);
assert.equal(leftPercent(partial.short), 58);
assert.equal(leftPercent(partial.week), 89);
assert.equal(partial.short!.resetsAt, 'a');

const low = quotaOf(record('claude-perso', [{ label: SESSION, percent: 0.93, resetsAt: 'a' }, { label: WEEKLY, percent: 0.5, resetsAt: 'b' }]), NOW);
assert.equal(leftPercent(low.short), 7);
assert.equal(toneOf(low.short!.left), 'critical');
assert.equal(toneOf(0.25), 'low');

const exhausted = quotaOf(record('claude', [{ label: SESSION, percent: 1, resetsAt: 'a' }]), NOW);
assert.equal(exhausted.asleep, true);
assert.equal(exhausted.week, null);
assert.equal(quotaOf(record('claude', [{ label: SESSION, percent: 0.4, resetsAt: 'a' }]), NOW).asleep, false);

const old = quotaOf(record('claude', [{ label: SESSION, percent: 0.2, resetsAt: '2020-01-01T00:00:00Z' }], { limitsFetchedAt: NOW - 3600000 }), NOW);
assert.equal(old.stale, true);
assert.equal(old.asleep, false);
assert.equal(leftPercent(old.short), 80);
assert.equal(quotaOf(record('claude', [{ label: SESSION, percent: 0.2, resetsAt: '' }], { limitsStale: true }), NOW).stale, true);

const percents = quotaOf(record('claude', [{ label: SESSION, percent: 42, resetsAt: 'a' }, { label: WEEKLY, percent: 5, resetsAt: 'b' }]), NOW);
assert.equal(leftPercent(percents.short), 58);
assert.equal(leftPercent(percents.week), 95);

const unknown = quotaOf(record('claude', [{ label: SESSION, percent: 'n/a', resetsAt: '' }, { label: WEEKLY, percent: -1, resetsAt: '' }]), NOW);
assert.equal(unknown.short, null);
assert.equal(unknown.week, null);
assert.equal(unknown.asleep, false);
assert.equal(toneOf(null), 'unknown');
assert.equal(leftPercent(null), null);

const modelOnly = quotaOf(record('claude', [{ label: 'Opus Weekly', title: 'Opus Weekly', percent: 0.99, resetsAt: 'x' }]), NOW);
assert.equal(modelOnly.short, null);
assert.equal(modelOnly.week, null);

const absent = quotaOf(undefined, NOW);
assert.equal(absent.short, null);
assert.equal(absent.measuredAt, null);

const claude = quotaOf(record('claude', [{ label: SESSION, percent: 0.1, resetsAt: 'a' }]), NOW);
const perso = quotaOf(record('claude-perso', [{ label: SESSION, percent: 0.9, resetsAt: 'b' }]), NOW);
assert.notEqual(leftPercent(claude.short), leftPercent(perso.short));

console.log('quota ok');
