import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { LEAVE_MS, closeToast, failureParts, holdToasts, ownWidths, toast, toastLift, toasts } from './toasts.ts';

const live = () => toasts.get().list.filter((one) => !one.out).map((one) => one.text);
const clocked = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.after(() => {
    holdToasts(false);
    toasts.get().list.forEach((one) => closeToast(one.id));
    t.mock.timers.tick(LEAVE_MS);
    t.mock.timers.reset();
  });
};
const undo = { label: 'Undo', run() {} };

test('three messages at most, the newest first: a fourth sends the oldest away, a failure too', (t) => {
  clocked(t);
  toast('one', true);
  toast('two');
  toast('three');
  assert.deepEqual(live(), ['three', 'two', 'one']);
  toast('four');
  assert.deepEqual(live(), ['four', 'three', 'two']);
  assert.equal(toasts.get().list.length, 4);
  t.mock.timers.tick(LEAVE_MS);
  assert.equal(toasts.get().list.length, 3);
});

test('a message leaves after 2.5 s, 6 s with an action; a failure stays until it is closed', (t) => {
  clocked(t);
  toast('failed', true);
  toast('action', false, undo);
  toast('short');
  t.mock.timers.tick(2499);
  assert.deepEqual(live(), ['short', 'action', 'failed']);
  t.mock.timers.tick(1);
  assert.deepEqual(live(), ['action', 'failed']);
  t.mock.timers.tick(3500);
  assert.deepEqual(live(), ['failed']);
  t.mock.timers.tick(3_600_000);
  assert.deepEqual(live(), ['failed']);
  closeToast(toasts.get().list[0].id);
  t.mock.timers.tick(LEAVE_MS);
  assert.deepEqual([toasts.get().list, toasts.get().said], [[], '']);
});

test('held, the time left stands still, for a message that comes meanwhile too, and goes on from there', (t) => {
  clocked(t);
  toast('before');
  t.mock.timers.tick(2000);
  holdToasts(true);
  toast('during');
  t.mock.timers.tick(60_000);
  assert.deepEqual(live(), ['during', 'before']);
  holdToasts(false);
  t.mock.timers.tick(499);
  assert.deepEqual(live(), ['during', 'before']);
  t.mock.timers.tick(1);
  assert.deepEqual(live(), ['during']);
  t.mock.timers.tick(2000);
  assert.deepEqual(live(), []);
});

test('closing one message leaves the others and their time alone', (t) => {
  clocked(t);
  toast('kept');
  toast('closed', false, undo);
  t.mock.timers.tick(1000);
  const closed = toasts.get().list[0].id;
  closeToast(closed);
  closeToast(closed);
  assert.deepEqual(live(), ['kept']);
  t.mock.timers.tick(1499);
  assert.deepEqual(live(), ['kept']);
  t.mock.timers.tick(1);
  assert.deepEqual(live(), []);
});

test('the same failure again takes the place of the first; two threads closed keep each its Undo', (t) => {
  clocked(t);
  toast('no answer', true);
  toast('no answer', true);
  assert.deepEqual(live(), ['no answer']);
  toast('closed', false, undo);
  toast('closed', false, undo);
  assert.deepEqual(live(), ['closed', 'closed', 'no answer']);
});

test('a failure is cut before its reason, or said as it is', () => {
  assert.deepEqual(failureParts('Pas enregistré : le port est pris'), ['Pas enregistré', 'le port est pris']);
  assert.deepEqual(failureParts('OMAC did not answer in time: try again.'), ['OMAC did not answer in time', 'try again.']);
  assert.deepEqual(failureParts('Le fil a changé. Recharge : il est ailleurs.'), ['Le fil a changé.', 'Recharge : il est ailleurs.']);
  assert.deepEqual(failureParts('push refused\nremote: denied'), ['push refused', 'remote: denied']);
  assert.deepEqual(failureParts('error: failed to push\nhint: pull first'), ['error: failed to push', 'hint: pull first']);
  for (const whole of ['fatal: not a git repository', "Le fil n'a pas pu être clôturé", 'see http://localhost:4000/a.b', 'Refused.']) assert.deepEqual(failureParts(whole), [whole, '']);
});

test('the pile stands in the corner, or just above what it would cover there', () => {
  const page = { width: 1440, height: 900, floor: 0 };
  const pile = { width: 300, height: 60 };
  const field = { left: 400, right: 1200, top: 800, bottom: 884 };
  const foot = { left: 1020, right: 1440, top: 840, bottom: 900 };
  assert.equal(toastLift([], pile, page), 16);
  assert.equal(toastLift([{ ...field, right: 1100 }], pile, page), 16);
  assert.equal(toastLift([field], pile, page), 110);
  assert.equal(toastLift([foot], pile, page), 70);
  // Above the panel's buttons it would come on a field: above both.
  assert.equal(toastLift([{ ...field, top: 780, bottom: 830 }, foot], pile, page), 130);
  assert.equal(toastLift([{ left: 0, right: 0, top: 0, bottom: 0 }], pile, page), 16);
  assert.equal(toastLift([{ ...field, top: 20 }], pile, page), 824);
  assert.equal(toastLift([], pile, { ...page, floor: 300 }), 316);
});

test('a message that came folded behind another is as wide as its own words once in front', () => {
  const folded = ownWidths(new Map(), [{ id: 2, width: 139, folded: false }, { id: 1, width: 139, folded: true }]);
  assert.deepEqual([...folded], [[2, 139]]);
  assert.deepEqual([...ownWidths(folded, [{ id: 1, width: 411, folded: false }])], [[1, 411]]);
  assert.deepEqual([...ownWidths(new Map([[1, 411]]), [{ id: 3, width: 207, folded: false }, { id: 1, width: 207, folded: true }])], [[3, 207], [1, 411]]);
});
