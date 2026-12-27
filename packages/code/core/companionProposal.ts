// omac — work handed to the companion of a project (#1751): the kind companion of the agents' proposals (agentProposals.ts).
// The incoming triage (or any agent) names the project, among those declared with a companion (companionProjects, the one
// list the preparation's brief shows too), and writes the request for it: what is asked, the constraints quoted, the
// source's link. Accepted, omac sends it to that companion the way companion_tell does (queued until its turn ends, the
// companion started if it sleeps); it does the work and answers on the source through its own cards. The agent that
// proposed it has nothing left to do: its answer is quiet.

import type { DatabaseSync } from 'node:sqlite';
import { heldSince } from '@omac/agents/held.ts';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { Refused, db, omac } from '@omac/base/state.ts';
import { tableRows } from '@omac/base/store.ts';
import { registerProposalKind, type Interrupted, type ProposalKind } from '@omac/conversation/agentProposals.ts';
import { registerCardView } from '@omac/conversation/companionChannel.ts';
import { companionProjects } from '@omac/conversation/triage.ts';

export type CompanionHands = {
  db: () => DatabaseSync;
  // The worktrees of the tasks, each with its root and whether it is a project's companion.
  tasks: () => Promise<Record<string, unknown>[]>;
  template: () => Promise<string>;
  tell: (path: string, text: string) => Promise<unknown>;
};

const HANDS: CompanionHands = {
  db,
  tasks: async () => tableRows(db(), 'tasks'),
  template: async () => {
    const answer = await omac(['prompts', '--text', 'companion-handoff'], { timeout: 30 });
    if (answer.code !== 0) throw new Error(`prompt companion-handoff: ${answer.out || `exit ${answer.code}`}`);
    return String(answer.stdout ?? answer.out).replace(/\n+$/, '');
  },
  tell: async (path, text) => (await import('./mcpTools.ts')).sendFeedback(path, text),
};

// The project named by its label or its root, among those with a companion; refused otherwise.
export function companionNamed(database: DatabaseSync, given: string): { root: string; label: string } {
  const name = given.trim().replace(/\/+$/, '');
  const projects = companionProjects(database);
  const found = projects.find((one) => one.label === name || one.root === name) ?? projects.find((one) => one.label.toLowerCase() === name.toLowerCase());
  if (!found) throw new Refused(`project: one of the projects with a companion, ${projects.map((one) => one.label).join(', ') || '(none)'}, not ${given}`);
  return found;
}

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);

// Accepted: the request, as the user left it, sent to the companion of the project, once.
export async function runHandoff(fields: Record<string, string>, from: string, hands: CompanionHands = HANDS): Promise<{ ok: boolean; result: string }> {
  const label = fields.label || fields.project;
  const companion = (await hands.tasks()).find((task) => task.orchestrator === '1' && task.root === fields.project);
  if (!companion?.path) return { ok: false, result: `no companion for ${label} any more` };
  const origin = declaredProjects(hands.db()).find((one) => one.root === from)?.label || from;
  const text = fill(await hands.template(), { from: origin, project: label, request: fields.request.trim(), source: fields.source || '(none)' });
  // omac's mark, whatever the prompt says: the companion's chat opens a thread on it (requestIn of launched.ts).
  await hands.tell(String(companion.path), `[omac] Request from the companion of ${origin}:\n\n${text}`);
  return { ok: true, result: `handed to the companion of ${label}` };
}

// Cut by a stop of omac (#1988): handed when the companion's messages have the request; one woken by it leaves no such trace.
async function interruptedHandoff(fields: Record<string, string>, since: number, hands: CompanionHands): Promise<Interrupted> {
  const label = fields.label || fields.project;
  const companion = (await hands.tasks()).find((task) => task.orchestrator === '1' && task.root === fields.project);
  if (companion?.path && heldSince(hands.db(), String(companion.path), fields.request.trim(), since)) return { how: 'done', result: `handed to the companion of ${label}` };
  return { how: 'unknown', result: `look in the chat of the companion of ${label} whether it got the request` };
}

export function companionKind(hands: CompanionHands = HANDS): ProposalKind {
  return {
    title: "work for a project's companion",
    key: 'proposal.kind.companion',
    fields: {
      project: { label: 'project', key: 'proposal.field.companion.project', required: true },
      label: { label: 'project name', key: 'proposal.field.companion.label' },
      request: { label: 'request', key: 'proposal.field.companion.request', editable: true, multiline: true, required: true },
      source: { label: 'source', key: 'proposal.field.companion.source' },
    },
    quiet: true,
    check: (fields) => {
      const { root, label } = companionNamed(hands.db(), fields.project ?? '');
      return { ...fields, project: root, label, request: fields.request.trim() };
    },
    run: (fields, context) => runHandoff(fields, context.root, hands),
    interrupted: (fields, run) => interruptedHandoff(fields, run.answered, hands),
  };
}

registerProposalKind('companion', companionKind());

// The card in a messaging channel (companionChannel.ts): the project by its name, the request to read.
registerCardView('companion', { emoji: '🤝', hidden: () => ['project'] });
