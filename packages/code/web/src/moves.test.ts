import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMoving, shownStage } from '@omac/cockpit/web/model.ts';
import { waitingTasks } from '@omac/cockpit/web/waiting.ts';
import { deliveryActions } from './delivery.ts';
import { OPTIMISTIC_MS, SETTLED, awaitsAction, commitConfirmed, committedView, markEnded, moveEnded, pushConfirmed, pushedView, showsJob, shownTask, shownTasks } from './moves.ts';
import type { Job, Task } from '@omac/cockpit/web/types.ts';
import type { Move } from '@omac/cockpit/web/ui.ts';

const task = (stage: string) => ({ path: '/w/shop/1-x', project: 'shop', root: '/w/shop', stage }) as Task;
const job = (state: string) => ({ id: 'j1', key: '/w/shop/1-x', kind: 'action', verb: 'merge', state, short: '', started: 0 }) as Job;
const merging: Move = { to: 'merging', from: 'merge', at: 0, job: 'j1' };

test('a merge of 45 s keeps "merging" across an intermediate toi snapshot, which is not Needs you either', () => {
  const moves = { '/w/shop/1-x': merging };
  for (const at of [5_000, 31_000, 45_000]) {
    for (const stage of ['merge', 'toi', 'review']) {
      assert.equal(moveEnded(merging, task(stage), [job('running')], at), false, `${stage} at ${at}`);
    }
  }
  assert.equal(shownStage(task('toi'), moves), 'merging');
  assert.equal(waitingTasks([task('toi')], { moves }).length, 0);
  assert.equal(isMoving(task('toi'), moves), true);
});

test('only the job ending ends it: a failure or a cancel drops it at once, a success waits for the state to confirm', () => {
  assert.equal(moveEnded(merging, task('toi'), [job('failed')], 46_000), true);
  const done = { ...merging, to: 'cleanup', done: true };
  assert.equal(moveEnded(done, task('toi'), [job('done')], 46_000), false, 'a toi between two states confirms nothing');
  assert.equal(moveEnded(done, task('merge'), [job('done')], 46_000), false);
  assert.equal(moveEnded(done, task('cleanup'), [job('done')], 46_000), true);
  assert.equal(moveEnded(done, undefined, [job('done')], 46_000), true, 'the card is gone');
  assert.equal(moveEnded(done, task('toi'), [], OPTIMISTIC_MS), true, 'nothing ever confirmed it');
});

test('a move whose job is not bound yet (a worker slow to answer) is kept past a minute, until the state confirms it', () => {
  const unbound: Move = { to: 'cleanup', from: 'merge', at: 0 };
  assert.equal(moveEnded(unbound, task('merge'), [], 120_000), false, 'a merge on a worker bound after 60 s keeps its card busy');
  assert.equal(moveEnded(unbound, task('cleanup'), [], 120_000), true);
  assert.equal(moveEnded(unbound, task('merge'), [], OPTIMISTIC_MS), true, 'nothing ever confirmed it');
  assert.equal(moveEnded(merging, task('merge'), [], 120_000), false);
});

test('from the click until the state confirms, the card awaits its action: no button of the old state comes back', () => {
  const done: Move = { to: 'cleanup', from: 'merge', at: 0, job: 'j1', done: true };
  const merge = { ...task('merge'), pr: '12' } as Task;
  assert.equal(moveEnded(done, merge, [job('done')], 46_000), false, 'job done, state not caught up');
  assert.equal(isMoving(merge, { [merge.path]: done }), true, 'still moving: Merge the PR is not offered again');
  assert.equal(awaitsAction(merge, { moves: { [merge.path]: done } }), true);
  assert.equal(awaitsAction(merge, { moves: {} }), false);
  assert.equal(awaitsAction(merge, { moves: { [merge.path]: { to: 'review', from: 'toi', at: 0, done: true, look: true } } }), false, 'a look is no action');
  assert.equal(awaitsAction(merge, { moves: {}, pushing: [merge.path] }), true, 'a push asked, job done or not, until the state shows it pushed');
  assert.equal(awaitsAction(merge, { moves: {}, committing: [merge.path] }), true);
  assert.equal(awaitsAction(merge, { moves: {}, job: { ...job('running'), verb: 'feedback' } }), true);
  assert.equal(awaitsAction(merge, { moves: {}, job: { ...job('running'), verb: 'push' } }), false, 'a push job shows by its mark');
});

test('a look still ends when the state moves on, as before', () => {
  const look: Move = { to: 'review', from: 'toi', at: 0, done: true, look: true };
  assert.equal(moveEnded(look, task('toi'), [], 1000), false);
  assert.equal(moveEnded(look, task('review'), [], 1000), true);
  assert.equal(shownStage(task('toi'), { '/w/shop/1-x': look }), 'review');
  assert.equal(shownStage(task('merge'), { '/w/shop/1-x': look }), 'merge');
});

test('a ship or a merge shows where it leads from the click on: reviewed, merged and out of the running lanes', () => {
  assert.equal(SETTLED.ship, 'review');
  assert.equal(SETTLED.merge, 'cleanup');
  const merged: Move = { to: SETTLED.merge, from: 'merge', at: 0, job: 'j1' };
  assert.equal(shownStage(task('merge'), { '/w/shop/1-x': merged }), 'cleanup');
  assert.equal(waitingTasks([task('merge')], { moves: { '/w/shop/1-x': merged } }).length, 0);
  assert.equal(moveEnded(merged, task('merge'), [job('running')], 45_000), false);
  assert.equal(moveEnded(merged, task('merge'), [job('failed')], 46_000), true, 'a failed merge puts the card back');
});

test('a clean takes the card out of the list at once, a failure puts it back, the state confirms a success', () => {
  const tasks = [task('cleanup'), { ...task('review'), path: '/w/shop/2-y' }];
  assert.deepEqual(shownTasks(tasks, ['/w/shop/1-x'], []).map((one) => one.path), ['/w/shop/2-y']);
  const mark = { at: 0, job: 'j1' };
  assert.equal(markEnded(mark, false, [job('running')], OPTIMISTIC_MS * 2), false, 'kept while its job runs, however long');
  assert.equal(markEnded(mark, false, [job('failed')], 1000), true);
  assert.equal(markEnded(mark, false, [job('done')], 1000), false, 'done, but the card is still listed');
  assert.equal(markEnded(mark, true, [job('done')], 1000), true);
  assert.equal(markEnded({ at: 0 }, false, [], 120_000), false, 'a job not bound yet (a worker slow to answer) keeps it past a minute');
  assert.equal(markEnded({ at: 0 }, true, [], 120_000), true, 'the state confirmed it');
  assert.equal(markEnded({ at: 0 }, false, [], OPTIMISTIC_MS), true, 'nothing ever confirmed it');
});

test('a push shows the branch pushed at once, without saying it is running', () => {
  const unpushed = { ...task('review'), ahead: '3', upstream: '2' } as Task;
  assert.equal(pushConfirmed(unpushed), false);
  const shown = pushedView(unpushed);
  assert.equal(pushConfirmed(shown), true);
  assert.equal(shown.ahead, '3');
  const never = { ...task('review'), ahead: '2', upstream: '' } as Task;
  assert.equal(pushConfirmed(pushedView(never)), true, 'a branch never pushed shows pushed too');
  assert.equal(shownTasks([unpushed], [], [unpushed.path])[0].upstream, '0');
  const withPr = { ...unpushed, pr: '12', unpushed: '2', head: 'bbb222', pr_head: 'aaa111' } as Task;
  assert.equal(pushConfirmed({ ...withPr, upstream: '0', unpushed: '0' }), false, 'pushed, but GitHub not read again: its PR still on the old head');
  assert.equal(pushConfirmed({ ...withPr, upstream: '0', unpushed: '0', pr_head: 'bbb222' }), true);
  assert.deepEqual(deliveryActions(shownTask(withPr, [withPr.path])), [], 'no Update PR for the PR the push updated');
  assert.equal(showsJob({ ...job('running'), verb: 'push' }), false);
  assert.equal(showsJob({ ...job('running'), verb: 'merge' }), false);
  assert.equal(showsJob({ ...job('running'), verb: 'clean' }), false);
  assert.equal(showsJob({ ...job('running'), verb: 'restart-front' }), false);
  assert.equal(showsJob({ ...job('running'), verb: 'feedback' }), true);
});

test('a commit shows the tree clean at once, confirmed when the state says nothing is left; a push of a branch never pushed too', () => {
  const dirty = { ...task('toi'), dirty: '1', ahead: '1', upstream: '-' } as Task;
  assert.equal(commitConfirmed(dirty), false);
  assert.equal(committedView(dirty).dirty, '0');
  assert.equal(commitConfirmed(committedView(dirty)), true);
  assert.equal(commitConfirmed(undefined), true);
  assert.equal(shownTask(dirty, [], [dirty.path]).dirty, '0');
  assert.equal(shownTask(dirty, [dirty.path], []).dirty, '1');
  assert.equal(showsJob({ ...job('running'), verb: 'commit' }), false);
  const never = { ...task('review'), ahead: '2', upstream: '-' } as Task;
  assert.equal(pushConfirmed(never), false);
  assert.equal(pushConfirmed(pushedView(never)), true);
});
