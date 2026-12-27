import { act } from '@omac/cockpit/web/api.ts';
import { ask, confirmed } from '@omac/cockpit/web/Ask.tsx';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { unpushedCommits } from '@omac/cockpit/web/model.ts';
import { startCleaning, startCommitting, startMove, startPushing } from './optimistic.ts';
import type { Task } from '@omac/cockpit/web/types.ts';

export async function withUndo(undo: () => void, call: Promise<string | null>) {
  const result = await call;
  if (result === null) undo();
  return result;
}

export function moveTask(task: Task, verb: 'ship' | 'draft') {
  return withUndo(startMove(task.path, task.stage, verb), act(verb, [task.path]));
}

export async function mergeTask(task: Task) {
  // The method last chosen on this device, else the setting (OMAC_MERGE_METHOD), which the server applies.
  let method = '';
  try {
    method = localStorage.getItem('omac.merge') || '';
  } catch {}
  return withUndo(startMove(task.path, task.stage, 'merge'), act('merge', task.pr_head && task.pr_head !== '-' ? [task.root, task.pr, method, task.pr_head] : method ? [task.root, task.pr, method] : [task.root, task.pr]));
}

export const commitTask = (task: Task, message: string) => withUndo(startCommitting(task.path), act('commit', [task.path, message]));

export const pushTask = (task: Task) => withUndo(startPushing(task.path), act('push', [task.path]));

export async function cleanTask(task: Task) {
  if (!(await confirmed(t('task.clean_confirm', { branch: task.branch }), t('task.clean_up')))) return;
  await withUndo(startCleaning(task.path), act('clean', [task.path]));
}

// The changes a merged task left in its worktree thrown away with it (#2046): the clean up, with force.
export async function discardChanges(task: Task) {
  if (!(await confirmed(t('kept.discard_confirm', { branch: task.branch }), t('kept.discard')))) return;
  await withUndo(startCleaning(task.path), act('clean', [task.path, 'force']));
}

export async function discardTask(task: Task) {
  const unpushed = unpushedCommits(task);
  const lost = [unpushed ? tn('ask.discard.unpushed', unpushed) : null, task.dirty === '1' ? t('ask.discard.dirty') : null].filter(Boolean);
  const sentence =
    [
      task.agent ? t('ask.discard.agent_quits') : null,
      lost.length ? t('ask.discard.deleted_losing', { lost: lost.join(', ') }) : t('ask.discard.deleted'),
      task.pr ? t('ask.discard.pr_closed', { pr: task.pr }) : null,
      task.issue ? t('ask.discard.issue_closed') : null,
    ]
      .filter(Boolean)
      .join(', ') + '.';
  const answer = await ask<boolean | 'keep'>({
    title: t('ask.discard.title', { name: task.issue ? `#${task.issue}` : task.branch }),
    text: sentence[0].toUpperCase() + sentence.slice(1),
    field: { label: t('ask.discard.reason_optional'), placeholder: t('ask.discard.reason_placeholder'), hint: t('ask.discard.reason_hint'), maxLength: 200 },
    choices: [
      { label: t('ask.cancel'), value: false },
      { label: t('ask.discard.action'), value: true, tone: 'danger', main: true },
      ...(task.issue ? [{ label: t('ask.discard.keep_issue'), value: 'keep' as const, tone: 'danger' as const }] : []),
    ],
  });
  if (!answer?.value) return;
  await withUndo(startCleaning(task.path), act('discard', [task.path, answer.text, ...(answer.value === 'keep' ? ['keep'] : [])]));
}

export async function parkTask(task: Task) {
  const sentence = [task.agent ? t('ask.park.agent_quits') : null, task.pr ? t('ask.park.pr_draft', { pr: task.pr }) : null, t('ask.park.kept')].filter(Boolean).join(', ') + '.';
  if (await confirmed(sentence[0].toUpperCase() + sentence.slice(1), t('task.park'))) await act('park', [task.path]);
}

export const unparkTask = (task: Task) => act('unpark', [task.path]);

export async function quitAgent(task: Task, target: string) {
  const question = task.stage === 'working' ? t('task.quit_working_confirm') : t('task.quit_confirm');
  if (await confirmed(question, t('task.quit'))) await act('stop', [target], t('task.quit_done'));
}

export function quickClose(root: string, number: string) {
  return withUndo(startCleaning(`${root}#${number}`), act('close', [root, number, 'completed']));
}
