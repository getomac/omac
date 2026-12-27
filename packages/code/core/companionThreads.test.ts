import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import {
  openThread, threadAnswered, threadById, threadClosed, threadClosing, threadName, threadNamed, threadReopened, threadResting, threadStanding, threadStarted, threadSuggested, threadsOf, threadsPlan, threadTouched,
  type CompanionThread, type ForkNow,
} from './companionThreads.ts';

const ROOT = '/p/site';

const thread = (id: string, fields: Partial<CompanionThread> = {}): CompanionThread => ({
  id, root: ROOT, path: ROOT, title: id, tmux: '', session: '', transcript: '', state: 'opening', created_at: 0, last_at: 0, rest_at: null, ended_at: null, rest_text: '', name: '', head: '', suggestion: '', suggested_at: 0, ...fields,
});

test('a thread opens on its first line, is answered by a reply quoting it, and rests then wakes on a new message', () => {
  const db = openDatabase(':memory:');
  const first = openThread(db, { root: ROOT, path: ROOT, text: '## Fix the footer\n\nIt is broken on mobile' }, 100);
  const second = openThread(db, { root: ROOT, path: ROOT, text: 'Write the newsletter' }, 200);
  assert.equal(first.title, 'Fix the footer');
  assert.deepEqual(threadsOf(db, ROOT).map((one) => one.id), [first.id, second.id]);
  assert.equal(threadAnswered(threadsOf(db, ROOT), '> Fix the footer\n\nand the header')?.id, first.id);
  assert.equal(threadAnswered(threadsOf(db, ROOT), 'Something new'), null);

  threadStarted(db, first.id, 'site-t1', 300);
  assert.equal(threadById(db, first.id)?.state, 'live');
  threadResting(db, first.id, 400, 'rest');
  assert.equal(threadById(db, first.id)?.rest_at, 400);
  threadTouched(db, first.id, 500);
  assert.deepEqual([threadById(db, first.id)?.state, threadById(db, first.id)?.rest_at, threadById(db, first.id)?.last_at], ['live', null, 500]);
  threadClosed(db, first.id);
  assert.deepEqual([threadById(db, first.id)?.state, threadById(db, first.id)?.tmux], ['closed', '']);
});

test('a name you give a thread shows in place of its first line, which a reply still quotes to reach it (#2034)', () => {
  const db = openDatabase(':memory:');
  const { id } = openThread(db, { root: ROOT, path: ROOT, text: 'Fix the footer' }, 100);
  openThread(db, { root: ROOT, path: ROOT, text: 'Write the newsletter' }, 200);
  const named = (name: string) => (threadNamed(db, ROOT, id, name), threadName(threadById(db, id)!));
  assert.equal(named(' Pied\n de \t page\u0000 '), 'Pied de page', 'one line, its spaces cleaned');
  assert.equal(threadById(db, id)?.title, 'Fix the footer');
  assert.equal(threadAnswered(threadsOf(db, ROOT), '> Fix the footer\n\nand the header')?.id, id);
  assert.equal(named('é'.repeat(200)), 'é'.repeat(80));
  assert.equal(named(`${'a'.repeat(79)}🎨🎨`), `${'a'.repeat(79)}🎨`, 'never half a character');
  assert.equal(named(' \n '), 'Fix the footer', 'emptied: its first line again');
  assert.deepEqual([threadNamed(db, '/p/other', id, 'x'), threadNamed(db, ROOT, 'none', 'x')], [false, false], 'no thread of that companion');
});

test('a thread closed by hand leaves the list once its turn is over, one that rests by itself stays (#1986)', () => {
  const db = openDatabase(':memory:');
  const { id } = openThread(db, { root: ROOT, path: ROOT, text: 'Fix the footer' }, 100);
  const now = () => threadById(db, id)!;
  const standing = (fields: { busy?: boolean; waits?: boolean } = {}) => {
    const { archived, closable } = threadStanding(now(), [], { busy: false, waits: false, ...fields });
    return [archived, closable];
  };
  assert.equal(threadClosing(db, id, 150), false, 'not started yet');
  threadStarted(db, id, 'site-t1', 200);
  threadResting(db, id, 1500, 'rest');
  threadClosed(db, id);
  assert.deepEqual(standing(), [false, true], 'at rest by itself: listed, and closable');
  assert.equal(threadClosing(db, id, 1600), true);
  assert.deepEqual([now().state, standing()], ['closed', [true, false]]);
  assert.deepEqual(standing({ waits: true }), [false, false], 'something waits on you');
  threadTouched(db, id, 1700);
  assert.deepEqual(standing(), [false, true], 'a message of yours');
  threadStarted(db, id, 'site-t1', 1710);
  threadClosing(db, id, 1800);
  assert.deepEqual([standing({ busy: true }), standing()], [[false, false], [true, false]], 'at work it ends its turn first');
  threadResting(db, id, 1810, 'rest');
  assert.deepEqual(standing({ busy: true }), [true, false], 'writing its notebook');
});

test('a close by hand taken back lists the thread again, its rest called off, its idle time as it was', () => {
  const db = openDatabase(':memory:');
  const { id } = openThread(db, { root: ROOT, path: ROOT, text: 'Fix the footer' }, 100);
  const now = () => threadById(db, id)!;
  threadStarted(db, id, 'site-t1', 200);
  assert.equal(threadReopened(db, id), false, 'not closed');
  threadClosing(db, id, 300);
  assert.deepEqual([threadReopened(db, id), now().state, now().ended_at, now().last_at], [true, 'live', null, 200]);
  threadClosing(db, id, 300);
  threadResting(db, id, 301, 'rest');
  assert.deepEqual([threadReopened(db, id), now().state, now().rest_at], [true, 'live', null]);
  threadClosing(db, id, 400);
  threadClosed(db, id);
  assert.deepEqual([threadReopened(db, id), now().state, now().ended_at], [true, 'closed', null], 'at rest already: listed again');
});

test('the reply suggested in a thread outlives its rest, until something else is said in it', () => {
  const say = (role: string, text: string, time: number) => ({ id: `${role}-${time}`, role, text, time });
  const asked = [say('user', 'Fix the footer', 100), say('agent', 'Shall I push?', 110)];
  assert.equal(threadSuggested(thread('a', { state: 'live', last_at: 100 }), asked, { text: 'Yes, push', at: 112 }), 'Yes, push');
  assert.equal(threadSuggested(thread('a', { state: 'live', last_at: 200 }), asked, { text: 'Yes, push', at: 112 }), '', 'you wrote since');
  const rested = thread('a', { state: 'closed', last_at: 100, rest_text: 'Rest', suggestion: 'Yes, push', suggested_at: 112 });
  const after = [...asked, say('omac', 'Rest', 1500)];
  assert.equal(threadSuggested(rested, after, null), 'Yes, push');
  assert.equal(threadSuggested(rested, after, { text: 'Good night', at: 1510 }), 'Yes, push');
  assert.equal(threadSuggested({ ...rested, suggestion: '' }, after, { text: 'Good night', at: 1510 }), '', "not the rest's own");
  assert.equal(threadSuggested(rested, [...after, say('omac', 'What moved: #12 merged', 1600)], { text: 'Update omac', at: 1610 }), 'Update omac');
});

test('a thread closed by hand is back on a new text of the companion alone: not on a notice, a `[rien]`, the turn it was in nor its rest (#1986)', () => {
  const ended = thread('a', { state: 'closed', ended_at: 100, rest_text: 'This thread goes to rest' });
  const say = (role: string, text: string, time: number, id = `${role}-${time}`) => ({ id, role, text, time });
  const before = [say('user', 'Fix the footer', 90), say('agent', 'I look.', 95)];
  const archived = (after: ReturnType<typeof say>[], { busy = false, state = 'closed' as CompanionThread['state'] } = {}) => threadStanding({ ...ended, state }, [...before, ...after], { busy, waits: false }).archived;
  const notice = say('omac', 'What moved: card 12 accepted', 200);
  assert.equal(archived([say('agent', 'Fixed.', 110)]), true, 'the end of the turn it was in');
  assert.equal(archived([say('omac', 'This thread goes to rest', 120), say('agent', 'Notebook written.', 130)]), true, 'its rest');
  assert.equal(archived([notice], { busy: true, state: 'live' }), true, 'a notice given to it');
  assert.equal(archived([notice], { state: 'live' }), true, '`[rien]`, which the transcript drops');
  assert.equal(archived([notice, say('agent', 'I check.', 201), say('tool', 'Bash', 202)]), true, 'work that ends on `[rien]`');
  assert.equal(archived([notice, say('agent', 'I check.', 201)], { busy: true, state: 'live' }), true, 'its turn not over');
  assert.equal(archived([notice, say('agent', 'Card 12 is live.', 203)], { state: 'live' }), false, 'a text for you');
  assert.equal(archived([notice, say('agent', 'Card 12 is live.', 203), say('omac', 'What moved: #3', 300)]), false, 'it stays, whatever comes after');
  assert.equal(archived([notice, say('tool', 'Bash', 202)], { busy: true, state: 'closing' }), true, 'closing, at work on a notice, not on the turn it was in');
  assert.equal(archived([say('user', 'Second', 101, 'u2'), say('omac', 'what a thread is', 101, 'u2.omac0'), say('agent', 'Hello.', 105)]), true, 'what omac joined to a message is no notice');
  assert.equal(threadStanding(ended, [...before, notice, say('agent', 'Card 12 is live.', 203)], { busy: false, waits: false }).closable, true, 'it can be closed again');
});

const plan = (threads: CompanionThread[], forks: Record<string, ForkNow>, options: { queued?: string[]; delivered?: Record<string, number>; at?: number; max?: number } = {}) =>
  threadsPlan(threads, {
    now: (one) => forks[one.id] ?? null, queued: new Set(options.queued ?? []), delivered: (one) => options.delivered?.[one.id] ?? null,
    at: options.at ?? 10_000, max: options.max ?? 3, idleSeconds: 1200,
  });

test('a thread with a message waiting gets its fork while fewer than the most run, else the one idle the longest rests', () => {
  const live = (id: string, since: number) => thread(id, { state: 'live', tmux: `t-${id}`, last_at: since });
  assert.deepEqual(plan([thread('a')], {}, { queued: ['a'] }).start, ['a']);
  const three = [live('a', 9000), live('b', 8000), live('c', 9500)];
  const forks = { a: { status: 'idle', since: 9000 }, b: { status: 'done', since: 8000 }, c: { status: 'working', since: 9500 } };
  const full = plan([...three, thread('d')], forks, { queued: ['d'] });
  assert.deepEqual(full.start, []);
  assert.deepEqual(full.rest, ['b']);
  // A closed thread is resumed the same way.
  assert.deepEqual(plan([thread('e', { state: 'closed', session: 'abc' })], {}, { queued: ['e'] }).start, ['e']);
});

test('an idle fork rests after its idle time, then closes once its turn on the rest message ended', () => {
  const live = thread('a', { state: 'live', tmux: 't-a', last_at: 1000 });
  assert.deepEqual(plan([live], { a: { status: 'idle', since: 1000 } }, { at: 2000 }).rest, [], 'idle less than 20 minutes');
  assert.deepEqual(plan([live], { a: { status: 'idle', since: 1000 } }, { at: 2300 }).rest, ['a']);
  assert.deepEqual(plan([live], { a: { status: 'working', since: 1000 } }, { at: 2300 }).rest, [], 'at work');
  assert.deepEqual(plan([live], { a: { status: 'idle', since: 1000 } }, { at: 2300, queued: ['a'] }).rest, [], 'a message waits');

  const resting = thread('a', { state: 'resting', tmux: 't-a', last_at: 1000, rest_at: 2300 });
  assert.deepEqual(plan([resting], { a: { status: 'idle', since: 1000 } }, { at: 2400 }).close, [], 'its rest message not sent yet');
  assert.deepEqual(plan([resting], { a: { status: 'idle', since: 2350 } }, { at: 2400, delivered: { a: 2350 } }).close, [], 'its turn not ended yet');
  assert.deepEqual(plan([resting], { a: { status: 'idle', since: 2380 } }, { at: 2400, delivered: { a: 2350 } }).close, ['a']);
});

test('a thread whose fork no longer runs is lost: closed, resumed by its next message', () => {
  const result = plan([thread('a', { state: 'live', tmux: 't-a' }), thread('b', { state: 'closed' })], {});
  assert.deepEqual(result.lost, ['a']);
  const starting = plan([thread('a', { state: 'live', tmux: 't-a', last_at: 9950 })], {}, { queued: ['a'] });
  assert.deepEqual([starting.lost, starting.start], [[], []], 'a fork just started, its bridge not up yet');
});
