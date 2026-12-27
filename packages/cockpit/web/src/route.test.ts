import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROUTED_VIEWS, askedOf, hrefOf, isHealth, itemOf, panelOf, panesOf, placeOf, projectNamed, settled, shownAt, shownOf, startView, trailHeard, trailStep, viewOf } from './route.ts';

const href = (name: string, search: Record<string, unknown> = {}) => hrefOf(placeOf(shownOf(name, search)));

test('an address reloaded shows the same view, task and item', () => {
  const task = '/home/me/.omac/worktrees/shop/12-fix';
  assert.deepEqual(shownOf('agents', { task }), { view: 'agents', task, item: null, source: 'all', mail: '', project: '', tab: '', thread: '' });
  assert.equal(href('agents', { task }), `/agents?task=${encodeURIComponent(task)}`);
  assert.deepEqual(shownOf('backlog', { item: 'issue:/w/shop#12' }).item, { kind: 'issue', id: '/w/shop#12' });
  assert.deepEqual(itemOf('omac:agents'), { kind: 'omac', id: 'agents' });
});

test("a project's settings open in its home page, an old /project/LABEL?tab=… on its section (#1752)", () => {
  const page = shownAt('/project/shop', '?tab=lessons');
  assert.deepEqual(page, { view: 'agents', task: '', item: { kind: 'home', id: 'shop' }, source: 'all', mail: '', project: '', tab: 'lessons', thread: '' });
  assert.equal(hrefOf(placeOf(page)), '/agents?item=home%3Ashop&tab=lessons');
  assert.deepEqual(shownAt('/agents', '?item=home%3Ashop&tab=lessons'), page, 'reloaded on the same section');
  assert.deepEqual(settled({ ...page, view: 'project', project: 'shop', item: null, tab: 'qa' }), { ...page, tab: 'qa' }, 'a button that opens a tab opens its section');
  assert.equal(hrefOf(placeOf({ ...page, tab: '' })), '/agents?item=home%3Ashop', 'another tab of the home page drops the section');
  assert.equal(hrefOf(placeOf(shownAt('/agents', '?task=%2Fw%2Fshop&tab=qa'))), '/agents?task=%2Fw%2Fshop', 'a section only on a home page');
  assert.equal(hrefOf(placeOf(shownAt('/project/my%20shop', ''))), '/agents?item=home%3Amy+shop');
  assert.equal(hrefOf(placeOf(shownAt('/project', '?tab=qa'))), '/project', 'a tab only on a project');
  assert.equal(href('project', { item: 'newproject:newproject' }), '/project?item=newproject%3Anewproject');
  assert.deepEqual(panesOf({ ...page, view: 'project', project: '', item: null }, true), { list: 'fill', detail: 'none' }, 'the projects, to add one');
  assert.deepEqual(panesOf({ ...page, view: 'project', project: '', item: { kind: 'clone', id: 'clone' } }, true), { list: 'side', detail: 'side' });
});

test("a project's home page opens in the Agents view, alone (the projects are in the rail); /project/LABEL leads there (#1696)", () => {
  const home = shownAt('/project/shop', '');
  assert.deepEqual(home, { view: 'agents', task: '', item: { kind: 'home', id: 'shop' }, source: 'all', mail: '', project: '', tab: '', thread: '' });
  assert.equal(hrefOf(placeOf(home)), '/agents?item=home%3Ashop');
  assert.deepEqual(shownAt('/agents', '?item=home%3Ashop'), home, 'reloaded as it was');
  assert.deepEqual(panesOf(home, true), { list: 'none', detail: 'full' });
  assert.deepEqual(panesOf(home, false), { list: 'none', detail: 'full' });
  assert.deepEqual(trailStep(['/agents?item=home%3Ashop', '/agents?task=%2Fw%2Fc'], '/agents?item=home%3Ashop', 'close'), { trail: ['/agents?item=home%3Ashop'], went: 'back' }, 'its full screen closes back to it');
});

test("the Settings' old addresses of a project open its page; an unknown project gives way to the projects (#1143)", () => {
  assert.equal(href('settings', { item: 'project:/w/shop' }), '/agents?item=home%3Ashop');
  assert.equal(href('settings', { item: 'projects:projects' }), '/project');
  assert.equal(href('settings', { item: 'clone:clone' }), '/project?item=clone%3Aclone');
  assert.equal(href('settings', { item: 'omac:agents' }), '/settings?item=omac%3Aagents');
  const projects = [{ label: 'shop-renamed', path: '/w/shop' }, { label: 'blog', path: '/w/blog' }];
  assert.equal(projectNamed('blog', projects)?.path, '/w/blog');
  assert.equal(projectNamed('shop', projects)?.label, 'shop-renamed', 'an old address names the folder, the page then says the label');
  assert.equal(projectNamed('nowhere', projects), undefined);
  assert.equal(projectNamed('', projects), undefined);
});

// Links kept in notifications, messages and bookmarks (#2045): the board, the Canvas and the views they had taken in.
const OLD_ADDRESSES: [string, string][] = [
  ['/board', '/agents'],
  ['/board?task=%2Fw%2Fshop%2F12-fix', '/agents?task=%2Fw%2Fshop%2F12-fix'],
  ['/board?item=review%3A%2Fw%2Fshop%2342', '/agents?item=review%3A%2Fw%2Fshop%2342'],
  ['/board?item=issue%3A%2Fw%2Fshop%2342', '/agents?item=issue%3A%2Fw%2Fshop%2342'],
  ['/board?tab=history', '/agents?tab=history'],
  ['/board?tab=history&source=archived&mail=messages%3A3', '/agents?source=archived&mail=messages%3A3&tab=history'],
  ['/board?tab=history&source=bogus', '/agents?tab=history'],
  ['/board?tab=bogus', '/agents'],
  ['/board?source=done&mail=done%3A%2Fp%231', '/agents'],
  ['/canvas', '/agents'],
  ['/canvas?item=issue%3A%2Fw%231', '/agents?item=issue%3A%2Fw%231'],
  ['/canvas?task=%2Fw%2Fa', '/agents?task=%2Fw%2Fa'],
  ['/loops', '/agents?tab=loops'],
  ['/inbox', '/todo'],
  ['/inbox?task=%2Fw%2Fa', '/agents?task=%2Fw%2Fa'],
  ['/reviews', '/todo'],
  ['/reviews?item=review%3A%2Fw%2342', '/agents?item=review%3A%2Fw%2342'],
  ['/proposals', '/todo'],
  ['/done', '/agents?source=done&tab=history'],
  ['/done?mail=done%3A%2Fp%231', '/agents?source=done&mail=done%3A%2Fp%231&tab=history'],
  ['/chats', '/agents'],
  ['/messages?source=asks&mail=asks%3A1', '/todo'],
  ['/messages?source=proposals', '/todo'],
  ['/messages?source=done&mail=done%3A%2Fp%231', '/agents?source=done&mail=done%3A%2Fp%231&tab=history'],
  ['/messages?source=events', '/agents?source=events&tab=history'],
  ['/messages?source=archived&mail=messages%3A3', '/agents?source=archived&mail=messages%3A3&tab=history'],
];

test('no old address is a dead link: each opens the place that took it in, and stays there reloaded (#2045)', () => {
  const at = (address: string) => {
    const url = new URL(address, 'http://omac');
    return hrefOf(placeOf(shownAt(url.pathname, url.search)));
  };
  for (const [old, now] of OLD_ADDRESSES) {
    assert.equal(at(old), now, old);
    assert.equal(at(now), now, `${now}, reloaded`);
  }
});

test("the Agents' History and Loops are tabs of the list alone; a task opened from one closes back to it (#2045)", () => {
  const history = shownAt('/agents', '?tab=history&source=done&mail=done:/p%231');
  assert.deepEqual(history, { view: 'agents', task: '', item: null, source: 'done', mail: 'done:/p#1', project: '', tab: 'history', thread: '' });
  assert.deepEqual(panesOf(history, true), { list: 'fill', detail: 'none' });
  assert.deepEqual(panesOf(history, false), { list: 'fill', detail: 'none' });
  assert.equal(hrefOf(placeOf(settled({ ...history, task: '/w/a' }))), '/agents?task=%2Fw%2Fa&source=done&mail=done%3A%2Fp%231&tab=history');
  assert.equal(hrefOf(placeOf(settled({ ...history, item: { kind: 'agent', id: 'new' } }))), '/agents?item=agent%3Anew');
  assert.equal(shownAt('/agents', '?tab=loops&source=done&mail=x').mail, '', 'a source and a row only mean something in the History');
  assert.equal(shownAt('/todo', '?tab=history').tab, '');
});

test('an unknown view never leaves the screen empty (#1088); the old folders of To read keep theirs (#1560)', () => {
  assert.equal(href('nowhere'), '/home', 'the Home is the main view (#1866)');
  assert.equal(href('dashboard'), '/dashboard', 'the Dashboard, now Activity, keeps its address');
  assert.equal(href('messages', { source: 'bogus' }), '/messages');
  assert.equal(href('messages', { source: 'all' }), '/messages');
  assert.equal(href('messages', { mail: 'messages:7' }), '/messages?mail=messages%3A7', 'a message of the inbox opens in To read');
  assert.equal(href('messages', { source: 'informed' }), '/messages?source=informed', "the triage's folders are To read's section");
  assert.equal(href('messages', { source: 'ignored' }), '/messages?source=ignored');
});

test('a task and an item never open together, the item wins; an item without its id is none', () => {
  assert.equal(href('backlog', { task: '/w/a', item: 'issue:/w#1' }), '/backlog?item=issue%3A%2Fw%231');
  assert.equal(itemOf('issue:'), null);
  assert.equal(itemOf(':x'), null);
  assert.equal(href('messages', { task: '/w/a', mail: 'done:/p#2' }), '/messages?task=%2Fw%2Fa&mail=done%3A%2Fp%232');
});

test('opening pushes an entry, closing steps back to the view it came from, else replaces it', () => {
  let trail = ['/agents'];
  let step = trailStep(trail, '/agents?task=%2Fw', 'push');
  assert.equal(step.went, 'push');
  trail = step.trail;
  step = trailStep(trail, '/agents', 'close');
  assert.deepEqual(step, { trail: ['/agents'], went: 'back' });
  step = trailStep(['/agents?task=%2Fw'], '/agents', 'close');
  assert.deepEqual(step, { trail: ['/agents'], went: 'replace' }, 'opened from a notification: the task closes on its view');
  assert.equal(trailStep(['/agents'], '/agents', 'push').went, 'none');
  assert.deepEqual(trailStep(['/agents', '/agents?task=a'], '/agents?task=b', 'replace'), { trail: ['/agents', '/agents?task=b'], went: 'replace' });
});

test('the browser back button keeps the trail, a link starts a new one', () => {
  assert.deepEqual(trailHeard(['/agents', '/backlog'], '/agents'), ['/agents']);
  assert.deepEqual(trailHeard(['/agents'], '/agents'), ['/agents']);
  assert.deepEqual(trailHeard(['/agents', '/backlog'], '/journal'), ['/journal']);
});

test('the components read what a location shows; a change settles as its address would', () => {
  assert.deepEqual(shownAt('/backlog', '?item=issue%3A%2Fw%231'), { view: 'backlog', task: '', item: { kind: 'issue', id: '/w#1' }, source: 'all', mail: '', project: '', tab: '', thread: '' });
  assert.deepEqual(shownAt('/proposals', ''), { view: 'todo', task: '', item: null, source: 'all', mail: '', project: '', tab: '', thread: '' });
  const agents = shownOf('agents', { task: '/w/a' });
  assert.deepEqual(settled({ ...agents, item: { kind: 'review', id: '/w#2' } }), { view: 'agents', task: '', item: { kind: 'review', id: '/w#2' }, source: 'all', mail: '', project: '', tab: '', thread: '' });
});

test("a companion's thread has its address on its project's home, and only there (#2010)", () => {
  assert.equal(href('agents', { item: 'home:Atelier', thread: 'u3' }), '/agents?item=home%3AAtelier&thread=u3');
  assert.equal(shownAt('/project/Atelier', '?thread=u3').thread, 'u3');
  assert.equal(href('agents', { item: 'home:Atelier', tab: 'files', thread: 'u3' }), '/agents?item=home%3AAtelier&tab=files', 'another page of the project shows no thread');
  assert.equal(href('todo', { thread: 'u3' }), '/todo');
  const opened = settled({ ...shownOf('agents', { task: '/w/a' }), view: 'project', project: 'Atelier', task: '', thread: 'u3' });
  assert.deepEqual([opened.item, opened.thread, opened.task], [{ kind: 'home', id: 'Atelier' }, 'u3', ''], 'opened from a task, by its project');
});

test('the panel beside the rail follows what is open, its line lit; a page with nothing to list has none (#2010)', () => {
  const projectOf = (path: string) => (path.startsWith('/w/atelier') ? 'Atelier' : '');
  const panel = (pathname: string, search = '') => panelOf(shownAt(pathname, search), projectOf);
  const project = (row: string) => ({ kind: 'project', project: 'Atelier', row });
  assert.deepEqual(panel('/agents', '?item=home:Atelier'), project('threads'));
  assert.deepEqual(panel('/project/Atelier'), project('threads'), 'its old address');
  assert.deepEqual(panel('/agents', '?item=home:Atelier&thread=u3'), project('threads'));
  assert.deepEqual(panel('/agents', '?item=home:Atelier&thread=new'), project('new'));
  for (const tab of ['decisions', 'checklist', 'artifacts', 'files', 'repos', 'routines']) assert.deepEqual(panel('/agents', `?item=home:Atelier&tab=${tab}`), project(tab));
  for (const tab of ['project', 'environment', 'qa']) assert.deepEqual(panel('/project/Atelier', `?tab=${tab}`), project('settings'), `the ${tab} section of its settings`);
  assert.deepEqual(panel('/todo', '?task=/w/atelier/42'), project('task:/w/atelier/42'), 'a task shows its project, whatever the view');
  assert.deepEqual(panel('/agents', '?item=agent:new@/w/atelier'), project('launch'));
  assert.equal(panel('/agents', '?task=/w/unknown'), null);
  for (const view of ['agents', 'todo', 'messages', 'settings', 'machines', 'quota', 'journal', 'dashboard']) assert.deepEqual(panel(`/${view}`), { kind: 'view', view });
  assert.deepEqual(panel('/settings', '?item=omac:agents'), { kind: 'view', view: 'settings' });
  assert.equal(panel('/agents', '?item=agent:new'), null);
  for (const view of ['home', 'backlog', 'project']) assert.equal(panel(`/${view}`), null, view);
  assert.deepEqual(panel('/home', '?task=/w/atelier/42'), project('task:/w/atelier/42'), 'a task over the Home shows its project (#2044)');
});

test("the machine's health is a page of the System panel, an item of the Machines in their place (#2022)", () => {
  const shown = shownAt('/machines', '?item=system:health');
  assert.equal(hrefOf(placeOf(shown)), '/machines?item=system%3Ahealth', 'reloaded on the same page');
  assert.ok(isHealth(shown) && !isHealth(shownAt('/machines', '')) && !isHealth(shownAt('/journal', '?item=system:health')));
  assert.deepEqual(panelOf(shown, () => ''), { kind: 'view', view: 'machines' });
  for (const wide of [true, false]) assert.deepEqual(panesOf(shown, wide), { list: 'fill', detail: 'none' });
});

test('every view, with and without a task or an item open, shows a pane, wide and on a phone (#1088, #1103)', () => {
  const item = { kind: 'issue', id: '/w#1' };
  for (const view of ROUTED_VIEWS) {
    for (const wide of [true, false]) {
      for (const open of [{ task: '', item: null }, { task: '/w/a', item: null }, { task: '', item }]) {
        const panes = panesOf({ view, ...open }, wide);
        assert.ok(panes.list !== 'none' || panes.detail !== 'none', `${view} ${wide ? 'wide' : 'phone'} ${JSON.stringify(open)}`);
        if (open.task || open.item) assert.ok((view === 'journal' || view === 'machines' || view === 'quota' || view === 'todo') && wide && !open.task ? panes.list === 'fill' : panes.detail !== 'none');
      }
    }
  }
});

test('a route decides the panes: the list alone, a task in its place, an item beside or over it, one pane on a phone', () => {
  const item = { kind: 'issue', id: '/w#1' };
  assert.deepEqual(panesOf({ view: 'messages', task: '/w/orchestrator', item: null }, true), { list: 'none', detail: 'full' }, 'an orchestrator opened from the side in the Inbox (#1088)');
  assert.deepEqual(panesOf({ view: 'messages', task: '', item: null }, true), { list: 'fill', detail: 'none' });
  assert.deepEqual(panesOf({ view: 'messages', task: '', item }, true), { list: 'side', detail: 'side' });
  assert.deepEqual(panesOf({ view: 'backlog', task: '', item: null }, true), { list: 'columns', detail: 'none' });
  assert.deepEqual(panesOf({ view: 'backlog', task: '', item }, true), { list: 'columns', detail: 'over' });
  assert.deepEqual(panesOf({ view: 'backlog', task: '/w/a', item: null }, true), { list: 'none', detail: 'full' });
  assert.deepEqual(panesOf({ view: 'settings', task: '', item: null }, true), { list: 'none', detail: 'full' }, 'the settings carry their own navigation');
  assert.deepEqual(panesOf({ view: 'settings', task: '', item: { kind: 'omac', id: 'agents' } }, true), { list: 'none', detail: 'full' });
  assert.deepEqual(panesOf({ view: 'journal', task: '', item: null }, true), { list: 'fill', detail: 'none' });
  assert.deepEqual(panesOf({ view: 'backlog', task: '/w/a', item: null }, false), { list: 'none', detail: 'full' });
  assert.deepEqual(panesOf({ view: 'messages', task: '', item: null }, false), { list: 'fill', detail: 'none' });
  assert.deepEqual(panesOf({ view: 'settings', task: '', item: null }, false), { list: 'side', detail: 'none' });
  assert.deepEqual(panesOf({ view: 'agents', task: '', item: null }, false), { list: 'fill', detail: 'none' });
  assert.deepEqual(panesOf({ view: 'agents', task: '', item: null }, true), { list: 'fill', detail: 'none' }, 'wide, the control tower fills the pane (#1759)');
  assert.deepEqual(panesOf({ view: 'agents', task: '/w/a', item: null }, true), { list: 'none', detail: 'full' }, 'wide, the Agents have no list column: the projects are in the rail');
  assert.deepEqual(panesOf({ view: 'agents', task: '/w/a', item: null }, false), { list: 'none', detail: 'full' });
  for (const wide of [true, false]) assert.deepEqual(panesOf(shownAt('/mytasks', ''), wide), { list: 'fill', detail: 'none' }, 'My tasks take the whole width (#2109)');
  assert.equal(viewOf('agents').view, 'agents');
});

test('a phone starts on the Home, a wide screen on the view it showed last, an unknown or old view on the Home (#1866)', () => {
  assert.equal(startView('backlog', true), 'home');
  assert.equal(startView('backlog', false), 'backlog');
  for (const kept of ['board', 'canvas']) assert.equal(href(startView(kept, false)), '/agents', 'a view gone since the last visit');
  assert.equal(viewOf('chats').view, 'agents', 'the Chats are gone: their address opens the Agents');
  assert.equal(viewOf('nowhere').view, 'home');
});

test('an old address asks its card whether its spaces are %20 or + (the captures write +)', () => {
  const card = 'settings|project|La Boutique Éphémère';
  assert.deepEqual(askedOf(`#token=x&card=${encodeURIComponent(card)}`), { view: '', card });
  assert.deepEqual(askedOf(`#${new URLSearchParams({ view: 'settings', card })}`), { view: 'settings', card });
  assert.equal(askedOf('#card=a%2Bb').card, 'a+b');
});
