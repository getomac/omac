// omac — where one task stands, in one compact object (#1140): what the orchestrator reads with the MCP tool
// task_summary instead of the raw rows or the whole conversation. Only omac.db and the tasks rows: no GitHub, no model.

import type { DatabaseSync } from 'node:sqlite';
import { failedOf } from './digest.ts';
import { factsOf } from '@omac/conversation/facts.ts';
import { heldRecent } from '@omac/agents/held.ts';
import { overlaps, overlapsOf } from './overlap.ts';
import { tableRows } from '@omac/base/store.ts';
import type { Row } from '@omac/base/state.ts';

const value = (text: string | undefined) => (text === undefined || text === '-' ? '' : text);
const count = (text: string | undefined) => Number(value(text)) || 0;

export function taskSummary(db: DatabaseSync, tasks: Row[], path: string) {
  const row = tasks.find((task) => task.path === path);
  if (!row) return null;
  const facts = tableRows(db, 'task-facts');
  const own = facts.find((fact) => fact.path === path);
  return {
    path,
    project: value(row.project),
    issue: value(row.issue),
    title: value(row.title),
    stage: value(row.stage),
    agent: value(row.agent),
    agent_status: value(row.agent_status),
    report: { status: value(row.report), summary: value(own?.summary) },
    asks: value(row.asks),
    pr: value(row.pr),
    pr_url: value(row.pr_url),
    ci: value(row.ci),
    ci_failed: row.ci === 'fail' ? failedOf(db, row) : '',
    review: value(row.review),
    mergeable: value(row.mergeable),
    commits_ahead: count(row.ahead),
    unpushed: count(row.unpushed),
    modified: value(row.dirty) === '1',
    messages: heldRecent(db, path).map((held) => ({ id: held.id, state: held.state, text: held.text, at: held.at, receipt: held.receipt })),
    next: { attention: value(row.attention), actor: value(row.attention_actor) },
    same_files: overlapsOf(overlaps(facts.filter((fact) => fact.root === row.root)), path),
    agent_facts: factsOf(db, path).map((fact) => ({ text: fact.text, at: fact.at, told: fact.told_at !== null })),
  };
}
