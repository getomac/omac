// omac — what the code brick rewrites when a project or a repo moves (#1528, `omac project move`): its tables keyed by a
// repo's path (repos, PRs, issues, checks, CI, QA, validated .omac.yml, kept environment and its proofs, batches, events), the `ROOT#number` key of a task
// on a worker (task_leases, worker_orders, worker_events), then env-validated.tsv written again. A module of
// packages/base/core/projectMove.ts, named by OMAC_PROJECT_MOVE_MODULES (packages/code/lib/project.sh).

import type { DatabaseSync } from 'node:sqlite';
import type { Column } from '@omac/base/projectMove.ts';
import { projectValidations } from './envtrust.ts';

const paths = (table: string, ...columns: string[]): Column[] => columns.map((column) => ({ table, column, kind: 'path' }));
const tasks = (table: string, ...columns: string[]): Column[] => columns.map((column) => ({ table, column, kind: 'task' }));

export const columns: Column[] = [
  ...paths('repos', 'root'),
  ...paths('prs', 'root'),
  ...paths('issues', 'root'),
  ...paths('checks', 'root'),
  ...paths('ci_results', 'root'),
  ...paths('qa_verdicts', 'root', 'path'),
  ...paths('qa_contracts', 'root', 'path'),
  ...paths('qa_runs', 'path'),
  ...paths('env_validations', 'root'),
  ...paths('env_kept', 'root'),
  ...paths('env_proofs', 'root'),
  ...paths('issue_groups', 'root', 'path'),
  ...paths('harness_experiments', 'root'),
  ...paths('harness_tasks', 'root'),
  ...paths('task_events', 'root', 'path'),
  ...paths('night_tests', 'root'),
  ...paths('task_pilots', 'path', 'task_path'),
  ...tasks('task_pilots', 'task'),
  ...paths('task_launches', 'path', 'task_path'),
  ...tasks('task_launches', 'task'),
  ...paths('thread_places', 'path'),
  ...paths('main_threads_closed', 'path'),
  ...tasks('proposal_dismissals', 'key'),
  ...tasks('task_leases', 'task'),
  ...paths('task_leases', 'path'),
  ...tasks('worker_orders', 'task'),
  ...tasks('worker_events', 'task'),
  ...tasks('worker_starts', 'task'),
];

export function afterMove(db: DatabaseSync, stateDir: string) {
  projectValidations(db, stateDir);
}
