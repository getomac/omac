import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FADE_MS, REVEAL_MAX_MS, REVEAL_MS, fading, joinNow, safeCut, shownOf, splitStreaming, type Writing, wordBirth, wordPieces, writeAll, writeFor, writeOn, writingOf, written } from './streaming.ts';

test('a text without a finished paragraph is all tail', () => {
  assert.deepEqual(splitStreaming('Looking at the'), ['', 'Looking at the']);
  assert.deepEqual(splitStreaming('One line\nstill the same paragraph'), ['', 'One line\nstill the same paragraph']);
});

test('the paragraphs finished go to the head, the one being written stays in the tail', () => {
  assert.deepEqual(splitStreaming('First.\n\nSecond.\n\nThird, so far'), ['First.\n\nSecond.', '\nThird, so far']);
  const [head] = splitStreaming('First.\n\nSecond.\n\nThird, so far and more');
  assert.equal(head, 'First.\n\nSecond.');
});

test('a blank line inside an open code block is no cut', () => {
  assert.deepEqual(splitStreaming('Intro.\n\n```sh\nls\n\necho'), ['Intro.', '\n```sh\nls\n\necho']);
  assert.deepEqual(splitStreaming('Intro.\n\n```sh\nls\n```\n\nDone, and'), ['Intro.\n\n```sh\nls\n```', '\nDone, and']);
});

test('a list whose item goes on after a blank line is not cut there', () => {
  assert.deepEqual(splitStreaming('Intro.\n\n- One\n\n  more of it'), ['Intro.', '\n- One\n\n  more of it']);
  assert.deepEqual(splitStreaming('- One\n\n'), ['', '- One\n\n'], 'what follows is not known yet');
});

const msToWrite = (writing: Writing) => {
  let ms = 0;
  for (; !written(writing) && ms < 10000; ms += 16) writeFor(writing, 16);
  return ms;
};

test('a small piece is written out in REVEAL_MS, a block takes longer with its length, two seconds never', () => {
  assert.ok(msToWrite(writingOf('Hello there, the tests pass')) <= REVEAL_MS + 16);
  const [short, long, huge] = [300, 1500, 20000].map((length) => msToWrite(writingOf('word '.repeat(length / 5))));
  assert.ok(short > REVEAL_MS + 100 && short < long, `${short} ms`);
  for (const ms of [long, huge]) assert.ok(Math.abs(ms - REVEAL_MAX_MS) <= 32, `${ms} ms`);
});

test('a piece that comes meanwhile never slows the writing, and all is written in time after the last', () => {
  const writing = writingOf('word '.repeat(300));
  writeFor(writing, 700);
  const { pace, count } = writing;
  writeOn(writing, `${writing.target}and more`);
  assert.ok(writing.pace >= pace && writing.count === count);
  assert.ok(msToWrite(writing) <= REVEAL_MAX_MS + 16);
});

test('a text cut or replaced shows at once, so does one nobody looks at', () => {
  const writing = writingOf('Hello there', 5);
  writeOn(writing, 'Goodbye');
  assert.deepEqual([shownOf(writing), writing.whole], ['Goodbye', true]);
  const hidden = writingOf('Hello there');
  writeAll(hidden);
  assert.equal(shownOf(hidden), 'Hello there');
});

const BLOCK = [
  'Here **it is now** with `a b c` and [the page](https://x.dev/ab).', '', '| File | State |', '| --- | --- |', '| a.ts | done |', '| b.ts | open |', '',
  '- one', '- **two** three', '', '```ts', 'const a = 1;', 'const b = 2;', '```', '', '## End', 'Done.',
].join('\n');

test('what is written so far is drawn as it will stay: no half table, link, bold or code fence', () => {
  let before = 0;
  const seen = new Set<string>();
  for (let count = 0; count <= BLOCK.length; count += 1) {
    const cut = safeCut(BLOCK, count);
    assert.ok(cut >= before, `it never goes back, at ${count}`);
    before = cut;
    const shown = BLOCK.slice(0, cut);
    seen.add(shown.split('\n').pop()!);
    assert.equal((shown.replace(/```/g, '').match(/\*\*/g) ?? []).length % 2, 0, shown);
    assert.equal((shown.split('```')[0].match(/`/g) ?? []).length % 2, 0, shown);
    assert.doesNotMatch(shown, /\[[^\]]*$|\]\([^)]*$/);
    if (shown.includes('| File')) assert.match(shown, /\| a\.ts \| done \|/);
  }
  assert.equal(before, BLOCK.length);
  for (const never of ['```ts', '-', '- ', '##', '| b.ts']) assert.ok(!seen.has(never), never);
  assert.ok(seen.has('const'.slice(0, 3)), 'code comes as typed');
});

test('the pieces of a streamed text join into it, a piece the chat cannot place asks for the whole text again', () => {
  const held = { since: 10, text: 'Hello' };
  assert.deepEqual(joinNow(held, { since: 10, kind: 'text', from: 5, append: ' there' }), { since: 10, kind: 'text', text: 'Hello there' });
  assert.equal(joinNow(held, { since: 10, kind: 'text', from: 4, append: 'x' }), null, 'a piece missed');
  assert.equal(joinNow(held, { since: 11, kind: 'text', from: 5, append: 'x' }), null, 'another text');
  assert.equal(joinNow(null, { since: 10, kind: 'text', from: 5, append: 'x' }), null);
  const whole = { since: 12, kind: 'tool', text: 'Said' };
  assert.equal(joinNow(held, whole), whole);
});

test('a word keeps its number while it is written, its spaces with it', () => {
  assert.deepEqual(wordPieces('Hello'), ['Hello']);
  assert.deepEqual(wordPieces('Hello th'), ['Hello ', 'th']);
  assert.deepEqual(wordPieces(' and  more\n'), [' and  ', 'more\n']);
  assert.deepEqual(wordPieces('  '), []);
});

test('a word is born the first time it is drawn, and only while the bubble writes out', () => {
  const born: number[] = [];
  const draw = (count: number, now: number, adopt: boolean) => {
    const fade = { born, next: 0, now, adopt };
    return Array.from({ length: count }, () => wordBirth(fade));
  };
  assert.deepEqual(draw(2, 100, false), [-Infinity, -Infinity], 'the text the bubble opened on was always there');
  assert.deepEqual(draw(3, 200, true), [-Infinity, -Infinity, 200]);
  assert.deepEqual(draw(4, 300, true), [-Infinity, -Infinity, 200, 300], 'a word drawn again keeps its birth');
  assert.equal(fading(200, 200 + FADE_MS - 1), true);
  assert.equal(fading(200, 200 + FADE_MS), false);
  assert.equal(fading(-Infinity, 0), false);
});
