import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { saveProject } from '@omac/base/projectSettings.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { heldOf } from '@omac/agents/held.ts';
import { answerProposal, answerText, closeOutdated, getProposal, propose, registerProposalKind, settleInterrupted } from '@omac/conversation/agentProposals.ts';
import { launchedOf, type Lookup } from './launched.ts';
import type { MergeHands } from './mergeProposal.ts';

const dir = tempDir('omac-merge-proposal-');
process.env.OMAC_SERVE_STATE = path.join(dir, 'state');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(dir, 'token');
process.env.OMAC_SERVE_BIN = '/bin/false';
const { mergeKind } = await import('./mergeProposal.ts');
const { frontSeen, unseenPage } = await import('./unseenPage.ts');
const { beginProof, endProof } = await import('./envProof.ts');
const { proofName, remoteCheck } = await import('@omac/workers/relay.ts');
const state = path.join(dir, 'state');
const WORDS = { 'unseen.http': 'its front answers an error {http}.', 'unseen.silent': 'its front never answered.', 'envproof.why.registry_refused': 'The registry {registry} refuses {package} ({status}) on {machine}.' };

const HEAD = 'abc1234def5678abc1234def5678abc1234def56';
type Call = (string | boolean)[];
const calls: Call[] = [];
let database: DatabaseSync;
let mergeAnswer: { ok: boolean; said: string } = { ok: true, said: 'Merged PR #1740' };
let updateQueued = false;
let tasks: Record<string, string>[] = [];
const hands: MergeHands = {
  db: () => database,
  merge: async (root, number, head) => {
    calls.push(['merge', root, number, head]);
    return mergeAnswer;
  },
  update: async (restart) => {
    calls.push(['update', restart]);
    return { queued: updateQueued };
  },
  tasks: () => tasks,
  unseen: (root, task) => unseenPage(database, state, root, task, WORDS, 1000),
};
registerProposalKind('merge', mergeKind(hands));

let suite = '';
let omac = '';
const fresh = () => {
  const home = tempDir('omac-merge-projects-');
  const repo = (name: string) => {
    fs.mkdirSync(path.join(home, name, '.git'), { recursive: true });
    return path.join(home, name);
  };
  suite = path.join(home, 'oma-suite');
  repo('oma-suite/dev/omap');
  omac = repo('oma-suite/dev/omac');
  database = openDatabase(':memory:');
  saveProject(database, { label: 'OMA suite', root: suite });
  calls.length = 0;
  mergeAnswer = { ok: true, said: 'Merged PR #1740' };
  updateQueued = false;
  tasks = [];
  return database;
};
const VERDICT = 'I recommend merging: the card merges the reviewed head, tested on main';
const REVIEW = 'Adds the merge card; the head check is the primitive’s.';
const TESTS = JSON.stringify([{ name: 'mergeProposal.test.ts', ok: true }, { name: 'precheck', ok: true }]);
const merge = (db: DatabaseSync, fields: Record<string, unknown>) => propose(db, {
  kind: 'merge', fields: { project: 'OMA suite', repo: 'omac', pr: '#1740', issue: '1734', verdict: VERDICT, review: REVIEW, tests: TESTS, tree: 'merged with main', head: HEAD, ...fields },
  why: 'Reviewed and tested on the merged tree', root: suite, path: '', group: 'c@1',
}, 100);

test('an accepted merge card merges the reviewed head with the merge flow, then runs the update it names', async () => {
  const db = fresh();
  const id = merge(db, { after: 'update-restart' });
  const proposed = getProposal(db, id)!;
  assert.deepEqual([proposed.fields.pr, proposed.fields.checkout, proposed.fields.after, proposed.fields.label], ['1740', omac, 'update-restart', 'OMA suite']);
  const done = await answerProposal(db, id, { decision: 'accept' }, 200);
  assert.deepEqual(calls, [['merge', omac, '1740', HEAD], ['update', true]]);
  assert.equal(done.state, 'done');
  assert.match(answerText(done), /Merged PR #1740.*omac update --restart started/);
  const plain = await answerProposal(db, merge(db, { pr: '1741', after: 'update' }), { decision: 'accept' }, 200);
  assert.deepEqual(calls.slice(2), [['merge', omac, '1741', HEAD], ['update', false]]);
  assert.match(plain.result, /omac update started/);
  calls.length = 0;
  const none = await answerProposal(db, merge(db, { pr: '1742' }), { decision: 'accept' }, 200);
  assert.deepEqual([calls, none.fields.after], [[['merge', omac, '1742', HEAD]], 'none']);
});

test('an update asked while another runs (#1988) is said queued, never « not started »', async () => {
  const db = fresh();
  updateQueued = true;
  const done = await answerProposal(db, merge(db, { after: 'update-restart' }), { decision: 'accept' }, 200);
  assert.deepEqual([done.state, done.result], ['done', 'Merged PR #1740; omac update --restart runs once the update or restart under way ends']);
});

test('a head moved since the review is refused with its reason, and nothing is updated', async () => {
  const db = fresh();
  mergeAnswer = { ok: false, said: 'head moved: PR #1740 is at 9f9f9f9, not abc1234 that was validated' };
  const failed = await answerProposal(db, merge(db, { after: 'update-restart' }), { decision: 'accept' }, 200);
  assert.deepEqual(calls, [['merge', omac, '1740', HEAD]]);
  assert.equal(failed.state, 'failed');
  assert.match(failed.result, /PR #1740 got a new commit since the review.*not merged.*review it again/);
  assert.match(failed.result, /9f9f9f9/);
});

test('a merge GitHub refuses fails readably; a PR merged already still runs the update', async () => {
  const db = fresh();
  mergeAnswer = { ok: false, said: 'not mergeable: merge conflict' };
  const refused = await answerProposal(db, merge(db, { after: 'update' }), { decision: 'accept' }, 200);
  assert.deepEqual([refused.state, calls.length], ['failed', 1]);
  assert.equal(refused.result, 'PR #1740 not merged: not mergeable: merge conflict');
  calls.length = 0;
  mergeAnswer = { ok: true, said: 'PR #1741 was merged already' };
  const already = await answerProposal(db, merge(db, { pr: '1741', after: 'update' }), { decision: 'accept' }, 200);
  assert.deepEqual([already.state, calls.at(-1)], ['done', ['update', false]]);
  calls.length = 0;
  mergeAnswer = { ok: true, said: 'Merge of PR #1742 requested: GitHub has not merged it yet' };
  const queued = await answerProposal(db, merge(db, { pr: '1742', after: 'update' }), { decision: 'accept' }, 200);
  assert.deepEqual([queued.state, calls.length], ['done', 1]);
  assert.match(queued.result, /requested.*no update/);
});

test('the fields are checked: pr a number, after in its list, a verdict, a head given or known', () => {
  const db = fresh();
  assert.throws(() => merge(db, { pr: 'the last one' }), /pr: the number of a PR, not the last one/);
  assert.throws(() => merge(db, { after: 'restart' }), /after: one of none, update, update-restart, not restart/);
  assert.throws(() => merge(db, { verdict: ' ' }), /merge needs verdict/);
  assert.equal(getProposal(db, merge(db, { pr: '1760', review: undefined }))!.fields.review, undefined);
  assert.throws(() => merge(db, { tests: '[{"name": "x"}]' }), /tests: /);
  assert.throws(() => merge(db, { head: 'nope' }), /head: /);
  assert.throws(() => merge(db, { head: undefined, pr: '1750' }), /head: the commit you reviewed/);
  db.prepare("INSERT INTO prs (root, number, state, branch, head, seen_at) VALUES (?, 1750, 'open', 'b', ?, 1)").run(omac, HEAD);
  assert.equal(getProposal(db, merge(db, { head: undefined, pr: '1750' }))!.fields.head, HEAD);
});

// #1948: the merge wants the full SHA, a short head was refused as "head moved" on a PR that had not moved.
test('a short head is completed with the one omac knows of the PR, and merged in full; another one is left as given', async () => {
  const db = fresh();
  db.prepare("INSERT INTO prs (root, number, state, branch, head, seen_at) VALUES (?, 1740, 'open', 'b', ?, 1)").run(omac, HEAD);
  const id = merge(db, { head: HEAD.slice(0, 7).toUpperCase() });
  assert.equal(getProposal(db, id)!.fields.head, HEAD);
  await answerProposal(db, id, { decision: 'accept' }, 200);
  assert.deepEqual(calls, [['merge', omac, '1740', HEAD]]);
  assert.equal(getProposal(db, merge(db, { head: '9f9f9f9' }))!.fields.head, '9f9f9f9');
});

test('sent back with feedback: the text is queued for the task agent of the PR, and the companion is told', async () => {
  const db = fresh();
  const task = path.join(dir, 'worktrees', '1734');
  tasks = [{ path: task, root: omac, pr: '1740', issue: '1734' }, { path: '/elsewhere', root: omac, pr: '9' }];
  const back = await answerProposal(db, merge(db, {}), { decision: 'refuse', reply: 'The phone layout overflows: fix it.' }, 200);
  assert.deepEqual(calls, []);
  assert.deepEqual(heldOf(db, task).map((one) => one.text), ['[omac] Feedback on PR #1740 before it is merged: The phone layout overflows: fix it.']);
  assert.equal(back.state, 'refused');
  assert.match(answerText(back), /sent back to the task's agent/);
  tasks = [];
  const lost = await answerProposal(db, merge(db, { pr: '1741' }), { decision: 'refuse', reply: 'Fix it' }, 200);
  assert.match(lost.result, /no task of PR #1741/);
});

// #1802: a merge card left waiting while its PR was merged (redone by a newer card, its head in full, or outside omac) no
// longer keeps its thread waiting: closed as replaced with its reason, as Decisions reads it.
const SHORT = HEAD.slice(0, 7);
const threadOf = (db: DatabaseSync, ids: number[]) => {
  const lookup = { root: suite, task: () => null, proposal: (id: number) => getProposal(db, id), watch: () => null, recap: () => null, companion: () => null, summary: () => '' } as Lookup;
  const messages = [{ id: 'u1', role: 'user', text: 'Tu peux checker le backlog ?' },
    ...ids.map((id, index) => ({ id: `t${index}`, role: 'tool', text: 'mcp__omac__propose', result: `proposal ${id}: waiting for the user` }))];
  return launchedOf(messages, lookup).u1;
};
for (const [name, act, waits] of [
  ['redone by a newer card done, head short then full', async (db: DatabaseSync) => {
    await answerProposal(db, merge(db, { head: HEAD }), { decision: 'accept' }, 200);
  }, false],
  ['its PR merged outside omac', async (db: DatabaseSync) => {
    db.prepare("INSERT INTO prs (root, number, state, branch, head, seen_at) VALUES (?, 1740, 'merged', 'b', ?, 1)").run(omac, HEAD);
    closeOutdated(db, 300);
  }, false],
  ['alone, its PR open', async (db: DatabaseSync) => {
    db.prepare("INSERT INTO prs (root, number, state, branch, head, seen_at) VALUES (?, 1740, 'open', 'b', ?, 1)").run(omac, HEAD);
    closeOutdated(db, 300);
  }, true],
] as const) {
  test(`a merge card waiting, ${name}: its thread ${waits ? 'still waits' : 'no longer waits'}`, async () => {
    const db = fresh();
    const first = merge(db, { head: SHORT });
    await act(db);
    const ids = (db.prepare('SELECT id FROM agent_proposals ORDER BY id').all() as { id: number }[]).map((row) => row.id);
    const thread = threadOf(db, ids);
    assert.equal(thread.waits, waits);
    assert.equal(thread.state === 'waits', waits);
    const card = getProposal(db, first)!;
    assert.equal(card.state, waits ? 'pending' : 'replaced');
    if (!waits) assert.match(card.result, /merged|replaced by proposal/);
  });
}

// #1852: the card is short. The verdict one line of at most 160 characters, three changes at most, one risk; a fix
// recommended carries the feedback the user sends with one click.
test('the short fields are checked: a verdict on one bounded line, three changes at most, a fix with its feedback', () => {
  const db = fresh();
  assert.throws(() => merge(db, { verdict: 'I recommend merging.\nThe review found nothing.' }), /verdict: one line/);
  assert.throws(() => merge(db, { verdict: 'x'.repeat(161) }), /verdict: at most 160 characters/);
  assert.throws(() => merge(db, { changes: 'one\ntwo\nthree\nfour' }), /changes: at most 3/);
  assert.throws(() => merge(db, { changes: '["' + 'y'.repeat(141) + '"]' }), /changes: each at most 140/);
  assert.throws(() => merge(db, { risk: 'one\ntwo' }), /risk: one risk/);
  assert.throws(() => merge(db, { recommend: 'maybe' }), /recommend: merge or fix/);
  assert.throws(() => merge(db, { recommend: 'fix', verdict: 'To fix: the badge counts refused cards' }), /feedback: /);
  const card = getProposal(db, merge(db, { pr: '1761', changes: '- One notification on the phone\n- The badge counts right', risk: 'Old subscriptions get a double once' }))!;
  assert.deepEqual([card.fields.verdict, JSON.parse(card.fields.changes), card.fields.recommend], [VERDICT, ['One notification on the phone', 'The badge counts right'], 'merge']);
  const fix = getProposal(db, merge(db, { pr: '1762', recommend: 'fix', verdict: 'To fix: the badge counts refused cards', feedback: 'Count pending cards only.' }))!;
  assert.deepEqual([fix.fields.recommend, fix.fields.feedback], ['fix', 'Count pending cards only.']);
});

test('a merge card whose PR got a new commit since its review is replaced; a failed merge may be retried', async () => {
  const db = fresh();
  db.prepare("INSERT INTO prs (root, number, state, branch, head, seen_at) VALUES (?, 1740, 'open', 'b', ?, 1)").run(omac, HEAD);
  const id = merge(db, { head: SHORT });
  closeOutdated(db, 300);
  assert.equal(getProposal(db, id)!.state, 'pending');
  db.prepare('UPDATE prs SET head = ? WHERE number = 1740').run('9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f');
  closeOutdated(db, 400);
  assert.deepEqual([getProposal(db, id)!.state, getProposal(db, id)!.result], ['replaced', 'PR #1740 got a new commit since the review']);
  mergeAnswer = { ok: false, said: 'checks failing' };
  const failed = await answerProposal(db, merge(db, { pr: '1741' }), { decision: 'accept' }, 500);
  assert.equal(failed.state, 'failed');
  mergeAnswer = { ok: true, said: 'Merged PR #1741' };
  assert.equal((await answerProposal(db, failed.id, { decision: 'retry' }, 600)).state, 'done');
});

// #1868, card 529: the card reviewed ef71fef while omac still knew 67297fc; it stays until the PR moves past ef71fef.
test('a merge card ahead of the head omac knows stays; only a head newer than both retires it', () => {
  const db = fresh();
  const known = '67297fc0000000000000000000000000000000aa';
  const reviewed = 'ef71fef0000000000000000000000000000000bb';
  db.prepare("INSERT INTO prs (root, number, state, branch, head, seen_at) VALUES (?, 1740, 'open', 'b', ?, 1)").run(omac, known);
  const id = merge(db, { head: reviewed });
  closeOutdated(db, 300);
  assert.equal(getProposal(db, id)!.state, 'pending');
  db.prepare('UPDATE prs SET head = ? WHERE number = 1740').run(reviewed);
  closeOutdated(db, 400);
  assert.equal(getProposal(db, id)!.state, 'pending');
  db.prepare('UPDATE prs SET head = ? WHERE number = 1740').run('1234567000000000000000000000000000000000');
  closeOutdated(db, 500);
  assert.deepEqual([getProposal(db, id)!.state, getProposal(db, id)!.result], ['replaced', 'PR #1740 got a new commit since the review']);
});

test('a merge a stop of omac cut (#1988) runs again on the reviewed head and asks its update; one seen merged with nothing after it is told', async () => {
  const db = fresh();
  const cut = (pr: string, after: string, progress: string) => {
    const id = merge(db, { pr, after });
    db.prepare("UPDATE agent_proposals SET state = 'accepted', answered = 200, progress = ? WHERE id = ?").run(progress, id);
    return id;
  };
  const merged = db.prepare("INSERT INTO prs (root, number, state, branch, seen_at) VALUES (?, ?, 'merged', 'b', 1)");
  mergeAnswer = { ok: true, said: 'PR #1740 was merged already' };
  merged.run(omac, 1740);
  const id = cut('1740', 'update-restart', '{"began":201}');
  await settleInterrupted(db, 240, async () => undefined);
  assert.deepEqual([getProposal(db, id)!.state, calls], ['done', [['merge', omac, '1740', HEAD], ['update', true]]]);
  calls.length = 0;
  merged.run(omac, 1741);
  const plain = cut('1741', 'none', '{"began":201}');
  const old = cut('1740', 'update', '');
  await settleInterrupted(db, 240, async () => undefined);
  assert.deepEqual([getProposal(db, plain)!.result, getProposal(db, old)!.result, calls], ['Merged PR #1741', 'Merged PR #1740; whether its omac update ran is not known', []]);
});

test('a task on a worker that changed the interface without anyone seeing its page has a line on its card, with why; the merge is not held', async () => {
  const db = fresh();
  const task = '/home/omac/.omac/worktrees/hub/70-lots';
  tasks = [{ root: omac, path: task, pr: '1740' }];
  const setFiles = (files: string) => db.prepare("INSERT INTO task_leases (task, worker, epoch, renewed_at, state, path, git) VALUES (?, 'atelier', 1, 900, 'live', ?, ?) ON CONFLICT DO UPDATE SET git = excluded.git")
    .run(`${omac}#70`, task, JSON.stringify(files ? { files } : {}));
  const check = (text: string) => {
    const file = remoteCheck(state, 'atelier', task);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const shots = path.join(state, 'proof', proofName(task));
  const shot = (name: string) => {
    fs.mkdirSync(shots, { recursive: true });
    fs.writeFileSync(path.join(shots, name), 'png');
  };
  const line = (fields: Record<string, unknown> = {}) => {
    db.prepare('DELETE FROM agent_proposals').run();
    return getProposal(db, merge(db, fields))!.fields.unseen ?? '';
  };

  setFiles('src/lots.ts,src/components/LotsTable.tsx');
  check('omac check — hub › 70-lots, env local\nOK   deps       installed\nKO   front-web  http://localhost:18052/dashboard → 503: web runs but errors\nDown: front-web\n');
  assert.equal(line(), 'its front answers an error 503.');
  assert.equal(line({ unseen: 'the companion says so' }), 'its front answers an error 503.', 'omac alone writes it');
  shot('front-1.png');
  assert.equal(line(), 'its front answers an error 503.', 'the capture of an error is no page seen');
  shot('shot-20261223-wide.png');
  assert.equal(line(), '', 'the agent captured its page');
  fs.rmSync(shots, { recursive: true });

  beginProof(db, omac, 'atelier', { key: 'k', order: 'o', auto: false, now: 900 });
  endProof(db, state, omac, 'atelier', 'o', { ok: false, reason: 'registry_refused', registry: 'npm.pkg.github.com', status: 401, package: '@acme/ui' }, null, 950);
  check('KO   deps       no node_modules\nKO   front      no dev server answers from ~/hub\nDown: deps front\n');
  assert.equal(line(), 'The registry npm.pkg.github.com refuses @acme/ui (401) on atelier.', 'the reason known of the machine');
  fs.rmSync(remoteCheck(state, 'atelier', task));
  assert.match(line(), /npm\.pkg\.github\.com/, 'never checked, on a machine where it does not start');
  check('OK   front      http://localhost:18052 → 200 (node, pid 4)\nAll up.\n');
  assert.equal(line(), '', 'the front answered all the same');

  fs.rmSync(remoteCheck(state, 'atelier', task));
  setFiles('src/lots.ts,tests/Lots.test.tsx,docs/page.html');
  assert.equal(line(), '', 'no interface changed');
  setFiles('');
  assert.equal(line(), '', 'its files are not known');
  setFiles('app/lots/page.tsx');
  assert.equal(line({ captures: 'https://example.com/a.png' }), '', 'the companion saw it');
  check('KO   front      no dev server answers\nDown: front\n');
  assert.notEqual(line(), '');
  db.prepare('DELETE FROM agent_proposals').run();
  const done = await answerProposal(db, merge(db, {}), { decision: 'accept' }, 200);
  assert.deepEqual([done.state, calls.length], ['done', 1]);
});

test('a front is read from omac check by its own lines', () => {
  assert.equal(frontSeen('OK   deps       installed\nKO   docker     not running'), null);
  assert.deepEqual(frontSeen('KO   front      no dev server answers'), { up: false });
  assert.deepEqual(frontSeen('OK   front-web  http://localhost:1 → 200\nOK   front-api  http://localhost:2 → 200'), { up: true });
});
