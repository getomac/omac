import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectColor, setProjectFolders, setProjectSlots } from './model.ts';

test('a project shown under its label takes the slot kept under its folder', () => {
  setProjectSlots({ agence: 0, 'oma-suite': 1 });
  setProjectFolders([{ root: '/p/agence', project: 'Agence' }, { root: '/p/agence/dev/site-web', project: 'Agence' }, { root: '/p/oma-suite', project: 'OMA suite' }]);
  assert.equal(projectColor('Agence'), 'var(--project-0)');
  assert.equal(projectColor('OMA suite'), 'var(--project-1)');
  assert.equal(projectColor('agence'), 'var(--project-0)');
});
