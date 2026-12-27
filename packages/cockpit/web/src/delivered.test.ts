import assert from 'node:assert/strict';
import { test } from 'node:test';
import { undelivered } from './delivered.ts';
import type { Message } from './types.ts';

const you = (id: number, text: string): Message => ({ id, role: 'user', text });
const agent = (id: number): Message => ({ id, role: 'agent', text: 'Done' });
const pending = (text: string, after: number | null): Message => ({ id: `pending-${text}-${after}`, role: 'user', text, state: 'sent', after });

test('a pending message waits for the same text written after the last message it was sent on', () => {
  const sent = [pending('ok', 2)];
  assert.equal(undelivered(sent, [you(1, 'ok'), agent(2)]), sent);
  assert.deepEqual(undelivered(sent, [you(1, 'ok'), agent(2), you(3, 'ok\nImage: /tmp/a.png')]), []);
});

test('it is delivered even when the same older text left the messages kept', () => {
  assert.deepEqual(undelivered([pending('ok', 2)], [agent(2), you(3, 'ok')]), []);
  assert.deepEqual(undelivered([pending('ok', 2)], [agent(8), you(9, 'ok')]), []);
});

test('two pending messages of the same text take one transcript message each', () => {
  const both = [pending('ok', 2), { ...pending('ok', 2), id: 'second' }];
  const left = undelivered(both, [agent(2), you(3, 'ok')]);
  assert.deepEqual(left.map((message) => [message.id, message.after]), [['second', 3]]);
  assert.equal(undelivered(left, [agent(2), you(3, 'ok')]), left);
  assert.deepEqual(undelivered(left, [agent(2), you(3, 'ok'), you(4, 'ok')]), []);
});

test('the same reply sent in two threads: each waits for its own thread to show it (#2001)', () => {
  const both = ['a', 'b'].map((thread) => ({ ...pending('> Oui\n\nvas-y', 2), id: thread, thread }));
  const left = undelivered(both, [agent(2), { ...you(3, '> Oui\n\nvas-y'), thread: 'b' }]);
  assert.deepEqual(left.map((message) => message.id), ['a']);
  assert.deepEqual(undelivered(both, [agent(2), you(3, '> Oui\n\nvas-y'), you(4, '> Oui\n\nvas-y')]), [], 'given back to the main conversation');
});

test('it is delivered when omac appended its own [omac] lines to it (the shell logs, what moved without you)', () => {
  const sent = [pending('[omac] Waiting on the user: #1253 report.', 2)];
  const arrived = you(3, '[omac] Waiting on the user: #1253 report.\n\n[omac] Shell commands run directly by the user are available with: omac shell logs x.\n\n[omac] Since your last message, without you: #1250 started.');
  assert.deepEqual(undelivered(sent, [agent(2), arrived]), []);
  assert.equal(undelivered([pending('ok', 2)], [agent(2), you(3, 'ok then more')]).length, 1);
});

test('a held message seen in the queue after its delivery is still found, from when it left', () => {
  const at = (id: number, text: string, time: number): Message => ({ ...you(id, text), time });
  const late = { ...pending('[omac] Waiting on the user: #1377 report.', 4), since: 100 };
  const messages = [{ ...agent(2), time: 90 }, at(3, '[omac] Waiting on the user: #1377 report.', 101), { ...agent(4), time: 105 }];
  assert.deepEqual(undelivered([late], messages), []);
  assert.equal(undelivered([{ ...late, since: 200 }], messages).length, 1);
});

test('a held message that starts with [omac] is found among omac\'s messages, as the transcript shows it', () => {
  const omac = (id: string, text: string): Message => ({ id, role: 'omac', text });
  const sent = [pending('[omac] What moved in your tasks:\n- #1490 opened PR #1492', 2)];
  const arrived = [agent(2), omac('3.omac0', 'What moved in your tasks:\n- #1490 opened PR #1492'), omac('3.omac1', 'Shell commands run directly by the user are available with: omac shell logs x.')];
  assert.deepEqual(undelivered(sent, arrived), []);
  assert.equal(undelivered(sent, [agent(2), omac('3.omac0', 'What moved in your tasks:\n- #1491 opened PR #1494')]).length, 1);
  assert.equal(undelivered([pending('ok', 2)], [agent(2), omac('3.omac0', 'ok')]).length, 1);
});
