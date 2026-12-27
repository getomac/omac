import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CARDS, closableIssue, hidden, proposals, type Input } from './proposals.ts';
import type { Row, Task } from '@omac/cockpit/web/types.ts';

const NOW = 1_800_000_000;
const DAY = 86400;
const iso = (secondsAgo: number) => new Date((NOW - secondsAgo) * 1000).toISOString();
const issue = (number: number, fields: Row = {}): Row => ({ project: 'shop', root: '/shop', number: String(number), title: `Issue ${number}`, started: '0', next: '', updated: iso(30 * DAY), ...fields });
// A task stopped (toi, merge) waits on you, as the Core's look says it (packages/code/core/taskLook.ts); one at work runs.
const looks: Record<string, Partial<Task>> = {
  toi: { waits_on_you: '1', wait_kind: 'question', lane: 'waiting', bot: 'waiting' },
  merge: { waits_on_you: '1', wait_kind: 'merge', lane: 'waiting', bot: 'waiting' },
  working: { lane: 'running', bot: 'working', working: '1' },
};
const task = (fields: Partial<Task> & { path: string }): Task =>
  ({ project: 'shop', root: '/shop', stage: 'working', since: String(NOW - 10), title: 'A task', branch: 'b', ...looks[fields.stage ?? 'working'], ...fields }) as Task;
const green = (fields: Partial<Task> = {}) => task({ path: '/w/green', stage: 'merge', pr: '9', ci: 'pass', mergeable: 'MERGEABLE', since: String(NOW - 3 * 3600), ...fields });
const free: Row = { root: '/shop', running: '0', limit: '3', blocked: '' };
const input = (fields: Partial<Input> = {}): Input => ({
  tasks: [], backlog: [], queue: [free], loop: [], dismissals: [],
  moves: {}, now: NOW, staleDays: 14, waitHours: 2, ...fields,
});
const kinds = (fields: Partial<Input>) => proposals(input(fields)).map((card) => `${card.kind}:${card.number}`);

test('an open issue out of Next, not started, untouched for the threshold is stale; one day short is not', () => {
  const backlog = (secondsAgo: number) => [issue(5, { updated: iso(secondsAgo) }), issue(6, { next: '1' }), issue(7, { started: '1' })];
  assert.deepEqual(kinds({ backlog: backlog(14 * DAY), queue: [] }), ['stale:5']);
  assert.deepEqual(kinds({ backlog: backlog(14 * DAY - 1), queue: [] }), []);
  assert.deepEqual(kinds({ backlog: backlog(30 * DAY), queue: [], staleDays: 60 }), []);
  assert.deepEqual(kinds({ backlog: [issue(5, { updated: '-' })], queue: [] }), []);
});

test('a green mergeable PR that has waited the threshold is ready to merge', () => {
  assert.deepEqual(kinds({ tasks: [green()] }), ['ready:9']);
  assert.deepEqual(kinds({ tasks: [green({ since: String(NOW - 2 * 3600 + 1) })] }), []);
  assert.deepEqual(kinds({ tasks: [green({ since: String(NOW - 2 * 3600) })] }), ['ready:9']);
  // Not green or not mergeable: it still waits on you, but as a task, not as a PR to merge; its CI still running, on no one.
  assert.deepEqual(kinds({ tasks: [green({ ci: 'fail' })] }), ['waiting:']);
  assert.deepEqual(kinds({ tasks: [green({ ci: 'pending', waits_on_you: '', lane: 'running', bot: 'available' })] }), []);
  assert.deepEqual(kinds({ tasks: [green({ mergeable: 'CONFLICTING' })] }), ['waiting:']);
});

test('the loop merging a PR itself leaves no card', () => {
  assert.deepEqual(kinds({ tasks: [green({ waits_on_you: '', lane: 'running', bot: 'available' })] }), []);
});

test('a task that waits on you shows after the threshold, and a ready PR is not also a waiting task', () => {
  const asking = task({ path: '/w/ask', stage: 'toi', since: String(NOW - 5 * 3600) });
  assert.deepEqual(kinds({ tasks: [asking, green()] }), ['ready:9', 'waiting:']);
  assert.deepEqual(kinds({ tasks: [task({ path: '/w/ask', stage: 'toi', since: String(NOW - 2 * 3600 + 1) })] }), []);
  assert.deepEqual(kinds({ tasks: [task({ path: '/w/work', stage: 'working', since: String(NOW - 9 * 3600) })] }), []);
});

test('with Next empty and the quota free, the oldest startable issue is offered; a pinned one, a blocked or full queue offer none', () => {
  const backlog = [issue(8, { updated: iso(DAY) }), issue(3, { updated: iso(DAY) }), issue(4, { started: '1' })];
  assert.deepEqual(kinds({ backlog }), ['empty:3']);
  assert.deepEqual(kinds({ backlog: [...backlog, issue(9, { next: '1' })] }), []);
  assert.deepEqual(kinds({ backlog, queue: [{ ...free, blocked: 'weekly' }] }), []);
  assert.deepEqual(kinds({ backlog, queue: [{ ...free, running: '3' }] }), []);
  assert.deepEqual(kinds({ backlog, queue: [{ ...free, limit: '0', running: '9' }] }), ['empty:3']);
});

test('an issue created or touched less than the threshold ago is not offered by the empty Next: the oldest idle one is', () => {
  assert.deepEqual(kinds({ backlog: [issue(830, { updated: iso(2 * 60) })] }), []);
  assert.deepEqual(kinds({ backlog: [issue(3, { updated: iso(60) }), issue(8, { updated: iso(DAY) })] }), ['empty:8']);
});

test('an issue is offered once, by its strongest card, and the cards come ready, waiting, empty, stale', () => {
  const backlog = [issue(3), issue(4), issue(5)];
  const asking = task({ path: '/w/ask', stage: 'toi', since: String(NOW - 5 * 3600), issue: '' });
  assert.deepEqual(kinds({ backlog, tasks: [asking] }), ['waiting:', 'empty:3', 'stale:4']);
  assert.deepEqual(kinds({ backlog, tasks: [green()] }), ['ready:9', 'empty:3', 'stale:4']);
});

test('three cards at a time: with the four kinds the stale one waits, and takes the place of the first card put off or done', () => {
  const backlog = [issue(3), issue(4), issue(5)];
  const asking = task({ path: '/w/ask', stage: 'toi', since: String(NOW - 5 * 3600), issue: '' });
  assert.equal(MAX_CARDS, 3);
  assert.deepEqual(kinds({ backlog, tasks: [asking, green()] }), ['ready:9', 'waiting:', 'empty:3']);
  const off = (key: string) => ({ key, kind: 'later' as const, revision: '', until: NOW + DAY });
  assert.deepEqual(kinds({ backlog, tasks: [asking, green()], dismissals: [off('waiting:/w/ask')] }), ['ready:9', 'empty:3', 'stale:4']);
  assert.deepEqual(kinds({ backlog, tasks: [asking, green()], dismissals: [off('ready:/shop#9')] }), ['waiting:', 'empty:3', 'stale:4']);
  // The empty Next's issue put off, the next oldest stale issue comes in its place.
  assert.deepEqual(kinds({ backlog, tasks: [asking, green()], dismissals: [off('empty:/shop#3')] }), ['ready:9', 'waiting:', 'stale:4']);
});

test('a long queue of one kind never hides the others: the best of each kind comes first', () => {
  const asking = (n: number) => task({ path: `/w/ask${n}`, stage: 'toi', since: String(NOW - (5 + n) * 3600) });
  const cards = proposals(input({ tasks: [asking(1), asking(2), asking(3), green()], backlog: [issue(4)], queue: [] }));
  assert.deepEqual(cards.map((card) => card.kind), ['ready', 'waiting', 'stale']);
  // Without the stale issue, the room left goes to the next of the long queue.
  assert.deepEqual(proposals(input({ tasks: [asking(1), asking(2), asking(3), green()], queue: [] })).map((card) => card.kind), ['ready', 'waiting', 'waiting']);
});

test('at most three cards', () => {
  const backlog = Array.from({ length: 9 }, (_, i) => issue(i + 1));
  assert.equal(proposals(input({ backlog, queue: [] })).length, MAX_CARDS);
});

test('later hides a card for 30 days; a refusal holds until the subject changes', () => {
  const backlog = [issue(5, { updated: iso(20 * DAY) })];
  const key = 'stale:/shop#5';
  assert.deepEqual(kinds({ backlog, queue: [], dismissals: [{ key, kind: 'later', revision: '', until: NOW + 1 }] }), []);
  assert.deepEqual(kinds({ backlog, queue: [], dismissals: [{ key, kind: 'later', revision: '', until: NOW }] }), ['stale:5']);
  const revision = backlog[0].updated;
  assert.deepEqual(kinds({ backlog, queue: [], dismissals: [{ key, kind: 'refuse', revision, until: 0 }] }), []);
  assert.deepEqual(kinds({ backlog, queue: [], dismissals: [{ key, kind: 'refuse', revision: 'older', until: 0 }] }), ['stale:5']);
  assert.equal(hidden({ key: 'x', revision: 'r' }, [], NOW), false);
});

test('an issue put off does not come back as another kind of card', () => {
  const backlog = [issue(5, { updated: iso(20 * DAY) })];
  assert.deepEqual(kinds({ backlog }), ['empty:5']);
  assert.deepEqual(kinds({ backlog, dismissals: [{ key: 'empty:/shop#5', kind: 'later', revision: '', until: NOW + 1 }] }), []);
  assert.deepEqual(kinds({ backlog, dismissals: [{ key: 'empty:/shop#5', kind: 'refuse', revision: backlog[0].updated as string, until: 0 }] }), ['stale:5']);
});

test('every card about an issue can close it, with the issue number: a ready card closes its issue, not its PR', () => {
  const closable = (fields: Partial<Input>) => proposals(input(fields)).map((card) => `${card.kind}:${closableIssue(card)}`);
  const asking = (issueNumber: string) => task({ path: `/w/ask${issueNumber}`, stage: 'toi', since: String(NOW - 5 * 3600), issue: issueNumber });
  assert.deepEqual(closable({ tasks: [green({ issue: '12' }), asking('13')], backlog: [issue(3), issue(4)] }), ['ready:12', 'waiting:13', 'empty:3']);
  assert.deepEqual(closable({ tasks: [asking('13')], backlog: [issue(3), issue(4)] }), ['waiting:13', 'empty:3', 'stale:4']);
  // A task with no issue (an orchestrator, a main row) has nothing to close.
  assert.deepEqual(closable({ tasks: [green({ issue: '-' }), asking('')] }), ['ready:', 'waiting:']);
  assert.deepEqual(closable({ tasks: [green()] }), ['ready:']);
});

test('Start (« Lancer ») puts the issue in the Dashboard\'s home to set it there; opening an issue still shows the Backlog', async () => {
  const { openIssue } = await import('@omac/cockpit/web/ui.ts');
  const { go, shown } = await import('@omac/cockpit/web/address.ts');
  const { homeIssue, startInHome } = await import('./homeIssue.ts');
  for (const view of ['agents', 'backlog', 'settings', 'dashboard'] as const) {
    go({ view, task: '/w/other', item: { kind: 'issue', id: '/shop#6' } });
    homeIssue.set({ issue: null });
    startInHome({ root: '/shop', number: '7', title: 'Fix the cart' });
    assert.equal(shown().view, 'dashboard');
    assert.equal(shown().item, null);
    assert.equal(shown().task, '');
    assert.deepEqual(homeIssue.get().issue, { root: '/shop', number: '7', title: 'Fix the cart', pick: true });
  }
  startInHome({ root: '/shop', number: '9' });
  assert.deepEqual(homeIssue.get().issue, { root: '/shop', number: '9', title: '#9', pick: true });
  openIssue('/shop', '8');
  assert.equal(shown().view, 'backlog');
  assert.deepEqual(shown().item, { kind: 'issue', id: '/shop#8' });
});

test('kinds keeps only the cards asked for, chosen before the three are kept', () => {
  const backlog = [issue(5, { updated: iso(20 * DAY) }), issue(6, { updated: iso(20 * DAY) })];
  const waiting = [1, 2, 3].map((n) => task({ path: `/w/${n}`, stage: 'toi', since: String(NOW - 5 * 3600), issue: String(10 + n) }));
  assert.deepEqual(kinds({ tasks: [green(), ...waiting], backlog, queue: [] }), ['ready:9', 'waiting:11', 'stale:5']);
  assert.deepEqual(kinds({ tasks: [green(), ...waiting], backlog, queue: [], kinds: ['empty', 'stale'] }), ['stale:5', 'stale:6']);
});
