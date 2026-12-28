import assert from 'node:assert/strict';
import { test } from 'node:test';
import { skillAbsent } from './metierSkills.ts';

test('a skill the account lacks is absent, a plugin\'s known by its full name; nothing is said when its skills were not read (#2126)', () => {
  const installed = ['acme-audit', 'design:screens'];
  assert.deepEqual(['acme-audit', 'Acme-Audit', 'design:screens', 'screens', 'copywriting'].map((skill) => skillAbsent(installed, skill)), [false, false, false, true, true]);
  assert.equal(skillAbsent([], 'copywriting'), true);
  assert.equal(skillAbsent(undefined, 'copywriting'), false);
});
