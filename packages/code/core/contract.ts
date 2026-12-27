// omac — `node packages/code/core/contract.ts STATE_DIR PATH ACTION` (#810): the acceptance contract of a task, written by its agent
// before the code (omac report --status contract), agreed by a read-only QA run (omac qa contract) and frozen from then
// on. The contract is acceptance.json in the task's proof folder and a copy in omac.db (qa_contracts), which the file is
// checked against. Only a QA verdict flips a criterion's passes (packages/code/core/qa.ts). Actions, the JSON on stdin:
//   write FILE   the agent's criteria, stored as written (state written)
//   answer       the QA's answer: prints « agreed », « amend » or « blocked », then the words for the agent
//   guard [require]   the file back to the agreed copy if it was edited (exit 1); require: exit 3 unless agreed
//   show         the agreed criteria, one line each, for the QA's dossier
//   reopen       the user lifts the freeze (state blocked): the agent writes the contract again and a QA run checks it again
// Exit 0 done, 1 refused (the reason on stderr, nothing written), 2 PATH is not a task of omac with an issue, 3 not agreed.

import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { tableRows } from '@omac/base/store.ts';

export class NoTask extends Error {}
export class Invalid extends Error {}

const uniqueIds = (list: { id: string }[]) => new Set(list.map((one) => one.id)).size === list.length;
const entry = z.strictObject({ id: z.string().min(1), criterion: z.string().min(1), how: z.string().min(1) });

export const ContractSchema = z.array(entry.extend({ passes: z.boolean() })).min(1).refine(uniqueIds, 'ids must be unique');
export const DraftSchema = z.array(entry.extend({ passes: z.literal(false).default(false) })).min(1).refine(uniqueIds, 'ids must be unique');
export const AnswerSchema = z.strictObject({
  answer: z.enum(['agree', 'amend']),
  missing: z.array(z.strictObject({ criterion: z.string().min(1), how: z.string().min(1) })),
  wrong: z.array(z.strictObject({ id: z.string().min(1), problem: z.string().min(1) })),
  summary: z.string(),
});
export type Contract = z.infer<typeof ContractSchema>;

export type ContractRow = { path: string; root: string; number: number; file: string; contract: string; state: 'written' | 'agreed' | 'blocked'; amends: number; ts: number; answer: string };

export const contractOf = (db: DatabaseSync, worktree: string) =>
  db.prepare('SELECT * FROM qa_contracts WHERE path = ?').get(worktree) as ContractRow | undefined;

const text = (issues: z.core.$ZodIssue[]) => issues.map((issue) => `${issue.path.join('.') || 'contract'}: ${issue.message}`).join('; ');

function parse<T>(schema: z.ZodType<T>, raw: string): T {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new Invalid(`not JSON: ${(error as Error).message}`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Invalid(text(parsed.error.issues));
  return parsed.data;
}

const pretty = (contract: Contract) => JSON.stringify(contract, null, 2) + '\n';

export function writeContract(stateDir: string, worktree: string, file: string, raw: string, at: number): Contract {
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    const task = tableRows(db, 'tasks').find((row) => row.path === worktree);
    const number = Number(task?.issue);
    if (!task || !Number.isInteger(number)) throw new NoTask(`no task with an issue on ${worktree}`);
    const draft = parse(DraftSchema, raw);
    const stored = contractOf(db, worktree);
    if (stored?.state === 'agreed') throw new Invalid('the contract is agreed and frozen: propose a change with omac report --status blocked');
    if (stored?.state === 'written') {
      const dropped = (JSON.parse(stored.contract) as Contract).filter((one) => !draft.some((kept) => kept.id === one.id)).map((one) => one.id);
      if (dropped.length) throw new Invalid(`a criterion is never dropped: put back ${dropped.join(', ')}`);
    }
    fs.writeFileSync(file, pretty(draft));
    db.prepare(`INSERT INTO qa_contracts (path, root, number, file, contract, state, amends, ts, answer) VALUES (?, ?, ?, ?, ?, 'written', ?, ?, '')
      ON CONFLICT (path) DO UPDATE SET file = excluded.file, contract = excluded.contract, state = 'written', amends = excluded.amends, ts = excluded.ts, answer = ''`)
      .run(worktree, task.root, number, file, JSON.stringify(draft), stored?.state === 'written' ? stored.amends : 0, at);
    return draft;
  } finally {
    db.close();
  }
}

export type Outcome = { outcome: 'agreed' | 'amend' | 'blocked'; words: string };

const missingLine = (one: { id: string; criterion: string; how: string }) => `- ${one.id}: ${one.criterion} (how: ${one.how})`;

export function recordAnswer(stateDir: string, worktree: string, raw: string, at: number): Outcome {
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    const row = contractOf(db, worktree);
    if (!row || row.state !== 'written') throw new NoTask(`no contract waiting for an answer on ${worktree}`);
    const answer = parse(AnswerSchema, raw);
    const contract = JSON.parse(row.contract) as Contract;
    const unknown = answer.wrong.filter((one) => !contract.some((kept) => kept.id === one.id)).map((one) => one.id);
    if (unknown.length) throw new Invalid(`not criteria of the contract: ${unknown.join(', ')}`);
    const said = (outcome: string, added: string[]) => JSON.stringify({ outcome, summary: answer.summary, wrong: answer.wrong, added, at });
    if (answer.answer === 'agree') {
      db.prepare("UPDATE qa_contracts SET state = 'agreed', ts = ?, answer = ? WHERE path = ?").run(at, said('agreed', []), worktree);
      return { outcome: 'agreed', words: answer.summary };
    }
    if (!answer.missing.length && !answer.wrong.length) throw new Invalid('amend: say what is missing or wrong');
    const next = contract.length;
    const added = answer.missing.map((one, i) => ({ id: `q${next + i + 1}`, ...one, passes: false }));
    const amended = [...contract, ...added];
    fs.writeFileSync(row.file, pretty(amended));
    const amends = row.amends + 1;
    const blocked = amends >= 2;
    db.prepare('UPDATE qa_contracts SET contract = ?, state = ?, amends = ?, ts = ?, answer = ? WHERE path = ?')
      .run(JSON.stringify(amended), blocked ? 'blocked' : 'written', amends, at, said(blocked ? 'blocked' : 'amend', added.map((one) => one.id)), worktree);
    const words = [
      ...answer.wrong.map((one) => `- ${one.id} is wrong: ${one.problem}`),
      ...(added.length ? ['Added by the QA, keep them:', ...added.map(missingLine)] : []),
    ].join('\n');
    return { outcome: blocked ? 'blocked' : 'amend', words };
  } finally {
    db.close();
  }
}

export function reopenContract(stateDir: string, worktree: string, at: number) {
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    const row = contractOf(db, worktree);
    if (row?.state !== 'agreed') throw new Invalid('no agreed contract to reopen');
    db.prepare("UPDATE qa_contracts SET state = 'blocked', amends = 0, ts = ? WHERE path = ?").run(at, worktree);
  } finally {
    db.close();
  }
}

export type Guard = 'ok' | 'restored' | 'missing';

export function guardContract(db: DatabaseSync, worktree: string, require = false): Guard {
  const row = contractOf(db, worktree);
  if (!row || row.state !== 'agreed') return require ? 'missing' : 'ok';
  let same = false;
  try {
    same = JSON.stringify(JSON.parse(fs.readFileSync(row.file, 'utf8'))) === JSON.stringify(JSON.parse(row.contract));
  } catch {
    same = false;
  }
  if (same) return 'ok';
  fs.writeFileSync(row.file, pretty(JSON.parse(row.contract)));
  return 'restored';
}

export function agreedCriteria(stateDir: string, worktree: string): string {
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    const row = contractOf(db, worktree);
    if (row?.state !== 'agreed') return '';
    return (JSON.parse(row.contract) as Contract).map(missingLine).join('\n');
  } finally {
    db.close();
  }
}

export function markPassed(db: DatabaseSync, worktree: string, status: Map<string, string>) {
  const row = contractOf(db, worktree);
  if (row?.state !== 'agreed') return;
  const contract = (JSON.parse(row.contract) as Contract).map((one) => (status.has(one.id) ? { ...one, passes: status.get(one.id) === 'ok' } : one));
  fs.writeFileSync(row.file, pretty(contract));
  db.prepare('UPDATE qa_contracts SET contract = ? WHERE path = ?').run(JSON.stringify(contract), worktree);
}

if (runAsCommand(import.meta)) {
  const [stateDir, worktree, action, argument] = process.argv.slice(2);
  const real = worktree && fs.existsSync(worktree) ? fs.realpathSync(worktree) : worktree;
  const fail = (error: unknown) => {
    console.error(`omac contract: ${(error as Error).message}`);
    process.exitCode = error instanceof NoTask ? 2 : 1;
  };
  try {
    if (!stateDir || !worktree) {
      console.error('usage: contract.ts STATE_DIR PATH write FILE | answer | guard [require] | show | reopen');
      process.exitCode = 2;
    } else if (action === 'write' && argument) {
      writeContract(stateDir, real, argument, fs.readFileSync(0, 'utf-8'), Date.now() / 1000);
    } else if (action === 'answer') {
      const { outcome, words } = recordAnswer(stateDir, real, fs.readFileSync(0, 'utf-8'), Date.now() / 1000);
      console.log(`${outcome}\n${words}`);
    } else if (action === 'guard') {
      const db = openDatabase(`${stateDir}/omac.db`);
      try {
        const result = guardContract(db, real, argument === 'require');
        if (result === 'restored') {
          console.error('omac contract: acceptance.json was edited after the agreement: restored. A change is proposed with omac report --status blocked.');
          process.exitCode = 1;
        } else if (result === 'missing') {
          process.exitCode = 3;
        }
      } finally {
        db.close();
      }
    } else if (action === 'reopen') {
      reopenContract(stateDir, real, Date.now() / 1000);
    } else if (action === 'show') {
      console.log(agreedCriteria(stateDir, real));
    } else {
      console.error('usage: contract.ts STATE_DIR PATH write FILE | answer | guard [require] | show | reopen');
      process.exitCode = 2;
    }
  } catch (error) {
    fail(error);
  }
}
