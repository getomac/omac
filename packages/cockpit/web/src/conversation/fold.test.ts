import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folded } from './fold.ts';

test('a short message is shown whole', () => {
  assert.equal(folded('Done.', 900), 'Done.');
});

test('a long message is cut at its last blank line outside a code block', () => {
  const text = `Intro.\n\n${'x'.repeat(40)}\n\n\`\`\`js\nconst a = 1;\n\nconst b = 2;\n\`\`\`\nend`;
  assert.equal(folded(text, 70), `Intro.\n\n${'x'.repeat(40)}\n\n…`);
});

test('a code block the cut leaves open is closed', () => {
  assert.equal(folded('```sh\nls\npwd\ndate\n```', 12), '```sh\nls\npwd\n```\n\n…');
});

test('one long line is cut on a whole character', () => {
  assert.equal(folded(`${'a'.repeat(9)}😀 fin`, 10), `${'a'.repeat(9)}…`);
});
