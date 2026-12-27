// omac — tests: her first task (packages/code/core/firstTask.ts, #2102): the issues proposed with and without Claude, and
// the one task launched, with no network, no agent and no real state.
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import type { RepoRead, TaskHands } from './firstTask.ts';

const state = tempDir('omac-first-task-');
delete process.env.OMAC_HOME;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_BIN = path.join(state, 'omac');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { askRepos, firstStartOf, keepTask, repoEnded, setRoot } = await import('./firstStart.ts');
const { advanceTask, candidates, chosen, handTask, readAgain, retryTask, taskScreen } = await import('./firstTask.ts');

const SHOP = '/dev/acme-shop';
const DOCS = '/dev/acme-docs';
const SAYS = 'The cart is empty after a click on Back.';
type Item = RepoRead['items'][number];
const item = (number: number, given: Partial<Item> = {}): Item =>
  ({ number, title: `Issue ${number}`, body: SAYS, labels: [], assignees: [], created: `2026-12-${String(number).padStart(2, '0')}T00:00:00Z`, pr: false, blocked: false, ...given });
const read = (...items: Item[]): RepoRead => ({ on: true, me: 'camille', items });
const fit = (...items: Item[]) => candidates([{ root: SHOP, repo: 'acme-shop', read: read(...items) }]);
const numbers = (list: { number: string }[]) => list.map((one) => one.number).join(' ');

test('the rules leave out what is taken, blocked or says nothing, and put an entry or a bug first', () => {
  const kept = fit(
    item(1), item(2, { labels: ['Bug'] }), item(3, { labels: ['good first issue'] }), item(4, { assignees: ['camille'] }),
    item(5, { assignees: ['lea'] }), item(6, { blocked: true }), item(7, { labels: ['wontfix'] }), item(8, { body: '<!-- What do you see? Tell us everything -->\n' }),
    item(9), item(10, { pr: true, body: 'Closes #9' }),
  );
  assert.equal(numbers(kept), '3 2 4 1');
});

test('without Claude the first three stand, each with a fact; with it, only issues it was given count', () => {
  const list = fit(item(1), item(2, { labels: ['bug'] }), item(3), item(4));
  const byRules = chosen(list, '');
  assert.deepEqual([byRules.by, byRules.issues.map((one) => one.why)], ['rules', [{ label: 'bug' }, { opened: Date.parse('2026-12-04') / 1000 }, { opened: Date.parse('2026-12-03') / 1000 }]]);
  const byClaude = chosen(list, 'Here:\n```json\n[{"id": 4, "why": "One file,\\nalready described."}, {"id": 4, "why": "Twice"}, {"id": 99, "why": "Unknown"}]\n```');
  assert.deepEqual([byClaude.by, numbers(byClaude.issues), byClaude.issues[0].why], ['claude', '1 2 4', { text: 'One file, already described.' }]);
  for (const nonsense of ['I cannot choose.', '[{"id": "1"}]', '][']) assert.equal(chosen(list, nonsense).by, 'rules', nonsense);
});

const setup = (reads: Record<string, RepoRead | Error>) => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  setRoot(db, '/projets/mon-assistant', 1);
  const calls: string[] = [];
  let clock = 1000;
  const ends: ((end: { ok: boolean; result: string }) => void)[] = [];
  const hands: TaskHands = {
    db: () => db,
    issues: async (root) => {
      calls.push(`read ${root}`);
      const answer = reads[root];
      if (answer instanceof Error) throw answer;
      return answer;
    },
    choose: async () => { throw new Error('Claude did not choose (code 142)'); },
    run: (fields, _hands, trail) => {
      calls.push(`run ${fields.issue ?? fields.title} ${trail?.progress?.issue ?? '-'}`);
      if (!fields.issue && !trail?.progress?.issue) trail?.note?.({ issue: '42' });
      return new Promise((resolve) => ends.push(resolve));
    },
    interrupted: async () => ({ how: 'done', result: '' }),
    seen: async () => ({ seen: 'nothing' }),
    free: async (root, prompt) => {
      calls.push(`free ${root} ${prompt}`);
      return { ok: true, path: '/w/free', error: '' };
    },
    now: () => (clock += 1),
  };
  const clone = (name: string, root: string) => {
    askRepos(db, [name], 2);
    repoEnded(db, name, { root });
  };
  const end = async (ok: boolean, result = '') => {
    for (const settle of ends.splice(0)) settle({ ok, result });
    while (firstStartOf(db)!.task?.state === 'starting') await new Promise((resolve) => setImmediate(resolve));
  };
  return { db, hands, calls, clone, end, later: (seconds: number) => (clock += seconds), task: () => firstStartOf(db)!.task };
};

test('the issues are read once the clones are over, once, and again when a repository is added', async () => {
  const { db, hands, calls, clone } = setup({ [SHOP]: read(item(1)), [DOCS]: new Error('no network') });
  assert.equal(taskScreen(db).phase, 'none');
  askRepos(db, ['acme/acme-shop'], 2);
  await advanceTask({}, hands);
  assert.deepEqual([taskScreen(db).phase, calls], ['cloning', []]);
  repoEnded(db, 'acme/acme-shop', { error: 'not found' });
  assert.equal(taskScreen(db).phase, 'clones');
  clone('acme/acme-shop', SHOP);
  await Promise.all([advanceTask({}, hands), advanceTask({}, hands)]);
  await advanceTask({}, hands);
  assert.deepEqual([taskScreen(db).phase, calls, numbers(taskScreen(db).picks!.issues)], ['pick', [`read ${SHOP}`], '1']);
  clone('acme/acme-docs', DOCS);
  assert.equal(taskScreen(db).phase, 'reading');
  await advanceTask({}, hands);
  assert.deepEqual([taskScreen(db).phase, calls.length], ['pick', 3], 'one repository unread does not hold the other');
});

test('two repositories of the same name are told apart by their owner', async () => {
  const { db, hands, clone } = setup({ [SHOP]: read(item(1)), '/dev/shop-2': read(item(2)), [DOCS]: read() });
  clone('acme/acme-shop', SHOP);
  clone('initech/Acme-Shop', '/dev/shop-2');
  clone('acme/acme-docs', DOCS);
  await advanceTask({}, hands);
  const { picks, repos } = taskScreen(db);
  assert.deepEqual([picks!.issues.map((one) => one.repo), repos.map((one) => one.repo)], [['initech/Acme-Shop', 'acme/acme-shop'], ['acme/acme-shop', 'initech/Acme-Shop', 'acme-docs']]);
});

test('GitHub silent is said, and read again when she asks only', async () => {
  const reads: Record<string, RepoRead | Error> = { [SHOP]: new Error('no network') };
  const { db, hands, calls, clone } = setup(reads);
  clone('acme/acme-shop', SHOP);
  await advanceTask({}, hands);
  await advanceTask({}, hands);
  assert.deepEqual([taskScreen(db).phase, calls.length], ['unread', 1]);
  reads[SHOP] = read(item(5, { assignees: ['lea'] }));
  readAgain(hands);
  await advanceTask({}, hands);
  assert.deepEqual([taskScreen(db).phase, taskScreen(db).picks?.left], ['write', 1], 'an open issue, none fit');
});

test('a double click launches one task; one that failed is tried again on the issue already created', async () => {
  const { db, hands, calls, clone, end, task } = setup({ [SHOP]: read() });
  clone('acme/acme-shop', SHOP);
  await advanceTask({}, hands);
  const wish = { root: SHOP, title: 'Keep the cart', body: SAYS };
  assert.throws(() => handTask({ root: SHOP, number: '7' }, hands), /one of the issues proposed/);
  assert.throws(() => handTask({ ...wish, root: DOCS }, hands), /one of the repositories/);
  const first = handTask(wish, hands);
  assert.deepEqual(handTask({ ...wish, title: 'Another' }, hands).title, first.title);
  assert.deepEqual(calls.slice(1), ['run Keep the cart -'], 'one launch');
  readAgain(hands);
  retryTask(hands);
  assert.equal(task()?.state, 'starting', 'nothing takes it back while it leaves');
  await end(false, '#42 created but not started: no room');
  assert.deepEqual([task()?.state, task()?.number, task()?.error], ['failed', '42', '#42 created but not started: no room']);
  retryTask(hands);
  retryTask(hands);
  assert.deepEqual(calls.slice(2), ['run 42 42']);
  await end(true);
  assert.deepEqual([task()?.state, taskScreen(db).phase], ['started', 'task']);
  readAgain(hands);
  retryTask(hands);
  assert.deepEqual([task()?.state, calls.length], ['started', 3], 'started: never launched again');
});

test('without issues on any repository, a session leaves on her words', async () => {
  const { hands, calls, clone, end, task } = setup({ [SHOP]: { on: false, me: '', items: [] } });
  clone('acme/acme-shop', SHOP);
  await advanceTask({}, hands);
  handTask({ root: SHOP, title: 'Keep the cart', body: SAYS }, hands);
  await end(true);
  assert.deepEqual([calls.at(-1), task()?.state, task()?.path], [`free ${SHOP} ${SAYS}`, 'started', '/w/free']);
});

test('a launch cut by a stop of omac is settled by what it left; a session nobody can tell of is not launched again', async () => {
  const { db, hands, calls, clone, later, task } = setup({ [SHOP]: read(item(1)) });
  clone('acme/acme-shop', SHOP);
  await advanceTask({}, hands);
  const cut = { root: SHOP, repo: 'acme-shop', number: '1', title: 'Issue 1', body: '', free: false, state: 'starting' as const, error: '', path: '', at: 5, progress: {} };
  keepTask(db, cut);
  await advanceTask({ launchOnly: true }, hands);
  assert.equal(task()?.state, 'started');
  keepTask(db, { ...cut, free: true });
  later(60);
  await advanceTask({ launchOnly: true }, hands);
  assert.deepEqual([task()?.state, calls.length], ['unknown', 1]);
});
