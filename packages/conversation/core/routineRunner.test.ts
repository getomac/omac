import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { tempDir } from '@omac/base/tempdir.ts';

const state = tempDir('omac-routine-runner-');
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_BIN = path.join(state, 'omac');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { db, now } = await import('@omac/base/state.ts');
const { RoutineRunner } = await import('./routineRunner.ts');
const { listRoutines, registerRoutineHandler, saveRoutine } = await import('./routines.ts');

const routine = { root: '/shop', prompt: 'Sort the mail', cron: '0 8 * * *' };

test('after a run, the routines its handler names run at once; its handler bounds the run', async () => {
  const fetchId = saveRoutine(db(), { ...routine, name: 'Fetch', handler: 'test-chain' }, now());
  const sortId = saveRoutine(db(), { ...routine, name: 'Sort' }, now());
  registerRoutineHandler('test-chain', { finish: () => null, after: () => [sortId], timeoutSeconds: 300 });
  const launched: [number, number][] = [];
  const runner = new RoutineRunner(async (routineId, _runId, timeoutSeconds) => {
    launched.push([routineId, timeoutSeconds]);
    return { code: 1, timedOut: routineId === fetchId };
  });
  assert.equal(runner.runNow(fetchId), true);
  await runner.idle();
  assert.deepEqual(launched, [[fetchId, 300], [sortId, 1800]]);
  const runs = Object.fromEntries(listRoutines(db()).map((one) => [one.name, one.runs.map((run) => [run.status, run.trigger, run.reason])]));
  assert.deepEqual(runs.Fetch, [['error', 'manual', 'stopped: it ran past 5 minutes']]);
  assert.deepEqual(runs.Sort, [['error', 'manual', 'the agent ended without a result (code 1)']]);
});

test('a chain hands the new items of its sources to its agent, whose envelope fills the decisions; without new items no agent runs', async () => {
  await import('./triage.ts');
  const { passChain } = await import('./chain.ts');
  const { finishRun, getRoutine, routineBrief } = await import('./routines.ts');
  const { keepItems } = await import('./sources.ts');
  const { listItems } = await import('./triage.ts');
  const root = '/agency';
  const id = saveRoutine(db(), { name: 'Tri', root, promptFile: 'triage-chain.md', model: 'haiku', cron: '*/10 * * * *', handler: 'triage', chain: true, sources: [{ name: 'slack', channels: ['C1'] }] }, now());
  let fresh = [{ source: 'slack', externalId: 'C1:1733130000.000100', lastId: '1733130000.000200', link: 'https://slack/p1', subject: '#clients: devis', lastFrom: 'Ana', addressed: 'to', at: 1733130000.0002, text: 'Peux-tu valider le devis ?' }];
  const reads: string[][] = [];
  const read = async (readRoot: string, options: { names?: string[] }) => {
    reads.push(options.names ?? []);
    const count = keepItems(db(), readRoot, fresh, now());
    fresh = [];
    return [{ source: 'slack', count, error: '' }];
  };
  const briefs: string[] = [];
  const launched: number[] = [];
  const runner = new RoutineRunner(async (routineId, runId) => {
    launched.push(routineId);
    briefs.push(routineBrief(db(), getRoutine(db(), routineId)!, now()));
    finishRun(db(), runId, { ok: true, text: JSON.stringify({ items: [{ source: 'slack', id: 'C1:1733130000.000100', verdict: 'decide', confidence: 0.9, importance: 2, summary: 'Ana attend la validation du devis.', reason: 'question directe' }] }), inputTokens: 900, outputTokens: 80 }, now());
    return { code: 0, timedOut: false };
  }, (routine, trigger, at) => passChain(db(), routine, trigger, at, { stateDir: state }, read));
  assert.equal(runner.runNow(id), true);
  await runner.idle();
  assert.deepEqual(reads, [['slack']]);
  assert.deepEqual(launched, [id]);
  assert.match(briefs[0], /id: C1:1733130000\.000100[\s\S]*subject: #clients: devis[\s\S]*Peux-tu valider le devis/);
  const [item] = listItems(db(), root);
  assert.deepEqual([item.source, item.externalId, item.lastId, item.subject, item.lastFrom, item.verdict, item.link], ['slack', 'C1:1733130000.000100', '1733130000.000200', '#clients: devis', 'Ana', 'decide', 'https://slack/p1']);
  assert.equal((db().prepare('SELECT COUNT(*) AS n FROM source_items WHERE root = ? AND taken_at IS NULL').get(root) as { n: number }).n, 0);
  const after = getRoutine(db(), id)!;
  assert.deepEqual([after.lastPass?.sources.map((one) => [one.name, one.ok, one.count]), after.lastPass?.agent.items.length, after.lastPass?.agent.inputTokens, after.lastPass?.output.ok, after.lastPass?.output.count], [[['slack', true, 1]], 1, 900, true, 1]);

  assert.equal(runner.runNow(id), true);
  await runner.idle();
  assert.deepEqual(launched, [id], 'no new item: the agent is not launched');
  assert.equal(listRoutines(db()).find((one) => one.id === id)!.runs.length, 1, 'and no run is kept');
  const quiet = getRoutine(db(), id)!.lastPass!;
  assert.deepEqual([quiet.runId, quiet.agent.ran, quiet.output.ran, quiet.sources[0].ok], [null, false, false, true]);
});

test('a chain whose agent fails keeps its items for the next pass, and says which card failed', async () => {
  const { passChain } = await import('./chain.ts');
  const { finishRun, getRoutine } = await import('./routines.ts');
  const { keepItems } = await import('./sources.ts');
  const root = '/studio';
  const id = saveRoutine(db(), { name: 'Veille', root, prompt: 'Summarize', cron: '0 9 * * *', chain: true, sources: [{ name: 'slack' }] }, now());
  keepItems(db(), root, [{ source: 'slack', externalId: 'C2:1', lastId: '1', link: '', subject: 'x', lastFrom: 'Bo', addressed: 'none', at: 1, text: 'hello' }], now());
  const read = async () => [{ source: 'slack', count: 0, error: 'Slack: the credential was refused (invalid_auth): test or reconnect it in Settings › Credentials' }];
  const runner = new RoutineRunner(async (_routineId, runId) => {
    finishRun(db(), runId, { ok: false, reason: 'the agent exited 1' }, now());
    return { code: 0, timedOut: false };
  }, (routine, trigger, at) => passChain(db(), routine, trigger, at, { stateDir: state }, read));
  runner.runNow(id);
  await runner.idle();
  assert.equal((db().prepare('SELECT COUNT(*) AS n FROM source_items WHERE root = ? AND taken_at IS NULL').get(root) as { n: number }).n, 1);
  const pass = getRoutine(db(), id)!.lastPass!;
  assert.deepEqual([pass.sources[0].ok, pass.sources[0].error.startsWith('Slack: the credential was refused'), pass.agent.ok, pass.agent.error, pass.output.ran], [false, true, false, 'the agent exited 1', false]);
});

test("a chain's pass refreshes what its handler names, new items or not, and a failing refresh stops nothing", async () => {
  const { passChain } = await import('./chain.ts');
  const { getRoutine } = await import('./routines.ts');
  const refreshed: number[] = [];
  registerRoutineHandler('test-refresh', { finish: () => null, refresh: async (_db, one) => void refreshed.push(one.id) });
  registerRoutineHandler('test-refresh-fails', { finish: () => null, refresh: async () => { throw new Error('no credential'); } });
  const read = async () => [{ source: 'slack', count: 0, error: '' }];
  for (const handler of ['test-refresh', 'test-refresh-fails']) {
    const id = saveRoutine(db(), { name: handler, root: '/quiet', prompt: 'Watch', cron: '0 9 * * *', chain: true, sources: [{ name: 'slack' }] }, now());
    db().prepare('UPDATE routines SET handler = ? WHERE id = ?').run(handler, id);
    assert.equal(await passChain(db(), getRoutine(db(), id)!, 'schedule', now(), { stateDir: state }, read), null, 'no new item: no run');
    assert.equal(getRoutine(db(), id)!.lastPass?.sources[0].name, 'slack', `${handler}: the pass is written`);
    if (handler === 'test-refresh') assert.deepEqual(refreshed, [id]);
  }
});
