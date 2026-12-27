// omac — the cockpit's verbs the Core runs by one primitive each, without `omac dashboard --act board` (#1382): the git
// reads of a worktree (git-read), an issue's edit (issue-edit, then backlog-sync) and the loop's controls (loop-control).
// FIELDS are the verb's checked fields, as boardValue joins them (packages/base/core/actions.ts). Each answers as board_act answered:
// its code and what it printed.

import type { ActAnswer } from '@omac/agents/agentActs.ts';
import type { PrimAnswer } from '@omac/base/prim.ts';

export type CorePrimitive = (name: 'git-read' | 'issue-edit' | 'backlog-sync' | 'loop-control', args: string[]) => Promise<PrimAnswer>;

export const GIT_READS = new Set(['diff', 'previews', 'activity', 'commit-proposal', 'checkpoints', 'turn-diff', 'turn-files', 'commit-diff']);
export const LOOP_CONTROLS = new Set(['loop-start', 'loop-stop', 'loop-clear', 'loop-approve', 'loop-retry', 'loop-autopilot']);

const said = (answer: PrimAnswer, key: 'text' | 'said'): ActAnswer =>
  answer.outcome === 'done' ? { code: 0, out: String(answer.result[key] ?? '').trim() } : { code: 1, out: answer.error };

// The verb run by its primitive; null for a verb that is not one of these.
export async function coreAct(verb: string, fields: string[], primitive: CorePrimitive): Promise<ActAnswer | null> {
  if (GIT_READS.has(verb)) return said(await primitive('git-read', [verb, ...fields]), 'text');
  if (LOOP_CONTROLS.has(verb)) return said(await primitive('loop-control', [verb, ...fields]), 'said');
  if (verb !== 'edit') return null;
  const edited = await primitive('issue-edit', fields);
  if (edited.outcome !== 'done') return { code: 1, out: edited.error };
  const synced = await primitive('backlog-sync', [fields[0]]);
  return { code: 0, out: synced.outcome === 'done' ? '' : `Edited; the backlog could not be refreshed: ${synced.error || synced.outcome}` };
}
