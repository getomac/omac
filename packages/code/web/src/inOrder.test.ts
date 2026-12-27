import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inOrder, insertAt } from './inOrder.ts';

const upload = <T>() => {
  let finish: (value: T) => void = () => {};
  const done = new Promise<T>((resolve) => (finish = resolve));
  return { done, finish };
};

test('attachments land at the cursor in the order chosen, even when uploads finish out of order', async () => {
  let body = 'intro\nend';
  let cursor = 6;
  const [a, b, c, d] = [upload<string | null>(), upload<string | null>(), upload<string | null>(), upload<string | null>()];
  const landed = inOrder([a.done, b.done, c.done, d.done], (markdown) => {
    const inserted = insertAt(body, cursor, markdown);
    body = inserted.body;
    cursor = inserted.next;
  });
  b.finish('![b](2)');
  d.finish('![d](4)');
  c.finish(null);
  a.finish('![a](1)');
  await landed;
  assert.equal(body, 'intro\n![a](1)\n![b](2)\n![d](4)\nend');
});

test('a failed upload does not stop the next ones', async () => {
  const lines: string[] = [];
  const [first, second] = [upload<string | null>(), upload<string | null>()];
  const landed = inOrder([first.done, second.done], (line) => lines.push(line));
  second.finish('x');
  first.finish(null);
  await landed;
  assert.deepEqual(lines, ['x']);
});

test('the chat file picker takes several files of any kind', () => {
  const detail = readFileSync(new URL('./Detail.tsx', import.meta.url), 'utf8');
  assert.match(detail, /ref=\{picker\}\s+type="file"\s+multiple/);
  assert.doesNotMatch(detail, /ref=\{picker\}\s+type="file"\s+accept=/);
});
