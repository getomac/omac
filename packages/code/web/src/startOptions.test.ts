import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { chosenFrom, parseOptions } from './startOptions.ts';

const OUTPUT = ['env\tlocal\t\t1', 'env\tstaging\t\t0', 'agent\tclaude\t\t1', 'agent\tother\t\t0', 'mode:claude\tcode\t\t1', 'mode:claude\tplan\t\t0', 'mode:other\tfast\t\t1', 'base\tmain\t\t1'].join('\n');

test('each choice starts on its default', () => {
  const chosen = chosenFrom(parseOptions(OUTPUT), {});
  assert.deepEqual([chosen.env, chosen.agent, chosen.mode, chosen.base], ['local', 'claude', 'code', 'main']);
});

test('a picked choice survives while it is still offered, else the default comes back', () => {
  const options = parseOptions(OUTPUT);
  assert.equal(chosenFrom(options, { env: 'staging' }).env, 'staging');
  assert.equal(chosenFrom(options, { env: 'gone' }).env, 'local');
});

test('the None environment stays picked while the project offers an environment', () => {
  const options = parseOptions(['env\tpreprod\t\t1', 'env\tprod\t\t0'].join('\n'));
  assert.equal(chosenFrom(options, { env: 'none' }).env, 'none');
  assert.equal(chosenFrom(parseOptions(''), { env: 'none' }).env, '');
});

test('the mode follows the agent', () => {
  const options = parseOptions(OUTPUT);
  assert.equal(chosenFrom(options, { agent: 'other', mode: 'plan' }).mode, 'fast');
  assert.equal(chosenFrom(options, { agent: 'claude', mode: 'plan' }).mode, 'plan');
});

test('a cached read is not made again within its staleTime, and is after an invalidation', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  let reads = 0;
  const options = { queryKey: ['start-options', 'r', ''], queryFn: async () => ++reads, staleTime: 60000 };
  await client.fetchQuery(options);
  await client.fetchQuery(options);
  assert.equal(reads, 1);
  await client.invalidateQueries({ queryKey: ['start-options'], refetchType: 'none' });
  await client.fetchQuery(options);
  assert.equal(reads, 2);
});
