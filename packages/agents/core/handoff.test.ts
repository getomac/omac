import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoffExcerpt } from './handoff.ts';

const brief = { role: 'omac', text: '# Issue #12: Login button does nothing' };

test('the first request, then the recent exchanges and command outcomes, oldest first, with their authors', () => {
  const excerpt = handoffExcerpt([
    brief,
    { role: 'agent', text: 'Fixed the click handler.' },
    { role: 'tool', text: 'Bash', detail: 'npm test', failed: true },
    { role: 'tool', text: 'Read', detail: '' },
    { role: 'user', text: 'Fix the signup button too' },
  ]);
  assert.equal(excerpt, [
    'omac: # Issue #12: Login button does nothing',
    'Agent: Fixed the click handler.',
    '- Bash: npm test (failed)',
    'User: Fix the signup button too',
  ].join('\n'));
});

test('what does not fit is left out from the oldest, said, and never cut in the middle', () => {
  const older = Array.from({ length: 10 }, (_, index) => ({ role: 'agent', text: `step ${index} ${'x'.repeat(80)}` }));
  const excerpt = handoffExcerpt([brief, ...older, { role: 'user', text: 'Last thing' }], 400);
  const lines = excerpt.split('\n');
  assert.equal(lines[0], 'omac: # Issue #12: Login button does nothing');
  assert.match(lines[1], /^\[\d+ earlier messages and tool runs left out\]$/);
  assert.equal(lines.at(-1), 'User: Last thing');
  assert.ok(lines.slice(2, -1).every((line) => /^Agent: step \d x{80}$/.test(line)));
  assert.ok(excerpt.length <= 460);
});

test('a conversation with nothing said hands over nothing', () => {
  assert.equal(handoffExcerpt([{ role: 'tool', text: 'Bash', detail: 'ls' }]), '');
});
