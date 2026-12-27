import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectSections, sectionAnchor, sectionId } from './projectSections.ts';

test("every old tab of a project's settings is a section of the one page, an old link landing on it (#1752)", () => {
  const tabs = ['project', 'environment', 'workflow', 'qa', 'recaps', 'share', 'lessons'];
  assert.deepEqual(projectSections(false), tabs, 'nothing the tabs offered is lost');
  for (const tab of tabs) assert.equal(sectionAnchor(tab, '', false), `project-section-${tab}`);
  assert.equal(new Set(tabs.map((tab) => sectionAnchor(tab, '', false))).size, tabs.length);
  assert.equal(sectionAnchor('environment', 'files', false), 'project-section-environment-files', "the Environment's .env files");
  assert.equal(sectionAnchor('qa', 'files', false), 'project-section-qa', 'a part only in the Environment');
  assert.equal(sectionAnchor('bogus', '', false), sectionId('project'));
  assert.deepEqual(projectSections(true), ['project', 'lessons']);
  assert.equal(sectionAnchor('docs', '', false), sectionId('project'), 'no Docs section: the files explorer shows them');
  assert.equal(sectionAnchor('qa', '', true), sectionId('project'), 'a folder has no QA: its first section');
});
