import type { Task } from '../types.ts';
import { demoData, worstTask } from './worstCase.ts';

// A task row as the state serves it, for the demos: every column of tasks.tsv, empty unless the demo says otherwise.
const TASK_COLUMNS = ['stage', 'project', 'root', 'path', 'branch', 'issue', 'title', 'agent', 'agent_status', 'since', 'pane', 'ahead', 'added', 'removed', 'dirty', 'pr', 'pr_url', 'ci', 'review',
  'mergeable', 'draft', 'port', 'unpushed', 'upstream', 'main', 'asks', 'orchestrator', 'fresh', 'front', 'signin', 'dev', 'env', 'envs', 'held', 'report', 'source', 'base', 'checks', 'admin',
  'pages', 'head', 'pr_head', 'paused', 'stream', 'mode'];

export const DEMO_AT = 1793400000;

// On /demo?data=worst (worstCase.ts) the same task carries the worst values a real cockpit holds.
export const demoTask = (fields: Record<string, string> & { path: string; stage: string }): Task => {
  const task: Task = {
    ...Object.fromEntries(TASK_COLUMNS.map((column) => [column, ''])),
    project: 'shop', root: '/omac-demo/shop', agent: 'claude', since: String(DEMO_AT), ahead: '0', added: '0', removed: '0', dirty: '0', unpushed: '0', upstream: '0', main: '0',
    orchestrator: '0', fresh: '0', env: 'local', mode: 'code',
    ...fields,
  };
  return demoData() === 'worst' ? worstTask(task) : task;
};
