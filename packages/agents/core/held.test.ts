import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { HELD_ATTEMPTS, heldBack, heldCancel, heldDelivered, heldDue, heldFailed, heldOf, heldQuiet, heldQuietJoined, heldRecover, heldSending, holdMessage, holdSettings, isSetting, ORPHAN_SECONDS, pruneOrphanHeld, quietSaid } from './held.ts';

const base = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

test('a held message waits while its agent works and goes, oldest first and one per turn, once it is idle or done', () => {
  const db = base();
  const first = holdMessage(db, '/w/shop-1', 'then add tests', 10);
  holdMessage(db, '/w/shop-1', 'and update the README', 11);
  const other = holdMessage(db, '/w/shop-2', 'rename it', 12);
  const tasks = (one: string, two: string) => [
    { path: '/w/shop-1', agent: 'shop-1', agent_status: one },
    { path: '/w/shop-2', agent: 'shop-2', agent_status: two },
  ];
  assert.deepEqual(heldDue(db, tasks('working', 'working')), []);
  assert.deepEqual(heldDue(db, tasks('blocked', 'working')), []);
  assert.deepEqual(heldDue(db, tasks('idle', 'done')).map((held) => held.id), [first.id, other.id]);
  assert.deepEqual(heldDue(db, [{ path: '/w/shop-1', agent: '', agent_status: 'idle' }]), []);
  assert.deepEqual(heldOf(db, '/w/shop-1').map((held) => held.text), ['then add tests', 'and update the README']);
});

test('a companion whose turn ended on work in the background only takes the next message; a task still waits on it (#1863, #1842)', () => {
  const cases: [string, Record<string, string>, boolean][] = [
    ['companion idle', { orchestrator: '1', agent_status: 'idle' }, true],
    ['companion waiting on a sub-agent in the background', { orchestrator: '1', agent_status: 'working', activity: 'waiting' }, true],
    ['companion at work (a tool)', { orchestrator: '1', agent_status: 'working', activity: 'tool' }, false],
    ['companion waiting in the background that asks a question', { orchestrator: '1', agent_status: 'working', activity: 'waiting', asks: 'Merge it?' }, false],
    ['task waiting on a sub-agent in the background', { orchestrator: '0', agent_status: 'working', activity: 'waiting' }, false],
    ['task done', { agent_status: 'done' }, true],
  ];
  for (const [name, fields, due] of cases) {
    const db = base();
    const held = holdMessage(db, '/w/site', 'and the footer?', 10);
    assert.deepEqual(heldDue(db, [{ path: '/w/site', agent: 'site', since: 50, ...fields }], 100).map((one) => one.id), due ? [held.id] : [], name);
  }
});

test("a thread's messages wait on its own fork, beside the companion's and the other thread's (#1801)", () => {
  const db = base();
  const main = holdMessage(db, '/r', '[omac] a notice', 10);
  const one = holdMessage(db, '/r', 'fix the footer', 11, false, 'a');
  holdMessage(db, '/r', 'and the header', 12, false, 'a');
  const two = holdMessage(db, '/r', 'write the newsletter', 13, false, 'b');
  const companion = (status: string) => [{ path: '/r', agent: 'site', agent_status: status }];
  const forks = (a: string, b: string) => [{ thread: 'a', agent: 'site-ta', agent_status: a }, { thread: 'b', agent: 'site-tb', agent_status: b }];
  assert.deepEqual(heldDue(db, companion('idle')).map((held) => held.id), [main.id], 'the companion takes none of a thread');
  assert.deepEqual(heldDue(db, companion('working'), 100, forks('idle', 'working')).map((held) => held.id), [one.id], 'a thread goes while the companion works');
  assert.deepEqual(heldDue(db, companion('working'), 100, forks('idle', 'idle')).map((held) => held.id), [one.id, two.id], 'both threads at once');
  heldSending(db, one.id, 99);
  assert.deepEqual(heldDue(db, companion('working'), 100, forks('idle', 'idle')).map((held) => held.id), [two.id], 'one at a time in a thread');
  assert.deepEqual(heldQuiet(db, '/r'), []);
  assert.equal(heldOf(db, '/r').length, 4, 'the page shows them all');
});

test('the next held message waits for the agent to have taken the last one and ended that turn too', () => {
  const db = base();
  const first = holdMessage(db, '/w/shop-1', 'first', 10);
  holdMessage(db, '/w/shop-1', 'second', 11);
  heldSending(db, first.id, 99);
  heldDelivered(db, first.id, 'job a done', 100);
  assert.deepEqual(heldDue(db, [{ path: '/w/shop-1', agent: 'shop-1', agent_status: 'idle', since: 90 }], 110), []);
  assert.deepEqual(heldDue(db, [{ path: '/w/shop-1', agent: 'shop-1', agent_status: 'done', since: 130 }]).map((held) => held.text), ['second']);
  // A short turn the watch did not see (its since stays before the delivery): once the agent stayed ended a while, the queue goes on.
  assert.deepEqual(heldDue(db, [{ path: '/w/shop-1', agent: 'shop-1', agent_status: 'done', since: 90 }], 130), []);
  assert.deepEqual(heldDue(db, [{ path: '/w/shop-1', agent: 'shop-1', agent_status: 'done', since: 90 }], 200).map((held) => held.text), ['second']);
});

test('a question the agent asks keeps every message held, even once its turn is done', () => {
  const db = base();
  holdMessage(db, '/w/shop-1', 'go on', 10);
  const done = { path: '/w/shop-1', agent: 'shop-1', agent_status: 'done', since: 50 };
  assert.deepEqual(heldDue(db, [{ ...done, asks: 'Ship it?' }]), []);
  assert.deepEqual(heldDue(db, [{ ...done, asks: '-' }]).map((held) => held.text), ['go on']);
});

test('a message leaves the queue with its receipt only: sending keeps it, a failure marks it and it is tried again', () => {
  const db = base();
  const held = holdMessage(db, '/w/shop-1', 'then add tests', 10);
  const task = { path: '/w/shop-1', agent: 'shop-1', agent_status: 'idle', since: 50 };
  assert.equal(heldSending(db, held.id, 60), true);
  assert.equal(heldSending(db, held.id, 61), false, 'a message being sent is not taken twice');
  assert.deepEqual(heldOf(db, '/w/shop-1').map((one) => [one.state, one.attempts]), [['sending', 1]]);
  assert.deepEqual(heldDue(db, [task]), [], 'nothing else goes while it is being sent');
  assert.equal(heldCancel(db, held.id), false, 'not while a job types it');
  heldFailed(db, held.id, 'the agent did not take it', 62);
  assert.deepEqual(heldOf(db, '/w/shop-1').map((one) => [one.state, one.receipt]), [['failed', 'the agent did not take it']]);
  assert.deepEqual(heldDue(db, [task]).map((one) => one.id), [held.id]);
  heldSending(db, held.id, 70);
  heldDelivered(db, held.id, 'job b done', 71);
  assert.deepEqual(heldOf(db, '/w/shop-1'), []);
  const receipt = db.prepare('SELECT state, receipt, sent_at FROM held_messages WHERE id = ?').get(held.id) as Record<string, unknown>;
  assert.deepEqual([receipt.state, receipt.receipt, receipt.sent_at], ['delivered', 'job b done', 71]);
  const journal = db.prepare("SELECT before, after FROM transitions WHERE domain = 'message' ORDER BY id").all().map((row) => `${(row as any).before}>${(row as any).after}`);
  assert.deepEqual(journal, ['queued>sending', 'sending>failed', 'queued>sending', 'sending>delivered']);
});

test('a card busy with another job gives the message back without counting the attempt; one that failed three times waits for you', () => {
  const db = base();
  const held = holdMessage(db, '/w/shop-1', 'x', 10);
  heldSending(db, held.id, 20);
  heldBack(db, held.id, 21);
  assert.deepEqual(heldOf(db, '/w/shop-1').map((one) => [one.state, one.attempts]), [['queued', 0]]);
  for (let attempt = 0; attempt < HELD_ATTEMPTS; attempt++) {
    heldSending(db, held.id, 30 + attempt);
    heldFailed(db, held.id, 'no', 31 + attempt);
  }
  assert.deepEqual(heldDue(db, [{ path: '/w/shop-1', agent: 'shop-1', agent_status: 'idle', since: 90 }], 110), []);
  assert.equal(heldCancel(db, held.id), true, 'you can still cancel it');
});

test('a message the server was sending when it stopped is not sent again: it is failed and waits for you', () => {
  const db = base();
  const held = holdMessage(db, '/w/shop-1', 'maybe read', 10);
  heldSending(db, held.id, 20);
  assert.equal(heldRecover(db, 30), 1);
  const [row] = heldOf(db, '/w/shop-1');
  assert.deepEqual([row.state, row.attempts], ['failed', HELD_ATTEMPTS]);
  assert.match(row.receipt, /not sent again/);
  assert.deepEqual(heldDue(db, [{ path: '/w/shop-1', agent: 'shop-1', agent_status: 'done', since: 90 }]), []);
});

test('a cancelled message is never sent, and cancelling it twice says so', () => {
  const db = base();
  const held = holdMessage(db, '/w/shop-1', 'not this', 10);
  assert.equal(heldCancel(db, held.id), true);
  assert.equal(heldCancel(db, held.id), false);
  assert.deepEqual(heldDue(db, [{ path: '/w/shop-1', agent: 'shop-1', agent_status: 'idle' }]), []);
});

test('a quiet notice never wakes the agent by itself: it waits, and goes grouped with the next text it is sent (#1613)', () => {
  const db = base();
  const idle = { path: '/w/companion', agent: 'companion', agent_status: 'idle', since: 50 };
  holdMessage(db, '/w/companion', 'proposal 125 (mail): accepted by the user and done by omac: draft.\nNothing to do.', 10, true);
  holdMessage(db, '/w/companion', 'proposal 126 (Asana change): done by the user themselves, nothing ran: do nothing.', 11, true);
  holdMessage(db, '/w/other', 'proposal 127 (mail): done.', 12, true);
  assert.deepEqual(heldDue(db, [idle]), [], 'nothing opens a turn');
  assert.deepEqual(heldOf(db, '/w/companion'), [], 'nor waits in the queue the page shows');
  const quiet = heldQuiet(db, '/w/companion');
  assert.equal(quietSaid(quiet), '[omac] Since your last turn, done without you, nothing to do: proposal 125 (mail): accepted by the user and done by omac: draft. Nothing to do. · proposal 126 (Asana change): done by the user themselves, nothing ran: do nothing.');
  const refused = holdMessage(db, '/w/companion', '[omac] proposal 128 (mail): refused by the user.', 20);
  assert.deepEqual(heldDue(db, [idle]).map((one) => one.id), [refused.id], 'a refusal goes at once');
  heldQuietJoined(db, quiet.map((one) => one.id), 30);
  assert.deepEqual(heldQuiet(db, '/w/companion'), [], 'given once');
  assert.deepEqual(heldQuiet(db, '/w/other').map((one) => one.text), ['proposal 127 (mail): done.']);
  assert.equal(quietSaid([]), '');
});

test('a text refused for itself (too long) fails once, with its reason, and is not tried again (#1656)', () => {
  const db = base();
  const held = holdMessage(db, '/w/companion', 'x'.repeat(25000), 10);
  heldSending(db, held.id, 20);
  heldFailed(db, held.id, 'text too long', 21, true);
  const [row] = heldOf(db, '/w/companion');
  assert.deepEqual([row.state, row.attempts, row.receipt], ['failed', HELD_ATTEMPTS, 'refused: text too long']);
  assert.deepEqual(heldDue(db, [{ path: '/w/companion', agent: 'companion', agent_status: 'idle', since: 90 }], 200), []);
});

test('the quiet notices carried with a text keep their last ten, and say how many came before (#1656)', () => {
  const db = base();
  for (let one = 1; one <= 30; one++) holdMessage(db, '/w/companion', `proposal ${one}: done. ${'·'.repeat(800)}`, one, true);
  const said = quietSaid(heldQuiet(db, '/w/companion'));
  assert.match(said, /: 20 earlier ones, then: proposal 21: /);
  assert.doesNotMatch(said, /proposal 20:/);
  assert.ok(said.length < 20000);
});

test("a model or an effort chosen while the agent works waits for its turn to end, replaces the one not sent, and opens no turn", () => {
  const db = base();
  const path = '/w/shop-1';
  holdSettings(db, path, { model: 'claude-sonnet-5-5' }, 10);
  holdSettings(db, path, { model: 'claude-opus-5-5', effort: 'high' }, 11);
  assert.deepEqual(heldOf(db, path).map((held) => held.text), ['/model claude-opus-5-5', '/effort high']);
  assert.deepEqual(heldDue(db, [{ path, agent: 'shop-1', agent_status: 'working', since: 5 }], 12), [], 'not in the turn under way');
  const [model] = heldDue(db, [{ path, agent: 'shop-1', agent_status: 'done', since: 20 }], 30);
  assert.equal(model.text, '/model claude-opus-5-5');
  heldSending(db, model.id, 30);
  heldDelivered(db, model.id, 'job a done', 31);
  assert.deepEqual(heldDue(db, [{ path, agent: 'shop-1', agent_status: 'done', since: 20 }], 32).map((held) => held.text), ['/effort high'], 'a setting opens no turn: the next goes at once');
  assert.throws(() => holdSettings(db, path, { model: 'opus; rm -rf' }, 40));
  assert.equal(isSetting('/model claude-opus-5-5\n\nomac: a notice'), false);
});

test('the daily purge removes a message held a day for a path that is no task and no folder, and keeps the others', () => {
  const db = base();
  const at = 10 * ORPHAN_SECONDS;
  const old = at - ORPHAN_SECONDS - 1;
  holdMessage(db, '/w/repo/free-mission-11-lead', 'gone', old);
  holdMessage(db, '/w/remote-task', 'a worker runs it', old);
  holdMessage(db, '/w/here', 'its folder is here', old);
  holdMessage(db, '/w/just-started', 'not in the tasks yet', at - 60);
  const exists = (path: string) => path === '/w/here';
  assert.equal(pruneOrphanHeld(db, new Set(), exists, at), 0, 'no snapshot read, nothing removed');
  assert.equal(pruneOrphanHeld(db, new Set(['/w/remote-task']), exists, at), 1);
  assert.deepEqual((db.prepare('SELECT path FROM held_messages ORDER BY at, path').all() as { path: string }[]).map((row) => row.path), ['/w/here', '/w/remote-task', '/w/just-started']);
  assert.equal((db.prepare("SELECT reason FROM transitions WHERE domain = 'message'").get() as { reason: string }).reason, 'purged: its path is no task any more');
});

test('a message held for an agent that died in its turn goes at once and starts it again (#1964)', () => {
  const db = base();
  const held = holdMessage(db, '/w/shop-1', 'go on', 10);
  const died = { path: '/w/shop-1', agent: '', agent_status: '', held: 'agent-gone', asks: 'Its agent on mac stopped' };
  assert.deepEqual(heldDue(db, [died], 20).map((one) => one.id), [held.id]);
  assert.deepEqual(heldDue(db, [{ ...died, held: '', asks: '' }], 20), [], 'an agent the user stopped is not started by the queue');
});
