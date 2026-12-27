import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { readHealth, type Deps } from './health.ts';
import { historyOf, percentile, purge, recordSample, rollup, sampleOf, suggest, summarize, type Sample } from './healthHistory.ts';

const GB = 1073741824;
const DAY = 86400;
const NOW = 100 * DAY;

function withDb(run: (db: ReturnType<typeof openDatabase>) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-health-'));
  const db = openDatabase(path.join(dir, 'omac.db'));
  try {
    run(db);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const sample = (at: number, agents: number, more: Partial<Sample> = {}): Sample => ({
  at, cpuUser: 0.2, cpuSystem: 0.1, load1: 1, load5: agents, cores: 8, ramUsed: agents * GB, ramTotal: 16 * GB, swapUsed: 0, swapTotal: 2 * GB,
  diskUsed: 10 * GB, diskTotal: 100 * GB, agents, stacks: 1, builds: 0, ...more,
});

test('a health reading becomes one sample row', async () => {
  const deps: Deps = {
    platform: 'linux', loadavg: () => [1, 2, 3], cores: () => 4, now: () => 0, pause: async () => {}, totalmem: () => 8 * GB, freemem: () => GB, uptime: () => 1,
    hostname: () => 'box', osName: () => 'x', readFile: () => null, run: async () => null, volumes: async () => [{ path: '/h', total: 100 * GB, free: 40 * GB, id: '1' }],
    agents: () => 3, cpuTimes: () => ({ user: 1, system: 1, total: 4 }),
  };
  const row = sampleOf(await readHealth(deps), 1234.9);
  assert.equal(row.at, 1234);
  assert.equal(row.load5, 2);
  assert.equal(row.agents, 3);
  assert.equal(row.diskUsed, 60 * GB);
  assert.equal(row.ramTotal, 8 * GB);
});

test('percentile is the nearest rank', () => {
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5), 5);
  assert.equal(percentile([], 0.95), null);
});

test('samples older than 7 days are summed up by hour and agents, then deleted', () => {
  withDb((db) => {
    const hour = NOW - 20 * DAY;
    for (let i = 0; i < 60; i++) recordSample(db, sample(hour + i * 60, i < 30 ? 1 : 3, { load5: i < 30 ? 1 : 5 }));
    recordSample(db, sample(NOW - 60, 2));
    assert.equal(rollup(db, NOW), 60);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM health_samples').get() as { n: number }).n, 1);
    const rows = db.prepare('SELECT * FROM health_hours ORDER BY agents').all() as Record<string, number>[];
    assert.equal(rows.length, 2);
    assert.equal(rows[0].agents, 1);
    assert.equal(rows[0].minutes, 30);
    assert.equal(rows[1].load5_max, 5);
    assert.ok(Math.abs(rows[0].cpu_avg - 0.3) < 1e-9);
    assert.equal(rollup(db, NOW), 0);
  });
});

test('the purge drops what is older than 90 days, in both tables', () => {
  withDb((db) => {
    recordSample(db, sample(NOW - 91 * DAY, 1));
    recordSample(db, sample(NOW - DAY, 1));
    db.prepare('INSERT INTO health_hours (hour, agents, minutes) VALUES (?, 1, 60), (?, 1, 60)').run(NOW - 95 * DAY, NOW - 30 * DAY);
    purge(db, NOW);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM health_samples').get() as { n: number }).n, 1);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM health_hours').get() as { n: number }).n, 1);
  });
});

test('the summary mixes raw minutes and hourly rows and groups by agents', () => {
  withDb((db) => {
    for (let i = 0; i < 100; i++) recordSample(db, sample(NOW - i * 60 - 60, 2, { load5: i === 0 ? 9 : 2 }));
    db.prepare('INSERT INTO health_hours (hour, agents, minutes, load5_p95, load5_max, ram_p95, ram_max, cores) VALUES (?, 4, 60, 6, 7, ?, ?, 8)').run(NOW - 40 * DAY, 8 * GB, 9 * GB);
    const week = summarize(db, NOW, 7);
    assert.equal(week.minutes, 100);
    assert.equal(week.overall.load5.max, 9);
    assert.equal(week.byAgents.length, 1);
    const quarter = summarize(db, NOW, 90);
    assert.equal(quarter.minutes, 160);
    assert.deepEqual(quarter.byAgents.map((entry) => entry.agents), [2, 4]);
    assert.equal(quarter.byAgents[1].ram.max, 9 * GB);
    assert.equal(quarter.overall.load5.max, 9);
    assert.equal(summarize(db, NOW, 30).minutes, 100);
  });
});

test('the suggestion extrapolates per agent, adds the margin and rounds to a usual size', () => {
  withDb((db) => {
    for (let i = 0; i < 50; i++) recordSample(db, sample(NOW - i * 60 - 60, 1, { load5: 2, ramUsed: 3 * GB }));
    for (let i = 50; i < 100; i++) recordSample(db, sample(NOW - i * 60 - 60, 3, { load5: 6, ramUsed: 7 * GB }));
    const summary = summarize(db, NOW, 7);
    const suggestion = suggest(summary, 5)!;
    assert.deepEqual(suggestion.targets.map((target) => target.agents), [5, 8]);
    assert.equal(suggestion.targets[0].cpuCores, 10);
    assert.equal(suggestion.targets[0].ramGb, 11);
    assert.equal(suggestion.targets[0].vcpu, 16);
    assert.equal(suggestion.targets[0].ramSizeGb, 16);
    assert.equal(suggestion.targets[1].cpuCores, 16);
    assert.equal(suggestion.targets[1].vcpu, 24);
    assert.equal(suggest(summary, 0)!.targets[0].agents, 3);
    assert.equal(historyOf(db, NOW, 5).windows.length, 3);
  });
});

test('a flat history, or one number of agents, suggests nothing', () => {
  withDb((db) => {
    assert.equal(suggest(summarize(db, NOW, 7), 3), null);
    for (let i = 0; i < 10; i++) recordSample(db, sample(NOW - i * 60 - 60, 2));
    assert.equal(suggest(summarize(db, NOW, 7), 3), null);
  });
});
