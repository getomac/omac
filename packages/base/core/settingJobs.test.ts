import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSettingJob, settingJobEnd } from './settingJobs.ts';

test('only the long Settings verbs run as a job (#1663)', () => {
  assert.ok(isSettingJob('project-repo-add'));
  assert.ok(isSettingJob('project-save'));
  assert.ok(!isSettingJob('config-set'));
  assert.ok(!isSettingJob(undefined));
});

test('a Settings job ends done with what omac printed, or failed on its last line, said in clear', () => {
  assert.deepEqual(settingJobEnd(0, 'Cloned acme/hub into ~/Projets/p/dev/hub.\n'), { state: 'done', reason: '', output: 'Cloned acme/hub into ~/Projets/p/dev/hub.\n' });
  const failed = settingJobEnd(1, 'Declared p\n~/Projets/p/dev/hub is already there: give this repo another role.\n\n');
  assert.equal(failed.state, 'failed');
  assert.equal(failed.reason, '~/Projets/p/dev/hub is already there: give this repo another role.');
  assert.equal(settingJobEnd(2, '').reason, 'exit 2');
});
