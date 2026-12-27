import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hrefOf, placeOf, settled, shownAt, type Shown } from '@omac/cockpit/web/route.ts';
import { type HomeTab, homeTab, sectionOf } from './homeTab.ts';

const at = (change: Partial<Shown>) => {
  const url = new URL(hrefOf(placeOf(settled({ ...shownAt('/agents', ''), view: 'project', project: 'shop', task: '', item: null, ...change }))), 'http://omac');
  return shownAt(url.pathname, url.search);
};
const tabAt = (shown: Shown, { onProject = false, narrow = false } = {}) => homeTab({ section: shown.tab, thread: !!shown.thread, onProject, narrow });

test('a page of a project closes as soon as the address opens a thread, and the back button gives it back (#2024)', () => {
  for (const page of ['checklist', 'artifacts', 'files', 'repos', 'routines', 'settings'] as HomeTab[]) {
    for (const narrow of [false, true]) {
      const opened = at({ tab: sectionOf(page) });
      assert.equal(tabAt(opened, { narrow }), page);
      assert.equal(tabAt(at({ tab: '', thread: '42' }), { narrow }), 'home', `${page}: the thread shows`);
      assert.equal(tabAt(at({ tab: '', thread: 'new' }), { narrow }), 'home', `${page}: a new thread shows`);
      assert.equal(tabAt(opened, { narrow }), page, 'back');
    }
  }
  assert.equal(tabAt(at({ tab: 'environment' })), 'settings', 'a section of the settings');
  assert.equal(homeTab({ section: 'checklist', thread: false, onProject: false, narrow: false, checklist: false }), 'home', 'the checklist of a project that has none');
});

test("the phone's Project tab, which the address does not say, stays until a thread opens; Decisions is in it", () => {
  assert.equal(tabAt(at({}), { onProject: true, narrow: true }), 'project');
  assert.equal(tabAt(at({ thread: '42' }), { onProject: true, narrow: true }), 'home');
  assert.equal(tabAt(at({}), { onProject: true }), 'home', 'wide, its column is beside the chat');
  assert.equal(tabAt(at({ tab: 'decisions' }), { narrow: true }), 'project');
  assert.equal(tabAt(at({ tab: 'decisions' })), 'decisions');
});
