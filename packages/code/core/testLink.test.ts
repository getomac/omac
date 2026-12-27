import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testLinks, type TestFacts } from './testLink.ts';

const words = { unpublished: 'not published', undeclared: 'Environment not declared: omac env detect.' };
const worker: TestFacts = { front: 'https://omac-worker.tail1.ts.net:13130', port: '3130', declared: true };

test("an agent's address is replaced by the task's Front when its port is the task's, marked otherwise", () => {
  const cases: [string, TestFacts, string, ReturnType<typeof testLinks>['test']][] = [
    [
      'To test: https://acme-hub.example.ts.net:13130/dashboard.',
      worker,
      'To test: https://omac-worker.tail1.ts.net:13130/dashboard.',
      { url: 'https://omac-worker.tail1.ts.net:13130/dashboard' },
    ],
    ['Open http://localhost:3130/', worker, 'Open https://omac-worker.tail1.ts.net:13130', { url: 'https://omac-worker.tail1.ts.net:13130' }],
    ['See http://127.0.0.1:3130/a?b=1, then', worker, 'See https://omac-worker.tail1.ts.net:13130/a?b=1, then', { url: 'https://omac-worker.tail1.ts.net:13130/a?b=1' }],
    ['On http://localhost:5173/x', worker, 'On http://localhost:5173/x (not published)', { url: 'https://omac-worker.tail1.ts.net:13130' }],
    ['On https://acme-hub.example.ts.net:13130/x', { ...worker, front: '' }, 'On https://acme-hub.example.ts.net:13130/x (not published)', { reason: 'unpublished' }],
    [
      'On http://localhost:3130/x',
      { ...worker, declared: false },
      'On http://localhost:3130/x (not published)\nEnvironment not declared: omac env detect.',
      { reason: 'undeclared' },
    ],
    ['Fixed the parser.', worker, 'Fixed the parser.', undefined],
    ['Fixed the parser.', { ...worker, declared: false }, 'Fixed the parser.', undefined],
    ['See https://github.com/o/r/pull/3', worker, 'See https://github.com/o/r/pull/3', undefined],
  ];
  for (const [summary, facts, said, link] of cases) {
    const out = testLinks(summary, facts, words);
    assert.equal(out.summary, said, summary);
    assert.deepEqual(out.test, link, summary);
  }
});

test('reported pages get the Front as their test link, or the reason there is none', () => {
  assert.deepEqual(testLinks('Done.', { ...worker, pages: ['/a'] }, words).test, { url: worker.front });
  assert.deepEqual(testLinks('Done.', { ...worker, front: '', pages: ['/a'] }, words).test, { reason: 'unpublished' });
  assert.deepEqual(testLinks('Done.', { ...worker, declared: false, pages: ['/a'] }, words).test, { reason: 'undeclared' });
});
