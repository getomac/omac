import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { refreshList } from './refreshList.ts';

test("Refresh reads the account's connectors again: one added on claude.ai since the page opened is listed", async () => {
  const account = ['Gmail'];
  let reads = 0;
  const client = new QueryClient();
  const queryKey = ['metiers', '', 'perso'];
  const queryFn = async () => {
    reads += 1;
    return { account: { known: [...account] } };
  };
  await client.fetchQuery({ queryKey, queryFn });
  account.push('Google_Calendar');
  client.getQueryCache().find({ queryKey })!.setOptions({ queryKey, queryFn });
  await refreshList(client, queryKey);
  assert.equal(reads, 2);
  assert.deepEqual(client.getQueryData<{ account: { known: string[] } }>(queryKey)?.account.known, ['Gmail', 'Google_Calendar']);
  assert.ok((client.getQueryState(queryKey)?.dataUpdatedAt ?? 0) > 0, 'the time of the last read, for « read at »');
  client.clear();
});
