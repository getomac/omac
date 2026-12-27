// omac — a PR the companion proposes to merge (#1734): the kind merge of the agents' proposals (agentProposals.ts). Once a
// task's PR is ready, the companion reviews it, tests it on the tree merged with its base, then proposes this card instead of
// asking in text: the PR (its number, link and title), its issue, the project and repo, its review in short Markdown, the
// tests it ran (each passed or failed) and on which tree, captures if any, the head it reviewed, and what follows the merge
// (`after`: none, `omac update` or `omac update --restart`). omac adds the line that says the page the task changed was not
// seen, and why (`unseen`, #2059): told, never held. Merge runs the cockpit's merge flow (the primitive pr-merge,
// with the project's GitHub account) on the reviewed head only: GitHub refuses a PR that moved since, and the card says it
// needs a new review. Merged, the update it names starts. Sent back with feedback (a refusal with a text), the text is queued
// for the agent of the PR's task, as feedback. The companion is told either way.

import type { DatabaseSync } from 'node:sqlite';
import { holdMessage } from '@omac/agents/held.ts';
import { projectRepos } from '@omac/base/projectResources.ts';
import { tableRows } from '@omac/base/store.ts';
import { Refused, STATE, db, wordsNow } from '@omac/base/state.ts';
import { registerProposalKind, type Interrupted, type InterruptedRun, type Proposal, type ProposalKind } from '@omac/conversation/agentProposals.ts';
import { checkShort } from './endings.ts';
import { projectNamed } from './taskProposal.ts';
import { unseenPage } from './unseenPage.ts';

export const MERGE_AFTER = ['none', 'update', 'update-restart'] as const;
export const MERGE_RECOMMEND = ['merge', 'fix'] as const;
const MERGE_SECONDS = 300;

export type MergeHands = {
  db: () => DatabaseSync;
  // The merge flow of PR NUMBER at ROOT on commit HEAD: ok with what it said, or its refusal.
  merge: (root: string, number: string, head: string) => Promise<{ ok: boolean; said: string }>;
  // omac update asked, with --restart or not: queued when it waits for the one under way or for the next server (#1988).
  update: (restart: boolean) => Promise<{ queued: boolean }>;
  tasks: () => Record<string, string>[];
  // Why the page the task of ROOT at PATH changed was not seen, '' when it was (packages/code/core/unseenPage.ts, #2059).
  unseen: (root: string, path: string) => string;
};

// The merge flow and the jobs loaded when a card runs: they need the server's settings, which a test has not.
const HANDS: MergeHands = {
  db,
  merge: async (root, number, head) => {
    const { runBare } = await import('./flows.ts');
    const end = await runBare('merge', [root, number, '', head], `${root}#${number}`, { timeout: MERGE_SECONDS });
    const said = end.output.trim().split('\n').filter(Boolean).at(-1) ?? '';
    return end.code === 0 ? { ok: true, said: said || `Merged PR #${number}` } : { ok: false, said: end.reason || said || 'the merge failed' };
  },
  update: async (restart) => ({ queued: !!(await import('@omac/base/jobs.ts')).JOBS.startUpdate(restart ? 'update' : 'pull').queued }),
  tasks: () => tableRows(db(), 'tasks') as Record<string, string>[],
  unseen: (root, path) => unseenPage(db(), STATE, root, path, wordsNow(), Date.now() / 1000),
};

const SHA = /^[0-9a-f]{7,40}$/;
// Whether two heads are the same commit, either one possibly short.
const sameHead = (one: string, other: string) => !!one && !!other && (one.startsWith(other) || other.startsWith(one));
const number = (name: string, given: string, what: string) => {
  const value = given.trim().replace(/^#/, '');
  if (!/^[0-9]+$/.test(value)) throw new Refused(`${name}: the number of ${what}, not ${given}`);
  return value;
};

// The tests as the card shows them: a JSON list of {name, ok, detail?}, or a plain text.
function checkTests(text: string): string {
  if (!text.trim().startsWith('[')) return text;
  let tests: unknown;
  try {
    tests = JSON.parse(text);
  } catch {
    tests = null;
  }
  if (!Array.isArray(tests) || !tests.every((one) => one && typeof one.name === 'string' && typeof one.ok === 'boolean')) {
    throw new Refused('tests: a JSON list of {"name": "…", "ok": true|false, "detail": "…"}, or a plain text');
  }
  return text;
}

// The fields as the card and the run read them: the project's root and label, the repo's role and checkout (the main repo
// when none is named), the PR's number, the issue's if any, the head reviewed (given, a short one
// completed with the one omac knows of the PR, else that one), the review, the tests, and after among MERGE_AFTER (none by
// default). `known`: the head omac knew of the PR when the card came, older than the one reviewed when omac had not read the
// PR again yet (#1868).
export function checkMerge(database: DatabaseSync, fields: Record<string, string>): Record<string, string> {
  const { root, label } = projectNamed(database, fields.project ?? '');
  const repos = projectRepos(database, root);
  if (!repos.length) throw new Refused(`project: ${label} has no repo, a PR needs one`);
  const role = (fields.repo ?? '').trim();
  const repo = role ? repos.find((one) => one.role === role) : repos.find((one) => one.main) ?? repos[0];
  if (!repo) throw new Refused(`repo: one of ${repos.map((one) => one.role).join(', ')}, not ${role}`);
  const pr = number('pr', fields.pr ?? '', 'a PR');
  const issue = fields.issue?.trim() ? number('issue', fields.issue, 'an issue') : '';
  const after = (fields.after ?? '').trim() || 'none';
  if (!(MERGE_AFTER as readonly string[]).includes(after)) throw new Refused(`after: one of ${MERGE_AFTER.join(', ')}, not ${after}`);
  const url = (fields.pr_url ?? '').trim();
  if (url && !/^https:\/\/\S+$/.test(url)) throw new Refused(`pr_url: the PR's https link, not ${url}`);
  const known = ((database.prepare('SELECT head FROM prs WHERE root = ? AND number = ?').get(repo.checkout, Number(pr)) as { head: string } | undefined)?.head ?? '').toLowerCase();
  const given = (fields.head ?? '').trim().toLowerCase() || known;
  const knew = (fields.known ?? '').trim().toLowerCase() || known;
  if (!given) throw new Refused(`head: the commit you reviewed (omac knows no head of PR #${pr} yet)`);
  if (!SHA.test(given)) throw new Refused(`head: the SHA of the commit you reviewed, not ${fields.head}`);
  const head = sameHead(given, known) && known.length > given.length ? known : given;
  const recommend = (fields.recommend ?? '').trim() || 'merge';
  if (!(MERGE_RECOMMEND as readonly string[]).includes(recommend)) throw new Refused(`recommend: merge or fix, not ${recommend}`);
  const feedback = (fields.feedback ?? '').trim();
  if (recommend === 'fix' && !feedback) throw new Refused('feedback: what the agent must fix, ready to send: recommend fix sends it back');
  const checked: Record<string, string> = {
    ...fields, unseen: '', project: root, label, repo: repos.length > 1 ? repo.role : '', checkout: repo.checkout, pr, issue, after, head,
    pr_url: url, tests: checkTests(fields.tests ?? ''), recommend, feedback, known: knew,
  };
  return checkShort(Object.fromEntries(Object.entries(checked).filter(([, value]) => value !== '')));
}

// Merge: the reviewed head merged, then the update named. A moved head, a conflict, a red check: not merged, and why.
export async function runMerge(fields: Record<string, string>, hands: MergeHands = HANDS): Promise<{ ok: boolean; result: string }> {
  const pr = fields.pr;
  const merged = await hands.merge(fields.checkout, pr, fields.head);
  if (!merged.ok) {
    if (/head moved|head branch was modified/i.test(merged.said)) {
      return { ok: false, result: `PR #${pr} got a new commit since the review (${merged.said}): not merged, review it again before proposing it` };
    }
    return { ok: false, result: `PR #${pr} not merged: ${merged.said}` };
  }
  if (/requested/i.test(merged.said)) return { ok: true, result: `${merged.said}: no update until it is merged` };
  if (fields.after === 'none' || !fields.after) return { ok: true, result: merged.said };
  const restart = fields.after === 'update-restart';
  const command = restart ? 'omac update --restart' : 'omac update';
  try {
    const { queued } = await hands.update(restart);
    return { ok: true, result: `${merged.said}; ${command} ${queued ? 'runs once the update or restart under way ends' : 'started'}` };
  } catch (error) {
    return { ok: true, result: `${merged.said}; ${command} not started: ${(error as Error).message}` };
  }
}

// Cut by a stop of omac (#1988): run again, as the merge flow looks first (« was merged already ») and takes the reviewed
// head only, then its update is asked; nothing to run again for a PR omac saw merged with no update after it.
function interruptedMerge(fields: Record<string, string>, run: InterruptedRun, database: DatabaseSync): Interrupted {
  const merged = database.prepare("SELECT 1 FROM prs WHERE root = ? AND number = ? AND state = 'merged'").get(fields.checkout ?? '', Number(fields.pr));
  const plain = !fields.after || fields.after === 'none';
  if (merged && (plain || run.progress.before)) return { how: 'done', result: `Merged PR #${fields.pr}${plain ? '' : '; whether its omac update ran is not known'}` };
  return { how: 'again' };
}

const taskOf = (fields: Record<string, string>, hands: MergeHands) => hands.tasks().find((row) => row.root === fields.checkout && String(row.pr) === fields.pr && row.path);

// Sent back: the user's text queued for the agent of the PR's task (its feedback, delivered at the end of its turn).
export async function sendBack(fields: Record<string, string>, reply: string, hands: MergeHands = HANDS): Promise<string> {
  const task = taskOf(fields, hands);
  if (!task) return `not sent back: no task of PR #${fields.pr} in omac, tell its agent yourself`;
  holdMessage(hands.db(), task.path, `[omac] Feedback on PR #${fields.pr} before it is merged: ${reply}`, Date.now() / 1000);
  return `sent back to the task's agent (${task.path}) with: ${reply}`;
}

// Why a merge card still waiting no longer waits (#1802): its PR merged (omac's view of GitHub, merged outside omac too), a
// newer card for the same PR of the same project done (proposed again, its head given in full), or a new commit on the PR
// since the head reviewed (#1852: its end comes again and the companion reviews it again). A head omac knows that is the one
// it knew when the card came, behind the head reviewed, is omac late, not the PR moved (#1868). '' when it still waits.
export function mergeOutdated(proposal: Proposal, database: DatabaseSync): string {
  const { project, checkout, pr } = proposal.fields;
  if (!pr) return '';
  const merged = database.prepare("SELECT 1 FROM prs WHERE root = ? AND number = ? AND state = 'merged'").get(checkout ?? '', Number(pr));
  if (merged) return `PR #${pr} merged`;
  const now = (database.prepare('SELECT head FROM prs WHERE root = ? AND number = ?').get(checkout ?? '', Number(pr)) as { head: string } | undefined)?.head ?? '';
  const head = now.toLowerCase();
  const reviewed = (proposal.fields.head ?? '').toLowerCase();
  if (head && reviewed && !sameHead(head, reviewed) && !sameHead(head, (proposal.fields.known ?? '').toLowerCase())) return `PR #${pr} got a new commit since the review`;
  const newer = database.prepare("SELECT id FROM agent_proposals WHERE kind = 'merge' AND state = 'done' AND id > ? AND json_extract(fields, '$.project') = ? AND json_extract(fields, '$.pr') = ? ORDER BY id DESC LIMIT 1")
    .get(proposal.id, project ?? '', pr) as { id: number } | undefined;
  return newer ? `replaced by proposal ${newer.id}, done` : '';
}

export function mergeKind(hands: MergeHands = HANDS): ProposalKind {
  return {
    title: 'PR merge',
    key: 'proposal.kind.merge',
    fields: {
      project: { label: 'project', key: 'proposal.field.merge.project', required: true },
      label: { label: 'project name', key: 'proposal.field.merge.label' },
      repo: { label: 'repo', key: 'proposal.field.merge.repo' },
      checkout: { label: 'checkout', key: 'proposal.field.merge.checkout' },
      pr: { label: 'PR', key: 'proposal.field.merge.pr', required: true },
      pr_url: { label: 'PR link', key: 'proposal.field.merge.pr_url' },
      title: { label: 'title', key: 'proposal.field.merge.title' },
      issue: { label: 'issue', key: 'proposal.field.merge.issue' },
      head: { label: 'head reviewed', key: 'proposal.field.merge.head' },
      known: { label: 'head omac knew', key: 'proposal.field.merge.known' },
      verdict: { label: 'verdict', key: 'proposal.field.merge.verdict', required: true },
      changes: { label: 'what changes for you', key: 'proposal.field.merge.changes', multiline: true },
      risk: { label: 'risk', key: 'proposal.field.merge.risk' },
      recommend: { label: 'recommend', key: 'proposal.field.merge.recommend' },
      feedback: { label: 'feedback for the agent', key: 'proposal.field.merge.feedback', editable: true, multiline: true },
      review: { label: 'review', key: 'proposal.field.merge.review', multiline: true },
      tests: { label: 'tests', key: 'proposal.field.merge.tests', multiline: true },
      tree: { label: 'tested on', key: 'proposal.field.merge.tree' },
      captures: { label: 'captures', key: 'proposal.field.merge.captures', multiline: true },
      unseen: { label: 'page not seen (omac fills it)', key: 'proposal.field.merge.unseen' },
      after: { label: 'after the merge', key: 'proposal.field.merge.after' },
    },
    check: (fields) => {
      const checked = checkMerge(hands.db(), fields);
      const task = checked.captures ? undefined : taskOf(checked, hands);
      const unseen = task ? hands.unseen(checked.checkout, task.path) : '';
      return unseen ? { ...checked, unseen } : checked;
    },
    run: (fields) => runMerge(fields, hands),
    interrupted: async (fields, run) => interruptedMerge(fields, run, hands.db()),
    refused: (fields, reply) => sendBack(fields, reply, hands),
    outdated: mergeOutdated,
    retry: true,
    push: (fields) => fields.verdict ?? '',
  };
}

registerProposalKind('merge', mergeKind());
