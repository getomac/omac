import { QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { act, read } from './api.ts';

// The cockpit's state comes by the event stream (data.ts): a window coming back to focus has nothing to refetch.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1, gcTime: 10 * 60 * 1000 } },
});

export const MINUTE_MS = 60 * 1000;

export const queryKeys = {
  startOptions: (root: string, number = '') => ['start-options', root, number] as const,
  budget: (root: string, number: string, agent: string, mode: string) => ['budget', root, number, agent, mode] as const,
  details: (root: string, kind: string, number: string) => ['details', root, kind, number] as const,
  proofSummary: (path: string) => ['proof-summary', path] as const,
  poolOptions: (path: string, account: string, status: string) => ['pool-options', path, account, status] as const,
  previews: (path: string) => ['previews', path] as const,
  taskCommands: (path: string, failed: boolean) => ['task-commands', path, failed] as const,
  front: (path: string) => ['front', path] as const,
  tests: (path: string) => ['tests', path] as const,
  activity: (path: string) => ['activity', path] as const,
  commitProposal: (path: string) => ['commit-proposal', path] as const,
  proofView: (path: string, name: string) => ['proof-view', path, name] as const,
  workflows: (root: string, ref = '') => ['workflows', root, ref] as const,
  report: (path: string) => ['report', path] as const,
  checkpoints: (path: string) => ['checkpoints', path] as const,
  slashCommands: (path: string) => ['commands', path] as const,
  recaps: (root: string) => ['recaps', root] as const,
  artifacts: (root: string, path: string) => ['artifacts', root, path] as const,
};

// A read that answers nothing (act/read give null, after saying why) is a failed query, not an empty answer.
export async function readText(verb: string, args: string[], loud = false): Promise<string> {
  const output = loud ? await act(verb, args) : await read(verb, args);
  if (output === null) throw new Error(`${verb}: no answer`);
  return output;
}

export const invalidateStartOptions = () => queryClient.invalidateQueries({ queryKey: ['start-options'] });

// REFETCH when KEY moves after the first rendering (a cached read shows at once, then follows what changed); what was
// read stays shown meanwhile.
export function useRefetchOn(refetch: () => unknown, key: unknown, on = true) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else if (on) void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
