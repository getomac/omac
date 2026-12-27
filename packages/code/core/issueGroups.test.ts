import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { MIGRATIONS, migrate, openDatabase } from '@omac/base/db.ts';
import { activeGroups, attachGroup, groupOf, membersToClose, releaseUnstartedGroup, reserveGroup } from './issueGroups.ts';
import { put } from '@omac/base/put.ts';
import { tableRows, tableText } from '@omac/base/store.ts';

const root = '/project';
const backlog = ['12', '13', '14'].map((number) => ({ root, number, started: '0' }));

test('a group reserves all its members atomically and the same action can resume its reservation', () => {
  const db = openDatabase(':memory:');
  reserveGroup(db, root, ['12', '13'], 'first', backlog, [], []);
  reserveGroup(db, root, ['12', '13'], 'first', backlog, [], []);
  assert.deepEqual(groupOf(db, root, '13').map((row) => row.number), ['12', '13']);
  assert.throws(() => reserveGroup(db, root, ['14', '13'], 'second', backlog, [], []), /already belongs/);
  assert.deepEqual(groupOf(db, root, '14'), []);
  assert.throws(() => reserveGroup(db, root, ['12', '12'], 'bad', backlog, [], []));
  assert.throws(() => reserveGroup(db, root, ['14'], 'bad', backlog, [], []));
  db.close();
});

test('closed issues, started tasks, loops and issues of another project cannot be grouped', () => {
  const db = openDatabase(':memory:');
  for (const [issues, tasks, loop] of [
    [backlog.slice(0, 1), [], []],
    [backlog.map((row) => ({ ...row, started: '1' })), [], []],
    [backlog, [{ root, branch: '13-working' }], []],
    [backlog, [], [{ root, number: '13', step: 'queued' }]],
    [backlog.map((row) => ({ ...row, root: '/other' })), [], []],
  ]) {
    assert.throws(() => reserveGroup(db, root, ['12', '13'], 'bad', issues, tasks, loop));
    assert.deepEqual(groupOf(db, root, '12'), []);
  }
  db.close();
});

test('a reservation is released only before its worktree is attached', () => {
  const db = openDatabase(':memory:');
  reserveGroup(db, root, ['12', '13'], 'first', backlog, [], []);
  releaseUnstartedGroup(db, 'first');
  assert.deepEqual(groupOf(db, root, '12'), []);
  reserveGroup(db, root, ['12', '13'], 'second', backlog, [], []);
  attachGroup(db, root, '12', '12-shared', '/worktree');
  releaseUnstartedGroup(db, 'second');
  assert.deepEqual(groupOf(db, root, '13').map((row) => [row.branch, row.path]), [['12-shared', '/worktree'], ['12-shared', '/worktree']]);
  db.close();
});

test('the persisted group feeds the agent, QA, backlog and PR, including after a new process opens it', () => {
  const dir = tempDir('omac-group-');
  const checkout = path.resolve(import.meta.dirname, '..', '..', '..');
  const wt = path.join(dir, 'worktree');
  fs.mkdirSync(wt);
  const db = openDatabase(path.join(dir, 'omac.db'));
  reserveGroup(db, dir, ['12', '13'], 'one', backlog.map((row) => ({ ...row, root: dir })), [], []);
  attachGroup(db, dir, '12', '12-shared', wt);
  db.close();
  const bash = (script: string) => {
    const run = spawnSync('/bin/bash', ['-c', script], { cwd: checkout, encoding: 'utf8', env: { ...process.env, OMAC_HOME: checkout, GROUP_STATE: dir, GROUP_WT: wt } });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    return run.stdout;
  };
  const setup = `source packages/base/lib/core.sh
source packages/code/lib/github.sh
source packages/conversation/lib/lessons.sh
source packages/base/lib/prompts.sh
source packages/code/lib/qa.sh
source packages/base/lib/state.sh
source packages/code/lib/state.sh
state_file() { printf '%s/%s' "$GROUP_STATE" "$1"; }
PROJECT_ROOT="$GROUP_STATE"
PROJECT_PATH="$GROUP_WT"
PROJECT_BRANCH=12-shared
PROJECT_QA_CONTRACT=''
project_state() { state_file "$1"; }
project_id() { echo group; }
github_repo() { echo example/project; }
gh() { printf 'title: Issue %s\\nContext %s\\n' "$3" "$3"; }
issue_attachments_fetch() { :; }
git() { case "$*" in *rev-parse*) echo 12-shared ;; esac; }
proof_report_get() { case "$1" in pr.body) echo 'Fixes #12';; *) return 1;; esac; }
`;
  const prompt = bash(setup + '\ncat "$(issue_prompt 12 Shared 12-shared)"');
  assert.match(prompt, /Context 12/);
  assert.match(prompt, /Context 13/);
  assert.match(prompt, /This task covers issues 12 13 together/);
  const qa = bash(setup + '\nCHECK_URLS=http://localhost:1\nPROJECT_URL_PATH=""\nqa_contract_core() { :; }\nissue_pr_qa() { :; }\nqa_dossier "$GROUP_WT" 12 local http://localhost:1');
  assert.match(qa, /Context 12/);
  assert.match(qa, /Context 13/);
  const body = bash(setup + '\nship_pr_text main 12\nprintf "%s" "$body"');
  assert.match(body, /Closes #13/);
  assert.equal((body.match(/Fixes #12/g) ?? []).length, 1);
  const active = bash(setup + '\nissue_group_core active');
  assert.equal(active, `${dir}\t12-group\n${dir}\t13-group\n`);
  assert.equal(bash(setup + '\nissue_worktree 13'), wt);
  fs.writeFileSync(path.join(dir, 'issues'), '12\tFirst\t-\t-\n13\tSecond\t-\t-\n14\tThird\t-\t-\n');
  put(dir, 'next-demo', '12\n13\n14\n', 1);
  bash(setup + `
gh_login() { echo me; }
state_slug() { echo demo; }
project_worktrees() { :; }
issue_cache() { state_file issues; }
state_backlog "$(printf '%s\\tdemo' "$GROUP_STATE")"
`);
  const updated = openDatabase(path.join(dir, 'omac.db'));
  assert.deepEqual(tableRows(updated, 'backlog').map((row) => [row.number, row.started]), [['12', '1'], ['13', '1'], ['14', '0']]);
  assert.equal(tableText(updated, 'next-demo'), '14\n');
  updated.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the groups in use of every project come in one read, a group whose worktree is gone left out', () => {
  const db = openDatabase(':memory:');
  const other = '/other';
  reserveGroup(db, root, ['12', '13'], 'first', backlog, [], []);
  reserveGroup(db, other, ['5', '6'], 'first', ['5', '6'].map((number) => ({ root: other, number, started: '0' })), [], []);
  attachGroup(db, other, '5', '5-group', '/nowhere/5-group');
  assert.deepEqual(activeGroups(db), ['/project\t12-group', '/project\t13-group']);
  db.close();
});

test('a batch reserves its items todo; a group has no state and closes all its members', () => {
  const db = openDatabase(':memory:');
  reserveGroup(db, root, ['12', '13'], 'first', backlog, [], [], 'batch');
  assert.deepEqual(groupOf(db, root, '12').map((row) => [row.kind, row.state]), [['batch', 'todo'], ['batch', 'todo']]);
  assert.deepEqual(membersToClose(groupOf(db, root, '12')), []);
  db.prepare("UPDATE issue_groups SET state = 'done' WHERE number = '13'").run();
  assert.deepEqual(membersToClose(groupOf(db, root, '12')), ['13']);
  reserveGroup(db, '/other', ['5', '6'], 'second', ['5', '6'].map((number) => ({ root: '/other', number, started: '0' })), [], []);
  assert.deepEqual(groupOf(db, '/other', '5').map((row) => [row.kind, row.state]), [['group', ''], ['group', '']]);
  assert.deepEqual(membersToClose(groupOf(db, '/other', '5')), ['5', '6']);
  db.close();
});

test('a group reserved before the batch migration keeps kind group and no state', () => {
  const dir = tempDir('omac-group-migration-');
  const before = path.join(dir, 'migrations');
  fs.mkdirSync(before);
  const migrations = MIGRATIONS;
  for (const name of fs.readdirSync(migrations).filter((file) => /^[0-9]{3}\.sql$/.test(file) && file < '062.sql')) fs.copyFileSync(path.join(migrations, name), path.join(before, name));
  const file = path.join(dir, 'omac.db');
  const db = openDatabase(file, { migrating: false });
  migrate(db, before);
  db.prepare("INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path) VALUES (?, '12', '12', 0, 'old', '12-shared', '/wt'), (?, '13', '12', 1, 'old', '12-shared', '/wt')").run(root, root);
  migrate(db);
  assert.deepEqual(groupOf(db, root, '13').map((row) => [row.number, row.kind, row.state, row.after, row.at]), [['12', 'group', '', '', 0], ['13', 'group', '', '', 0]]);
  db.close();
});
