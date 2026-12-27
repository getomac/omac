import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentAnswered, arrivedText, bottomWorkList, cameStreamed, streamSettled, streamedSince, streamedText, visibleMessages, writesFrom } from './chatFilter.ts';
import type { Message } from './types.ts';

const messages: Message[] = [
  { id: 1, role: 'user', text: 'Fix it\n[omac] Since your last message, without you: a done.' },
  { id: 2, role: 'assistant', text: 'On it' },
  { id: 3, role: 'tool', text: 'Bash' },
  { id: 4, role: 'tool', text: 'ExitPlanMode', plan: '# Plan' },
  { id: 5, role: 'omac', text: 'Report for omac' },
  { id: 6, role: 'user', text: '[omac] When you stop, update your report' },
];
const ids = (list: Message[]) => list.map((message) => message.id);

test('direct shell output does not count as an answer from the agent', () => {
  const shell = [{ role: 'user', text: '!pwd', shell: true }, { role: 'assistant', text: '/worktree', shell: true }];
  assert.equal(agentAnswered(shell), false);
  assert.equal(agentAnswered([{ role: 'user', text: 'Please fix it' }, ...shell]), false);
  assert.equal(agentAnswered([{ role: 'assistant', text: 'Done' }, ...shell]), true);
  assert.equal(visibleMessages(shell, { tools: true, omac: true }).length, 2);
});

test('nothing is hidden by default', () => {
  assert.equal(visibleMessages(messages, { tools: false, omac: false }), messages);
});

test('hidden commands drop tool calls but keep plans', () => {
  assert.deepEqual(ids(visibleMessages(messages, { tools: true, omac: false })), [1, 2, 4, 5, 6]);
});

test('hidden omac messages drop omac entries and [omac] lines, keeping the user text', () => {
  const shown = visibleMessages(messages, { tools: false, omac: true });
  assert.deepEqual(ids(shown), [1, 2, 3, 4]);
  assert.equal(shown[0].text, 'Fix it');
});

test('hidden omac messages keep the one that opened a thread, so its panel can open', () => {
  const shown = visibleMessages(messages, { tools: false, omac: true }, new Set(['5']));
  assert.deepEqual(ids(shown), [1, 2, 3, 4, 5]);
});

test('hidden tool calls are not an answer: the working line stays until the agent writes', () => {
  const started: Message[] = [{ id: 1, role: 'user', text: 'Fix it' }, { id: 2, role: 'tool', text: 'Bash' }];
  assert.equal(agentAnswered(visibleMessages(started, { tools: true, omac: false })), false);
  assert.equal(agentAnswered(visibleMessages(started, { tools: false, omac: false })), true);
  assert.equal(agentAnswered(visibleMessages([...started, { id: 3, role: 'assistant', text: 'Done' }], { tools: true, omac: false })), true);
});

test('a work list finished before the last user message leaves the bottom of the chat', () => {
  const done = [{ text: 'Read', status: 'completed' as const }];
  const finishing: Message[] = [{ id: 1, role: 'user', text: 'Fix it' }, { id: 2, role: 'tool', text: 'TaskUpdate', todos: done }];
  assert.deepEqual(bottomWorkList(finishing, true), done);
  assert.deepEqual(bottomWorkList([...finishing, { id: 3, role: 'user', text: 'Now this' }], true), []);
});

test('hidden [omac] lines give the same shown message each time, so its row keeps its nodes', () => {
  const first = visibleMessages(messages, { tools: false, omac: true });
  const again = visibleMessages(messages, { tools: false, omac: true });
  assert.equal(first[0], again[0]);
  assert.equal(first[0].text, 'Fix it');
  assert.equal(first[1], messages[1]);
});

test('a streamed text has settled once the transcript shows a message written after it began', () => {
  const since = 100;
  const at = (time?: number, role = 'agent') => ({ time, role });
  assert.equal(streamSettled([at(90), at(99)], since), false);
  assert.equal(streamSettled([at(90), at(100.5)], since), true);
  assert.equal(streamSettled([at(101), at()], since), false);
  assert.equal(streamSettled([at(90), at(100.5, 'user'), at(101, 'note'), { time: 102, role: 'assistant', shell: true }], since), false);
  assert.equal(streamSettled([at(100.5), at(101, 'user')], since), true);
  assert.equal(streamSettled([], since), false);
});

test('the text an agent streamed stays shown under the tool that follows it until the transcript shows it', () => {
  const asked = [{ time: 90, role: 'user' }];
  const running = { kind: 'tool', tool: 'Read', text: 'I read the README first.', textSince: 100, since: 102 };
  assert.equal(streamedText(running, asked), 'I read the README first.');
  assert.equal(streamedSince(running), 100);
  assert.equal(streamedText({ ...running, kind: 'thinking' }, asked), 'I read the README first.');
  assert.equal(streamedText(running, [...asked, { time: 101, role: 'agent' }]), '');
  assert.equal(streamedText({ kind: 'tool', since: 102 }, asked), '');
  assert.equal(streamedText({ kind: 'text', text: 'Writ', since: 100 }, asked), 'Writ');
  assert.equal(streamedText({ kind: 'text', text: 'Writ', since: 100 }, [{ time: 100.5, role: 'agent' }]), '');
  assert.equal(streamedText(null, asked), '');
});

test('a streamed text the transcript shows is drawn once, even when its message reads as written before the text began', () => {
  const said = 'Voici le plan.\n\nJe commence par le lecteur du fil.';
  const settling = { kind: 'text', text: said, since: 100, settling: true };
  const asked = [{ time: 90, role: 'user', text: 'Un plan ?' }];
  assert.equal(streamedText(settling, asked), said);
  assert.equal(streamedText(settling, [...asked, { time: 99.5, role: 'assistant', text: said }]), '');
  assert.equal(streamedText(settling, [...asked, { role: 'assistant', text: said }]), '');
  assert.equal(streamedText({ kind: 'tool', tool: 'Read', text: said, textSince: 100, since: 102 }, [...asked, { time: 99.5, role: 'assistant', text: said }]), '');
  // Still being written, or said before your last message: not the bubble's message.
  assert.equal(streamedText({ kind: 'text', text: 'Voici', since: 100 }, [...asked, { time: 99.5, role: 'assistant', text: 'Voici le reste.' }]), 'Voici');
  assert.equal(streamedText(settling, [{ time: 80, role: 'assistant', text: said }, ...asked]), said);
});

test('the message the transcript shows is known as the text streamed, even partly or with its head cut', () => {
  const final = 'Done.\n\nThe chat now keeps the reply in place when the transcript catches up.';
  assert.equal(cameStreamed(final, 'Done.\n\nThe chat now keeps'), true);
  assert.equal(cameStreamed(final, 'The chat now keeps the reply in place'), true);
  assert.equal(cameStreamed(final, 'Something else entirely'), false);
  assert.equal(cameStreamed(final, ''), false);
});

test('a text that comes in one block while you look is written out, the last of them; one the chat catches up with is not', () => {
  const before: Message[] = [{ id: 'u', role: 'user', text: 'Go' }];
  const after: Message[] = [...before, { id: 'a', role: 'agent', text: 'One' }, { id: 'b', role: 'agent', text: 'Two' }, { id: 't', role: 'tool', text: 'Bash' }];
  const looking = { visible: true, live: true };
  assert.equal(arrivedText(before, after, looking), 'b');
  assert.equal(arrivedText(before, after, { ...looking, visible: false }), null);
  assert.equal(arrivedText(before, after, { ...looking, live: false }), null, 'read again');
  assert.equal(arrivedText([], after, looking), null, 'the chat opens');
  assert.equal(arrivedText(after, after, looking), null);
  for (const role of ['user', 'omac', 'note', 'handback']) assert.equal(arrivedText(before, [...before, { id: 'x', role, text: 'X' }], looking), null, role);
});

test('a message goes on where its bubble had got to, whole when the bubble had written it all', () => {
  const text = 'Hello there, the tests pass.';
  assert.equal(writesFrom(text, { streamed: '', shown: '', arrived: true }), 0);
  assert.equal(writesFrom(text, { streamed: '', shown: '', arrived: false }), null, 'the history');
  assert.equal(writesFrom(text, { streamed: text, shown: text, arrived: true }), null);
  assert.equal(writesFrom(text, { streamed: text, shown: 'Hello there', arrived: true }), 11);
  assert.equal(writesFrom(text, { streamed: 'the tests pass.', shown: 'the', arrived: true }), null, 'its head was cut');
});
