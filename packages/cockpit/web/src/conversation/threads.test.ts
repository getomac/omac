import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entriesOf } from './entries.ts';
import { placePending, QUIET_SECONDS, repliesAhead, threadBlocks } from './threads.ts';
import type { Message } from './types.ts';

const message = (id: string, role: string, text = id): Message => ({ id, role, text, time: 1 });
const MESSAGES = [
  message('n0', 'omac', 'Morning point'), message('a0', 'assistant'),
  message('u1', 'user'), message('a1', 'assistant'), { id: 't1', role: 'tool', text: 'Agent', time: 1 },
  message('u2', 'user'), message('a2', 'assistant'),
  message('n1', 'omac', 'A notice'), message('a3', 'assistant'),
  message('h1', 'handback'), message('a4', 'assistant'),
];
const SPANS = [{ root: 'u1', spans: [['u1', 't1'], ['h1', 'a4']] as [string, string][] }, { root: 'u2', spans: [['u2', 'a2']] as [string, string][] }];

const shape = (messages: Message[]) => {
  const entries = entriesOf(messages);
  const id = (index: number) => String(entries[index].message.id || entries[index].tools[0]?.id);
  return threadBlocks(entries, messages, SPANS).map((block) => (block.kind === 'loose' ? id(block.entry) : `${block.root}[${block.replies.map(id).join(' ')}]`));
};

test('threads: each thread where its first message is, a return that came later in it, the rest loose', () => {
  assert.deepEqual(shape(MESSAGES), ['n0', 'a0', 'u1[a1 h1 a4]', 'u2[a2]', 'n1', 'a3']);
});

test('threads: a thread whose first message is not shown leaves its entries to the thread above them', () => {
  assert.deepEqual(shape(MESSAGES.filter((one) => one.id !== 'u2')), ['n0', 'a0', 'u1[a1 a2 h1 a4]', 'n1', 'a3']);
});

test('threads: what the agent did under a thread and no thread holds yet goes to it, not what it says long after', () => {
  const at = (id: string, role: string, time: number): Message => ({ id, role, text: id, time });
  const messages = [at('u1', 'user', 100), at('a1', 'assistant', 110), { id: 't9', role: 'tool', text: 'Bash', time: 120 }, at('a9', 'assistant', 130), at('m', 'assistant', 130 + QUIET_SECONDS + 1)];
  const entries = entriesOf(messages);
  const id = (index: number) => String(entries[index].message.id || entries[index].tools[0]?.id);
  const blocks = threadBlocks(entries, messages, [{ root: 'u1', spans: [['u1', 'a1']] }]);
  assert.deepEqual(blocks.map((block) => (block.kind === 'loose' ? id(block.entry) : `${block.root}[${block.replies.map(id).join(' ')}] ahead ${block.ahead.map(id).join(' ')}`)), ['u1[a1 a9] ahead a9', 'm']);
});

test("threads: what omac joined to your reply (its id) keeps the answer under it in the thread", () => {
  const messages = [message('u1', 'user'), message('a1', 'assistant'), message('r', 'user', '> u1\n\nAnd?'), { id: 'r', role: 'omac', text: 'Shell rules', time: 1 }, message('a2', 'assistant'), message('n', 'omac', 'A watch fired'), message('a3', 'assistant')];
  const entries = entriesOf(messages);
  const id = (index: number) => `${entries[index].kind}:${String(entries[index].message.id || entries[index].tools[0]?.id)}`;
  const blocks = threadBlocks(entries, messages, [{ root: 'u1', spans: [['u1', 'a1']] }], repliesTo);
  assert.deepEqual(blocks.map((block) => (block.kind === 'loose' ? id(block.entry) : `${block.root}[${block.replies.map(id).join(' ')}]`)), ['u1[agent:a1 you:r omac:r agent:a2]', 'omac:n', 'agent:a3']);
});

test('threads: the answer to a hidden notice of no thread stays loose, what omac joined to your message hides nothing', () => {
  const messages = [message('u1', 'user'), message('u1.omac0', 'omac', 'Shell rules'), message('a1', 'assistant'), message('n.omac0', 'omac', 'A watch fired'), message('a2', 'assistant')];
  const entries = entriesOf(messages.filter((one) => one.role !== 'omac'));
  const id = (index: number) => String(entries[index].message.id);
  const blocks = threadBlocks(entries, messages, [{ root: 'u1', spans: [['u1', 'u1']] }]);
  assert.deepEqual(blocks.map((block) => (block.kind === 'loose' ? id(block.entry) : `${block.root}[${block.replies.map(id).join(' ')}]`)), ['u1[a1]', 'a2']);
});

test('threads: no spans, every entry loose', () => {
  const entries = entriesOf(MESSAGES);
  assert.ok(threadBlocks(entries, MESSAGES, []).every((block) => block.kind === 'loose'));
});

// A reply quotes its thread's first message (the host's rule): « > line » then the text.
const repliesTo = (message: Message, root: Message) => message.text.startsWith(`> ${root.text}\n\n`);

test('threads: a reply the Core has not placed yet goes to the thread it quotes, its answer with it, never loose', () => {
  const messages = [...MESSAGES, message('r', 'user', '> u2\n\nAnd this too'), message('a5', 'assistant', 'Done too'), message('n2', 'omac'), message('a6', 'assistant')];
  const entries = entriesOf(messages);
  const id = (index: number) => String(entries[index].message.id || entries[index].tools[0]?.id);
  const blocks = threadBlocks(entries, messages, SPANS, repliesTo);
  assert.deepEqual(blocks.map((block) => (block.kind === 'loose' ? id(block.entry) : `${block.root}[${block.replies.map(id).join(' ')}]`)), ['n0', 'a0', 'u1[a1 h1 a4]', 'u2[a2 r a5]', 'n1', 'a3', 'n2', 'a6']);
  const u2 = blocks.find((block) => block.kind === 'thread' && block.root === 'u2');
  assert.deepEqual(u2?.kind === 'thread' ? u2.ahead.map(id) : null, ['r', 'a5']);
});

test('threads: a reply still being sent waits in the thread it quotes, out of the main flow; any other stays loose', () => {
  const roots = [message('u1', 'user'), message('u2', 'user')];
  const reply = { ...message('p1', 'user', '> u1\n\nAnd the noindex'), state: 'sending' };
  const other = { ...message('p2', 'user', 'A new request'), state: 'sending' };
  const placed = placePending([reply, other], roots, repliesTo);
  assert.deepEqual(placed.loose.map((one) => one.id), ['p2']);
  assert.deepEqual([...placed.byRoot].map(([root, list]) => [root, list.map((one) => one.id)]), [['u1', ['p1']]]);
  assert.deepEqual(placePending([reply], roots, undefined).loose.map((one) => one.id), ['p1']);
});

test('threads: what a thread says ahead of the Core counts at once, its last line the latest one', () => {
  const messages = [message('u1', 'user'), message('a1', 'assistant'), message('r', 'user', '> u1\n\nMore'), { id: 't', role: 'tool', text: 'Bash', time: 1 }, message('a2', 'assistant', 'Sure')];
  const entries = entriesOf(messages);
  const pending = { ...message('p', 'user', '> u1\n\nAnd again'), state: 'sending' };
  assert.deepEqual(repliesAhead(entries, [2, 3, 4], [pending]), { count: 3, last: pending });
  assert.deepEqual(repliesAhead(entries, [2, 3, 4], []), { count: 2, last: messages[4] });
  assert.deepEqual(repliesAhead(entries, [], []), { count: 0, last: null });
});

test('threads: a thread read a little later than the chat holds its whole turn, not up to the first notice (#1831)', () => {
  const messages = [message('u1', 'user'), message('a1', 'assistant'), message('n1', 'omac', 'Task #12 merged'), message('a2', 'assistant'), { id: 't2', role: 'tool', text: 'Bash', time: 1 }, message('a3', 'assistant')];
  const entries = entriesOf(messages);
  const id = (index: number) => String(entries[index].message.id || entries[index].tools[0]?.id);
  const blocks = threadBlocks(entries, messages, [{ root: 'u1', spans: [['u1', 'a4']] }]);
  assert.deepEqual(blocks.map((block) => (block.kind === 'loose' ? id(block.entry) : `${block.root}[${block.replies.map(id).join(' ')}]`)), ['u1[a1 n1 a2 a3]']);
});

test('threads: an exchange ahead of the transcript keeps the open panel mounted', () => {
  const messages = [message('u1', 'user'), message('a1', 'assistant'), message('u2', 'user'), message('a2', 'assistant')];
  assert.deepEqual(shape(messages), ['u1[a1]', 'u2[a2]']);
});

test("threads apart: your message stays in its thread when another at work holds its place, its spans read before it came", () => {
  const of = (thread: string, id: string, role: string): Message => ({ ...message(id, role), thread });
  const messages = [of('A', 'u1', 'user'), of('A', 'a1', 'assistant'), of('B', 'u2', 'user'), of('A', 'mine', 'user'), of('B', 'a2', 'assistant'), message('m', 'assistant')];
  const entries = entriesOf(messages);
  const id = (index: number) => String(entries[index].message.id);
  const read = (last: string) => threadBlocks(entries, messages, [{ root: 'u1', thread: 'A', spans: [['u1', 'a1']] }, { root: 'u2', thread: 'B', spans: [['u2', last]] }])
    .map((block) => (block.kind === 'loose' ? id(block.entry) : `${block.root}[${block.replies.map(id).join(' ')}] ahead ${block.ahead.map(id).join(' ')}`));
  assert.deepEqual(read('a2')[0], 'u1[a1 mine] ahead mine');
  assert.deepEqual(read('not shown yet')[0], 'u1[a1 mine] ahead mine');
});
