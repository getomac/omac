import { useEffect } from 'react';
import { api } from './api.ts';
import { domains } from './data.ts';
import { usePoll } from './hooks.ts';
import { createStore, useSelector } from './store.ts';
import type { Todo } from './types.ts';

// The open work list of each task whose agent works, read by OMAC Core from its transcript (/api/worklists).
const POLL_MS = 4000;

export const worklists = createStore<{ lists: Record<string, Todo[]> }>({ lists: {} });

async function poll() {
  try {
    const answer = await api<{ lists?: Record<string, Todo[]> }>('/api/worklists');
    worklists.set({ lists: answer.lists ?? {} });
  } catch {}
}

export function useWorkListPoll() {
  const working = useSelector(domains, (state) => state.tasks.some((task) => task.agent && task.working === '1'));
  usePoll(poll, POLL_MS, working);
  useEffect(() => {
    if (!working && Object.keys(worklists.get().lists).length) worklists.set({ lists: {} });
  }, [working]);
}
