import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSilent, mayBeSilent } from './silent.ts';

test('a text still being written that may end as [rien] is not streamed to the chat; one that cannot be is', () => {
  for (const text of ['[', ' [ri', '[rien', '[rien]', '« [Rien] »', '[rien].']) assert.equal(mayBeSilent(text), true, text);
  for (const text of ['[x', '[rien] mais', 'Rien à ajouter', 'ok', '[omac]']) assert.equal(mayBeSilent(text), false, text);
  assert.equal(isSilent('[rien'), false);
});
