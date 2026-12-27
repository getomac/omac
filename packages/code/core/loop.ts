// omac — what omac loop does next for one issue (#549): the pass's decision (packages/code/core/loopPass.ts, which carries it out),
// made here from loop.tsv and tasks.tsv as they are. A decision is a list of operations; a `call` runs one of the
// loop's actions (a check, an action the bash runs: prim_loop_do, packages/code/lib/loop.sh) and goes on with the operations of its
// exit code, `*` for any other. Deciding never touches the system: the same files give the same operations.
//
// CI is the project's `project_ci` (packages/code/lib/project.sh): off, its CI is neither waited for nor sent back to the agent. A repo
// that runs no CI on pull requests (no workflow) needs no check: none observed or one omac cannot read is not required. A CI
// whose failed jobs GitHub never started (refused for billing, checks.unstarted) is not a failure of the code: neither
// counted against the fixes nor sent back, the card says so (#1318).
//
// One pass decides every row of a kind (#984), in loop.tsv's order: `moving` the rows neither done nor queued, then
// `queued` the queued ones, on loop.tsv as the first left it (a row done in the pass frees its slot for them).

import fs from 'node:fs';
import { openDatabase } from '@omac/base/db.ts';
import { canMerge, ciCounted, runsCiOnPullRequests } from './merge.ts';
import { roomsWithPlaces } from './machinePlaces.ts';
import { pickMachine, type Placement, type Room } from '@omac/workers/workers.ts';
import { prMergedIn } from './prMerged.ts';

const PULL_PATIENCE = 600;
// How long a delivery asked (the `deliver-at-EPOCH` note) is waited for: its tests run up to 540 s.
const DELIVER_PATIENCE = 900;

export const LOOP_COLUMNS = ['project', 'root', 'number', 'title', 'step', 'need', 'path', 'pr', 'fixes', 'since', 'parallel', 'merge', 'stopped', 'notified', 'back', 'name', 'profile', 'review', 'wait', 'qa', 'agent', 'mode', 'env'];

export type Op =
  | { op: 'go'; step: string; need?: string }
  | { op: 'needs'; cause: string; step: string; need: string }
  | { op: 'update'; set: Record<string, string> }
  | { op: 'say' | 'forget'; note: string }
  | { op: 'notify'; title: string; key: string; vars?: Record<string, string>; target: string }
  | { op: 'phone'; kind: string; title: string; key: string; vars?: Record<string, string>; target: string }
  | { op: 'refresh_prs' }
  | { op: 'drop_review_pid' }
  | { op: 'call'; fn: string; args: string[]; prompt?: string; then?: Record<string, Op[]> };

// The room of a machine for the loop (#1203, packages/code/core/machinePlaces.ts): its agents (starts in progress included),
// its limit (null or 0: none) and whether it is full by the memory rule (#1202).
export type Place = { agents: number; limit: number | null; full: boolean; why: string };

export type QaVerdict = { route: string; reason: string; question: string; ko: string[]; summary: string };

export type Input = {
  root: string;
  number: string;
  now: number;
  settle: number;
  stall: number;
  line: string[] | null;
  rows: string[][];
  notified: string;
  task: Record<string, string> | null;
  closed: boolean;
  qa?: QaVerdict | null;
  qaStale?: boolean;
  qaDryRun?: boolean;
  reviewTries?: number;
  githubAt?: number | null;
  // Whether omac delivers the row's work itself (a GitHub project, its repo in omac.db); false asks the agent to push.
  deliverable?: boolean;
  prState?: string;
  // Whether GitHub states the task's branch merged at its commit (prMerged.ts): a dependent profile moves on only then.
  branchMerged?: boolean;
  ciOff?: boolean;
  noCiWorkflow?: boolean;
  ciUnstarted?: boolean;
  // The machine the row starts on ('local': this server) and the room of every machine, shared by the rows of a pass.
  machine?: string;
  places?: Record<string, Place>;
  // A row no machine is imposed on (#1204): the rooms of the machines, this server first; decideAll places it (PLACED) on the
  // places of the pass, and its start goes there.
  rooms?: Room[];
  placed?: Placement | null;
};

const call = (fn: string, args: string[], then: Record<string, Op[]> = {}, prompt?: string): Op => ({ op: 'call', fn, args, then, ...(prompt ? { prompt } : {}) });
const go = (step: string, need?: string): Op => (need ? { op: 'go', step, need } : { op: 'go', step });
const integer = (value: string | undefined) => (/^-?[0-9]+$/.test(value ?? '') ? Number(value) : null);
const set = (value: string | undefined) => !!value && value !== '-';
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// What the row waits for when it does not move (the cockpit shows it), kept in its `wait`
// column: set by the plan when it changes, back to "-" by any step taken (loop_go, loop_needs).
// A wait that depends on an action's answer (usage, the slot, the review, the checks) is set
// in that answer's operations; the others before the plan.
export function decide(input: Input): Op[] {
  const hold: { wait: string | null } = { wait: '-' };
  const ops = steps(input, hold);
  const was = input.line?.[LOOP_COLUMNS.indexOf('wait')] || '-';
  if (!input.line || input.line.length !== LOOP_COLUMNS.length || hold.wait === null || hold.wait === was) return ops;
  return [{ op: 'update', set: { wait: hold.wait } }, ...ops];
}

function steps(input: Input, hold: { wait: string | null }): Op[] {
  const { root, number, now, line, task } = input;
  if (!line) return [];
  const row = Object.fromEntries(LOOP_COLUMNS.map((name, i) => [name, line[i] ?? '']));
  const mark = (reason: string): Op[] => ((row.wait || '-') === reason ? [] : [{ op: 'update', set: { wait: reason } }]);
  const waits = (reason: string, ops: Op[] = []) => {
    hold.wait = reason;
    return ops;
  };
  let { step, need, path, pr } = row;
  const { project, fixes, parallel, merge, stopped, back, profile, review } = row;
  const qaOn = row.qa === 'on';
  const autopilot = merge === 'auto';
  const since = integer(row.since) ?? 0;
  const notes = new Set(input.notified.split(','));
  const said = (note: string) => notes.has(note);
  const deliveryNote = [...notes].find((note) => note.startsWith('deliver-at-'));
  const deliveryAsked = deliveryNote ? integer(deliveryNote.slice('deliver-at-'.length)) : null;
  const deliveryPending = deliveryAsked !== null && now - deliveryAsked < DELIVER_PATIENCE;
  const forgetDelivery: Op[] = deliveryNote ? [{ op: 'forget', note: deliveryNote }] : [];
  const needs = (cause: string, from = step, why = need): Op => ({ op: 'needs', cause, step: from, need: why });
  const title = `${project} #${number}`;
  if (line.length !== LOOP_COLUMNS.length) return step === 'needs' ? [] : [needs('row')];
  // A free session (its task's mode `free`, docs/FREE-SESSION.md) is yours to drive: the loop never acts on it, even when its
  // branch carries an issue's number.
  if (task?.mode === 'free') {
    hold.wait = null;
    return [];
  }

  // A batch's row (loop_batch_enroll, #1255) is queued with need `review`: its single PR just opened, it gets the loop's review
  // (then the QA) before the CI and the merge, which an issue started by hand and already in review skips.
  const adopt = (stage: string): Op[] => {
    if ((stage === 'review' || stage === 'merge') && step === 'queued' && need === 'review') return [go('review')];
    if (stage === 'review' || stage === 'merge') return [go('shipped')];
    if (stage === 'cleanup') return [go('merged')];
    return [go('working'), { op: 'update', set: { since: '0' } }];
  };

  if (step === 'queued') {
    if (stopped === '1') return waits('stopped');
    hold.wait = null;
    const then = (): Op[] => {
      if (task) return adopt(task.stage ?? '');
      const oneAtATime = profile === 'serial' || profile === 'dependent';
      const limit = oneAtATime ? 1 : parallel === '' ? 2 : integer(parallel);
      if (limit === null) return [];
      const flying = input.rows.filter((other) => other[1] === root && other[4] !== 'queued' && other[4] !== 'done'
        && !(!oneAtATime && other[4] === 'needs' && other[5] === 'start') && !(profile === 'serial' && (other[13] ?? '').split(',').includes('released'))).length;
      if (flying >= limit) return mark('slot');
      if (!roomOn(input)) return mark(`machine:${input.machine || 'local'}`);
      const placed = input.placed ? ['', input.placed.machine, input.placed.why] : [];
      return [go('working'), call('start', [root, number, profile, ...placed], { 0: [], 2: [], '*': [needs('start', 'working', '-')] })];
    };
    return [call('blocked', [root, number], { 0: mark('usage'), 2: mark('budget'), '*': then() })];
  }

  const ops: Op[] = [];
  const present = !!task && (task.stage ?? '') !== '';
  const field = (name: string) => (present ? task![name] ?? '' : '');
  const astatus = field('agent_status');
  const tsince = field('since');
  const tstage = present ? task!.stage : '';
  const report = field('report');
  const asks = field('asks');
  const held = field('held');
  // What is not on GitHub: tasks.tsv's `upstream`, the commits origin/<branch> lacks ("-": no such
  // branch there, nothing pushed), never `unpushed`, which counts against whatever the branch
  // tracks (origin/main for a worktree created from it: everything, pushed or not).
  const upstream = field('upstream');
  const pushedAll = upstream === '0';
  const ciUnstarted = !!input.ciUnstarted && field('ci') === 'fail';
  const ci = input.ciOff ? 'not_required' : ciCounted(field('ci'), !input.noCiWorkflow, ciUnstarted);
  const mergeable = field('mergeable');
  const head = field('head');
  const empty = present && field('ahead') === '0' && field('dirty') === '0';
  const mergeVerdict = () => canMerge({ expectedHead: head, head: field('pr_head'), ci, draft: field('draft') === 'true', review: field('review'), mergeable, readAt: input.githubAt ?? null }, now);
  const verdictCurrent = !present || (head !== '' && head !== '-' && head === field('pr_head'));
  if (present) {
    const pathNow = field('path');
    if (path === '-' && set(pathNow)) {
      path = pathNow;
      ops.push({ op: 'update', set: { path } });
    }
    const tpr = field('pr');
    if (tpr !== pr && tpr !== '') {
      pr = tpr;
      ops.push({ op: 'update', set: { pr } });
    }
  }
  const unpushedCount = upstream === '-' ? integer(field('ahead')) : integer(upstream);
  const done = (more: Op[]) => [...ops, ...more];

  const enterMerged = (): Op[] => profile !== 'dependent' || input.branchMerged ? [go('merged')] : [needs('unmerged', step, '-')];

  // Merged is a fact GitHub states of the PR's number, never an inference from the task leaving the snapshot.
  const landed = tstage === 'cleanup' || (!present && set(pr) && input.prState === 'merged');
  const engaged = ['working', 'fixing', 'review', 'qa', 'ship', 'shipped', 'ready'].includes(step);
  if (engaged && landed) return done(enterMerged());
  if (engaged && !present && set(pr)) {
    if (input.prState === 'closed') return done([needs('unmerged', step, '-')]);
    return done(waits('github', input.prState ? [] : [{ op: 'refresh_prs' }]));
  }
  if (engaged && held === 'parked') return done(waits('parked'));
  // A task whose worker is not live (#1157, docs/WORKERS.md § 4) is never started, sent back nor delivered: its worker comes
  // back, or the user moves it (worker-lost).
  if (engaged && held.startsWith('worker-')) return done(waits('worker'));

  if ((step === 'shipped' || step === 'ready') && present && now - since >= input.settle
    && (astatus === 'working' || (unpushedCount !== null && unpushedCount > 0))) {
    return done([go('fixing', 'ship')]);
  }

  if (step === 'working' || step === 'fixing') {
    if (!present) {
      hold.wait = 'start';
      return done([call('start', [root, number, profile, 'collect'], { 0: [], 2: [], 3: now - since > 600 ? [needs('start')] : [], '*': [needs('start')] })]);
    }
    if (held === 'setup') return done([needs('setup')]);
    if (astatus === 'blocked') return done([needs('prompt')]);
    if (set(asks)) return done([needs('question')]);
    if (astatus !== 'done' && astatus !== 'idle') return done(waits('agent'));
    const turn = integer(tsince);
    if (turn === null || turn < since) return done(now - since >= input.stall ? [needs('stalled')] : waits('agent'));
    if (report === 'done' || report === 'needs_review') {
      if (empty) return done([needs('nocommit')]);
      // Tests the agent reports failed never stop the task: it goes to the review flagged, and the review sends it back or not.
      return done([...forgetDelivery, call('tests_ok', [path], { 0: [{ op: 'forget', note: 'tests-failed' }, step === 'fixing' && need === 'ship' ? go('ship') : go('review')], '*': [{ op: 'say', note: 'tests-failed' }, go('review')] })]);
    }
    if (report === 'blocked') return done([...forgetDelivery, needs('question')]);
    if (report === 'none') {
      // The agent stopped without reporting: with changes, omac delivers them and the delivery gives the status
      // (needs_review, or blocked with why it is not delivered). Nothing to deliver, or no delivery possible: it needs you,
      // once the settle has passed since the turn ended, the time for a report written right after the stop to arrive (#1278).
      if (!empty && deliveryPending) return done(waits('deliver'));
      if (!empty && !deliveryNote) {
        if (input.deliverable === false) return done(waits('deliver', [needs('report')]));
        return done(waits('deliver', [call('deliver', [path], { 0: [{ op: 'say', note: `deliver-at-${now}` }], '*': [needs('prompt')] })]));
      }
      if (now - turn < input.settle) return done(waits('report'));
      return done([...forgetDelivery, needs('report')]);
    }
    return done([]);
  }

  if (step === 'review') {
    if (astatus === 'working') {
      return done([...['review', 'review-retried', 'review-done'].map((note): Op => ({ op: 'forget', note })), go('fixing', 'review')]);
    }
    if (said('review-hold')) return done([needs('hold')]);
    if (said('review-feedback')) {
      const sent = [...notes].filter((note) => note.startsWith('review-back-')).length;
      if (sent >= (input.reviewTries ?? 2)) return done([needs('review')]);
      const finished = ['review', 'review-retried', 'review-done', 'review-feedback'].map((note): Op => ({ op: 'forget', note }));
      return done([{ op: 'say', note: `review-back-${sent + 1}` }, call('review_send', [root, number, path], { 0: [...finished, go('fixing', 'review')], '*': [needs('prompt')] })]);
    }
    if (review === 'off') return done([go(qaOn ? 'qa' : 'ship')]);
    const tell: Op = { op: 'notify', title, key: 'loop.note.review', target: `agent|${path}` };
    hold.wait = null;
    if (!said('review')) {
      return done([{ op: 'say', note: 'review' }, call('review', [root, number, path], { 0: mark('review'), 2: [{ op: 'forget', note: 'review' }, ...mark('review')], '*': [tell, ...mark('you')] })]);
    }
    const lost: Op[] = said('review-retried')
      ? [{ op: 'drop_review_pid' }, { op: 'say', note: 'review-done' }, tell]
      : [{ op: 'drop_review_pid' }, { op: 'say', note: 'review-retried' }, { op: 'forget', note: 'review' }];
    return done([call('review_lost', [root, number], { 0: lost, '*': said('review-done') ? mark('you') : mark('review') })]);
  }

  if (step === 'qa') {
    const finished = ['qa', 'qa-retried'].map((note): Op => ({ op: 'forget', note }));
    if (astatus === 'working') return done([...finished, go('fixing', 'qa')]);
    hold.wait = null;
    // A verdict given on another head than the task's now is of a run that tested other content: it validates
    // nothing, and QA runs again on this one.
    if (input.qaStale) return done([...finished, { op: 'update', set: { since: String(now + 1) } }, ...mark('qa')]);
    const verdict = input.qa;
    if (verdict) {
      if (input.qaDryRun || verdict.route === 'pass') return done([...finished, go('ship')]);
      const halt = (why: string): Op[] => [...finished, call('qa_why', [root, number, oneLine(why)], { '*': [needs('qa')] })];
      if (verdict.route === 'back') {
        if (said('qa-back')) return done(halt('QA found it not fixed again: ' + (verdict.ko.join(' ; ') || verdict.summary)));
        const text = oneLine(`QA: not fixed. ${verdict.ko.join(' ; ') || verdict.summary}`);
        return done([call('feedback', [path, text], { 0: [{ op: 'say', note: 'qa-back' }, ...finished, go('fixing', 'qa')], '*': [needs('prompt')] })]);
      }
      return done(halt(verdict.route === 'unclear' ? verdict.question || verdict.reason : verdict.reason));
    }
    if (!said('qa')) {
      return done([{ op: 'say', note: 'qa' }, call('qa', [root, number, path], { 0: mark('qa'), 3: [{ op: 'forget', note: 'qa' }, ...mark('qa')], '*': [needs('qa')] })]);
    }
    const lost: Op[] = said('qa-retried')
      ? [call('qa_why', [root, number, 'the QA run died twice'], { '*': [needs('qa')] })]
      : [{ op: 'say', note: 'qa-retried' }, { op: 'forget', note: 'qa' }];
    return done([call('qa_lost', [path], { 0: lost, '*': mark('qa') })]);
  }

  if (step === 'ship') {
    if (empty) return done([needs('nocommit', 'working', '-')]);
    if (set(pr) && (pushedAll || upstream === '')) return done([{ op: 'forget', note: 'asked-push' }, ...forgetDelivery, go('shipped')]);
    // A PR just opened is not in the cache yet: GitHub is read again before delivering again.
    if (now - since < input.settle) return done(waits('github', [{ op: 'refresh_prs' }]));
    if (deliveryPending) return done(waits('deliver'));
    if (said('asked-push')) return done([...forgetDelivery, needs('ship')]);
    // omac delivers (commit, tests, push, PR); an agent it cannot deliver for (no GitHub remote) is asked to push itself.
    const askPush: Op[] = [{ op: 'say', note: 'asked-push' }, call('feedback', [path], { 0: [go('fixing', 'ship')], '*': [needs('prompt')] }, 'loop-push')];
    if (input.deliverable === false) return done(waits('deliver', askPush));
    return done(waits('deliver', [call('deliver', [path], { 0: [{ op: 'say', note: `deliver-at-${now}` }, { op: 'say', note: 'asked-push' }], '*': [needs('prompt')] })]));
  }

  if (step === 'shipped') {
    if (!present) return done(waits('github'));
    if (!set(pr)) return done(waits('github'));
    if (now - since < input.settle) return done(waits('github'));
    if (!verdictCurrent) return done(waits('github', [{ op: 'refresh_prs' }]));
    if (ci === 'fail') {
      if (said('released')) return done([needs('regressed')]);
      const count = integer(fixes);
      if (count !== null && count >= 2) return done([needs('ci')]);
      return done([{ op: 'update', set: { fixes: String((count ?? 0) + 1) } }, call('feedback', [path, ''], { 0: [go('fixing', 'ship')], '*': [needs('prompt')] })]);
    }
    if (ci === 'pending') return done(waits('ci'));
    if (ci === 'not_observed' && now - since < 120) return done(waits('ci'));
    if (mergeable === 'conflicting') {
      if (said('released')) return done([needs('regressed')]);
      if (said('conflict')) return done([needs('conflict')]);
      return done([{ op: 'say', note: 'conflict' }, call('feedback', [path], { 0: [go('fixing', 'ship')], '*': [needs('prompt')] }, 'loop-conflict')]);
    }
    const verdict = mergeVerdict();
    if (verdict.ok) return done([go('ready')]);
    if (verdict.why === 'ci_not_observed') return done([needs('nochecks')]);
    if (verdict.why === 'ci_unknown') return done([needs('ci_unknown')]);
    if (['draft', 'changes_requested', 'review_required'].includes(verdict.why)) return done(waits('you'));
    return done(waits('github', verdict.why === 'stale' ? [{ op: 'refresh_prs' }] : []));
  }

  if (step === 'ready') {
    if (said('merge-asked')) {
      if (input.prState === 'merged') return done([{ op: 'forget', note: 'merge-asked' }, ...enterMerged()]);
      if (input.prState === 'closed') return done([{ op: 'forget', note: 'merge-asked' }, needs('unmerged', step, '-')]);
      if (mergeVerdict().ok) return done(waits('merging', [{ op: 'refresh_prs' }]));
      return done([{ op: 'forget', note: 'merge-asked' }, go('shipped')]);
    }
    if (!verdictCurrent) return done([go('shipped')]);
    if (!mergeVerdict().ok) return done([go('shipped')]);
    const more: Op[] = profile === 'serial' && !said('released') ? [{ op: 'say', note: 'released' }] : [];
    const merging = call('merge', [root, pr, field('pr_head')], { 0: [go('merged')], 6: [{ op: 'say', note: 'merge-asked' }, ...mark('merging')], 7: [...['review', 'review-retried', 'review-done', 'qa', 'qa-retried'].map((note): Op => ({ op: 'forget', note })), go('shipped')], '*': [needs('merge')] });
    if (autopilot && said('took-over')) return done([...more, needs('takeover')]);
    if (autopilot) {
      return done([...more, call('gate', [root, number, path, pr], { 0: [merging], 4: [needs('base')], 5: [needs('sensitive')], '*': [needs('merge')] })]);
    }
    if (merge === '1') return done([...more, merging]);
    const you = ciUnstarted ? 'ci_unstarted' : 'you';
    if (said('ready')) return done(waits(you, more));
    const vars = { number };
    hold.wait = you;
    return done([...more, { op: 'say', note: 'ready' }, { op: 'notify', title, key: 'loop.note.ready', vars, target: `pr|${pr}|${path}|ready` },
      { op: 'phone', kind: 'ready', title, key: 'loop.note.ready', vars, target: `pr|${pr}|${path}|ready` }]);
  }

  if (step === 'merged') {
    const after: Op[] = [go('done'), call('is_omac', [root], { 0: [call('restart', [], { '*': [] })], '*': [] })];
    const clean = call('clean', [root, number, path], { 2: mark('clean'), 0: after, '*': [needs('clean')] });
    const finished: Op[] = path !== '-' ? [{ op: 'say', note: 'cleaning' }, clean] : after;
    hold.wait = null;
    // The recap runs detached (2: still running); said once it ended, so the pull and the clean up wait for it.
    if (autopilot && path !== '-' && !said('recap')) return done([call('recap', [root, number, path, pr], { 2: [], '*': [{ op: 'say', note: 'recap' }] })]);
    if (said('cleaning')) return done([clean]);
    const checks = call('checks', [root, number], { 2: mark('checks'), 0: finished, '*': [needs('checks')] });
    if (said('checks')) return done([checks]);
    const pulled: Op[] = [...(profile === 'dependent' ? [call('handoff', [root, number, path, pr], { '*': [] })] : []), { op: 'say', note: 'checks' }, checks];
    // A pull that may pass at the next pass (3: the lock, the network) is tried again for
    // PULL_PATIENCE seconds before it needs you (#582).
    const retried: Op[] = now - since > PULL_PATIENCE ? [needs('pull')] : mark('pull');
    return done([call('pull', [root, number], { 0: pulled, 2: mark('pull'), 3: retried, '*': [needs('pull')] })]);
  }

  if (step === 'needs') {
    // The PR's merge closes its issue: a clean up that failed (work left, a worker offline) keeps the row until the worktree is gone.
    if (input.closed && !(need === 'clean' && present)) {
      const unshipped = present && ((unpushedCount ?? 0) > 0 || field('dirty') !== '0');
      if (!unshipped) return done([go('done')]);
      return done(need === 'closed' ? [] : [needs('closed')]);
    }
    if (need === 'clean') return done(present ? [] : [go('done')]);
    if (need === 'row' && set(back)) {
      const slash = back.indexOf('/');
      return done([{ op: 'update', set: { step: slash < 0 ? back : back.slice(0, slash), need: slash < 0 ? '-' : back.slice(slash + 1), back: '-', since: String(now) } }]);
    }
    if (need === 'stack') return done([go('working'), { op: 'update', set: { since: String(now) } }]);
    if (tstage === 'cleanup' && need !== 'unmerged') return done(enterMerged());
    const pushedSince = present && back.startsWith('head:') && set(head) && back !== `head:${head}`;
    if (need === 'ci' && set(pr) && (pushedSince || (verdictCurrent && (ci === 'pass' || ci === 'not_required')))) {
      return done([{ op: 'forget', note: 'needs-ci' }, ...(pushedSince ? [{ op: 'update', set: { fixes: '0' } } as Op] : []), go('shipped')]);
    }
    if ((need === 'nochecks' || need === 'ci_unknown') && set(pr) && verdictCurrent && ci === 'not_required') return done([{ op: 'forget', note: `needs-${need}` }, go('shipped')]);
    if ((need === 'review' || need === 'hold') && pushedSince) {
      const finished = ['review', 'review-retried', 'review-done', 'review-feedback', 'review-hold', `needs-${need}`].map((note): Op => ({ op: 'forget', note }));
      return done([...finished, go('review')]);
    }
    const more: Op[] = [];
    if (need === 'start' && present) more.push(...adopt(task!.stage));
    if (need === 'ship' && present && !empty && back !== `head:${head}`) more.push(go('ship'));
    if (need === 'takeover' && !input.closed && (pushedSince || astatus === 'working')) {
      return done([{ op: 'forget', note: 'needs-takeover' }, go('fixing', 'ship')]);
    }
    if (need === 'nocommit' && present && !empty) return done([go('working'), { op: 'update', set: { since: '0' } }]);
    if (['question', 'prompt', 'setup', 'report', 'tests', 'nocommit', 'stalled', 'qa'].includes(need) && astatus === 'working' && held !== 'setup') {
      if (back === '-') more.push({ op: 'update', set: { step: 'working', need: '-', since: String(now) } });
      else {
        const slash = back.indexOf('/');
        more.push({ op: 'update', set: { step: slash < 0 ? back : back.slice(0, slash), need: slash < 0 ? back : back.slice(slash + 1), back: '-', since: String(now) } });
      }
    }
    return done(more);
  }
  return done([]);
}

export const lines = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf-8').split('\n').filter((line) => line !== '') : []);

const placeOf = (input: Input): Place | undefined => input.places?.[input.machine || 'local'];
// Whether the row's machine can take one more agent: under its limit and not full. A machine nothing is known of has room
// (a worker offline makes the start wait on its own, start.wait).
const roomOn = (input: Input): boolean => {
  const place = placeOf(input);
  if (!place) return true;
  return !place.full && !(place.limit !== null && place.limit > 0 && place.agents >= place.limit);
};

// The rows of loop.tsv not done are decided in its order, on the same rows: a queued row that
// starts takes its slot for the rows after it, as when each row was decided after the previous
// one's operations were written; it takes its machine's place too, for the rows of every loop. A row no machine is imposed
// on is placed first (#1204), on the places as the rows before it left them.
export function decideAll(inputs: Input[]): { root: string; number: string; plan: Op[] }[] {
  return inputs.map((input) => {
    if (input.rooms && input.places) {
      input.placed = pickMachine(roomsWithPlaces(input.rooms, input.places));
      input.machine = input.placed?.machine ?? 'local';
    }
    const plan = decide(input);
    if (input.line?.[LOOP_COLUMNS.indexOf('step')] === 'queued' && starts(plan)) {
      input.line[LOOP_COLUMNS.indexOf('step')] = 'working';
      const place = placeOf(input);
      if (place) place.agents += 1;
    }
    return { root: input.root, number: input.number, plan };
  });
}

const starts = (plan: Op[]) => plan.some((op) => op.op === 'call' && op.fn === 'blocked' && (op.then?.['*'] ?? []).some((next) => next.op === 'go' && next.step === 'working'));

// What a pass reads: the loop and the tasks omac.db has (domainLines), the files of the state, each project's issues file and whether its CI counts (project_ci), the
// autopilot's review tries (OMAC_AUTOPILOT_REVIEW_TRIES) and OMAC_QA_DRY_RUN, as the bash says them (prim_loop_do projects).
export type Sources = { now: number; settle: number; stall: number; loopLines: string[]; taskLines: string[]; githubFile: string; databaseFile: string; issues: Map<string, string>; ciOff: Set<string>; reviewTries: number; qaDryRun: boolean };
type Files = Sources & { loopHeader: string; rows: string[][]; taskColumns: string[]; tasks: Record<string, string>[] };

export function filesOf(sources: Sources): Files {
  const [loopHeader, ...loopRows] = sources.loopLines;
  const [taskHeader, ...taskRows] = sources.taskLines;
  const taskColumns = (taskHeader ?? '').split('\t');
  const tasks = taskRows.map((taskLine) => {
    const values = taskLine.split('\t');
    return Object.fromEntries(taskColumns.map((name, i) => [name, values[i] ?? '']));
  });
  return { ...sources, loopHeader: loopHeader ?? '', rows: loopRows.map((line) => line.split('\t')), taskColumns, tasks };
}

// The input of one row from the files: its row by position, its worktree's first task row (not
// the main checkout) by column name.
export function inputOf(files: Files, line: string[]): Input {
  const { now, settle, stall, rows, githubFile, databaseFile } = files;
  const root = line[1] ?? '';
  const number = line[2] ?? '';
  const issuesFile = files.issues.get(root) ?? '';
  const notifiedAt = files.loopHeader.split('\t').indexOf('notified');
  const notified = notifiedAt >= 0 ? line[notifiedAt] ?? '' : '';
  // The row's own worktree first (its `path`): a PR of the same branch checked out for a review
  // would be a second task row of the issue, and the first row found is not always the right one.
  let task: Record<string, string> | null = null;
  const rowPath = line[LOOP_COLUMNS.indexOf('path')] ?? '-';
  if (files.taskColumns.includes('stage')) {
    const tasks = files.tasks;
    task = (rowPath !== '-' && rowPath !== '' ? tasks.find((one) => one.path === rowPath && one.main !== '1') : undefined)
      ?? tasks.find((one) => one.root === root && one.issue === number && one.main !== '1') ?? null;
  }
  const stepAt = LOOP_COLUMNS.indexOf('step');
  const pathAt = LOOP_COLUMNS.indexOf('path');
  const stored = line[stepAt] === 'qa' ? storedQa(databaseFile, line[pathAt] ?? '', integer(line[LOOP_COLUMNS.indexOf('since')]) ?? 0) : null;
  const taskHead = task?.head ?? '';
  const qaStale = !!stored && taskHead !== '' && taskHead !== '-' && stored.head !== taskHead;
  const qa = stored && !qaStale ? stored.verdict : null;
  const prNumber = Number(line[LOOP_COLUMNS.indexOf('pr')] ?? '') || Number(task?.pr ?? '') || 0;
  return { root, number, now, settle, stall, line, rows, notified, task, qa, qaStale, prState: prStateOf(databaseFile, root, prNumber), branchMerged: prMergedIn(databaseFile, root, { branch: task?.branch, head: task?.head, number: prNumber }), ciOff: files.ciOff.has(root), noCiWorkflow: !runsCiOnPullRequests(root), ciUnstarted: unstartedOf(databaseFile, root, prNumber, task?.pr_head ?? ''), githubAt: githubReadAt(githubFile, root), deliverable: githubRepo(databaseFile, root), qaDryRun: files.qaDryRun, reviewTries: files.reviewTries, closed: closedOnGithub(root, number, integer(line[LOOP_COLUMNS.indexOf('since')]) ?? 0, issuesFile, githubFile) };
}

// Whether ROOT is a GitHub project the sync reads (its repo in omac.db): omac delivers its tasks' work.
function githubRepo(databaseFile: string, root: string): boolean {
  if (!databaseFile || !fs.existsSync(databaseFile)) return false;
  const db = openDatabase(databaseFile, { migrating: false });
  try {
    return !!db.prepare('SELECT 1 FROM repos WHERE root = ?').get(root);
  } catch {
    return false;
  } finally {
    db.close();
  }
}

// What GitHub says of PR `number` ('' when the snapshot never saw it): open, merged or closed.
function prStateOf(databaseFile: string, root: string, number: number): string {
  if (!databaseFile || !fs.existsSync(databaseFile) || !number) return '';
  const db = openDatabase(databaseFile, { migrating: false });
  try {
    return ((db.prepare('SELECT state FROM prs WHERE root = ? AND number = ?').get(root, number) as { state: string } | undefined)?.state) ?? '';
  } finally {
    db.close();
  }
}

// Whether the failed checks GitHub keeps for PR `number` at commit `head` are all jobs it never started (checks.unstarted).
function unstartedOf(databaseFile: string, root: string, number: number, head: string): boolean {
  if (!databaseFile || !fs.existsSync(databaseFile) || !number || !head || head === '-') return false;
  const db = openDatabase(databaseFile, { migrating: false });
  try {
    const row = db.prepare('SELECT unstarted, sha FROM checks WHERE root = ? AND number = ?').get(root, number) as { unstarted: number; sha: string } | undefined;
    return !!row && row.unstarted === 1 && row.sha === head;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

// When GitHub was last read well for the repo (github.tsv's `updated`), null when unknown.
function githubReadAt(githubFile: string, root: string): number | null {
  const [header, ...rows] = lines(githubFile);
  const updatedAt = (header ?? '').split('\t').indexOf('updated');
  const repo = rows.map((row) => row.split('\t')).find((row) => row[1] === root);
  return repo && updatedAt >= 0 ? integer(repo[updatedAt]) : null;
}

// The last verdict stored for the worktree since the row entered `qa` (an older run, ended after
// the agent worked again, is not this round's), by its route and the criteria it found ko.
function storedQa(databaseFile: string, worktree: string, since: number): { verdict: QaVerdict; head: string } | null {
  if (!databaseFile || !fs.existsSync(databaseFile) || worktree === '' || worktree === '-') return null;
  const real = fs.existsSync(worktree) ? fs.realpathSync(worktree) : worktree;
  const db = openDatabase(databaseFile, { migrating: false });
  try {
    const found = db.prepare('SELECT route, reason, verdict, head FROM qa_verdicts WHERE path = ? AND ts >= ? ORDER BY ts DESC, id DESC LIMIT 1').get(real, since) as { route: string; reason: string; verdict: string; head: string } | undefined;
    if (!found) return null;
    let parsed: { criteria?: { criterion: string; status: string; proof: string }[]; question?: string; summary?: string; needs_account?: string[] } = {};
    try {
      parsed = JSON.parse(found.verdict);
    } catch {}
    const ko = (parsed.criteria ?? []).filter((one) => one.status === 'ko').map((one, i) => `${i + 1}) ${one.criterion} — ${one.proof.trim() || 'no proof'}`);
    // A missing test account (#842) is said by the route's reason, which names the keys, not by the agent's question.
    const question = parsed.needs_account?.length ? '' : parsed.question ?? '';
    return { head: found.head, verdict: { route: found.route, reason: found.reason, question, ko, summary: parsed.summary ?? '' } };
  } finally {
    db.close();
  }
}

// The issue is not among the open ones, and the whole list of open issues (every page) was read after
// the row last moved: an issue created since the last read, or one beyond a page that failed, is not
// mistaken for a closed one.
function closedOnGithub(root: string, number: string, since: number, issuesFile: string, githubFile: string): boolean {
  if (!issuesFile || !fs.existsSync(issuesFile) || lines(issuesFile).some((issue) => issue.split('\t')[0] === number)) return false;
  const [header, ...rows] = lines(githubFile);
  const inventoryAt = (header ?? '').split('\t').indexOf('issues_at');
  const repo = rows.map((row) => row.split('\t')).find((row) => row[1] === root);
  const complete = repo && inventoryAt >= 0 ? integer(repo[inventoryAt]) : null;
  return complete !== null && complete > since;
}
