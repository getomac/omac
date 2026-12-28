import { tempDir } from '@omac/base/tempdir.ts';
import { put } from '@omac/base/put.ts';
import { domainLines, domainText } from '@omac/base/store.ts';

const seedDomain = (dir: string, domain: string, text: string) => put(dir, domain, text, Date.now() / 1000);
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const state = tempDir('omac-flows-');
process.env.TMPDIR = tempDir('omac-flows-tmp-');
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
seedDomain(state, 'tasks', 'stage\tproject\troot\tpath\tbranch\ttitle\tmain\tbase\tagent\n'
  + 'ship\tshop\t/w/shop\t/w/shop/wt\t45-ship-it\tShip it\t0\torigin/main\tshop-45\n'
  + 'main\tshop\t/w/shop\t/w/shop\tmain\t-\t1\torigin/main\t-\n');
seedDomain(state, 'backlog', 'project\troot\tnumber\ttitle\tassignees\tlabels\tmine\tstarted\tnext\n'
  + 'shop\t/w/shop\t60\tMine\tme\t-\t1\t0\t-\nshop\t/w/shop\t61\tNot mine\t-\t-\t0\t0\t-\n');
const { FOLLOWS_KEPT_DAYS, RESUME_CHANGED, RETRY, afterFlow, deadlineOf, projectWorkerWith, pruneFollows, readRemoteWith, resumeFollows, runFlow, runPrimitivesWith, startMachine, step } = await import('./flows.ts');
await import('./register.ts');
const followUps = async () => {
  for (let tries = 0; tries < 50 && !fs.existsSync(path.join(state, 'action-follows.tsv')); tries++) await new Promise((resolve) => setTimeout(resolve, 10));
  fs.rmSync(path.join(state, 'action-follows.tsv'), { force: true });
};
const until = async (check: () => boolean, what: string) => {
  for (let tries = 0; tries < 400 && !check(); tries++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check(), `timed out waiting for ${what}`);
};
RETRY.minTimeout = 1;

type Answer = { outcome: 'done' | 'failed' | 'refused' | 'busy' | 'broken'; result?: Record<string, unknown>; error?: string };
// The primitives asked, and each one's answers in turn (the last one again once they run out).
function primitives(answers: Record<string, Answer[]> = {}) {
  const calls: string[] = [];
  runPrimitivesWith(async (name, args) => {
    calls.push([name, ...args].join(' '));
    const queue = answers[name] ?? [{ outcome: 'done', result: {} }];
    const answer = queue.length > 1 ? queue.shift()! : queue[0];
    return { outcome: answer.outcome, result: answer.result ?? {}, error: answer.error ?? '' };
  });
  return calls;
}
const job = (verb: string, args: string[]) => ({ id: 'abcdef123456', verb, args, key: args[0] });

test('shell executes the exact user command once without an agent and never replays its run', async () => {
  const command = "printf 'é\t*'\nprintf error >&2";
  const shellJob = { ...job('shell', ['/w/shop/wt', Buffer.from(command).toString('base64')]), id: 'shell-test-success' };
  const calls = primitives({ 'shell-run': [{ outcome: 'done', result: { code: 0 } }] });
  const end = await runFlow(shellJob, () => {});
  assert.equal(end.code, 0);
  assert.deepEqual(calls, [`shell-run /w/shop/wt shell-test-success ${command}`]);
  const resumed = await runFlow(shellJob, () => {}, { status: 'active', value: 'run', context: { lines: [], data: {}, failed: [] } } as any);
  assert.equal(resumed.code, 1);
  assert.match(resumed.reason, /not run again/);
  assert.equal(calls.length, 1);
});

test('shell keeps a nonzero command exit code and does not retry a refused launch', async () => {
  const shellJob = { ...job('shell', ['/w/shop/wt', Buffer.from('false').toString('base64')]), id: 'shell-test-failure' };
  const calls = primitives({ 'shell-run': [{ outcome: 'done', result: { code: 7 } }] });
  const end = await runFlow(shellJob, () => {});
  assert.equal(end.code, 1);
  assert.match(end.reason, /code 7/);
  assert.equal(calls.length, 1);
  const refused = primitives({ 'shell-run': [{ outcome: 'refused', error: 'busy shell' }] });
  const failed = await runFlow({ ...shellJob, id: 'shell-test-refused' }, () => {});
  assert.equal(failed.reason, 'busy shell');
  assert.equal(refused.length, 1);
});

test('push: one idempotent primitive, retried after a failure, its branch in the output', async () => {
  const calls = primitives({ push: [{ outcome: 'failed', error: 'network' }, { outcome: 'done', result: { branch: '45-ship-it' } }] });
  const saved: unknown[] = [];
  const end = await runFlow(job('push', ['/w/shop/wt']), (snapshot) => saved.push(snapshot));
  assert.deepEqual([end.code, end.output, calls], [0, 'Pushed 45-ship-it', ['push /w/shop/wt', 'push /w/shop/wt']]);
  assert.ok(saved.length > 0);
});

test('commit: one primitive asked once with the message, its refusal is the job\'s reason', async () => {
  const done = primitives({ commit: [{ outcome: 'done', result: { sha: 'abc1234', message: 'Add the cart' } }] });
  const end = await runFlow(job('commit', ['/w/shop/wt', 'Add the cart']), () => {});
  assert.deepEqual([end.code, end.output, done], [0, 'Committed: Add the cart', ['commit /w/shop/wt Add the cart']]);
  primitives({ commit: [{ outcome: 'done', result: { already: true } }] });
  assert.equal((await runFlow(job('commit', ['/w/shop/wt', 'Again']), () => {})).output, 'Nothing to commit');
  const refused = primitives({ commit: [{ outcome: 'refused', error: 'not committed: .env would go to GitHub, and a .env file holds secrets.' }] });
  const failed = await runFlow(job('commit', ['/w/shop/wt', 'Add the cart']), () => {});
  assert.deepEqual([failed.code, failed.reason, refused.length], [1, 'not committed: .env would go to GitHub, and a .env file holds secrets.', 1]);
});

test('test: the run is kept as a fact of the task, a failing command fails the job with its code', async () => {
  const done = primitives({ 'test-run': [{ outcome: 'done', result: { code: 0, sha: 'abc1234', command: 'pnpm test', seconds: 2, timedOut: false } }] });
  const end = await runFlow({ ...job('test', ['/w/shop/wt']), id: 'test-run-1' }, () => {});
  assert.deepEqual([end.code, end.output, done.length], [0, 'Tests passed in 2s', 1]);
  assert.match(done[0], /^test-run \/w\/shop\/wt /);
  primitives({ 'test-run': [{ outcome: 'done', result: { code: 1, sha: 'abc1234', command: 'pnpm test', seconds: 4, timedOut: false } }] });
  const failed = await runFlow({ ...job('test', ['/w/shop/wt']), id: 'test-run-2' }, () => {});
  assert.deepEqual([failed.code, failed.reason], [1, 'Tests failed with exit code 1']);
  primitives({ 'test-run': [{ outcome: 'done', result: { code: 124, sha: 'abc1234', command: 'make test', seconds: 300, timedOut: true } }] });
  assert.equal((await runFlow({ ...job('test', ['/w/shop/wt']), id: 'test-run-3' }, () => {})).reason, 'Tests timed out after 300s');
  primitives({ 'test-run': [{ outcome: 'refused', error: 'no test command: save one in Settings › Projects › Workflow' }] });
  assert.equal((await runFlow({ ...job('test', ['/w/shop/wt']), id: 'test-run-4' }, () => {})).reason, 'no test command: save one in Settings › Projects › Workflow');
});

test('a refused primitive is not asked again, and its reason is the job\'s', async () => {
  const calls = primitives({ 'pr-merge': [{ outcome: 'refused', error: 'method: merge, squash or rebase' }] });
  const end = await runFlow(job('merge', ['/w/shop', '43', 'squash']), () => {});
  assert.deepEqual([end.code, end.reason, calls], [1, 'method: merge, squash or rebase', ['pr-merge /w/shop 43 squash']]);
});

test('a primitive that only runs once is not retried after a failure', async () => {
  const calls = primitives({ 'agent-send': [{ outcome: 'failed', error: 'tmux did not take the text' }, { outcome: 'done' }] });
  await assert.rejects(step('agent-send', ['claude', 'hi'], job('feedback', ['/w/shop/wt'])), /tmux did not take the text/);
  assert.deepEqual(calls, ['agent-send claude hi']);
});

test('a busy primitive waits its turn', async () => {
  const calls = primitives({ pull: [{ outcome: 'busy', error: 'another pull of /w/shop is running' }, { outcome: 'busy', error: 'another pull of /w/shop is running' }, { outcome: 'busy', error: 'another pull of /w/shop is running' }, { outcome: 'done', result: { pulled: true } }] });
  assert.equal((await step('pull', ['/w/shop'], job('merge', ['/w/shop']))).outcome, 'done');
  assert.equal(calls.length, 4);
});

test('discard: every step in order, the PR closed, the worktree, both branches and the issue gone', async () => {
  const calls = primitives({ 'pr-for-branch': [{ outcome: 'done', result: { open: 51, merged: null, remote: true } }] });
  const end = await runFlow(job('discard', ['/w/shop/wt', 'Not needed']), () => {});
  assert.deepEqual([end.code, end.output], [0, 'Discarded Ship it']);
  assert.deepEqual(calls, [
    'pr-for-branch /w/shop 45-ship-it',
    'pr-close /w/shop 51 Discarded from the cockpit: Not needed',
    'worktree-remove /w/shop/wt force',
    'branch-delete /w/shop 45-ship-it remote',
  ]);
  afterFlow(job('discard', ['/w/shop/wt', 'Not needed']), end.notes);
  await followUps();
  assert.equal(calls.at(-1), 'issue-close /w/shop 45 not-planned Discarded from the cockpit: Not needed');
});

test('discard with keep: the issue stays open, you come off its assignees and the backlog is read again', async () => {
  const calls = primitives({ 'pr-for-branch': [{ outcome: 'done', result: { open: null, merged: null, remote: false } }] });
  const keep = job('discard', ['/w/shop/wt', 'Not needed', 'keep']);
  const end = await runFlow(keep, () => {});
  assert.equal(end.code, 0);
  afterFlow(keep, end.notes);
  await followUps();
  assert.deepEqual(calls.slice(-2), ['issue-assign /w/shop 45 remove', 'backlog-sync /w/shop']);
  assert.ok(!calls.some((call) => call.startsWith('issue-close')));
});

test('discard: a merged PR is removed like a clean up, its issue left as the merge closed it; a main checkout is refused', async () => {
  let calls = primitives({ 'pr-for-branch': [{ outcome: 'done', result: { open: null, merged: 50, remote: true } }] });
  let end = await runFlow(job('discard', ['/w/shop/wt', '']), () => {});
  assert.equal(end.code, 0);
  assert.ok(calls.includes('worktree-remove /w/shop/wt force'));
  assert.ok(!calls.some((call) => call.startsWith('issue-close') || call.startsWith('pr-close')));
  calls = primitives();
  end = await runFlow(job('discard', ['/w/shop', '']), () => {});
  assert.deepEqual([end.code, end.reason, calls], [1, "shop is the project's main checkout: nothing to discard", []]);
});

test('discard: what could not go is said, and the job fails after doing the rest', async () => {
  const calls = primitives({ 'branch-delete': [{ outcome: 'refused', error: '45-ship-it kept on GitHub' }] });
  const end = await runFlow(job('discard', ['/w/shop/wt', '']), () => {});
  assert.deepEqual([end.code, end.reason], [1, 'Discarded Ship it but 45-ship-it kept on GitHub']);
  assert.equal(calls.at(-1), 'branch-delete /w/shop 45-ship-it');
  afterFlow(job('discard', ['/w/shop/wt', '']), end.notes, false);
  await followUps();
  assert.equal(calls.at(-1), 'issue-close /w/shop 45 not-planned Discarded from the cockpit');
});

test('park: marked first, the open PR made a draft, the agent stopped; unpark makes it ready again and sends what it needs', async () => {
  const { parkedOf: parkedIn } = await import('./parked.ts');
  const { db } = await import('@omac/base/state.ts');
  const parkedOf = (worktree: string) => parkedIn(db(), worktree);
  let calls = primitives({ 'pr-for-branch': [{ outcome: 'done', result: { open: 51, merged: null, remote: true } }] });
  let end = await runFlow(job('park', ['/w/shop/wt']), () => {});
  assert.deepEqual([end.code, end.output], [0, 'Set aside Ship it']);
  assert.deepEqual(calls, ['pr-for-branch /w/shop 45-ship-it', 'pr-ready /w/shop 51 off', 'agent-stop shop-45']);
  assert.deepEqual(parkedOf('/w/shop/wt'), { path: '/w/shop/wt', root: '/w/shop', branch: '45-ship-it', pr: '51', drafted: '1', since: parkedOf('/w/shop/wt')!.since });
  assert.match(domainText(state, 'parked'), /^\/w\/shop\/wt\t\/w\/shop\t45-ship-it\t51\t1\t[0-9]+\n$/);
  calls = primitives({ 'pr-for-branch': [{ outcome: 'done', result: { open: 51, merged: null, remote: true } }], 'pr-ready': [{ outcome: 'done', result: { number: 51, already: true } }] });
  end = await runFlow(job('park', ['/w/shop/wt']), () => {});
  assert.equal(parkedOf('/w/shop/wt')!.drafted, '1');
  calls = primitives({ 'feedback-text': [{ outcome: 'done', result: { text: 'Fix the conflicts' } }] });
  end = await runFlow(job('unpark', ['/w/shop/wt']), () => {});
  assert.deepEqual([end.code, end.output], [0, 'Took Ship it back: sent to its agent']);
  assert.deepEqual(calls, ['pr-ready /w/shop 51 on', 'feedback-text /w/shop/wt', 'agent-prompt /w/shop/wt Fix the conflicts']);
  assert.equal(parkedOf('/w/shop/wt'), undefined);
  assert.equal(domainText(state, 'parked'), '');
  end = await runFlow(job('unpark', ['/w/shop/wt']), () => {});
  assert.deepEqual([end.code, end.reason], [1, 'Ship it is not set aside']);
});

test('park: a PR GitHub keeps ready is said after the rest is done; a main checkout is refused', async () => {
  const { parkedOf, unparkTask } = await import('./parked.ts');
  const { db } = await import('@omac/base/state.ts');
  let calls = primitives({ 'pr-for-branch': [{ outcome: 'done', result: { open: 51, merged: null, remote: true } }], 'pr-ready': [{ outcome: 'failed', error: 'drafts are not supported' }] });
  let end = await runFlow(job('park', ['/w/shop/wt']), () => {});
  assert.deepEqual([end.code, end.reason], [1, 'Set aside Ship it but PR #51 stayed ready for review (drafts are not supported)']);
  assert.equal(calls.at(-1), 'agent-stop shop-45');
  assert.equal(parkedOf(db(), '/w/shop/wt')!.drafted, '0');
  unparkTask({ db: db(), dir: state }, '/w/shop/wt');
  calls = primitives();
  end = await runFlow(job('park', ['/w/shop', '']), () => {});
  assert.deepEqual([end.code, end.reason, calls], [1, "shop is the project's main checkout: nothing to set aside", []]);
});

test('after a restart, a flow resumes at the step it was in, not from the start', async () => {
  let release: () => void = () => {};
  const blocked = new Promise<void>((resolve) => (release = resolve));
  const calls = primitives();
  runPrimitivesWith(async (name, args) => {
    calls.push([name, ...args].join(' '));
    if (name === 'worktree-remove') await blocked;
    return { outcome: 'done', result: name === 'pr-for-branch' ? { open: null, merged: null, remote: false } : {}, error: '' };
  });
  let kept: any;
  const first = runFlow(job('discard', ['/w/shop/wt', '']), (snapshot) => (kept = snapshot));
  await until(() => kept?.value === 'remove', 'the flow to reach the remove step');
  const lost = structuredClone(kept);
  release();
  await first;
  const resumed = primitives();
  const end = await runFlow(job('discard', ['/w/shop/wt', '']), () => {}, lost);
  assert.equal(end.code, 0);
  assert.deepEqual(resumed, ['worktree-remove /w/shop/wt force', 'branch-delete /w/shop 45-ship-it']);
});

test('the backlog: GitHub first, then the backlog read again', async () => {
  let calls = primitives();
  assert.equal((await runFlow(job('close', ['/w/shop', '61', 'not planned']), () => {})).output, 'Closed #61');
  assert.deepEqual(calls, ['issue-close /w/shop 61 not-planned', 'backlog-sync /w/shop']);
  calls = primitives();
  await runFlow(job('unassign', ['/w/shop', '60']), () => {});
  assert.deepEqual(calls, ['issue-assign /w/shop 60 remove', 'backlog-sync /w/shop']);
});

test('place: into Next, or out of it and assigned to you or not, only when that changes', async () => {
  let calls = primitives();
  assert.equal((await runFlow(job('place', ['/w/shop', '61', 'next']), () => {})).output, 'Moved #61 to Next');
  assert.deepEqual(calls, ['next /w/shop 61 add']);
  calls = primitives();
  await runFlow(job('place', ['/w/shop', '61', 'mine']), () => {});
  assert.deepEqual(calls, ['next /w/shop 61 drop', 'issue-assign /w/shop 61 add', 'backlog-sync /w/shop']);
  calls = primitives();
  await runFlow(job('place', ['/w/shop', '60', 'mine']), () => {});
  assert.deepEqual(calls, ['next /w/shop 60 drop', 'backlog-sync /w/shop']);
  calls = primitives();
  await runFlow(job('place', ['/w/shop', '60', 'rest']), () => {});
  assert.deepEqual(calls, ['next /w/shop 60 drop', 'issue-assign /w/shop 60 remove', 'backlog-sync /w/shop']);
});

test('pin and move change Next once: a step that may not run twice is not resumed', async () => {
  const calls = primitives({ next: [{ outcome: 'failed', error: 'x' }, { outcome: 'done', result: { next: true } }] });
  assert.equal((await runFlow(job('pin', ['/w/shop', '61']), () => {})).reason, 'x');
  assert.deepEqual(calls, ['next /w/shop 61 toggle']);
  const end = await runFlow(job('move', ['/w/shop', '61', '-1']), () => {}, { status: 'active', value: 'move', context: { lines: [], data: {}, failed: [] } } as any);
  assert.deepEqual([end.code, end.reason], [1, 'interrupted in move: not run again, check the card']);
});

test('feedback: the text composed, then given to the agent once, even when sending fails', async () => {
  const calls = primitives({ 'feedback-text': [{ outcome: 'done', result: { text: 'Fix the CI' } }], 'agent-prompt': [{ outcome: 'failed', error: 'the agent did not take it' }] });
  const end = await runFlow(job('feedback', ['/w/shop/wt', 'Please']), () => {});
  assert.deepEqual([end.code, end.reason, calls], [1, 'the agent did not take it', ['feedback-text /w/shop/wt Please', 'agent-prompt /w/shop/wt Fix the CI']]);
  const lost = await runFlow(job('feedback', ['/w/shop/wt']), () => {}, { status: 'active', value: 'send', context: { lines: [], data: { text: 'x' }, failed: [] } } as any);
  assert.equal(lost.reason, 'interrupted in send: not run again, check the card');
});

test('checkpoint-restore: the files put back once, how many said; refused while the agent works, never asked again', async () => {
  let calls = primitives({ 'checkpoint-restore': [{ outcome: 'done', result: { files: 3, saved: 1792300100, snapshot: 1792300000 } }] });
  let end = await runFlow(job('checkpoint-restore', ['/w/shop/wt', '1792300000']), () => undefined);
  assert.deepEqual([end.code, end.output, calls], [0, 'Restored 3 files as they were before that message', ['checkpoint-restore /w/shop/wt 1792300000']]);
  calls = primitives({ 'checkpoint-restore': [{ outcome: 'refused', error: 'its agent is working' }] });
  end = await runFlow(job('checkpoint-restore', ['/w/shop/wt', '1792300000']), () => undefined);
  assert.deepEqual([end.code, end.reason, calls], [1, 'its agent is working', ['checkpoint-restore /w/shop/wt 1792300000']]);
});

test('agent-switch: the conversation composed, then the task given to the other agent once', async () => {
  let calls = primitives({ 'handoff-text': [{ outcome: 'done', result: { text: 'You take over' } }] });
  let end = await runFlow(job('agent-switch', ['/w/shop/wt', 'claude']), () => undefined);
  assert.deepEqual([end.code, end.output, calls], [0, 'claude took over, with the conversation so far', ['handoff-text /w/shop/wt claude', 'agent-switch /w/shop/wt claude You take over']]);
  calls = primitives({ 'handoff-text': [{ outcome: 'done', result: { text: 'Take over' } }] });
  await runFlow(job('agent-switch', ['/w/shop/wt', 'codex', 'interrupt']), () => undefined);
  assert.equal(calls.at(-1), 'agent-switch /w/shop/wt codex Take over interrupt');
  calls = primitives({ 'handoff-text': [{ outcome: 'refused', error: 'no conversation to hand over' }] });
  end = await runFlow(job('agent-switch', ['/w/shop/wt', 'claude']), () => undefined);
  assert.deepEqual([end.code, end.reason, calls], [1, 'no conversation to hand over', ['handoff-text /w/shop/wt claude']]);
});

test('the verbs run whole: what the action printed, once, and a failure not run twice', async () => {
  let calls = primitives({ ship: [{ outcome: 'done', result: { said: 'PR #45 opened\n' } }] });
  let end = await runFlow(job('draft', ['/w/shop/wt']), () => undefined);
  assert.deepEqual([end.code, end.output, calls], [0, 'PR #45 opened', ['ship /w/shop/wt draft']]);
  calls = primitives({ 'issue-start': [{ outcome: 'failed', error: 'No agent' }] });
  end = await runFlow(job('start', ['/w/shop', '60', 'local', 'claude']), () => undefined);
  assert.deepEqual([end.code, end.reason, calls], [1, 'No agent', ['issue-start /w/shop 60 local claude']]);
  calls = primitives({ 'agent-update': [{ outcome: 'failed', error: 'npm' }, { outcome: 'done', result: { said: '' } }] });
  end = await runFlow(job('agent-update', ['claude']), () => undefined);
  assert.deepEqual([end.code, end.reason, calls], [1, 'npm', ['agent-update claude']]);
  calls = primitives();
  await runFlow(job('orchestrator-pause', ['/w/shop']), () => undefined);
  await runFlow(job('stack-hold', ['/w/shop/wt', 'retry']), () => undefined);
  assert.deepEqual(calls, ['orchestrator /w/shop pause', 'stack-decide /w/shop/wt retry']);
});

test('a follow-up never holds the job: merged first, the pull after, a failed pull only said', async () => {
  let release: () => void = () => {};
  const pulled = new Promise<void>((resolve) => (release = resolve));
  const calls: string[] = [];
  runPrimitivesWith(async (name, args) => {
    calls.push([name, ...args].join(' '));
    if (name === 'pull') {
      await pulled;
      return { outcome: 'refused', result: {}, error: 'local changes' };
    }
    return { outcome: 'done', result: {}, error: '' };
  });
  const end = await runFlow(job('merge', ['/w/shop', '43', 'squash']), () => undefined);
  assert.deepEqual([end.code, end.output], [0, 'Merged PR #43']);
  afterFlow(job('merge', ['/w/shop', '43', 'squash']), end.notes);
  await until(() => calls.length === 2, 'the follow-up pull to start');
  assert.deepEqual(calls, ['pr-merge /w/shop 43 squash', 'pull /w/shop']);
  assert.ok(!fs.existsSync(path.join(state, 'action-follows.tsv')));
  release();
  await followUps();
  afterFlow(job('merge', ['/w/shop', '44', 'squash']), end.notes, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
});

test('a merge confirmed is published at once: the PR is merged in the rows and the caches while the pull never answers', async () => {
  const { db } = await import('@omac/base/state.ts');
  db().prepare("INSERT OR REPLACE INTO repos (root, slug, label, repo, user) VALUES ('/w/shop', 'shop', 'shop', 'o/shop', '')").run();
  db().prepare("INSERT OR REPLACE INTO prs (root, number, state, title, branch, url, seen_at) VALUES ('/w/shop', 77, 'open', 'T', 'b77', 'u', 1)").run();
  const calls: string[] = [];
  runPrimitivesWith(async (name, args) => {
    calls.push([name, ...args].join(' '));
    if (name === 'pull') return new Promise(() => undefined);
    return { outcome: 'done', result: {}, error: '' };
  });
  const end = await runFlow(job('merge', ['/w/shop', '77', 'squash']), () => undefined);
  assert.equal(end.code, 0);
  const row = db().prepare("SELECT state, merged_at FROM prs WHERE root = '/w/shop' AND number = 77").get() as { state: string; merged_at: string };
  assert.equal(row.state, 'merged');
  assert.ok(Date.parse(row.merged_at) > 0);
  assert.match(fs.readFileSync(path.join(state, 'prs-merged-at-shop.tsv'), 'utf-8'), /^b77\t/);
  assert.ok(!calls.includes('pull /w/shop'));
});

test('a snapshot in a step that no longer exists, or a broken one, ends failed and the process stays up', async () => {
  const calls = primitives();
  const gone = await runFlow(job('discard', ['/w/shop/wt', '']), () => {}, { status: 'active', value: 'gone', context: { lines: [], data: {}, failed: [] }, flowVersion: 2 } as any);
  assert.deepEqual([gone.code, gone.reason], [1, 'could not resume: check the card']);
  const broken = await runFlow(job('discard', ['/w/shop/wt', '']), () => {}, { status: 'active', value: 'remove', context: null, flowVersion: 2 } as any);
  assert.deepEqual([broken.code, broken.reason], [1, 'could not resume: check the card']);
  assert.deepEqual(calls, []);
});

test('a snapshot kept by another version of the flow is not resumed (#617)', async () => {
  const calls = primitives();
  const saved: any[] = [];
  await runFlow(job('push', ['/w/shop/wt']), (snapshot) => saved.push(snapshot));
  assert.equal(saved.at(-1).flowVersion, 1);
  const end = await runFlow(job('discard', ['/w/shop/wt', '']), () => {}, { status: 'active', value: 'remove', context: { lines: [], data: {}, failed: [] }, flowVersion: 99 } as any);
  assert.deepEqual([end.code, end.reason], [1, RESUME_CHANGED]);
  assert.deepEqual(calls, ['push /w/shop/wt']);
});

const { db } = await import('@omac/base/state.ts');

test('group-start reserves once, launches only the primary issue and refuses an overlapping group', async () => {
  const { db } = await import('@omac/base/state.ts');
  const { groupOf } = await import('./issueGroups.ts');
  db().prepare('DELETE FROM issue_groups').run();
  let calls = primitives({ 'issue-start': [{ outcome: 'done', result: { said: 'One agent started' } }] });
  const launch = job('group-start', ['/w/shop', '60 61', 'local', 'claude']);
  const saved: any[] = [];
  const end = await runFlow(launch, (snapshot) => saved.push(snapshot));
  assert.deepEqual([end.code, end.output, calls], [0, 'One agent started', ['issue-start /w/shop 60 local claude']]);
  assert.deepEqual(groupOf(db(), '/w/shop', '61').map((row) => row.number), ['60', '61']);
  calls = primitives();
  const duplicate = await runFlow({ ...launch, id: 'different123' }, () => {});
  assert.equal(duplicate.code, 1);
  assert.match(duplicate.reason, /already belongs/);
  assert.deepEqual(calls, []);
  const active = saved.findLast((snapshot) => snapshot.value === 'issue-start');
  const resumed = await runFlow(launch, () => {}, active);
  assert.match(resumed.reason, /interrupted in issue-start/);
  assert.deepEqual(calls, []);
  db().prepare('DELETE FROM issue_groups').run();
});

test('a failed grouped start releases an unattached reservation and never retries the agent', async () => {
  const { db } = await import('@omac/base/state.ts');
  const { groupOf } = await import('./issueGroups.ts');
  const calls = primitives({ 'issue-start': [{ outcome: 'failed', error: 'No agent' }] });
  const end = await runFlow(job('group-start', ['/w/shop', '60 61']), () => {});
  assert.equal(end.reason, 'No agent');
  assert.deepEqual(calls, ['issue-start /w/shop 60']);
  assert.deepEqual(groupOf(db(), '/w/shop', '61'), []);
});


test('a batch of 2: started on its first item alone, each stop commits (#N), pushes and starts the next in a fresh session, the last one ships one PR', async () => {
  const { db } = await import('@omac/base/state.ts');
  const { groupOf, membersToClose } = await import('./issueGroups.ts');
  db().prepare('DELETE FROM issue_groups').run();
  const calls: string[] = [];
  const envs: Record<string, string>[] = [];
  const answers: Record<string, Answer[]> = { 'issue-start': [{ outcome: 'done', result: { said: 'Started #60' } }] };
  runPrimitivesWith(async (name, args, env) => {
    calls.push([name, ...args].join(' '));
    envs.push(env ?? {});
    const queue = answers[name] ?? [{ outcome: 'done', result: {} }];
    const answer = queue.length > 1 ? queue.shift()! : queue[0];
    return { outcome: answer.outcome, result: answer.result ?? {}, error: answer.error ?? '' };
  });
  const states = () => groupOf(db(), '/w/shop', '60').map((item) => `${item.number}:${item.state}:${item.base}:${item.head}`);
  const started = await runFlow(job('batch-start', ['/w/shop', '60 61', '-', 'local', 'claude']), () => {});
  assert.deepEqual([started.code, started.output, calls], [0, 'Started #60', ['issue-start /w/shop 60 local claude - code - - - - - - -']]);
  assert.equal(envs[0].OMAC_BATCH_ITEM, '60');
  assert.deepEqual(states(), ['60:doing::', '61:todo::']);
  assert.match(domainText(state, 'batches'), /\t60\t60\t0\tdoing\t/);
  db().prepare("UPDATE issue_groups SET branch = '60-cart', path = '/w/shop/wt'").run();

  const ready = { outcome: 'ready', reported: true, status: 'done', loop: false, tests: null, committed: true };
  calls.length = 0;
  answers['deliver-prepare'] = [{ outcome: 'done', result: { ...ready, head: 'aaa1111', message: 'Add the cart (#60)', summary: 'The cart is there' } }];
  answers['batch-brief'] = [{ outcome: 'done', result: { file: '/tmp/prompts/shop-61.md' } }];
  const first = await runFlow(job('batch-advance', ['/w/shop/wt', '1000']), () => {});
  assert.deepEqual([first.code, first.output], [0, '#60 done: Add the cart (#60) pushed\n#61 started in a fresh session']);
  assert.deepEqual(calls.map((call) => call.split(' ').slice(0, 2).join(' ')), ['deliver-prepare /w/shop/wt', 'push /w/shop/wt', 'deliver-record /w/shop/wt', 'batch-wip restore', 'batch-brief /w/shop', 'agent-fresh /w/shop/wt']);
  assert.deepEqual([calls[0], calls[4], calls[5]], ['deliver-prepare /w/shop/wt 1000', 'batch-brief /w/shop /w/shop/wt 61', 'agent-fresh /w/shop/wt /tmp/prompts/shop-61.md']);
  assert.deepEqual(states(), ['60:done::aaa1111', '61:doing:aaa1111:']);
  assert.equal(groupOf(db(), '/w/shop', '60')[0].summary, 'The cart is there');

  calls.length = 0;
  answers['deliver-prepare'] = [{ outcome: 'done', result: { ...ready, head: 'aaa1111', committed: false, message: 'Work on 60-cart (#61)' } }];
  assert.equal((await runFlow(job('deliver', ['/w/shop/wt']), () => {})).output, 'Nothing to deliver for #61');
  assert.deepEqual(calls, ['deliver-prepare /w/shop/wt 0']);

  calls.length = 0;
  answers['deliver-prepare'] = [{ outcome: 'done', result: { ...ready, head: 'bbb2222', message: 'Add the basket (#61)' } }];
  answers.ship = [{ outcome: 'done', result: { said: 'PR opened: Add the cart' } }];
  answers['batch-enroll'] = [{ outcome: 'done', result: { enrolled: true } }];
  const last = await runFlow(job('batch-advance', ['/w/shop/wt']), () => {});
  assert.deepEqual([last.code, last.output], [0, '#61 done: Add the basket (#61) pushed\nPR opened: Add the cart\n#60 is in the loop for its review']);
  assert.deepEqual(calls.map((call) => call.split(' ')[0]), ['deliver-prepare', 'push', 'deliver-record', 'ship', 'batch-enroll']);
  assert.equal(calls[4], 'batch-enroll /w/shop /w/shop/wt 60');
  assert.deepEqual(states(), ['60:done::aaa1111', '61:done:aaa1111:bbb2222']);
  assert.deepEqual(membersToClose(groupOf(db(), '/w/shop', '60')), ['60', '61']);
  assert.match((await runFlow(job('batch-advance', ['/w/shop/wt']), () => {})).reason, /no item of a batch is in progress/);
  db().prepare('DELETE FROM issue_groups').run();
});

test('a batch on a worker (#1256): started there under the lease root#N with the item\'s brief made here, each next item a task-start again on the same task and branch, the PR opened here', async () => {
  const { db, now } = await import('@omac/base/state.ts');
  const { groupOf, activeGroups } = await import('./issueGroups.ts');
  const { doingAt } = await import('./batches.ts');
  const workers = await import('@omac/workers/workers.ts');
  db().prepare('DELETE FROM issue_groups').run();
  process.env.OMAC_WORKERS = 'on';
  workers.heartbeat(db(), 'batchbox', { omac: workers.omacVersion() }, now());
  const calls: string[] = [];
  const envs: Record<string, string>[] = [];
  const answers: Record<string, Answer[]> = {
    'issue-branch': [{ outcome: 'done', result: { branch: '60-cart', repo: 'acme/shop', prompt: 'Do #60', mode: 'code', account: 'claude-perso' } }],
    'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }],
  };
  runPrimitivesWith(async (name, args, env) => {
    calls.push([name, ...args].join(' ').trimEnd());
    envs.push(env ?? {});
    const queue = answers[name] ?? [{ outcome: 'done', result: {} }];
    const answer = queue.length > 1 ? queue.shift()! : queue[0];
    return { outcome: answer.outcome, result: answer.result ?? {}, error: answer.error ?? '' };
  });
  const started = await runFlow({ ...job('batch-start', ['/w/shop', '60 61', '-', '', '', '', '', '', 'high', '', 'batchbox']), id: 'remote123456' }, () => {});
  assert.deepEqual([started.code, started.output], [0, 'Waiting for batchbox: it is offline, 60-cart starts at its first heartbeat']);
  assert.deepEqual(calls, ['issue-branch /w/shop 60   code', 'task-start /w/shop#60 acme/shop 60-cart claude claude-perso Do #60 code high']);
  assert.equal(envs[0].OMAC_BATCH_ITEM, '60', 'the brief of the first item alone, made here');
  assert.deepEqual(groupOf(db(), '/w/shop', '60').map((item) => `${item.number}:${item.state}:${item.branch}:${item.path}`), ['60:doing:60-cart:', '61:todo:60-cart:']);

  db().prepare("UPDATE task_leases SET state = 'live', path = '/m/shop/60-cart', session = 'shop-1', branch = '60-cart' WHERE task = '/w/shop#60'").run();
  assert.equal(doingAt(db(), '/m/shop/60-cart')?.number, '60', 'the worktree of the worker found by its lease before the batch knows it');
  const ready = { outcome: 'ready', reported: true, status: 'done', loop: false, tests: null, committed: true };
  calls.length = 0;
  answers['deliver-gate'] = [{ outcome: 'done', result: { gate: 'on', refusal: 'omac: the project asks for an acceptance contract and none is agreed.' } }];
  answers['deliver-prepare'] = [{ outcome: 'done', result: { ...ready, head: 'aaa1111', message: 'Add the cart (#60)' } }];
  answers['batch-brief'] = [{ outcome: 'done', result: { file: '/tmp/shop-61.md', prompt: 'Do #61', repo: 'acme/shop', settings: { PROJECT_TEST: 'pnpm test' } } }];
  answers['task-start'] = [{ outcome: 'done', result: { path: '/m/shop/60-cart', session: 'shop-2' } }];
  const first = await runFlow({ ...job('batch-advance', ['/m/shop/60-cart']), id: 'advance12345' }, () => {});
  assert.deepEqual([first.code, first.output], [0, '#60 done: Add the cart (#60) pushed\n#61 started in a fresh session on batchbox']);
  assert.deepEqual(calls.filter((call) => !call.startsWith('deliver-record')), [
    'deliver-gate /w/shop 60 /m/shop/60-cart', 'deliver-prepare /m/shop/60-cart 0 on  60', 'push /m/shop/60-cart',
    'batch-brief /w/shop /m/shop/60-cart 61 60-cart', 'agent-stop shop-1',
    'task-start /w/shop#60 acme/shop 60-cart claude claude-perso Do #61 code     {"PROJECT_TEST":"pnpm test"}',
  ], 'no contract asked of an item, no order but the closed list\'s');
  assert.deepEqual(groupOf(db(), '/w/shop', '60').map((item) => `${item.number}:${item.state}:${item.path}`), ['60:done:/m/shop/60-cart', '61:doing:/m/shop/60-cart']);
  assert.deepEqual(activeGroups(db()), ['/w/shop\t60-group', '/w/shop\t61-group'], 'a worktree on a worker keeps its batch in use');
  assert.equal(workers.leaseOf(db(), '/w/shop#60')?.state, 'live');

  db().prepare("UPDATE task_leases SET session = 'shop-2' WHERE task = '/w/shop#60'").run();
  calls.length = 0;
  answers['deliver-prepare'] = [{ outcome: 'done', result: { ...ready, head: 'bbb2222', message: 'Add the basket (#61)' } }];
  answers.push = [{ outcome: 'done', result: { branch: '60-cart' } }];
  answers['pr-open'] = [{ outcome: 'done', result: { opened: true, url: 'https://github.com/acme/shop/pull/9' } }];
  const last = await runFlow({ ...job('batch-advance', ['/m/shop/60-cart']), id: 'advance67890' }, () => {});
  assert.deepEqual([last.code, last.output], [0, '#61 done: Add the basket (#61) pushed\nPushed 60-cart and opened https://github.com/acme/shop/pull/9']);
  assert.deepEqual(calls.map((call) => call.split(' ')[0]), ['deliver-gate', 'deliver-prepare', 'push', 'deliver-record', 'push', 'pr-open']);
  delete process.env.OMAC_WORKERS;
  db().prepare('DELETE FROM task_leases').run();
  db().prepare('DELETE FROM issue_groups').run();
});

test('a blocked item of a batch (#1252): its question kept and its work set aside, the next one that does not wait for it starts; the user answers, retries or ships without it', async () => {
  const { db } = await import('@omac/base/state.ts');
  const { groupOf } = await import('./issueGroups.ts');
  db().prepare('DELETE FROM issue_groups').run();
  const insert = db().prepare("INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path, kind, state, after) VALUES ('/w/shop', ?, '60', ?, 'a1', '60-cart', '/w/shop/wt', 'batch', ?, ?)");
  [['60', 0, 'doing', ''], ['61', 1, 'todo', ''], ['62', 2, 'todo', '60']].forEach(([number, position, itemState, after]) => insert.run(number, position, itemState, after));
  const states = () => groupOf(db(), '/w/shop', '60').map((item) => `${item.number}:${item.state}`);
  const item = (number: string) => groupOf(db(), '/w/shop', '60').find((row) => row.number === number)!;
  const ready = { outcome: 'ready', reported: true, status: 'done', loop: false, tests: null, committed: true };

  let calls = primitives({
    'deliver-prepare': [{ outcome: 'done', result: { outcome: 'nothing', why: 'blocked', question: 'Which API?', options: ['v1', 'v2'] } }],
    'batch-wip': [{ outcome: 'done', result: { commit: 'c0ffee', ref: 'refs/omac/batch/60' } }, { outcome: 'done', result: { already: true } }],
    'batch-brief': [{ outcome: 'done', result: { file: '/tmp/shop-61.md' } }],
  });
  const blocked = await runFlow(job('batch-advance', ['/w/shop/wt']), () => {});
  assert.deepEqual([blocked.code, blocked.output], [0, '#60 is blocked: Which API?\nThe work of #60 is set aside in refs/omac/batch/60\n#61 started in a fresh session']);
  assert.deepEqual(calls, ['deliver-prepare /w/shop/wt 0', 'batch-wip save /w/shop/wt 60', 'batch-wip restore /w/shop/wt 61', 'batch-brief /w/shop /w/shop/wt 61', 'agent-fresh /w/shop/wt /tmp/shop-61.md']);
  assert.deepEqual(states(), ['60:blocked', '61:doing', '62:todo']);
  assert.deepEqual(JSON.parse(item('60').question), { text: 'Which API?', options: ['v1', 'v2'], by: 'agent' });

  calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: { ...ready, head: 'bbb2222', message: 'Add the basket (#61)' } }] });
  const waits = await runFlow(job('batch-advance', ['/w/shop/wt']), () => {});
  assert.deepEqual([waits.code, waits.output], [0, '#61 done: Add the basket (#61) pushed\nThe batch waits: no other issue can start']);
  assert.deepEqual(calls.map((call) => call.split(' ')[0]), ['deliver-prepare', 'push', 'deliver-record']);
  assert.deepEqual(states(), ['60:blocked', '61:done', '62:todo'], '#62 waits for the blocked #60');

  calls = primitives({ 'batch-wip': [{ outcome: 'done', result: { conflicts: [] } }], 'batch-brief': [{ outcome: 'done', result: { file: '/tmp/shop-60.md' } }] });
  const answered = await runFlow(job('batch-item', ['/w/shop', '60', '60', 'answer', 'Use v2']), () => {});
  assert.deepEqual([answered.code, answered.output], [0, 'Answered #60\nThe work set aside for #60 is back\n#60 started in a fresh session']);
  assert.deepEqual(calls, ['batch-wip restore /w/shop/wt 60', 'batch-brief /w/shop /w/shop/wt 60', 'agent-fresh /w/shop/wt /tmp/shop-60.md']);
  assert.deepEqual([states(), item('60').answer, item('60').base, item('60').question], [['60:doing', '61:done', '62:todo'], 'Use v2', 'bbb2222', '']);

  calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: { ...ready, reported: false, committed: false, head: 'bbb2222' } }] });
  const empty = await runFlow(job('batch-advance', ['/w/shop/wt']), () => {});
  assert.deepEqual([empty.code, empty.output], [0, '#60 is blocked: The agent of #60 stopped without a change nor a report\nThe batch waits: no other issue can start']);
  assert.deepEqual(JSON.parse(item('60').question), { text: 'The agent of #60 stopped without a change nor a report', options: ['Retry', 'Skip'], by: 'omac' });

  calls = primitives();
  assert.equal((await runFlow(job('batch-item', ['/w/shop', '60', '60', 'retry']), () => {})).code, 0);
  assert.deepEqual(states(), ['60:doing', '61:done', '62:todo']);
  calls = primitives({
    'deliver-prepare': [{ outcome: 'done', result: { outcome: 'refused', kind: 'precheck', reason: 'lint failed', loop: false } }],
    'deliver-record': [{ outcome: 'done', result: { resend: true, text: 'Not delivered: lint failed', refusals: 1 } }, { outcome: 'done', result: { resend: false, text: '', refusals: 2 } }],
  });
  assert.equal((await runFlow(job('batch-advance', ['/w/shop/wt']), () => {})).output, '#60 not delivered: lint failed');
  assert.deepEqual(calls.slice(-1), ['agent-prompt /w/shop/wt Not delivered: lint failed'], 'the first refusal goes back to the agent');
  assert.equal(item('60').state, 'doing');
  const twice = await runFlow(job('batch-advance', ['/w/shop/wt']), () => {});
  assert.match(twice.output, /^#60 is blocked: #60 not delivered twice in a row: lint failed\n/);
  assert.deepEqual(states(), ['60:blocked', '61:done', '62:todo']);

  calls = primitives();
  assert.match((await runFlow(job('batch-item', ['/w/shop', '60', '61', 'move', '0']), () => {})).reason, /#61 is done: cannot move/);
  calls = primitives({ ship: [{ outcome: 'done', result: { said: 'PR opened' } }] });
  const shipped = await runFlow(job('batch-item', ['/w/shop', '60', '60', 'ship-blocked']), () => {});
  assert.deepEqual([shipped.code, shipped.output, calls], [0, 'Skipped #60, #62\nPR opened', ['ship /w/shop/wt', 'batch-enroll /w/shop /w/shop/wt 60']]);
  assert.deepEqual(states(), ['60:skipped', '61:done', '62:skipped']);
  db().prepare('DELETE FROM issue_groups').run();
});

test('a batch with an item blocked opens no PR on a delivery (#1327): the item blocked last takes up the work its agent did once answered in its chat, done then the PR; with no work, blocked again on the same question', async () => {
  const { db } = await import('@omac/base/state.ts');
  const { groupOf } = await import('./issueGroups.ts');
  db().prepare('DELETE FROM issue_groups').run();
  const question = JSON.stringify({ text: 'Which API?', options: ['v1', 'v2'], by: 'agent' });
  const insert = db().prepare("INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path, kind, state, after, base, head, question, at) VALUES ('/w/shop', ?, '60', ?, 'a1', '60-cart', '/w/shop/wt', 'batch', ?, ?, ?, ?, ?, ?)");
  const reset = (blocked: string, other: string, after = '') => {
    db().prepare('DELETE FROM issue_groups').run();
    insert.run('60', 0, other, '', 'aaa1111', other === 'done' ? 'bbb2222' : '', '', 400);
    insert.run('61', 1, blocked, after, 'bbb2222', '', blocked === 'blocked' ? question : '', 500);
  };
  const item = (number: string) => groupOf(db(), '/w/shop', '60').find((row) => row.number === number)!;

  reset('blocked', 'done');
  let calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: { outcome: 'nothing', why: 'empty' } }] });
  const idle = await runFlow(job('deliver', ['/w/shop/wt', '0']), () => {});
  assert.deepEqual([idle.code, idle.output], [0, 'The batch waits: #61 is blocked']);
  assert.deepEqual(calls, ['deliver-prepare /w/shop/wt 0']);
  assert.deepEqual([item('61').state, item('61').question, item('61').at], ['blocked', question, 500], 'the same question, the same point');

  calls = primitives({
    'deliver-prepare': [{ outcome: 'done', result: { outcome: 'ready', reported: true, status: 'done', loop: false, tests: null, committed: true, head: 'ccc3333', message: 'Add the basket (#61)' } }],
    ship: [{ outcome: 'done', result: { said: 'Opened https://github.com/acme/shop/pull/9' } }],
  });
  const resumed = await runFlow(job('deliver', ['/w/shop/wt', '0']), () => {});
  assert.deepEqual([resumed.code, resumed.output], [0, '#61 done: Add the basket (#61) pushed\nOpened https://github.com/acme/shop/pull/9']);
  assert.deepEqual(calls.map((call) => call.split(' ')[0]), ['deliver-prepare', 'push', 'deliver-record', 'ship', 'batch-enroll']);
  assert.deepEqual([item('61').state, item('61').head, item('61').base], ['done', 'ccc3333', 'bbb2222']);

  reset('todo', 'skipped', '60');
  calls = primitives();
  const waits = await runFlow(job('deliver', ['/w/shop/wt', '0']), () => {});
  assert.deepEqual([waits.code, waits.output, calls], [0, 'The batch waits: no other issue can start', []]);
  db().prepare('DELETE FROM issue_groups').run();
});

test('batch-item stop: the agent stopped, its work set aside, the item todo again; skip and move change the order without starting anything while one is doing', async () => {
  const { db } = await import('@omac/base/state.ts');
  const { groupOf } = await import('./issueGroups.ts');
  db().prepare('DELETE FROM issue_groups').run();
  const insert = db().prepare("INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path, kind, state) VALUES ('/w/shop', ?, '60', ?, 'a1', '60-cart', '/w/shop/wt', 'batch', ?)");
  [['60', 0, 'doing'], ['61', 1, 'todo'], ['62', 2, 'todo']].forEach(([number, position, itemState]) => insert.run(number, position, itemState));
  const order = () => groupOf(db(), '/w/shop', '60').map((item) => `${item.number}:${item.state}`);
  let calls = primitives();
  assert.equal((await runFlow(job('batch-item', ['/w/shop', '60', '62', 'move', '0']), () => {})).output, 'Moved #62');
  assert.deepEqual(order(), ['60:doing', '62:todo', '61:todo']);
  assert.equal((await runFlow(job('batch-item', ['/w/shop', '60', '61', 'skip']), () => {})).output, 'Skipped #61');
  assert.deepEqual(calls, [], 'an item is doing: nothing else starts');
  calls = primitives();
  assert.equal((await runFlow(job('batch-item', ['/w/shop', '60', '60', 'stop']), () => {})).output, 'Stopped the batch: #60 is to do again');
  assert.deepEqual(calls, ['agent-stop shop-45', 'batch-wip save /w/shop/wt 60']);
  assert.deepEqual(order(), ['60:todo', '62:todo', '61:skipped']);
  assert.match((await runFlow(job('batch-item', ['/w/shop', '60', '60', 'pause']), () => {})).reason, /^op: one of add, answer, move, retry, ship-blocked, skip, stop$/);
  db().prepare('DELETE FROM issue_groups').run();
});

test('batch-start: AFTER decides the first item, a pair outside the batch or a batch where every item waits starts nothing', async () => {
  const { db } = await import('@omac/base/state.ts');
  const { groupOf } = await import('./issueGroups.ts');
  db().prepare('DELETE FROM issue_groups').run();
  let calls = primitives({ 'issue-start': [{ outcome: 'done', result: { said: 'Started' } }] });
  assert.equal((await runFlow(job('batch-start', ['/w/shop', '60 61', '60:61']), () => {})).code, 0);
  assert.deepEqual(groupOf(db(), '/w/shop', '60').map((item) => `${item.number}:${item.state}:${item.after}`), ['60:todo:61', '61:doing:']);
  db().prepare('DELETE FROM issue_groups').run();
  calls = primitives();
  assert.match((await runFlow(job('batch-start', ['/w/shop', '60 61', '60:62']), () => {})).reason, /must both be in the batch/);
  assert.match((await runFlow({ ...job('batch-start', ['/w/shop', '60 61', '60:61 61:60']), id: 'loop12345678' }, () => {})).reason, /every one waits/);
  assert.deepEqual([calls, groupOf(db(), '/w/shop', '60')], [[], []]);
  calls = primitives({ 'issue-start': [{ outcome: 'failed', error: 'No agent' }] });
  assert.equal((await runFlow({ ...job('batch-start', ['/w/shop', '60 61']), id: 'fail12345678' }, () => {})).reason, 'No agent');
  assert.deepEqual(groupOf(db(), '/w/shop', '60'), []);
  const listed = domainLines(state, 'backlog').join('\n') + '\n';
  calls = primitives({ 'issue-start': [{ outcome: 'done', result: { said: 'Started' } }] });
  runPrimitivesWith(async (name, args) => {
    calls.push([name, ...args].join(' '));
    if (name === 'backlog-sync') seedDomain(state, 'backlog', listed + 'shop\t/w/shop\t62\tJust created\t-\t-\t1\t0\t-\n');
    return { outcome: 'done', result: name === 'issue-start' ? { said: 'Started' } : {}, error: '' };
  });
  const fresh = await runFlow({ ...job('batch-start', ['/w/shop', '60 62']), id: 'sync12345678' }, () => {});
  assert.deepEqual([fresh.code, calls.map((call) => call.split(' ')[0])], [0, ['backlog-sync', 'issue-start']], 'an issue created a moment ago is read again before being refused');
  seedDomain(state, 'backlog', listed);
  db().prepare('DELETE FROM issue_groups').run();
  calls = primitives();
  assert.match((await runFlow({ ...job('batch-start', ['/w/shop', '60 63']), id: 'none12345678' }, () => {})).reason, /#63 is not an available open issue/);
  assert.deepEqual(calls, ['backlog-sync /w/shop']);
});

test('clean and discard apply their follow-up to every issue of the common worktree', async () => {
  const { db } = await import('@omac/base/state.ts');
  db().prepare('DELETE FROM issue_groups').run();
  for (const [position, number] of ['45', '61'].entries()) {
    db().prepare('INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('/w/shop', number, '45', position, 'group', '45-ship-it', '/w/shop/wt');
  }
  let calls = primitives({ 'pr-for-branch': [{ outcome: 'done', result: { merged: 51 } }] });
  const clean = job('clean', ['/w/shop/wt']);
  const cleaned = await runFlow(clean, () => {});
  afterFlow(clean, cleaned.notes);
  await followUps();
  assert.deepEqual(calls.filter((call) => call.startsWith('issue-close')), [
    'issue-close /w/shop 45 completed Closed by OMAC at clean up: PR #51 merged.',
    'issue-close /w/shop 61 completed Closed by OMAC at clean up: PR #51 merged.',
  ]);
  calls = primitives({ 'pr-for-branch': [{ outcome: 'done', result: { open: null, merged: null, remote: false } }] });
  const discard = job('discard', ['/w/shop/wt', 'Later', 'keep']);
  const discarded = await runFlow(discard, () => {});
  afterFlow(discard, discarded.notes);
  await followUps();
  assert.deepEqual(calls.slice(-3), ['issue-assign /w/shop 45 remove', 'issue-assign /w/shop 61 remove', 'backlog-sync /w/shop']);
  db().prepare('DELETE FROM issue_groups').run();
  primitives({ 'worktree-remove': [{ outcome: 'done', result: { already: true } }] });
  const gone = await runFlow(job('clean', ['/w/gone']), () => {});
  assert.equal(gone.code, 0);
  assert.equal(gone.output, 'gone is already cleaned up');
});

test('a flow has one deadline: no attempt starts after it, and each one gets what is left', async () => {
  const waited: (number | undefined)[] = [];
  const calls: string[] = [];
  runPrimitivesWith(async (name, args, _env, timeout) => {
    calls.push(name);
    waited.push(timeout);
    return { outcome: 'done', result: {}, error: '' };
  });
  const late = { ...job('push', ['/w/shop/wt']), timeout: 600, deadline: Date.now() / 1000 - 1 };
  await assert.rejects(step('push', ['/w/shop/wt'], late), /deadline passed/);
  assert.deepEqual(calls, []);
  const soon = { ...job('push', ['/w/shop/wt']), timeout: 600, deadline: Date.now() / 1000 + 20 };
  await step('push', ['/w/shop/wt'], soon);
  assert.ok(waited[0]! > 0 && waited[0]! <= 20);
  assert.equal(deadlineOf({ ...job('push', []), timeout: 100 }, 1000), 1300);
});

test('a merge that outlasted its time is read back from GitHub before it is tried again', async () => {
  const calls: string[] = [];
  runPrimitivesWith(async (name, args) => {
    calls.push([name, ...args].join(' '));
    return { outcome: 'failed', result: {}, error: 'the primitive outlasted its time and was stopped', timedOut: true };
  });
  readRemoteWith(async () => ({ merged: true }));
  const answer = await step('pr-merge', ['/w/shop', '45'], job('merge', ['/w/shop', '45']));
  assert.deepEqual([answer.outcome, answer.result.reconciled, calls.length], ['done', true, 1]);
  readRemoteWith(async () => ({ merged: false }));
  const retried: string[] = [];
  let first = true;
  runPrimitivesWith(async (name) => {
    retried.push(name);
    if (!first) return { outcome: 'done', result: { merged: true }, error: '' };
    first = false;
    return { outcome: 'failed', result: {}, error: 'timed out', timedOut: true };
  });
  assert.equal((await step('pr-merge', ['/w/shop', '45'], job('merge', ['/w/shop', '45']))).outcome, 'done');
  assert.equal(retried.length, 2, 'not merged on GitHub: tried again');
});

test('a follow-up the server did not finish is replayed once at the next start, and never again', async () => {
  const { db } = await import('@omac/base/state.ts');
  const calls = primitives();
  const merged = { id: 'crashed-merge', verb: 'merge', args: ['/w/shop', '46', 'squash'], key: '/w/shop#46' };
  const notes = { lines: ['Merged PR #46'], data: { root: '/w/shop', number: '46' }, failed: [] };
  db().prepare("INSERT INTO follows (id, job, verb, args, state, attempts, at) VALUES ('f-crashed', 'crashed-merge', 'merge', ?, 'running', 1, 1)").run(JSON.stringify({ job: merged, notes }));
  await resumeFollows();
  assert.deepEqual(calls.filter((call) => call.startsWith('pull')), ['pull /w/shop']);
  const row = db().prepare("SELECT state, attempts FROM follows WHERE id = 'f-crashed'").get() as { state: string; attempts: number };
  assert.deepEqual([row.state, row.attempts], ['done', 2]);
  await resumeFollows();
  assert.equal(calls.filter((call) => call.startsWith('pull')).length, 1, 'a done follow-up is not run again');
  await followUps();
});

test('a follow-up that keeps failing is given up after its attempts, with its error kept', async () => {
  const { db } = await import('@omac/base/state.ts');
  primitives();
  const stuck = { id: 'stuck-merge', verb: 'merge', args: ['/w/shop', '47', 'squash'], key: '/w/shop#47' };
  db().prepare("INSERT INTO follows (id, job, verb, args, state, attempts, error, at) VALUES ('f-stuck', 'stuck-merge', 'merge', ?, 'queued', 3, 'boom', 1)").run(JSON.stringify({ job: stuck, notes: { lines: [], data: {}, failed: [] } }));
  await resumeFollows();
  const row = db().prepare("SELECT state, error FROM follows WHERE id = 'f-stuck'").get() as { state: string; error: string };
  assert.deepEqual([row.state, row.error], ['failed', 'gave up after too many attempts']);
});

test('deliver: nothing to deliver, a question put on the card, a refusal told once, a delivery shipped and recorded whatever the tests say, never running them', async () => {
  const { db } = await import('@omac/base/state.ts');
  const worktree = '/w/shop/wt';
  const recorded = (calls: string[]) => calls.filter((call) => call.startsWith('deliver-record ')).map((call) => JSON.parse(call.slice(`deliver-record ${worktree} `.length)));
  let calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: { outcome: 'nothing' } }] });
  assert.deepEqual([(await runFlow(job('deliver', [worktree]), () => {})).output, calls], ['Nothing to deliver', [`deliver-prepare ${worktree} 0`]]);

  calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: { outcome: 'blocked', question: 'Which color?', options: ['Red', 'Blue'], loop: false } }] });
  assert.equal((await runFlow(job('deliver', [worktree, '1000']), () => {})).output, 'Waiting on a question: Which color?');
  assert.deepEqual(recorded(calls), [{ blocked: true, question: 'Which color?', options: ['Red', 'Blue'], loop: false }]);
  assert.equal(calls[0], `deliver-prepare ${worktree} 1000`);

  calls = primitives({
    'deliver-prepare': [{ outcome: 'done', result: { outcome: 'refused', kind: 'env', reason: '.env would go to GitHub', next: 'Add it to .gitignore', loop: true } }],
    'deliver-record': [{ outcome: 'done', result: { resend: true, text: 'Not delivered: .env would go to GitHub' } }],
  });
  assert.equal((await runFlow(job('deliver', [worktree]), () => {})).output, 'Not delivered: .env would go to GitHub');
  assert.deepEqual(calls.map((call) => call.split(' ')[0]), ['deliver-prepare', 'deliver-record', 'agent-prompt']);
  assert.deepEqual(recorded(calls), [{ delivered: false, kind: 'env', reason: '.env would go to GitHub', next: 'Add it to .gitignore', loop: true }]);

  const ready = { outcome: 'ready', head: 'abc1234', message: 'Add the cart', reported: false, status: '', summary: '', last: 'I added the cart', loop: false, tests: null };
  calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: ready }], ship: [{ outcome: 'done', result: { said: 'PR opened: Add the cart' } }] });
  const end = await runFlow(job('deliver', [worktree]), () => {});
  assert.deepEqual([end.code, end.output, calls.map((call) => call.split(' ')[0])], [0, 'PR opened: Add the cart', ['deliver-prepare', 'ship', 'deliver-record']]);
  assert.deepEqual(recorded(calls), [{ delivered: true, needsReview: false, reported: false, status: '', summary: '', last: 'I added the cart', loop: false, message: 'Add the cart' }]);

  const precheck = { status: 'timeout', seconds: 135, output: 'passed: Syntax\nnot checked: ShellCheck (shellcheck missing)\nnot checked: Fixtures (past 120 s)' };
  calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: { ...ready, precheck } }], ship: [{ outcome: 'done', result: { said: 'PR opened' } }] });
  assert.equal((await runFlow(job('deliver', [worktree]), () => {})).output,
    'PR opened\nFast checks stopped after 135s: not checked\nFast checks not checked: ShellCheck (shellcheck missing)\nFast checks not checked: Fixtures (past 120 s)');

  calls = primitives({
    'deliver-prepare': [{ outcome: 'done', result: { outcome: 'refused', kind: 'precheck', reason: 'fast checks failed before the push (PROJECT_PRECHECK):\nfailed: Syntax\nlib/x.sh: line 3: syntax error', next: 'Fix what failed', loop: true } }],
    'deliver-record': [{ outcome: 'done', result: { resend: true, text: 'Not delivered: fast checks failed' } }],
  });
  assert.match((await runFlow(job('deliver', [worktree]), () => {})).output, /^Not delivered: fast checks failed before the push/);
  assert.deepEqual(calls.map((call) => call.split(' ')[0]), ['deliver-prepare', 'deliver-record', 'agent-prompt']);

  calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: { ...ready, reported: true, status: 'done', tests: { command: 'npm test', ok: true, stale: true } } }] });
  await runFlow(job('deliver', [worktree]), () => {});
  assert.equal(recorded(calls)[0].needsReview, true);

  calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: { ...ready, tests: { command: 'npm test', ok: false, stale: false } } }], ship: [{ outcome: 'done', result: { said: 'PR opened' } }] });
  assert.equal((await runFlow(job('deliver', [worktree]), () => {})).output, 'PR opened');
  assert.deepEqual([calls.map((call) => call.split(' ')[0]), recorded(calls)[0].delivered, recorded(calls)[0].needsReview], [['deliver-prepare', 'ship', 'deliver-record'], true, true]);

  for (const [id, code, error] of [['deliver-timed-out', 124, ''], ['deliver-failed', 1, ''], ['deliver-lock', 75, 'The tests could not start: another test run kept the machine\'s test lock past the wait']] as const) {
    db().prepare('INSERT INTO test_runs (id, path, command, sha, started, finished, code, seconds, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, worktree, 'npm test', 'abc1234', Date.now() / 1000, Date.now() / 1000, code, 300, error);
    calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: ready }], ship: [{ outcome: 'done', result: { said: 'PR opened' } }] });
    assert.equal((await runFlow(job('deliver', [worktree]), () => {})).output, 'PR opened', id);
    assert.deepEqual([calls.map((call) => call.split(' ')[0]), recorded(calls)[0].needsReview], [['deliver-prepare', 'ship', 'deliver-record'], true], id);
  }
  db().prepare('DELETE FROM test_runs WHERE path = ?').run(worktree);

  calls = primitives({ 'deliver-prepare': [{ outcome: 'done', result: ready }], ship: [{ outcome: 'refused', error: 'Could not push 45-ship-it: gitleaks found a secret' }] });
  assert.equal((await runFlow(job('deliver', [worktree]), () => {})).output, 'Not delivered: Could not push 45-ship-it: gitleaks found a secret');
  assert.deepEqual(recorded(calls)[0], { delivered: false, kind: 'push', reason: 'Could not push 45-ship-it: gitleaks found a secret', next: '', loop: false });
});

test('dismiss: the question set aside through its primitive alone, never a word to the agent; nothing waiting is already done', async () => {
  const worktree = '/w/shop/wt';
  let calls = primitives({ 'report-dismiss': [{ outcome: 'done', result: { dismissed: true } }] });
  assert.deepEqual([(await runFlow(job('dismiss', [worktree]), () => {})).output, calls], ['Set aside', [`report-dismiss ${worktree}`]]);
  calls = primitives({ 'report-dismiss': [{ outcome: 'done', result: { already: true } }] });
  assert.deepEqual([(await runFlow(job('dismiss', [worktree]), () => {})).output, calls], ['Nothing waits on you', [`report-dismiss ${worktree}`]]);
});

test('a start on a worker: the branch made here, the lease taken, the machine half sent to that worker only; without a machine, as always', async () => {
  const workers = await import('@omac/workers/workers.ts');
  const { db, now } = await import('@omac/base/state.ts');
  const branched = { outcome: 'done' as const, result: { branch: '60-mine', repo: 'acme/shop', title: 'Mine', prompt: 'Do #60', account: 'claude-perso' } };
  let calls = primitives();
  await runFlow(job('start', ['/w/shop', '60', 'local', 'claude', '', '', '', '', '', '', '', '', '', 'vps']), () => undefined);
  await runFlow(job('start', ['/w/shop', '60', 'local', 'claude']), () => undefined);
  assert.deepEqual(calls.map((call) => call.trimEnd()), ['issue-start /w/shop 60 local claude', 'issue-start /w/shop 60 local claude']);

  calls = primitives({ 'issue-branch': [branched] });
  let end = await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.equal(end.reason, 'workers are not enabled (OMAC_WORKERS)');
  process.env.OMAC_WORKERS = 'on';
  end = await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.match(end.reason ?? '', /never connected/);

  workers.heartbeat(db(), 'mac', {}, now() - 3600);
  calls = primitives({ 'issue-branch': [branched] });
  end = await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.match(end.reason ?? '', /^mac does not say its version of omac/);
  assert.deepEqual([calls, workers.leaseOf(db(), '/w/shop#60')], [[], null], 'a worker that does not say its omac: no branch, no lease');

  workers.heartbeat(db(), 'mac', { omac: { commit: '0'.repeat(40) } }, now() - 3600);
  calls = primitives({ 'issue-branch': [branched], 'task-start': [{ outcome: 'done', result: { held: 'worker-update' } }] });
  end = await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.match(end.output ?? '', /^Waiting for mac: it updates omac first \(0000000 → [0-9a-f]{7}\), then 60-mine starts$/, 'a worker on another omac: the start waits for its update (#1474)');
  assert.deepEqual([calls.length, workers.leaseOf(db(), '/w/shop#60')?.state], [2, 'waiting']);
  db().prepare('DELETE FROM task_leases').run();

  workers.heartbeat(db(), 'mac', { omac: workers.omacVersion() }, now() - 3600);
  const told: Record<string, string | undefined> = {};
  runPrimitivesWith(async (name, args, env) => {
    told[name] = env?.OMAC_START_MACHINE;
    return { outcome: 'done', result: name === 'issue-branch' ? branched.result! : { held: 'worker-offline' }, error: '' };
  });
  await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.equal(told['issue-branch'], 'mac', 'the brief is written for the machine the agent starts on: whether the site runs there (#2059)');

  calls = primitives({ 'issue-branch': [branched], 'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }] });
  end = await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.equal(end.output, 'Waiting for mac: it is offline, 60-mine starts at its first heartbeat');
  assert.deepEqual(calls.map((call) => call.trimEnd()), ['issue-branch /w/shop 60', 'task-start /w/shop#60 acme/shop 60-mine claude claude-perso Do #60']);
  assert.deepEqual([workers.leaseOf(db(), '/w/shop#60')?.worker, workers.leaseOf(db(), '/w/shop#60')?.state, workers.leaseOf(db(), '/w/shop#60')?.account], ['mac', 'waiting', 'claude-perso'], 'the account the VPS picked is the lease\'s: the worker asks its token by the lease');
  db().prepare('DELETE FROM task_leases').run();

  calls = primitives({ 'issue-branch': [branched], 'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }] });
  await runFlow(job('start', ['/w/shop', '60', '', 'codex', '', 'code', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.equal(calls[1].trimEnd(), 'task-start /w/shop#60 acme/shop 60-mine codex  Do #60');
  assert.equal(workers.leaseOf(db(), '/w/shop#60')?.account, '');
  db().prepare('DELETE FROM task_leases').run();

  const coded = { outcome: 'done' as const, result: { ...branched.result, mode: 'code', fresh: true }, error: '' };
  calls = primitives({ 'issue-branch': [coded], 'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }] });
  await runFlow(job('start', ['/w/shop', '60', 'staging', 'claude', 'main', 'code', '', '', '', '', 'on', 'high', 'claude-opus-5-5', 'mac']), () => undefined);
  assert.deepEqual(calls, ['issue-branch /w/shop 60 claude main code', 'task-start /w/shop#60 acme/shop 60-mine claude claude-perso Do #60 code high claude-opus-5-5 staging on'], 'the mode of the brief\'s contract, the effort, model, env and stack of the Start');
  db().prepare('DELETE FROM task_leases').run();

  const configured = { outcome: 'done' as const, result: { ...branched.result, mode: 'code', settings: { test: 'pnpm test' } }, error: '' };
  calls = primitives({ 'issue-branch': [configured], 'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }] });
  await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.equal(calls[1], 'task-start /w/shop#60 acme/shop 60-mine claude claude-perso Do #60 code     {"test":"pnpm test"}', 'the project\'s settings of the VPS go with the Start');
  db().prepare('DELETE FROM task_leases').run();

  const placed = { outcome: 'done' as const, result: { ...branched.result, mode: 'code', project: 'acme', role: 'shop' }, error: '' };
  calls = primitives({ 'issue-branch': [placed], 'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }] });
  await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.equal(calls[1], 'task-start /w/shop#60 acme/shop 60-mine claude claude-perso Do #60 code      acme shop', 'the project and role of the repo here go with the Start, to lay its clone at ~/Projets/acme/dev/shop (#1529)');
  db().prepare('DELETE FROM task_leases').run();

  const asked: string[] = [];
  runPrimitivesWith(async (name, args) => {
    asked.push([name, ...args].join(' ').trimEnd());
    if (name === 'issue-branch') return coded;
    if (name !== 'task-start') return { outcome: 'done', result: {}, error: '' };
    db().prepare("DELETE FROM task_leases WHERE task = ? AND state = 'waiting'").run(args[0]);
    return { outcome: 'refused', result: {}, error: 'no project of acme/shop on this machine' };
  });
  end = await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.match(end.reason ?? '', /no project of acme\/shop/);
  assert.equal(asked.at(-1), 'branch-delete /w/shop 60-mine empty', 'the branch made for a refused start is deleted from GitHub');
  asked.length = 0;
  runPrimitivesWith(async (name, args) => {
    asked.push([name, ...args].join(' ').trimEnd());
    if (name === 'issue-branch') return { ...coded, result: { ...coded.result, fresh: false }, error: '' };
    if (name === 'task-start') db().prepare("DELETE FROM task_leases WHERE task = ? AND state = 'waiting'").run(args[0]);
    return name === 'task-start' ? { outcome: 'refused', result: {}, error: 'refused' } : { outcome: 'done', result: {}, error: '' };
  });
  await runFlow(job('start', ['/w/shop', '60', '', '', '', '', '', '', '', '', '', '', '', 'mac']), () => undefined);
  assert.ok(!asked.some((call) => call.startsWith('branch-delete')), 'a branch the issue already had stays');
  delete process.env.OMAC_WORKERS;
  db().prepare('DELETE FROM task_leases').run();
});

test('the machine of a Start (#1201, #1204): the one it names, else the vps label, else the project\'s PROJECT_WORKER, else omac places it (null)', () => {
  assert.equal(startMachine('mac', '', true), 'mac', 'a machine named wins');
  assert.equal(startMachine('mac', 'ax', true), 'mac');
  assert.equal(startMachine('', 'mac', true), 'mac', 'none named: the project\'s worker');
  assert.equal(startMachine('', '', true), null, 'no PROJECT_WORKER: omac places it');
  assert.equal(startMachine('', 'mac', false), '', 'without OMAC_WORKERS: this one');
  assert.equal(startMachine('vps', 'mac', true), '', 'vps named on a project of a worker: this one');
  assert.equal(startMachine('', 'vps', true), null, 'PROJECT_WORKER=vps imposes nothing');
  assert.equal(startMachine('', '', true, 'vps'), '', 'the vps label imposes this one');
  assert.equal(startMachine('', 'mac', true, 'bug,vps'), '', 'the vps label on a project of a worker: this one (#1291)');
  assert.equal(startMachine('', 'mac', true, 'bug, VPS'), '', 'the label read whatever its case and spaces');
  assert.equal(startMachine('mac', 'ax', true, 'vps'), 'mac', 'a machine named beats the label');
  assert.equal(startMachine('', 'mac', true, 'vpsish,ui'), 'mac', 'another label: the project\'s worker');
  process.env.OMAC_VPS_LABEL = 'cockpit';
  try {
    assert.equal(startMachine('', 'mac', true, 'vps'), 'mac', 'OMAC_VPS_LABEL renames the label');
    assert.equal(startMachine('', 'mac', true, 'cockpit'), '');
    assert.equal(startMachine('', '', true, 'vps'), null);
  } finally {
    delete process.env.OMAC_VPS_LABEL;
  }
});

test('free-start: the prompt as typed to its primitive once, here even for a project with a worker, never retried', async () => {
  const prompt = 'Make the button blue\n\tthen run the tests';
  const read: string[] = [];
  projectWorkerWith(async (root) => {
    read.push(root);
    return 'mac';
  });
  process.env.OMAC_WORKERS = 'on';
  try {
    let calls = primitives({ 'free-start': [{ outcome: 'done', result: { path: '/w/shop/free-make-the-0a1b' } }] });
    let end = await runFlow(job('free-start', ['/w/shop', Buffer.from(prompt).toString('base64'), 'claude']), () => undefined);
    assert.deepEqual([end.code, end.output, calls, read], [0, 'Started a free session in free-make-the-0a1b', [`free-start /w/shop ${prompt} claude - - -`], []]);
    calls = primitives({ 'free-start': [{ outcome: 'failed', error: 'Unknown agent nobody' }] });
    end = await runFlow(job('free-start', ['/w/shop', Buffer.from('Fix it').toString('base64'), 'nobody', 'local']), () => undefined);
    assert.deepEqual([end.code, end.reason, calls], [1, 'Unknown agent nobody', ['free-start /w/shop Fix it nobody local - -']]);
    calls = primitives({ 'free-start': [{ outcome: 'done', result: { path: '/w/shop/free-audit-0a1b' } }] });
    end = await runFlow(job('free-start', ['/w/shop', Buffer.from('Audit').toString('base64'), '', '', 'tracking', 'sonnet']), () => undefined);
    assert.deepEqual([end.code, calls], [0, ['free-start /w/shop Audit - - tracking sonnet']], 'its model passed on');
  } finally {
    delete process.env.OMAC_WORKERS;
    projectWorkerWith(async () => '');
  }
});

test('free-start on a worker: the brief made here, the lease ROOT#free-… taken with its title, task-start with no branch sent to that worker (#1904)', async () => {
  const workers = await import('@omac/workers/workers.ts');
  const { db, now } = await import('@omac/base/state.ts');
  const prompt = 'Try computer use\non the Mac';
  const b64 = Buffer.from(prompt).toString('base64');
  const brief = { outcome: 'done' as const, result: { name: 'free-try-computer-0a1b', title: 'Try computer use', prompt, repo: 'acme/shop', agent: 'claude', account: 'claude-perso', model: '' } };
  let calls = primitives({ 'free-brief': [brief] });
  let end = await runFlow(job('free-start', ['/w/shop', b64, '', '', '', '', 'mac']), () => undefined);
  assert.deepEqual([end.reason, calls], ['workers are not enabled (OMAC_WORKERS)', []]);
  process.env.OMAC_WORKERS = 'on';
  try {
    workers.heartbeat(db(), 'mac', { omac: workers.omacVersion() }, now() - 3600);
    calls = primitives({ 'free-brief': [brief], 'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }] });
    end = await runFlow(job('free-start', ['/w/shop', b64, 'claude', 'local', '', '', 'mac']), () => undefined);
    assert.equal(end.output, 'Waiting for mac: it is offline, the free session starts at its first heartbeat');
    assert.deepEqual(calls, [`free-brief /w/shop ${prompt} claude  `, `task-start /w/shop#free-try-computer-0a1b acme/shop  claude claude-perso ${prompt}    local `]);
    const held = workers.leaseOf(db(), '/w/shop#free-try-computer-0a1b');
    assert.deepEqual([held?.worker, held?.state, held?.account, held?.title], ['mac', 'waiting', 'claude-perso', 'Try computer use']);
    db().prepare('DELETE FROM task_leases').run();

    const folder = { outcome: 'done' as const, result: { ...brief.result, name: 'free-try-computer-0c1d', repo: '', project: 'vandelay', role: '' } };
    calls = primitives({ 'free-brief': [folder], 'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }] });
    await runFlow(job('free-start', ['/w/vandelay', b64, 'claude', 'local', '', '', 'mac']), () => undefined);
    assert.equal(calls[1], `task-start /w/vandelay#free-try-computer-0c1d   claude claude-perso ${prompt}    local   vandelay `, 'a folder without a repository (#1917): its project sent, no role');
    db().prepare('DELETE FROM task_leases').run();

    calls = primitives({ 'free-start': [{ outcome: 'done', result: { path: '/w/shop/free-try-0a1b' } }] });
    end = await runFlow(job('free-start', ['/w/shop', b64, '', '', '', '', 'vps']), () => undefined);
    assert.deepEqual([end.output, calls], ['Started a free session in free-try-0a1b', [`free-start /w/shop ${prompt} - - - -`]], 'vps: here, as before');
  } finally {
    delete process.env.OMAC_WORKERS;
    db().prepare('DELETE FROM task_leases').run();
  }
});

test('a start that names no machine goes to its project\'s worker, read only when workers are on and none is named', async () => {
  const workers = await import('@omac/workers/workers.ts');
  const { db, now } = await import('@omac/base/state.ts');
  const read: string[] = [];
  projectWorkerWith(async (root) => {
    read.push(root);
    return 'mac';
  });
  const branched = { outcome: 'done' as const, result: { branch: '61-mine', repo: 'acme/shop', title: 'Mine', prompt: 'Do #61', account: 'claude-perso' }, error: '' };
  try {
    let calls = primitives();
    await runFlow(job('start', ['/w/shop', '61', 'local', 'claude']), () => undefined);
    assert.deepEqual([calls.map((call) => call.trimEnd()), read], [['issue-start /w/shop 61 local claude'], []], 'without OMAC_WORKERS: here, the project not even read');
    process.env.OMAC_WORKERS = 'on';
    calls = primitives();
    await runFlow(job('start', ['/w/shop', '61', 'local', 'claude', '', '', '', '', '', '', '', '', '', 'vps']), () => undefined);
    assert.deepEqual([calls.map((call) => call.trimEnd()), read], [['issue-start /w/shop 61 local claude'], []], 'vps named: here');
    db().prepare("INSERT INTO issues (root, number, title, labels, position) VALUES ('/w/shop', 62, 'Cockpit', 'ui,vps', 0)").run();
    calls = primitives();
    await runFlow(job('start', ['/w/shop', '62', 'local', 'claude']), () => undefined);
    db().prepare("DELETE FROM issues WHERE root = '/w/shop' AND number = 62").run();
    assert.deepEqual([calls.map((call) => call.trimEnd()), read], [['issue-start /w/shop 62 local claude'], []], 'the vps label: here, the project not read (#1291)');
    workers.heartbeat(db(), 'mac', { omac: workers.omacVersion() }, now() - 3600);
    calls = primitives({ 'issue-branch': [branched], 'task-start': [{ outcome: 'done', result: { held: 'worker-offline' } }] });
    const end = await runFlow(job('start', ['/w/shop', '61', '-', '-', '-', '-', '-', 'off', '-', '-', '-', '-', '-', '-']), () => undefined);
    assert.equal(end.output, 'Waiting for mac: it is offline, 61-mine starts at its first heartbeat');
    assert.deepEqual([calls[0].trimEnd(), read, workers.leaseOf(db(), '/w/shop#61')?.worker], ['issue-branch /w/shop 61', ['/w/shop'], 'mac'], 'none named: the project\'s worker, as a Start on it');
  } finally {
    delete process.env.OMAC_WORKERS;
    projectWorkerWith(async () => '');
    db().prepare('DELETE FROM task_leases').run();
  }
});

test('a start nothing imposes a machine on is placed by omac (#1204): this server while it has room, else the worker with the most room, here again when that worker refuses before any lease', async () => {
  const workers = await import('@omac/workers/workers.ts');
  const places = await import('./machinePlaces.ts');
  const { db } = await import('@omac/base/state.ts');
  const room = (machine: string, fields: Partial<import('@omac/workers/workers.ts').Room> = {}) => ({ machine, state: 'free' as const, why: '', availableMb: 18432, totalMb: 32000, agents: 0, limit: null, ...fields });
  let full = false;
  let rooms = [room('local', { availableMb: 4096 }), room('mac'), room('pc', { availableMb: 9000 })];
  places.localLoadWith(async () => (full ? { full: true, why: 'only 500 MB of memory available' } : null));
  places.roomsWith(() => rooms);
  projectWorkerWith(async () => '');
  const branched = { outcome: 'done' as const, result: { branch: '61-mine', repo: 'acme/shop', title: 'Mine', prompt: 'Do #61', account: 'claude-perso' }, error: '' };
  const none = ['/w/shop', '61', '-', '-', '-', '-', '-', 'off', '-', '-', '-', '-', '-', '-'];
  process.env.OMAC_WORKERS = 'on';
  try {
    let calls = primitives({ 'issue-start': [{ outcome: 'done', result: { said: 'Started 61-mine' } }] });
    let end = await runFlow(job('start', none), () => undefined);
    assert.deepEqual([calls.map((call) => call.split(' ')[0]), end.output], [['issue-start'], 'Started 61-mine\nOn this server (placed by omac: this server: 4 GB free, 1 agent)'], 'this server has room: here');

    full = true;
    workers.heartbeat(db(), 'mac', { omac: workers.omacVersion() }, Math.trunc(Date.now() / 1000));
    calls = primitives({ 'issue-branch': [branched], 'task-start': [{ outcome: 'done', result: { path: '/mac/wt61' } }] });
    end = await runFlow(job('start', none), () => undefined);
    assert.deepEqual([calls.map((call) => call.split(' ')[0]), end.output, workers.leaseOf(db(), '/w/shop#61')?.worker], [['issue-branch', 'task-start'], 'Started 61-mine on mac (placed by omac: mac: 18 GB free, 0 agents)', 'mac'], 'this server full: the worker with the most free memory');
    db().prepare('DELETE FROM task_leases').run();

    calls = primitives({ 'issue-branch': [{ outcome: 'refused', error: 'no Claude account of the pool can take it' }], 'issue-start': [{ outcome: 'done', result: { said: 'Started 61-mine' } }] });
    end = await runFlow(job('start', none), () => undefined);
    assert.deepEqual([calls.map((call) => call.split(' ')[0]), end.code], [['issue-branch', 'issue-start'], 0]);
    assert.match(end.output, /^mac could not take it \(no Claude account of the pool can take it\): started on this server\nStarted 61-mine/);

    calls = primitives({ 'issue-branch': [branched], 'task-start': [{ outcome: 'done', result: { path: '/mac/wt61' } }] });
    end = await runFlow(job('start', ['/w/shop', '61', '-', '-', '-', '-', '-', 'off', '-', '-', '-', '-', '-', 'mac']), () => undefined);
    assert.equal(end.output, 'Started 61-mine on mac', 'a machine named: no placement said');
    db().prepare('DELETE FROM task_leases').run();

    rooms = [room('local')];
    calls = primitives({ 'issue-start': [{ outcome: 'done', result: { said: 'Started 61-mine' } }] });
    end = await runFlow(job('start', none), () => undefined);
    assert.deepEqual([calls.map((call) => call.split(' ')[0]), end.output], [['issue-start'], 'Started 61-mine'], 'no paired worker: here, nothing placed');
  } finally {
    delete process.env.OMAC_WORKERS;
    places.localLoadWith(async () => null);
    places.roomsWith(() => [room('local')]);
    db().prepare('DELETE FROM task_leases').run();
    db().prepare("DELETE FROM workers WHERE name = 'mac'").run();
  }
});

test('prim: the closed list goes to the worker of the task that holds the lease, anything else and every task without one runs here', async () => {
  const workers = await import('@omac/workers/workers.ts');
  const { db, now } = await import('@omac/base/state.ts');
  const { prim } = await import('@omac/base/prim.ts');
  process.env.OMAC_WORKERS = 'on';
  try {
    workers.openLease(db(), '/w/shop#61', 'mac', now());
    workers.heartbeat(db(), 'mac', {}, now());
    const held = workers.leaseOf(db(), '/w/shop#61')!;
    workers.enqueue(db(), 'start-61', held, 'task-start', ['/w/shop#61'], now());
    workers.complete(db(), 'start-61', 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: '/mac/wt61', session: 'shop-61' } }), now());

    const pushing = prim('push', ['/mac/wt61'], { OMAC_ACTION_ID: 'push-61' }, 5);
    await until(() => workers.pending(db(), 'mac').length === 1, 'the order to be queued for the worker');
    assert.deepEqual(workers.pending(db(), 'mac').map(({ name, args }) => [name, args]), [['push', ['/mac/wt61']]]);
    workers.complete(db(), 'push-61:push', 'mac', 1, 0, '{"ok":true,"result":{"branch":"61-x"}}', now());
    assert.deepEqual(await pushing, { outcome: 'done', result: { branch: '61-x' }, error: '' });

    assert.match((await prim('push', ['/elsewhere'], {}, 5)).error, /not a JSON line/);
    assert.match((await prim('pr-merge', ['/mac/wt61'], {}, 5)).error, /not a JSON line/);

    db().prepare('UPDATE workers SET seen_at = ?').run(now() - 3600);
    const offline = await prim('agent-stop', ['shop-61'], {}, 5);
    assert.equal(offline.outcome, 'failed');
    assert.match(offline.error, /mac is offline/);
  } finally {
    delete process.env.OMAC_WORKERS;
    db().prepare('DELETE FROM task_leases').run();
  }
});

test('deliver and feedback of a task a worker runs: prepared and pushed by that worker, the PR opened here, the note and what the PR needs sent to its stream inbox', async () => {
  const workers = await import('@omac/workers/workers.ts');
  const { db, now } = await import('@omac/base/state.ts');
  const worktree = '/mac/wt62';
  process.env.OMAC_WORKERS = 'on';
  try {
    workers.openLease(db(), '/w/shop#62', 'mac', now());
    workers.heartbeat(db(), 'mac', {}, now());
    workers.enqueue(db(), 'start-62', workers.leaseOf(db(), '/w/shop#62')!, 'task-start', ['/w/shop#62', 'acme/shop', '62-cart'], now());
    workers.complete(db(), 'start-62', 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: worktree, session: 'shop-62' } }), now());
    assert.deepEqual(['deliver-prepare', 'push'].map((name) => workers.leaseFor(db(), name, [worktree])?.worker), ['mac', 'mac']);

    const ready = { outcome: 'ready', head: 'abc1234', message: 'Add the cart', reported: false, status: '', summary: '', last: 'Done', loop: true, tests: null };
    let calls = primitives({
      'deliver-gate': [{ outcome: 'done', result: { gate: 'on', refusal: '' } }],
      'deliver-prepare': [{ outcome: 'done', result: ready }],
      push: [{ outcome: 'done', result: { branch: '62-cart' } }],
      'pr-open': [{ outcome: 'done', result: { url: 'https://example.invalid/pull/9', opened: true } }],
    });
    const end = await runFlow(job('deliver', [worktree]), () => {});
    assert.deepEqual([end.code, end.output], [0, 'Pushed 62-cart and opened https://example.invalid/pull/9']);
    assert.deepEqual(calls.map((call) => call.split(' ').slice(0, 2).join(' ')), [`deliver-gate /w/shop`, `deliver-prepare ${worktree}`, `push ${worktree}`, `pr-open ${worktree}`, `deliver-record ${worktree}`]);
    assert.deepEqual(calls.slice(0, 2), [`deliver-gate /w/shop 62 ${worktree}`, `deliver-prepare ${worktree} 0 on `], 'the gates decided here, with this server\'s settings, and given to the worker');

    for (const [verb, opened] of [['ship', `pr-open ${worktree}`], ['draft', `pr-open ${worktree} draft`]]) {
      calls = primitives({
        push: [{ outcome: 'done', result: { branch: '62-cart' } }],
        'pr-open': [{ outcome: 'done', result: { url: 'https://example.invalid/pull/9', opened: true } }],
      });
      const shipped = await runFlow(job(verb, [worktree]), () => {});
      assert.deepEqual([shipped.code, shipped.output], [0, 'Pushed 62-cart and opened https://example.invalid/pull/9']);
      assert.deepEqual(calls, [`push ${worktree}`, opened], `${verb}: pushed by the worker, the PR opened here, never the local ship`);
    }

    calls = primitives({
      'deliver-gate': [{ outcome: 'done', result: { gate: 'off', refusal: '' } }],
      'deliver-prepare': [{ outcome: 'done', result: { outcome: 'refused', kind: 'tests', reason: 'the checks failed', loop: true } }],
      'deliver-record': [{ outcome: 'done', result: { resend: true, text: 'Not delivered: the checks failed' } }],
    });
    await runFlow(job('deliver', [worktree]), () => {});
    assert.equal(calls[1], `deliver-prepare ${worktree} 0 off `);
    assert.deepEqual(calls.slice(2), [`deliver-record ${worktree} {"delivered":false,"kind":"tests","reason":"the checks failed","next":"","loop":true}`, `agent-send shop-62 Not delivered: the checks failed ${worktree}`]);

    calls = primitives({ 'feedback-text': [{ outcome: 'done', result: { text: 'Make it red\n\n[omac] PR #4 failed its CI' } }] });
    assert.equal((await runFlow(job('feedback', [worktree, 'Make it red']), () => {})).output, 'Sent to the agent');
    assert.deepEqual(calls, [`feedback-text ${worktree} Make it red`, `agent-send shop-62 Make it red\n\n[omac] PR #4 failed its CI ${worktree}`], 'composed here from the PR, sent through the worker');
    calls = primitives({ 'feedback-text': [{ outcome: 'done', result: { text: '[omac] PR #4 failed its CI' } }] });
    await runFlow(job('feedback', [worktree, '']), () => {});
    assert.deepEqual(calls, [`feedback-text ${worktree}`, `agent-send shop-62 [omac] PR #4 failed its CI ${worktree}`], 'the loop\'s and the CI\'s empty note: what the PR needs');
  } finally {
    delete process.env.OMAC_WORKERS;
    db().prepare('DELETE FROM task_leases').run();
  }
});

test('park and unpark of a task a worker runs: its agent stopped by an order to that worker, taken back through its stream inbox', async () => {
  const workers = await import('@omac/workers/workers.ts');
  const { db, now } = await import('@omac/base/state.ts');
  const worktree = '/mac/wt77';
  process.env.OMAC_WORKERS = 'on';
  try {
    workers.openLease(db(), '/w/shop#77', 'mac', now());
    workers.heartbeat(db(), 'mac', {}, now());
    workers.enqueue(db(), 'start-77', workers.leaseOf(db(), '/w/shop#77')!, 'task-start', ['/w/shop#77', 'acme/shop', '77-cart'], now());
    workers.complete(db(), 'start-77', 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: worktree, session: 'shop-77' } }), now());
    assert.equal(workers.leaseFor(db(), 'agent-stop', ['shop-77'])?.worker, 'mac', 'the agent-stop of park is an order to its worker');

    const { parkTask, parkedOf } = await import('./parked.ts');
    parkTask({ db: db(), dir: state }, { path: worktree, root: '/w/shop', branch: '77-cart', pr: '-' });
    const calls = primitives({ 'feedback-text': [{ outcome: 'done', result: { text: 'Fix the conflicts' } }] });
    const end = await runFlow(job('unpark', [worktree]), () => {});
    assert.equal(end.code, 0);
    assert.deepEqual(calls, [`feedback-text ${worktree}`, `agent-send shop-77 Fix the conflicts ${worktree}`]);
    assert.equal(parkedOf(db(), worktree), undefined);
  } finally {
    delete process.env.OMAC_WORKERS;
    db().prepare('DELETE FROM task_leases').run();
  }
});

test('worker-lost: a lost task resumes from its pushed branch with its resume brief, here or on another worker, at the next epoch; wait and abandon move nothing', async () => {
  const workers = await import('@omac/workers/workers.ts');
  const { db, now } = await import('@omac/base/state.ts');
  const worktree = '/mac/wt63';
  const lose = (task: string, number: string) => {
    workers.openLease(db(), task, 'mac', now() - 3600);
    workers.heartbeat(db(), 'mac', {}, now() - 3600);
    workers.enqueue(db(), `start-${number}`, workers.leaseOf(db(), task)!, 'task-start', [task, 'acme/shop', `${number}-cart`], now() - 3600);
    workers.complete(db(), `start-${number}`, 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: `/mac/wt${number}`, session: `shop-${number}` } }), now() - 3600);
  };
  process.env.OMAC_WORKERS = 'on';
  try {
    lose('/w/shop#63', '63');
    let calls = primitives();
    let end = await runFlow(job('worker-lost', [worktree, 'resume', 'vps']), () => {});
    assert.equal(end.reason, 'the worker of /w/shop#63 is live: only a lost task moves');
    assert.deepEqual(calls, []);

    workers.ageLeases(db(), now());
    end = await runFlow(job('worker-lost', [worktree, 'wait']), () => {});
    assert.deepEqual([end.output, workers.leaseOf(db(), '/w/shop#63')?.state, calls], ['Waiting for mac: the task goes on when it is back', 'waited', []]);

    const brief = { outcome: 'done' as const, result: { repo: 'acme/shop', prompt: 'Resume #63' } };
    calls = primitives({ 'resume-brief': [brief], 'task-start': [{ outcome: 'done', result: { path: '/vps/wt63', session: 'shop-63' } }] });
    end = await runFlow(job('worker-lost', [worktree, 'resume', 'vps']), () => {});
    assert.equal(end.output, 'Resumed 63-cart here from its pushed branch');
    assert.deepEqual(calls, [`resume-brief /w/shop 63 63-cart ${worktree}`, 'task-start /w/shop#63 acme/shop 63-cart claude  Resume #63']);
    const moved = workers.leaseOf(db(), '/w/shop#63')!;
    assert.deepEqual([moved.worker, moved.epoch, moved.state], [workers.HERE, 2, 'moved']);
    assert.deepEqual(workers.pending(db(), 'mac').map(({ name, args, epoch }) => [name, args, epoch]), [['agent-stop', ['shop-63'], 1]]);

    lose('/w/shop#66', '66');
    workers.heartbeat(db(), 'nuc', { omac: { commit: '0'.repeat(40) } }, now());
    workers.ageLeases(db(), now());
    calls = primitives({ 'resume-brief': [{ ...brief, result: { ...brief.result, account: 'claude' } }], 'task-start': [{ outcome: 'done', result: { held: 'worker-update' } }] });
    end = await runFlow(job('worker-lost', ['/mac/wt66', 'resume', 'nuc']), () => {});
    assert.match(end.output ?? '', /^Waiting for nuc: it updates omac first \(0000000 → [0-9a-f]{7}\), then 66-cart resumes there$/, 'a free worker on another omac updates before it resumes the task (#1999)');

    lose('/w/shop#64', '64');
    workers.heartbeat(db(), 'nuc', {}, now());
    workers.ageLeases(db(), now());
    calls = primitives();
    end = await runFlow(job('worker-lost', ['/mac/wt64', 'resume', 'nuc']), () => {});
    assert.match(end.reason ?? '', /^nuc does not say its version of omac/);
    assert.deepEqual([calls, workers.leaseOf(db(), '/w/shop#64')?.worker], [[], 'mac'], 'no resume on a worker that does not say its omac: the lease stays');
    workers.heartbeat(db(), 'nuc', { omac: workers.omacVersion() }, now());
    calls = primitives({ 'resume-brief': [{ ...brief, result: { ...brief.result, accountRefusal: 'claude: no setup-token (Settings › Accounts)' } }] });
    end = await runFlow(job('worker-lost', ['/mac/wt64', 'resume', 'nuc']), () => {});
    assert.deepEqual([end.reason, workers.leaseOf(db(), '/w/shop#64')?.worker], ['claude: no setup-token (Settings › Accounts)', 'mac'], 'no account of the pool for a worker: the lease stays');
    calls = primitives({ 'resume-brief': [{ ...brief, result: { ...brief.result, settings: { dev: 'pnpm dev' }, account: 'claude' } }], 'task-start': [{ outcome: 'done', result: {} }] });
    end = await runFlow(job('worker-lost', ['/mac/wt64', 'resume', 'nuc']), () => {});
    assert.deepEqual([end.output, calls[1]], ['Resumed 64-cart on nuc from its pushed branch', 'task-start /w/shop#64 acme/shop 64-cart claude claude Resume #63      {"dev":"pnpm dev"}']);
    assert.deepEqual([workers.leaseOf(db(), '/w/shop#64')?.worker, workers.leaseOf(db(), '/w/shop#64')?.epoch, workers.leaseOf(db(), '/w/shop#64')?.account], ['nuc', 2, 'claude']);

    lose('/w/shop#65', '65');
    workers.ageLeases(db(), now());
    calls = primitives();
    end = await runFlow(job('worker-lost', ['/mac/wt65', 'abandon']), () => {});
    assert.deepEqual([end.output, calls, workers.leaseOf(db(), '/w/shop#65')?.state], ['Abandoned on mac: 65-cart stays on GitHub', [], 'abandoned']);
  } finally {
    delete process.env.OMAC_WORKERS;
    db().prepare('DELETE FROM task_leases').run();
    db().prepare('DELETE FROM worker_orders').run();
    db().prepare('DELETE FROM workers').run();
  }
});

test('the daily purge removes a follow-up ended more than 30 days ago, and keeps one still to run', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate } = await import('@omac/base/db.ts');
  const database = new DatabaseSync(':memory:');
  migrate(database);
  const at = 100 * 86400;
  const old = at - (FOLLOWS_KEPT_DAYS + 1) * 86400;
  const insert = database.prepare("INSERT INTO follows (id, job, verb, args, state, attempts, at, done_at) VALUES (?, 'j', 'merge', '{}', ?, 1, ?, ?)");
  insert.run('done-old', 'done', old, old);
  insert.run('failed-old', 'failed', old, old);
  insert.run('done-recent', 'done', at - 86400, at - 86400);
  insert.run('queued-old', 'queued', old, null);
  assert.equal(pruneFollows(database, at), 2);
  assert.deepEqual((database.prepare('SELECT id FROM follows ORDER BY id').all() as { id: string }[]).map((row) => row.id), ['done-recent', 'queued-old']);
});

// A start on a worker that updates omac first, so that its answer comes once the job is over (#2119).
async function heldStart(verb: string, args: string[], canned: Record<string, Answer> = {}) {
  const workers = await import('@omac/workers/workers.ts');
  const { db, now } = await import('@omac/base/state.ts');
  const { prim } = await import('@omac/base/prim.ts');
  const { answerOrder } = await import('@omac/workers/relay.ts');
  process.env.OMAC_WORKERS = 'on';
  workers.heartbeat(db(), 'mac', { omac: { commit: '0'.repeat(40) } }, now());
  const calls: string[] = [];
  runPrimitivesWith(async (name, given, env, timeout) => {
    if (name === 'task-start') return prim(name, given, env, timeout);
    calls.push([name, ...given].join(' '));
    const answer = canned[name] ?? { outcome: 'done' as const };
    return { outcome: answer.outcome, result: answer.result ?? {}, error: answer.error ?? '' };
  });
  const id = `held-${Math.random().toString(16).slice(2, 10)}`;
  const end = await runFlow({ id, verb, args, key: args[0] }, () => undefined);
  const answer = (code: number, out: object) => {
    const order = workers.pending(db(), 'mac').find((one) => one.id === `${id}:task-start`)!;
    return answerOrder(db(), state, 'mac', { order: order.id, epoch: order.epoch, code, out: JSON.stringify(out) }, now());
  };
  const clean = () => {
    delete process.env.OMAC_WORKERS;
    for (const table of ['task_leases', 'worker_orders', 'worker_starts', 'task_endings', 'issue_groups', 'workers']) db().prepare(`DELETE FROM ${table}`).run();
  };
  return { db: db(), now, workers, end, calls, answer, clean };
}
const NO_ENV = { ok: false, error: 'no .env files of the project from the server: the server answered 502' };
const BRANCHED: Answer = { outcome: 'done', result: { branch: '60-mine', repo: 'acme/shop', title: 'Mine', prompt: 'Do #60', account: 'claude-perso', fresh: true } };

test('a start that fails on its worker once its job is over: its lease and its branch are gone, and it is told once with its reason (#2119)', async () => {
  const { failedStart } = await import('./workerStarts.ts');
  const { passStarts } = await import('./passes.ts');
  const { storedEnding } = await import('./endings.ts');
  const args = ['/w/shop', '60', '-', '-', '-', 'code', '-', 'off', '-', '-', '-', '-', '-', 'mac'];
  const { db, now, workers, end, calls, answer, clean } = await heldStart('start', args, { 'issue-branch': BRANCHED });
  try {
    assert.match(end.output, /^Waiting for mac: it updates omac first/);
    assert.equal(failedStart(db, '/w/shop#60'), null);
    const twice = await runFlow({ ...job('start', args), id: 'again' }, () => undefined);
    assert.equal(twice.output, 'Waiting for mac: #60 was already given to it');
    assert.equal(workers.pending(db, 'mac').filter((one) => one.name === 'task-start').length, 1, 'one agent, however often it is asked');
    assert.ok(answer(1, NO_ENV));
    await until(() => failedStart(db, '/w/shop#60') !== null, 'the failure to be kept');
    await passStarts();
    const failed = failedStart(db, '/w/shop#60')!;
    assert.deepEqual([failed.verb, failed.args, failed.reason, workers.leaseOf(db, '/w/shop#60')], ['start', args, NO_ENV.error, null]);
    assert.deepEqual(calls.filter((call) => call.startsWith('branch-delete')), ['branch-delete /w/shop 60-mine empty'], 'once, and only when nothing is on it');
    await until(() => storedEnding(db, '/w/shop#60') !== null, 'its end');
    const { at, ...ending } = storedEnding(db, '/w/shop#60')!;
    assert.deepEqual([ending.kind, ending.cause, ending.state, at <= now()], ['failed', 'start', 'waiting', true]);
  } finally {
    clean();
  }
});

test('a start its worker made, or that was cancelled, leaves nothing to tell (#2119)', async () => {
  const { listStarts } = await import('./workerStarts.ts');
  const args = ['/w/shop', '60', '-', '-', '-', 'code', '-', 'off', '-', '-', '-', '-', '-', 'mac'];
  let start = await heldStart('start', args, { 'issue-branch': BRANCHED });
  try {
    assert.equal(listStarts(start.db).length, 1);
    start.answer(0, { ok: true, result: { path: '/mac/wt60', session: 'shop-60' } });
    await until(() => listStarts(start.db).length === 0, 'the start to be forgotten');
    assert.ok(!start.calls.some((call) => call.startsWith('branch-delete')));
    start.clean();
    start = await heldStart('start', args, { 'issue-branch': BRANCHED });
    start.workers.cancelStart(start.db, '/w/shop#60', start.now());
    await (await import('./passes.ts')).passStarts();
    assert.deepEqual([listStarts(start.db), start.calls.filter((call) => call.startsWith('branch-delete'))], [[], []]);
  } finally {
    start.clean();
  }
});

test('the first item of a batch that fails late releases the batch; the next one, in its worktree, waits on the user (#2119)', async () => {
  const { failedStart } = await import('./workerStarts.ts');
  const { batchOf } = await import('./batches.ts');
  const first = await heldStart('batch-start', ['/w/shop', '60 61', '-', '-', '-', '-', '-', '-', '-', '-', 'mac'], { 'issue-branch': BRANCHED });
  try {
    assert.match(first.end.output, /^Waiting for mac/);
    first.answer(1, NO_ENV);
    await until(() => failedStart(first.db, '/w/shop#60') !== null, 'the failure to be kept');
    assert.equal((first.db.prepare('SELECT count(*) AS n FROM issue_groups').get() as { n: number }).n, 0);
  } finally {
    first.clean();
  }
  const { db, now } = await import('@omac/base/state.ts');
  const insert = db().prepare("INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path, kind, state, at) VALUES ('/w/shop', ?, '60', ?, 'b1', '60-mine', '/mac/wt60', 'batch', ?, 1)");
  insert.run('60', 0, 'blocked');
  insert.run('61', 1, 'todo');
  const workers = await import('@omac/workers/workers.ts');
  workers.heartbeat(db(), 'mac', { omac: { commit: '0'.repeat(40) } }, now());
  workers.openLease(db(), '/w/shop#60', 'mac', now());
  db().prepare("UPDATE task_leases SET state = 'live', path = '/mac/wt60', session = 'shop-60', branch = '60-mine'").run();
  const next = await heldStart('batch-item', ['/w/shop', '60', '60', 'skip'], { 'batch-brief': { outcome: 'done', result: { repo: 'acme/shop', prompt: 'Do #61' } } });
  try {
    assert.match(next.end.output, /Waiting for mac: .*#61 starts/);
    next.answer(1, NO_ENV);
    const item = () => batchOf(db(), '/w/shop', '60').find((one) => one.number === '61')!;
    await until(() => item().state === 'blocked', 'the item to be blocked');
    assert.match(item().question, /did not start on mac: no \.env files/);
    assert.equal(failedStart(db(), '/w/shop#60'), null, 'its question is the only notice');
  } finally {
    next.clean();
  }
});
