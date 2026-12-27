import assert from 'node:assert/strict';
import test from 'node:test';
import { orderMessages, REPORT_QUOTE_MAX, replyAction, replyWithReport, unreadCount, type InboxMessage } from './inbox.ts';
import type { Task } from './types.ts';

const message = (patch: Partial<InboxMessage>): InboxMessage => ({ id: 1, at: 100, authorKind: 'task', author: 'claude', root: '/shop', path: '/w/shop/12', number: 12, title: 't', body: '', files: [], important: false, error: false, read: false, archived: false, lesson: null, ...patch });
const task = (patch: Record<string, string>) => ({ path: '/w/shop/12', root: '/shop', project: 'shop', orchestrator: '0', ...patch }) as unknown as Task;
const tasks = [task({}), task({ path: '/shop', orchestrator: '1' })];

test('the unread come first and are counted, archived ones apart', () => {
  const list = [message({ id: 1, at: 300, read: true }), message({ id: 2, at: 100 }), message({ id: 3, at: 200 }), message({ id: 4, at: 400, archived: true })];
  assert.deepEqual(orderMessages(list.slice(0, 3)).map((one) => one.id), [3, 2, 1]);
  assert.equal(unreadCount(list), 2);
});

test('a reply goes to the agent of the task by feedback, to the companion of the project for any other', () => {
  assert.deepEqual(replyAction(message({}), tasks, ' merci '), { verb: 'feedback', args: ['/w/shop/12', 'merci'], path: '/w/shop/12', chat: false });
  assert.equal(replyAction(message({ authorKind: 'orchestrator', path: '/shop' }), tasks, 'ok')?.chat, true, 'to a companion: as from its chat');
  assert.deepEqual(replyAction(message({ authorKind: 'orchestrator', path: '/shop' }), tasks, 'ok')?.args, ['/shop', '> **t**\n\nok']);
  assert.deepEqual(replyAction(message({ authorKind: 'routine', path: '' }), tasks, 'ok')?.args, ['/shop', '> **t**\n\nok'], "a routine's report: its project's companion (#1560)");
  assert.equal(replyAction(message({ authorKind: 'omac', root: '' }), tasks, 'ok'), null, 'no project, nobody');
  assert.equal(replyAction(message({ path: '/w/shop/gone' }), tasks, 'ok'), null);
  assert.equal(replyAction(message({}), tasks, '  '), null);
});

test('a reply to the companion quotes the report it answers: the companion did not write a routine\'s report', () => {
  const report = message({ authorKind: 'routine', title: 'Acme Mobile · rapport du lundi', body: 'Trafic +12 %\n\nÀ faire : relancer Ads' });
  assert.equal(replyWithReport(report, 'refais-le sur 30 jours'), '> **Acme Mobile · rapport du lundi**\n>\n> Trafic +12 %\n>\n> À faire : relancer Ads\n\nrefais-le sur 30 jours');
  const long = replyWithReport(message({ body: 'x'.repeat(REPORT_QUOTE_MAX + 50) }), 'ok');
  assert.ok(long.includes(`${'x'.repeat(REPORT_QUOTE_MAX)}…`) && !long.includes('x'.repeat(REPORT_QUOTE_MAX + 1)), 'a long report is cut');
});
