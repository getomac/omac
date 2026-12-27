import { tempDir } from './tempdir.ts';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { put } from './put.ts';
import { CANONICAL, removeProjections, tableText, transitionsOf } from './store.ts';

const FIXTURES = ['state', 'showcase/state'].map((folder) => path.join(import.meta.dirname, '..', '..', '..', 'tests', 'serve', folder));

const textOf = (dir: string, domain: string) => {
  const db = openDatabase(path.join(dir, 'omac.db'));
  try {
    return tableText(db, domain);
  } finally {
    db.close();
  }
};

test('each cockpit fixture put into omac.db comes back byte for byte, and no file is written beside it (#1378)', () => {
  for (const folder of FIXTURES) {
    const dir = tempDir('omac-put-');
    for (const domain of CANONICAL) {
      const file = path.join(folder, domain + '.tsv');
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf-8');
      put(dir, domain, text, 100);
      assert.equal(textOf(dir, domain), text, `${folder}/${domain}.tsv`);
    }
    assert.deepEqual(fs.readdirSync(dir).filter((name) => !name.startsWith('omac.db')), []);
  }
});

test('the command records the transition with the action that caused it, and refuses another domain', () => {
  const dir = tempDir('omac-put-');
  const run = (domain: string, input: string, env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [path.join(import.meta.dirname, 'put.ts'), domain, dir], { input, encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(run('tasks', 'stage\tpath\ttitle\nworking\t/w/a\tFix\n').status, 0);
  assert.equal(run('tasks', 'stage\tpath\ttitle\nreview\t/w/a\tFix\n', { OMAC_ACTION_ID: 'abc123abc123' }).status, 0);
  assert.equal(textOf(dir, 'tasks'), 'stage\tpath\ttitle\nreview\t/w/a\tFix\n');
  const db = openDatabase(path.join(dir, 'omac.db'));
  assert.deepEqual(transitionsOf(db, 'tasks', '/w/a').map(({ field, after, reason, action }) => [field, after, reason, action]),
    [['', 'working', 'watch', null], ['stage', 'review', 'watch', 'abc123abc123']]);
  assert.equal(run('github', 'x\n').status, 2);
});

test('the files written back before omac.db was the one copy are removed at the start, the other files of the state kept (#1378)', () => {
  const dir = tempDir('omac-put-');
  const old = ['tasks.tsv', 'loop.tsv', 'anomalies.tsv', 'next-shop.tsv', 'stack-held', 'agent-since', 'tasks.tsv.123.0a1b2c3d.put'];
  const kept = ['projects.tsv', 'github.tsv', 'issues-_w_shop.tsv', 'next-shop.tsv.lock', 'omac.db', 'serve.token'];
  for (const name of [...old, ...kept]) fs.writeFileSync(path.join(dir, name), 'x\n');
  assert.deepEqual(removeProjections(dir), [...old].sort());
  assert.deepEqual(fs.readdirSync(dir).sort(), [...kept].sort());
});

test('two writers at once both take, the last one standing', async () => {
  const dir = tempDir('omac-put-');
  put(dir, 'tasks', 'stage\tpath\nworking\t/w/a\n', 100);
  const write = (stage: string) => new Promise<number | null>((resolve) => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, 'put.ts'), 'tasks', dir], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('close', resolve);
    child.stdin.end(`stage\tpath\n${stage}\t/w/a\n`);
  });
  const codes = await Promise.all(['review', 'merge', 'cleanup', 'toi', 'idle'].map(write));
  assert.deepEqual(codes, [0, 0, 0, 0, 0]);
  assert.match(textOf(dir, 'tasks'), /^stage\tpath\n(review|merge|cleanup|toi|idle)\t\/w\/a\n$/);
});

test('the domains without a header line and the anomalies come back byte for byte, with their transitions', () => {
  const dir = tempDir('omac-put-');
  const files: [string, string, string][] = [
    ['agent-since', 'agent-since', 'w-12\tworking\t1700\t1700\nw-13\tdone\t1690\t\n'],
    ['agent-seen', 'agent-seen', 'w-12\t1710\n'],
    ['pr-needs', 'pr-needs', '/w/shop#4\tci\n'],
    ['ci-fixes', 'ci-fixes', '/w/shop#4\t1\n'],
    ['attention-told', 'attention-told', '/w/shop/4\tplan\n'],
    ['next-shop', 'next-shop.tsv', '12\n7\n'],
    ['anomalies', 'anomalies.tsv', 'kind\tkey\tproject\tfirst\tlast\tcount\tevidence\tstatus\nbase-ci\t/w/shop\tshop\t1\t2\t1\tred\topen\n'],
  ];
  for (const [domain, file, text] of files) {
    put(dir, domain, text, 100);
    assert.equal(textOf(dir, domain), text, file);
  }
  put(dir, 'pr-needs', '/w/shop#4\tconflicts\n', 200);
  put(dir, 'next-shop', '', 200);
  assert.equal(textOf(dir, 'next-shop'), '');
  const db = openDatabase(path.join(dir, 'omac.db'));
  assert.deepEqual(transitionsOf(db, 'pr-needs', '/w/shop#4').map(({ field, before, after }) => [field, before, after]),
    [['', null, 'ci'], ['need', 'ci', 'conflicts']]);
  assert.deepEqual(transitionsOf(db, 'next-shop', '12').map(({ before, after }) => [before, after]), [[null, ''], ['', null]]);
});
