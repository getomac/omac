import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entriesOf, replyEnds } from './entries.ts';
import { EMPTY_QUEUE, autoOff, autoOn, heard, listen, next, playing, stop, toggle, type ListenItem } from './listenQueue.ts';
import type { Message } from './types.ts';

const item = (key: string, chat = 'c1'): ListenItem => ({ key, chat, text: `Réponse ${key}.`, when: '10:00' });

// What a conversation gives the queue: its reply ends, as the host computes them while the agent works or not.
function endsOf(messages: Message[], busy: boolean): ListenItem[] {
  const entries = entriesOf(messages);
  return replyEnds(entries, busy).flatMap((text, index) => (text === undefined ? [] : [{ key: String(entries[index].message.id), chat: 'c1', text, when: '10:00' }]));
}

const message = (id: string, role: Message['role'], text: string): Message => ({ id, role, text, time: 1_797_500_000 });

test('one reply at a time: listening to another one replaces it and drops what waited', () => {
  let queue = listen(EMPTY_QUEUE, item('a'));
  assert.equal(queue.current?.key, 'a');
  assert.equal(queue.status, 'loading');
  queue = { ...queue, waiting: [item('b')] };
  queue = listen(queue, item('c'));
  assert.equal(queue.current?.key, 'c');
  assert.deepEqual(queue.waiting, []);
});

test('the same reply again pauses it, then resumes it', () => {
  let queue = playing(listen(EMPTY_QUEUE, item('a')), 2, 5);
  assert.equal(queue.status, 'playing');
  queue = listen(queue, item('a'));
  assert.equal(queue.status, 'paused');
  assert.equal(queue.sentence, 2, 'a pause keeps its place');
  assert.equal(toggle(queue).status, 'playing');
  assert.equal(playing(queue, 3, 5).status, 'paused', 'a sentence reported while paused does not resume');
});

test('next takes the reply waiting, or ends; stop ends and drops what waited', () => {
  const queue = { ...listen(EMPTY_QUEUE, item('a')), waiting: [item('b'), item('c')] };
  const after = next(queue);
  assert.equal(after.current?.key, 'b');
  assert.deepEqual(after.waiting.map((one) => one.key), ['c']);
  assert.equal(next(next(after)).status, 'idle');
  const stopped = stop(queue);
  assert.equal(stopped.current, null);
  assert.deepEqual(stopped.waiting, []);
  assert.equal(stopped.status, 'idle');
});

test('read aloud: the replies already shown are not read, a new one is, after the one being read', () => {
  const before = [message('u1', 'user', 'Bonjour'), message('a1', 'assistant', 'Salut.')];
  let queue = autoOn(EMPTY_QUEUE, 'c1', endsOf(before, false).map((end) => end.key));
  queue = heard(queue, 'c1', endsOf(before, false));
  assert.equal(queue.status, 'idle', 'a reply shown before is never read by itself');
  const later = [...before, message('u2', 'user', 'Et ensuite ?'), message('a2', 'assistant', 'Voilà.')];
  queue = heard(queue, 'c1', endsOf(later, false));
  assert.equal(queue.current?.key, 'a2');
  queue = heard(queue, 'c1', endsOf(later, false));
  assert.deepEqual(queue.waiting, [], 'a reply is queued once');
  const third = [...later, message('u3', 'user', 'Merci'), message('a3', 'assistant', 'De rien.')];
  queue = heard(playing(queue, 0, 1), 'c1', endsOf(third, false));
  assert.equal(queue.current?.key, 'a2');
  assert.deepEqual(queue.waiting.map((one) => one.key), ['a3']);
});

test('read aloud: a reply still being written is never read before its end', () => {
  const asked = [message('u1', 'user', 'Résume')];
  let queue = autoOn(EMPTY_QUEUE, 'c1', []);
  const writing = [...asked, message('a1', 'assistant', 'Premier point.')];
  queue = heard(queue, 'c1', endsOf(writing, true));
  assert.equal(queue.status, 'idle');
  const done = [...writing, message('a2', 'assistant', 'Second point.')];
  queue = heard(queue, 'c1', endsOf(done, false));
  assert.equal(queue.current?.key, 'a2');
  assert.equal(queue.current?.text, 'Premier point.\n\nSecond point.', 'the whole reply, once it ended');
});

test('read aloud follows one conversation: another one, or after turning it off, reads nothing', () => {
  const ends = [item('x', 'c2')];
  let queue = autoOn(EMPTY_QUEUE, 'c1', []);
  assert.equal(heard(queue, 'c2', ends).status, 'idle');
  queue = autoOff(queue);
  assert.equal(heard(queue, 'c1', [item('y')]).status, 'idle');
});
