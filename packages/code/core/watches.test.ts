process.env.TZ = 'Europe/Paris';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import type { Row } from '@omac/base/state.ts';
import { answerProposal, listProposals, reportHanded } from '@omac/conversation/agentProposals.ts';
import { reminderCard, reminderText } from './reminderProposal.ts';
import { addWatch, alertText, companionKept, listWatches, parseWhen, removeWatch, Refused, taskHolds, watchesPass, watchHit, watchSaid, wakeText, type Watch } from './watches.ts';

const ROOT = '/w/shop';
const companion: Row = { root: ROOT, path: ROOT, agent: 'shop-orch', stage: 'main', main: '1', orchestrator: '1' };
const task = (number: number, fields: Row = {}): Row => ({ root: ROOT, path: `/w/shop-wt/${number}`, issue: String(number), title: `Task ${number}`, agent: `a${number}`, agent_status: 'working', stage: 'working', pr: '-', pr_url: '-', ci: '-', mergeable: '-', draft: '-', review: '-', report: '-', asks: '-', held: '-', attention: '-', attention_actor: '-', merged_at: '-', ...fields });

const opened = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};
const watch = (fields: Partial<Watch>): Watch => ({ id: 1, root: ROOT, targetKind: 'issue', target: '12', event: 'pr', action: 'alert', channels: ['cockpit'], instruction: '', label: '', author: 'companion', state: 'active', at: 0, firedAt: null, path: '', firedText: '', dueAt: null, delay: null, thread: null, line: null, ...fields });

test('each event read on the task: a plan the loop answers, a CI GitHub refused and a draft PR hold none', () => {
  const holds = (event: Parameters<typeof taskHolds>[0], fields: Row, unstarted?: Set<string>) => taskHolds(event, task(12, fields), unstarted);
  assert.equal(holds('plan', { attention: 'plan', attention_actor: 'you', waits_on_you: '1', wait_kind: 'plan' }), true);
  assert.equal(holds('plan', { attention: 'plan', attention_actor: 'loop', waits_on_you: '', wait_kind: '' }), false);
  assert.equal(holds('question', { asks: 'Which separator?' }), true);
  assert.equal(holds('pr', { pr: '50' }), true);
  assert.equal(holds('ready', { pr: '50', mergeable: 'mergeable', ci: 'pass' }), true);
  assert.equal(holds('ready', { pr: '50', mergeable: 'mergeable', ci: 'pass', draft: 'true' }), false);
  assert.equal(holds('ready', { pr: '50', mergeable: 'mergeable', ci: 'pending' }), false);
  assert.equal(holds('conflict', { pr: '50', mergeable: 'conflicting' }), true);
  assert.equal(holds('done', { merged_at: '1700000000' }), true);
  assert.equal(holds('blocked', { agent_status: 'blocked' }), true);
  assert.equal(holds('failed', { pr: '50', ci: 'fail' }), true);
  assert.equal(holds('failed', { pr: '50', ci: 'fail' }, new Set([`${ROOT}#50`])), false);
  assert.equal(holds('failed', { agent: '-' }), true);
  assert.equal(holds('failed', { agent: '-', report: 'done' }), false);
});

test('a watch finds its target: the task of a PR or an issue in its project, a task by its path', () => {
  const tasks = [companion, task(12, { pr: '50' }), task(14)];
  assert.equal(watchHit(watch({ targetKind: 'pr', target: '50' }), tasks)?.number, 12);
  assert.equal(watchHit(watch({ targetKind: 'issue', target: '14' }), tasks), null);
  assert.equal(watchHit(watch({ targetKind: 'task', target: '/w/shop-wt/12' }), tasks)?.pr, 50);
  assert.equal(watchHit(watch({ targetKind: 'issue', target: '12', root: '/w/other' }), tasks), null);
});

test('a watch on a mission left in the base by an older omac (#1838) fires nothing and the pass goes on', () => {
  const db = opened();
  db.prepare("INSERT INTO watches (root, target_kind, target, event, action, channels, instruction, label, author, state, at) VALUES (?, 'mission', '3', 'done', 'alert', '[\"cockpit\"]', '', '', 'user', 'active', 1)").run(ROOT);
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'pr' }, 1);
  const pass = watchesPass(db, [companion, task(12, { pr: '50' })], 2);
  assert.deepEqual(pass.alerts.map((one) => one.watch.targetKind), ['issue']);
  assert.throws(() => addWatch(db, { root: ROOT, targetKind: 'mission', target: '3', event: 'done' }, 3), Refused);
});

test('a wake goes to the thread that set it, and the news of the task still go to its own (#2073)', () => {
  const db = opened();
  const set = (thread: string, target = '12') => addWatch(db, { root: ROOT, targetKind: 'issue', target, event: 'pr', action: 'wake', instruction: 'Review it', thread }, 1);
  assert.notEqual(set('a').id, set('b').id, 'two threads each wait for it');
  assert.equal(set('b', '13').id, set('b', '13').id);
  const tasks = [companion, ...[12, 13].map((number) => task(number, { pr: `5${number}` }))];
  const threadOf = (path: string, one?: Watch) => one?.thread ?? (path === task(12).path ? 'a' : 'b');
  const { wakes, covers } = watchesPass(db, tasks, 2, { threadOf });
  assert.deepEqual(wakes.map((one) => [one.thread, one.ids]), [['a', [1]], ['b', [2, 3]]]);
  assert.equal(covers({ id: 'x', path: task(12).path, kind: 'pr' }), true, "its own thread's watch answers the event");
  const other = opened();
  addWatch(other, { root: ROOT, targetKind: 'issue', target: '12', event: 'pr', action: 'wake', instruction: 'Review it', thread: 'b' }, 1);
  assert.equal(watchesPass(other, tasks, 2, { threadOf }).covers({ id: 'x', path: task(12).path, kind: 'pr' }), false, "another thread's leaves it to the task's thread");
});

test('the wakes on the tasks of a thread of their own make their own message (#2040)', () => {
  const db = opened();
  for (const number of [12, 13, 14]) addWatch(db, { root: ROOT, targetKind: 'issue', target: String(number), event: 'pr', action: 'wake', instruction: 'Review it' }, 1);
  const tasks = [companion, ...[12, 13, 14].map((number) => task(number, { pr: `5${number}` }))];
  const { wakes } = watchesPass(db, tasks, 2, { threadOf: (path) => (path === task(13).path ? 'its thread' : '') });
  assert.deepEqual(wakes.map((one) => [one.root, one.ids]), [[ROOT, [1, 3]], [ROOT, [2]]]);
});

test('a watch fires once: closed when its event holds, the next pass fires nothing', () => {
  const db = opened();
  const set = addWatch(db, { root: ROOT, targetKind: 'issue', target: '#12', event: 'pr', author: 'companion' }, 100);
  assert.deepEqual(set.channels, ['cockpit', 'phone']);
  assert.equal(watchesPass(db, [companion, task(12)], 200).alerts.length, 0);
  const first = watchesPass(db, [companion, task(12, { pr: '50' })], 300);
  assert.equal(first.alerts.length, 1);
  assert.deepEqual(listWatches(db).map((one) => [one.state, one.firedAt, one.path]), [['fired', 300, '/w/shop-wt/12']]);
  assert.equal(watchesPass(db, [companion, task(12, { pr: '50' })], 400).alerts.length, 0);
});

test('alert: told to the user without waking the companion, in their words', () => {
  const db = opened();
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'plan', channels: ['slack', 'telegram'] }, 100);
  const pass = watchesPass(db, [companion, task(12, { attention: 'plan', attention_actor: 'you', waits_on_you: '1', wait_kind: 'plan' })], 200);
  assert.deepEqual(pass.wakes, []);
  assert.deepEqual(pass.alerts[0].watch.channels, ['slack', 'telegram']);
  assert.equal(alertText(pass.alerts[0], { 'watch.alert.plan': '{target}: plan prêt, il attend ta décision' }), '#12: plan prêt, il attend ta décision · Task 12');
});

test('wake: the notice holds only the watches that fired, with their instruction, one per project', () => {
  const db = opened();
  addWatch(db, { root: ROOT, targetKind: 'pr', target: '50', event: 'ready', action: 'wake', instruction: 'review the PR then propose the merge', author: 'companion' }, 100);
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '14', event: 'question', action: 'wake', instruction: 'answer from the spec', author: 'companion' }, 100);
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '16', event: 'done', action: 'wake', instruction: 'close the epic', author: 'companion' }, 100);
  const tasks = [companion, task(12, { pr: '50', mergeable: 'mergeable', ci: 'pass' }), task(14, { asks: 'Which CSV separator?' }), task(16), task(18, { pr: '60' })];
  const pass = watchesPass(db, tasks, 200);
  assert.equal(pass.wakes.length, 1);
  assert.equal(wakeText('Watches:\n{watches}', pass.wakes[0]), 'Watches:\n- PR #50 “Task 12”: its PR is ready to review and merge. Your instruction: review the PR then propose the merge\n- #14 “Task 14”: it asks a question. Your instruction: answer from the spec');
  assert.equal(pass.covers({ id: 'pr:x', path: '/w/shop-wt/12', kind: 'pr' }), true);
  assert.equal(pass.covers({ id: 'pr:y', path: '/w/shop-wt/18', kind: 'pr' }), false);
  assert.equal(pass.covers({ id: 'stopped:z', path: '/w/shop-wt/16', kind: 'stopped' }), false);
});

test('a watch refused: unknown event, a wake without instruction; the same watch twice is one; removed leaves the list', () => {
  const db = opened();
  assert.throws(() => addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'merged' }, 1), Refused);
  assert.throws(() => addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'pr', action: 'wake' }, 1), Refused);
  const one = addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'pr' }, 1);
  assert.equal(addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'pr', channels: ['slack'] }, 2).id, one.id);
  removeWatch(db, one.id, 3);
  assert.deepEqual(listWatches(db), []);
});

test('a companion is kept awake by an active watch that wakes it, nothing else', () => {
  const db = opened();
  assert.equal(companionKept(db, ROOT), '');
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'pr', action: 'alert', channels: ['cockpit'], author: 'user' }, 1);
  assert.equal(companionKept(db, ROOT), '', 'an alert goes to the user without the companion');
  const wake = addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'pr', action: 'wake', instruction: 'Review it', author: 'companion' }, 2);
  assert.equal(companionKept(db, ROOT), 'watch');
  removeWatch(db, wake.id, 3);
  assert.equal(companionKept(db, ROOT), '');
  db.prepare("INSERT INTO missions (root, objective, state, created, updated) VALUES (?, 'Ship', 'running', 0, 0)").run(ROOT);
  assert.equal(companionKept(db, ROOT), '', 'a mission still running in the base keeps nothing (#1838)');
});

test('a done watch set after a feedback fires on the report that follows its delivery, a merge or a clean-up at once', () => {
  const db = opened();
  const path = '/w/shop-wt/12';
  const message = (id: string, state: string, sentAt: number | null = null) =>
    db.prepare('INSERT INTO held_messages (id, path, text, at, state, sent_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, path, 'add the test', 100, state, sentAt);
  const pass = (fields: Row, at: number) => watchesPass(db, [companion, task(12, fields)], at).wakes.length;
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'done', action: 'wake', instruction: 'review the PR', author: 'companion' }, 110);
  assert.equal(pass({ agent_status: 'done', since: '90', report: 'done' }, 120), 0, 'a done report from before the watch');
  message('m1', 'queued');
  assert.equal(pass({ agent_status: 'done', since: '115', report: 'done' }, 130), 0, 'the turn under way ends while the feedback waits');
  db.prepare("UPDATE held_messages SET state = 'sending' WHERE id = 'm1'").run();
  assert.equal(pass({ agent_status: 'done', since: '115', report: 'done' }, 140), 0, 'the feedback being sent');
  db.prepare("UPDATE held_messages SET state = 'delivered', sent_at = 150 WHERE id = 'm1'").run();
  assert.equal(pass({ agent_status: 'done', since: '115', report: 'done' }, 155), 0, 'delivered, the agent not yet at work on it');
  assert.equal(pass({ agent_status: 'working', since: '152', report: '-' }, 160), 0);
  assert.equal(pass({ agent_status: 'done', since: '170', report: 'done' }, 175), 1, 'the report that follows the delivery');

  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'done', action: 'wake', instruction: 'close the epic', author: 'companion' }, 180);
  message('m2', 'queued');
  assert.equal(pass({ agent_status: 'working', since: '170', merged_at: '1700000000' }, 190), 1, 'merged: fires with a message in queue');
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'done', action: 'wake', instruction: 'close the epic', author: 'companion' }, 200);
  assert.equal(pass({ agent: '-', agent_status: '-', stage: 'cleanup' }, 210), 1, 'cleaned up: fires with a message in queue');

  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'ready', action: 'wake', instruction: 'merge it', author: 'companion' }, 220);
  const green = { pr: '50', mergeable: 'mergeable', ci: 'pass', agent_status: 'done', since: '170' };
  assert.equal(pass(green, 230), 0, 'a green PR with a feedback in queue will change');
  db.prepare("UPDATE held_messages SET state = 'delivered', sent_at = 240 WHERE id = 'm2'").run();
  assert.equal(pass({ ...green, agent_status: 'working', since: '241' }, 245), 0, 'the agent works on the feedback');
  assert.equal(pass({ ...green, since: '250' }, 255), 1, 'its turn ended after the delivery');
});

test('without any message, a done watch fires on a report after it and a ready watch on a PR green after the turn', () => {
  const db = opened();
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'done', author: 'companion' }, 100);
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'ready', author: 'companion' }, 100);
  assert.equal(watchesPass(db, [companion, task(12, { agent_status: 'working', since: '90' })], 110).alerts.length, 0);
  const fired = watchesPass(db, [companion, task(12, { agent_status: 'done', since: '120', report: 'done', pr: '50', mergeable: 'mergeable', ci: 'pass' })], 130).alerts;
  assert.deepEqual(fired.map((one) => one.watch.event), ['done', 'ready']);
});

const NOW = Date.UTC(2026, 11, 9, 14) / 1000;
const DAY = 86400;

test('a reminder date: a date alone is 9:00 local time, a date-time local, a duration from now; an unreadable one refused', () => {
  const cases: [{ at?: string; in?: string }, number | null][] = [
    [{ at: '2026-12-16' }, Date.UTC(2026, 11, 16, 8) / 1000],
    [{ at: '2026-12-16T14:30' }, Date.UTC(2026, 11, 16, 13, 30) / 1000],
    [{ at: '2026-12-16T09:00:00Z' }, Date.UTC(2026, 11, 16, 9) / 1000],
    [{ in: '3h' }, NOW + 3 * 3600],
    [{ in: '2d' }, NOW + 2 * DAY],
    [{ in: '1w' }, NOW + 7 * DAY],
    [{ in: '30m' }, NOW + 1800],
    [{ in: 'soon' }, null],
    [{ at: 'next tuesday' }, null],
    [{ at: '2026-13-45' }, null],
  ];
  for (const [when, due] of cases) {
    if (due === null) assert.throws(() => parseWhen(when, NOW), Refused, JSON.stringify(when));
    else assert.equal(parseWhen(when, NOW), due, JSON.stringify(when));
  }
});

test('a reminder fires at the first pass at or past its date, once, late or not; wake to the companion, never an alert', () => {
  type Case = { name: string; due: number; action: 'alert' | 'wake'; passes: number[]; fired: number[]; next: (number | null)[] };
  const cases: Case[] = [
    { name: 'a future date waits, then fires', due: NOW + DAY, action: 'alert', passes: [NOW, NOW + DAY - 1, NOW + DAY, NOW + DAY + 60], fired: [0, 0, 1, 0], next: [NOW + DAY, NOW + DAY, null, null] },
    { name: 'a date already past fires at the next pass', due: NOW - 3600, action: 'alert', passes: [NOW, NOW + 60], fired: [1, 0], next: [null, null] },
    { name: 'late (the machine off for days): once', due: NOW + DAY, action: 'wake', passes: [NOW + 5 * DAY, NOW + 5 * DAY + 1], fired: [1, 0], next: [null, null] },
  ];
  for (const one of cases) {
    const db = opened();
    addWatch(db, { root: ROOT, targetKind: 'none', target: '', event: 'time', action: one.action, instruction: 'decide whether the companions move to Fable', dueAt: one.due, author: 'companion' }, NOW - DAY);
    one.passes.forEach((at, index) => {
      const pass = watchesPass(db, [companion], at);
      assert.equal(pass.reminders.length, one.fired[index], `${one.name}: pass ${index}`);
      if (one.action === 'wake') assert.equal(pass.wakes.flatMap((wake) => wake.ids).length, one.fired[index]);
      else assert.equal(pass.wakes.length, 0);
      assert.equal(pass.next, one.next[index], `${one.name}: next ${index}`);
      assert.equal(pass.alerts.length, 0);
    });
  }
});

test('a reminder says what to do, about its target when it has one', () => {
  const db = opened();
  addWatch(db, { root: ROOT, targetKind: 'issue', target: '12', event: 'time', action: 'wake', instruction: 'measure then decide', dueAt: NOW, author: 'companion' }, NOW - DAY);
  addWatch(db, { root: ROOT, targetKind: 'none', target: '', event: 'time', action: 'alert', label: 'Renew the domain', dueAt: NOW, author: 'user' }, NOW - DAY);
  assert.match(watchSaid(listWatches(db)[0]), /reminder at 2026-12-09 15:00/);
  const pass = watchesPass(db, [companion, task(12)], NOW);
  assert.equal(wakeText('{watches}', pass.wakes[0]), '- Reminder due 2026-12-09 15:00 about #12 “Task 12”: measure then decide');
  assert.deepEqual(pass.reminders.map((one) => reminderText(one.watch)), ['measure then decide', 'Renew the domain']);
  assert.equal(companionKept(db, ROOT), '');
});

test('after: the event watch, when it fires, tells nothing and sets the reminder that long after, which fires then', () => {
  const db = opened();
  addWatch(db, { root: ROOT, targetKind: 'pr', target: '1738', event: 'done', action: 'wake', instruction: 'decide on Fable from the measure', delay: 7 * DAY, author: 'companion' }, NOW);
  assert.match(watchSaid(listWatches(db)[0]), /PR #1738: done \+ 1w, wake you/);
  assert.equal(companionKept(db, ROOT), 'watch', 'the event watch keeps it as any wake watch');
  const merged = [companion, task(12, { pr: '1738', merged_at: '1700000000' })];
  const first = watchesPass(db, merged, NOW + DAY);
  assert.deepEqual([first.alerts.length, first.wakes.length, first.next], [0, 0, NOW + 8 * DAY]);
  const reminder = listWatches(db).find((one) => one.state === 'active')!;
  assert.deepEqual([reminder.event, reminder.targetKind, reminder.target, reminder.action, reminder.dueAt, reminder.instruction], ['time', 'pr', '1738', 'wake', NOW + 8 * DAY, 'decide on Fable from the measure']);
  assert.equal(watchesPass(db, merged, NOW + 2 * DAY).wakes.length, 0, 'the event watch fired once');
  const due = watchesPass(db, merged, NOW + 8 * DAY);
  assert.equal(wakeText('{watches}', due.wakes[0]), '- Reminder due 2026-12-17 15:00 about PR #1738 “Task 12”: decide on Fable from the measure');
});

test('a reminder refused: without a date, without what to remind, a date and after together; a target-less watch of an event', () => {
  const db = opened();
  assert.throws(() => addWatch(db, { root: ROOT, targetKind: 'none', target: '', event: 'time', instruction: 'x' }, NOW), Refused);
  assert.throws(() => addWatch(db, { root: ROOT, targetKind: 'none', target: '', event: 'time', dueAt: NOW }, NOW), Refused);
  assert.throws(() => addWatch(db, { root: ROOT, targetKind: 'none', target: '', event: 'time', instruction: 'x', dueAt: NOW, delay: DAY }, NOW), Refused);
  assert.throws(() => addWatch(db, { root: ROOT, targetKind: 'none', target: '', event: 'done' }, NOW), Refused);
});

// #1923: every reminder that fires, alert or wake, is a card in To do; Later sets the reminder again, Done closes it, the
// companion may close it itself; an event watch gives no card.
test('a reminder that fires is a card in To do; Later sets it again, Done or the companion close it; an event watch gives none', async () => {
  type Case = { name: string; watch: Parameters<typeof addWatch>[1]; cards: number; text?: string; answer?: { choice: string; later?: string }; report?: boolean; active?: number | null };
  const base = { root: ROOT, author: 'companion' };
  const cases: Case[] = [
    { name: 'alert, its prefix said once', watch: { ...base, targetKind: 'issue', target: '859', event: 'time', action: 'alert', label: 'Rappel : lancer la tâche #859', dueAt: NOW }, cards: 1, text: 'lancer la tâche #859', answer: { choice: 'later', later: String(NOW + DAY) }, active: NOW + DAY },
    { name: 'wake, closed by Done', watch: { ...base, targetKind: 'none', target: '', event: 'time', action: 'wake', instruction: 'decide on Fable', dueAt: NOW }, cards: 1, text: 'decide on Fable', answer: { choice: 'done' }, active: null },
    { name: 'wake, closed by the companion', watch: { ...base, targetKind: 'none', target: '', event: 'time', action: 'wake', instruction: 'check the night tests', dueAt: NOW }, cards: 1, report: true, active: null },
    { name: 'an event watch', watch: { ...base, targetKind: 'issue', target: '12', event: 'plan', action: 'alert' }, cards: 0 },
  ];
  for (const one of cases) {
    const db = opened();
    addWatch(db, one.watch, NOW - DAY);
    const pass = watchesPass(db, [companion, task(12, { wait_kind: 'plan', waits_on_you: '1' }), task(859)], NOW, { card: (fired) => reminderCard(db, fired, ROOT, NOW) });
    const cards = listProposals(db).filter((card) => card.kind === 'reminder');
    assert.equal(cards.length, one.cards, one.name);
    if (!one.cards) {
      assert.equal(pass.alerts.length, 1, `${one.name}: told as before`);
      continue;
    }
    const [card] = cards;
    assert.deepEqual([card.state, card.root, card.dueAt, card.importance], ['pending', ROOT, NOW, 2], one.name);
    if (one.text) assert.equal(card.why, one.text, one.name);
    assert.equal(pass.alerts.length, 0, `${one.name}: no silent alert in the inbox`);
    if (one.watch.action === 'wake') assert.match(wakeText('{watches}', pass.wakes[0]), new RegExp(`card ${card.id}`), `${one.name}: the companion told its card`);
    if (one.answer) {
      const answered = await answerProposal(db, card.id, { decision: 'accept', fields: one.answer }, NOW + 60);
      assert.equal(answered.state, 'done', `${one.name}: ${answered.result}`);
    }
    if (one.report) assert.equal(reportHanded(db, card.id, ROOT, { done: true, text: 'night tests green' }, NOW + 60).state, 'done', one.name);
    const again = listWatches(db).filter((watch) => watch.state === 'active');
    assert.deepEqual(again.map((watch) => [watch.dueAt, watch.action, watch.label || watch.instruction]), one.active ? [[one.active, one.watch.action, one.watch.label || one.watch.instruction]] : [], `${one.name}: set again`);
  }
});
