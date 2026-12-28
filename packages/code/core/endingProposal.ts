// omac — the card of a task's end that is no PR to merge (#1852): the kind ending of the agents' proposals
// (agentProposals.ts). The companion, woken by omac at the end of a task (endings.ts), posts it for a task that failed (its
// agent gone, its delivery refused), blocked without a question (a conflict, a CI red twice) or finished without a PR: its
// verdict in one line, what changes for the user, one risk, the detail folded, and the action it recommends, which the
// user may change: relaunch (the text it drafted sent to the task's agent, which starts it when it is gone: the verb
// feedback), close (the task's worktree cleaned up: clean) or abandon (put aside: discard). omac posts its own (end
// silent, action review) when the companion gave no card in time: Ask again sends it the instruction once more.
// A card whose task's end moved since (another end, a new commit) is closed as replaced (#1802).

import type { DatabaseSync } from 'node:sqlite';
import { Refused, db } from '@omac/base/state.ts';
import { tableRows } from '@omac/base/store.ts';
import { registerProposalKind, type Interrupted, type InterruptedRun, type Proposal, type ProposalKind } from '@omac/conversation/agentProposals.ts';
import { checkShort, storedEnding, type Ending } from './endings.ts';
import { projectNamed } from './taskProposal.ts';
import { failedStart, forgetStart, keepFailedStart, type WorkerStart } from './workerStarts.ts';

export const ENDING_ENDS = ['failed', 'blocked', 'finished', 'silent'] as const;
export const ENDING_ACTIONS = ['relaunch', 'close', 'abandon', 'review'] as const;
const DEFAULT_ACTION: Record<string, string> = { failed: 'relaunch', blocked: 'relaunch', finished: 'close', silent: 'review' };
const RELAUNCH_TEXT = 'Pick the task up where it stopped and finish it.';

export type EndingHands = {
  db: () => DatabaseSync;
  // A cockpit verb run as the cockpit runs it: its output, or an error.
  verb: (name: string, args: string[]) => Promise<string>;
  tasks: () => Record<string, string>[];
  // TEXT sent to the agent at PATH (queued until its turn ends, the agent started when it sleeps).
  tell: (path: string, text: string) => Promise<unknown>;
  template: () => Promise<string>;
  // A start that failed on its worker, asked again as it was (#2119).
  again: (start: WorkerStart) => Promise<string>;
};

// The verb and the fields a start was asked with, run as the cockpit runs them: a free session's prompt was kept in base64.
async function startAgain({ verb, args }: WorkerStart): Promise<string> {
  const given = args.map((value, at) => (verb === 'free-start' && at === 1 ? Buffer.from(value, 'base64').toString('utf8') : value || '-'));
  return (await import('./taskProposal.ts')).runVerb(verb, given);
}

const HANDS: EndingHands = {
  db,
  verb: async (name, args) => (await import('./taskProposal.ts')).runVerb(name, args),
  tasks: () => tableRows(db(), 'tasks') as Record<string, string>[],
  tell: async (path, text) => (await import('./mcpTools.ts')).sendFeedback(path, text),
  template: async () => {
    const { omac } = await import('@omac/base/state.ts');
    return (await omac(['prompts', '--text', 'task-ending'])).out;
  },
  again: startAgain,
};

export function checkEnding(database: DatabaseSync, fields: Record<string, string>): Record<string, string> {
  const { root, label } = projectNamed(database, fields.project ?? '');
  const path = (fields.path ?? '').trim();
  if (!path.startsWith('/')) throw new Refused(`path: the task's worktree, as the notice gave it, not ${fields.path ?? 'nothing'}`);
  const end = (fields.end ?? '').trim();
  if (!(ENDING_ENDS as readonly string[]).includes(end)) throw new Refused(`end: one of ${ENDING_ENDS.join(', ')}, not ${end || 'nothing'}`);
  const action = (fields.action ?? '').trim() || DEFAULT_ACTION[end];
  if (!(ENDING_ACTIONS as readonly string[]).includes(action)) throw new Refused(`action: one of ${ENDING_ACTIONS.join(', ')}, not ${action}`);
  if (action === 'review' && end !== 'silent') throw new Refused('action review is omac\'s own card: relaunch, close or abandon');
  const stored = storedEnding(database, path);
  const key = (fields.key ?? '').trim() || stored?.key || '';
  return checkShort({ ...fields, project: root, label, path, end, action, key, ...(stored?.cause === 'start' ? { cause: stored.cause } : {}) });
}

// The line the companion is told again when the user asks for its opinion once more.
const endingOf = (fields: Record<string, string>): Ending => ({
  path: fields.path, root: fields.project, project: fields.project, number: Number(fields.issue) || null, title: fields.title ?? '', pr: fields.pr ?? '',
  prUrl: fields.pr_url ?? '', kind: 'delivered', cause: 'ready', key: fields.key ?? '', reason: fields.reason ?? 'its end waits on your card',
});

// The card's action, unless the task's end moved since the card came (#1868): nothing done, and what changed.
export async function runEnding(fields: Record<string, string>, hands: EndingHands = HANDS): Promise<{ ok: boolean; result: string }> {
  const path = fields.path;
  const moved = fields.action === 'review' || !fields.key ? '' : endingOutdated({ fields } as Proposal, hands.db());
  if (moved) {
    const stored = storedEnding(hands.db(), path);
    const now = stored && stored.key !== fields.key && stored.state !== 'gone' ? `: it is now ${stored.kind} (${stored.cause})` : '';
    return { ok: false, result: `not done, ${moved}${now}` };
  }
  // A start that failed has no worktree to send to nor to clean up: its path is the task.
  const unmade = failedStart(hands.db(), path);
  if (unmade && fields.action === 'relaunch') {
    try {
      return { ok: true, result: `relaunched: ${await hands.again(unmade)}` };
    } catch (error) {
      keepFailedStart(hands.db(), unmade);
      throw error;
    }
  }
  if (unmade && (fields.action === 'close' || fields.action === 'abandon')) {
    forgetStart(hands.db(), path, unmade.action);
    return { ok: true, result: 'left as it is: nothing had started' };
  }
  switch (fields.action) {
    case 'relaunch': {
      const text = (fields.feedback ?? '').trim() || RELAUNCH_TEXT;
      await hands.verb('feedback', [path, text]);
      return { ok: true, result: `relaunched: ${text}` };
    }
    case 'close':
      return { ok: true, result: `closed: ${await hands.verb('clean', [path])}` };
    case 'abandon':
      return { ok: true, result: `abandoned: ${await hands.verb('discard', [path])}` };
    case 'review': {
      const companion = hands.tasks().find((task) => task.orchestrator === '1' && task.root === fields.project);
      if (!companion?.path) return { ok: false, result: `no companion for ${fields.label || fields.project}` };
      const { endingLine } = await import('./endings.ts');
      await hands.tell(companion.path, `[omac] ${(await hands.template()).replaceAll('{endings}', endingLine(endingOf(fields))).trim()}`);
      return { ok: true, result: 'asked the companion again' };
    }
  }
  return { ok: false, result: `unknown action ${fields.action}` };
}

// Cut by a stop of omac (#1988): closed or abandoned once the task is gone from omac; a clean-up may still go on a moment.
const CLEANING_SECONDS = 120;
async function interruptedEnding(fields: Record<string, string>, run: InterruptedRun, hands: EndingHands): Promise<Interrupted> {
  if (fields.action !== 'close' && fields.action !== 'abandon') return { how: 'unknown', result: "look in the agent's chat whether it got the message" };
  if (!hands.tasks().some((task) => task.path === fields.path)) return { how: 'done', result: fields.action === 'close' ? 'closed' : 'abandoned' };
  return run.at - run.answered < CLEANING_SECONDS ? { how: 'wait' } : { how: 'unknown', result: 'the task is still there: its clean-up did not end' };
}

// Outdated: the task's end moved since (another key, the task gone); omac's own card, once the companion posted its card.
export function endingOutdated(proposal: Proposal, database: DatabaseSync): string {
  const { path, key, end } = proposal.fields;
  if (!path) return '';
  const stored = storedEnding(database, path);
  if (!stored) return 'the task is gone';
  if (key && stored.key !== key) return 'the task came to another end';
  if (end === 'silent' && ['carded', 'decided'].includes(stored.state)) return 'the companion posted its card';
  if (stored.state === 'gone') return 'the task moved on';
  return '';
}

export function endingKind(hands: EndingHands = HANDS): ProposalKind {
  return {
    title: "a task's end",
    key: 'proposal.kind.ending',
    fields: {
      project: { label: 'project', key: 'proposal.field.ending.project', required: true },
      label: { label: 'project name', key: 'proposal.field.ending.label' },
      path: { label: 'task', key: 'proposal.field.ending.path', required: true },
      issue: { label: 'issue', key: 'proposal.field.ending.issue' },
      title: { label: 'title', key: 'proposal.field.ending.title' },
      pr: { label: 'PR', key: 'proposal.field.ending.pr' },
      pr_url: { label: 'PR link', key: 'proposal.field.ending.pr_url' },
      end: { label: 'end', key: 'proposal.field.ending.end', required: true },
      key: { label: 'end seen', key: 'proposal.field.ending.key' },
      reason: { label: 'what came', key: 'proposal.field.ending.reason' },
      cause: { label: 'cause', key: 'proposal.field.ending.cause' },
      verdict: { label: 'verdict', key: 'proposal.field.ending.verdict', required: true },
      changes: { label: 'what changes for you', key: 'proposal.field.ending.changes', multiline: true },
      risk: { label: 'risk', key: 'proposal.field.ending.risk' },
      details: { label: 'details', key: 'proposal.field.ending.details', multiline: true },
      feedback: { label: 'text for the agent', key: 'proposal.field.ending.feedback', editable: true, multiline: true },
      action: { label: 'action', key: 'proposal.field.ending.action', editable: true },
    },
    check: (fields) => checkEnding(hands.db(), fields),
    run: (fields) => runEnding(fields, hands),
    interrupted: (fields, run) => interruptedEnding(fields, run, hands),
    outdated: endingOutdated,
    retry: true,
    push: (fields) => fields.verdict ?? '',
  };
}

registerProposalKind('ending', endingKind());
