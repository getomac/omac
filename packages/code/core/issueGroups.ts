import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { openDatabase, transaction } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import type { Row } from '@omac/base/store.ts';

const IssueNumber = z.string().regex(/^[1-9][0-9]*$/);
export const GroupNumbers = z.array(IssueNumber).min(2).max(50)
  .refine((numbers) => new Set(numbers).size === numbers.length, 'choose distinct issues');

export type GroupKind = 'group' | 'batch';
export type Member = {
  root: string; number: string; primary_number: string; position: number; action: string; branch: string; path: string;
  kind: GroupKind; state: string; after: string; base: string; head: string; summary: string; question: string; answer: string; at: number;
};

export function groupOf(db: DatabaseSync, root: string, number: string): Member[] {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'issue_groups'").get()) return [];
  return db.prepare(`SELECT * FROM issue_groups WHERE root = ? AND primary_number =
    (SELECT primary_number FROM issue_groups WHERE root = ? AND number = ?) ORDER BY position`).all(root, root, number) as Member[];
}

// The task (root#N) a worker runs in the worktree PATH of that machine (task_leases), '' when none: such a worktree is in use
// though it is not on this one (#1256).
export function leasedTask(db: DatabaseSync, path: string): string {
  if (!path || !db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'task_leases'").get()) return '';
  return (db.prepare("SELECT task FROM task_leases WHERE path = ? AND worker != 'local'").get(path) as { task: string } | undefined)?.task ?? '';
}
const worktreeInUse = (db: DatabaseSync, path: string) => !path || fs.existsSync(path) || leasedTask(db, path) !== '';

// Why NUMBER cannot join a group or a batch of ROOT: not an open issue of the backlog, a task or a loop already on it, or a
// member of a group still in use. A member of a group whose worktree is gone is freed (its rows removed) on the way.
function refuseMember(db: DatabaseSync, root: string, number: string, backlog: Row[], tasks: Row[], loop: Row[]) {
  const issue = backlog.find((row) => row.root === root && row.number === number);
  if (!issue || issue.started === '1') throw new Error(`#${number} is not an available open issue`);
  if (tasks.some((row) => row.root === root && row.main !== '1' && (row.issue === number || row.branch?.startsWith(number + '-')))
    || loop.some((row) => row.root === root && row.number === number && row.step !== 'done')) throw new Error(`#${number} is already in progress`);
  const group = groupOf(db, root, number);
  if (group.length) {
    if (worktreeInUse(db, group[0].path)) throw new Error(`#${number} already belongs to a group`);
    db.prepare('DELETE FROM issue_groups WHERE root = ? AND primary_number = ?').run(root, group[0].primary_number);
  }
}

// A batch's items start `todo` (docs/BATCH.md § 1); a group's members have no state.
export function reserveGroup(db: DatabaseSync, root: string, input: string[], action: string, backlog: Row[], tasks: Row[], loop: Row[], kind: GroupKind = 'group') {
  const numbers = GroupNumbers.parse(input);
  transaction(db, () => {
    const existing = groupOf(db, root, numbers[0]);
    if (existing.length && existing[0].action === action && existing[0].kind === kind && existing.map((row) => row.number).join(' ') === numbers.join(' ')) return;
    for (const number of numbers) refuseMember(db, root, number, backlog, tasks, loop);
    const insert = db.prepare('INSERT INTO issue_groups (root, number, primary_number, position, action, kind, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const at = kind === 'batch' ? Math.trunc(Date.now() / 1000) : 0;
    numbers.forEach((number, position) => insert.run(root, number, numbers[0], position, action, kind, kind === 'batch' ? 'todo' : '', at));
  });
}

// An issue added to the batch of PRIMARY, `todo` after its last item, with the refusals of a reservation (verb `batch-item add`).
export function addToBatch(db: DatabaseSync, root: string, primary: string, number: string, backlog: Row[], tasks: Row[], loop: Row[]) {
  IssueNumber.parse(number);
  transaction(db, () => {
    const batch = groupOf(db, root, primary);
    if (!batch.length || batch[0].kind !== 'batch') throw new Error(`#${primary} is not in a batch`);
    if (batch.some((row) => row.number === number)) throw new Error(`#${number} already belongs to a group`);
    refuseMember(db, root, number, backlog, tasks, loop);
    const last = batch[batch.length - 1];
    db.prepare(`INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path, kind, state, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'batch', 'todo', ?)`).run(root, number, last.primary_number, last.position + 1, last.action, last.branch, last.path, Math.trunc(Date.now() / 1000));
  });
}

export function releaseUnstartedGroup(db: DatabaseSync, action: string) {
  db.prepare("DELETE FROM issue_groups WHERE action = ? AND path = ''").run(action);
}

export function attachGroup(db: DatabaseSync, root: string, number: string, branch: string, path: string) {
  db.prepare('UPDATE issue_groups SET branch = ?, path = ? WHERE root = ? AND primary_number = ?').run(branch, path, root, number);
}

export function forgetGroup(db: DatabaseSync, worktree: string) {
  db.prepare('DELETE FROM issue_groups WHERE path = ?').run(worktree);
}

// The members a PR closes and the clean closes: every member of a group, only the `done` items of a batch (a skipped or
// blocked item is neither cited in `Closes` nor closed).
export function membersToClose(group: Member[]): string[] {
  return group.filter((row) => row.kind !== 'batch' || row.state === 'done').map((row) => row.number);
}

// `root<TAB>N-group` of each group still in use, every project at once: the backlog counts its members as started
// (#1038: one process for all the projects of a pass).
export function activeGroups(db: DatabaseSync): string[] {
  const members = db.prepare('SELECT * FROM issue_groups ORDER BY root, primary_number, position').all() as Member[];
  return members.filter((member) => worktreeInUse(db, member.path)).map((member) => `${member.root}\t${member.number}-group`);
}

if (runAsCommand(import.meta)) {
  const [dir, command, root, number, branch, worktree] = process.argv.slice(2);
  const db = openDatabase(`${dir}/omac.db`);
  try {
    if (command === 'attach') attachGroup(db, root, number, branch, worktree);
    else if (command === 'forget') forgetGroup(db, root);
    else if (command === 'numbers') {
      const group = groupOf(db, root, number);
      console.log((group.length && (!branch || group[0].branch === branch) ? group.map((row) => row.number) : [number]).join(' '));
    } else if (command === 'closes') {
      const group = groupOf(db, root, number);
      console.log((group.length && (!branch || group[0].branch === branch) ? membersToClose(group) : [number]).join(' '));
    } else if (command === 'worktree') {
      const group = groupOf(db, root, number);
      if (group[0]?.path && fs.existsSync(group[0].path)) console.log(group[0].path);
    } else if (command === 'active') {
      for (const line of activeGroups(db)) console.log(line);
    } else throw new Error('unknown issue group command');
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
