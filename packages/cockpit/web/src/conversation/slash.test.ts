import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSlashCommands, slashMatches } from './slash.ts';

const commands = parseSlashCommands('deck\tBuild a deck\nreview\tReview\ndeslop\tRemove slop\nclear\tNew conversation\n\nNo worktree at /x\n');

test('the menu proposes the names starting with what is typed, then those containing it', () => {
  assert.deepEqual(slashMatches(commands, '/de').map((command) => command.name), ['deck', 'deslop']);
  assert.deepEqual(slashMatches(commands, '/e').map((command) => command.name), ['deck', 'review', 'deslop', 'clear']);
  assert.equal(slashMatches(commands, '/').length, 4);
});

test('the menu stays closed without a / first or after a blank', () => {
  assert.deepEqual(slashMatches(commands, 'de'), []);
  assert.deepEqual(slashMatches(commands, '/deslop '), []);
  assert.deepEqual(slashMatches(commands, ' /de'), []);
});
