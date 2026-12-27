import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKGROUND_STACK, envChoices, NO_ENV, projectEnvs, withEnvSwitch } from './startEnv.ts';
import { NOTHING_CHOSEN } from './startOptions.ts';

const marked = (list: { name: string; selected: string }[]) => list.filter((option) => option.selected === '1').map((option) => option.name);

test('a project with environments offers None after them, its default still preselected', () => {
  const list = envChoices([{ name: 'local', hint: 'docker', selected: '' }, { name: 'staging', hint: 'dev:staging', selected: '1' }]);
  assert.deepEqual(list.map((option) => option.name), ['local', 'staging', NO_ENV]);
  assert.deepEqual(marked(list), ['staging']);
});

test('a single environment is offered with None, and stays the default', () => {
  const list = envChoices([{ name: 'local', hint: '', selected: '' }]);
  assert.deepEqual(list.map((option) => option.name), ['local', NO_ENV]);
  assert.equal(list[0].name, 'local');
  assert.deepEqual(marked(list), []);
});

test('no environment listed yet offers nothing', () => {
  assert.deepEqual(envChoices([]), []);
});

test('a project whose default is None, listed by start-options, offers it once and preselects it', () => {
  const list = envChoices([{ name: 'local', hint: 'docker', selected: '' }, { name: NO_ENV, hint: '', selected: '1' }]);
  assert.deepEqual(list.map((option) => option.name), ['local', NO_ENV]);
  assert.deepEqual(marked(list), [NO_ENV]);
});

const env = (name: string, hint = '', selected = '') => ({ name, hint, selected });

test('a local env with neither docker nor a front is no environment; the named ones are', () => {
  assert.deepEqual(projectEnvs([env('local'), env(NO_ENV, '', '1')]), []);
  assert.deepEqual(projectEnvs([env('local'), env('staging', 'dev:staging')]).map((option) => option.name), ['staging']);
  assert.deepEqual(projectEnvs([env('local', 'docker')]).map((option) => option.name), ['local']);
});

test('the home switch on keeps the environment and brings it up in the background; off starts with None', () => {
  const chosen = { ...NOTHING_CHOSEN, env: 'local', stack: 'on' };
  const list = [env('local', 'docker', '1')];
  assert.deepEqual(withEnvSwitch(chosen, list, true), { ...chosen, env: 'local', stack: BACKGROUND_STACK });
  assert.deepEqual(withEnvSwitch(chosen, list, false), { ...chosen, env: NO_ENV });
  assert.equal(withEnvSwitch(chosen, list, undefined).stack, BACKGROUND_STACK);
});

test('the home switch on over a None default brings up the project\'s first environment; nothing remembered follows the default', () => {
  const chosen = { ...NOTHING_CHOSEN, env: NO_ENV, stack: 'off' };
  const list = [env('local', 'docker'), env(NO_ENV, '', '1')];
  assert.equal(withEnvSwitch(chosen, list, undefined).env, NO_ENV);
  assert.deepEqual(withEnvSwitch(chosen, list, true), { ...chosen, env: 'local', stack: BACKGROUND_STACK });
});

test('a project without an environment is left as it is', () => {
  const chosen = { ...NOTHING_CHOSEN, env: 'local', stack: 'on' };
  assert.equal(withEnvSwitch(chosen, [env('local')], false), chosen);
});
