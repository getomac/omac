import { useEffect } from 'react';
import { api } from './api.ts';
import { domains } from './data.ts';
import { usePoll } from './hooks.ts';
import { createStore, useSelector } from './store.ts';
import type { Message } from './types.ts';
import { select } from './ui.ts';

// The sub-agents an agent launched (Claude Code's Agent tool), read by OMAC Core from the
// files Claude Code keeps beside the session (core/subagents.ts).
export type Subagent = { id: string; type: string; description: string; call: string; finished: boolean; started: number | null; updated: number; step: string };
export type SubagentTranscript = Subagent & { prompt: string; result: string; messages: Message[] };
export type SubagentRef = { path: string; id?: string; call?: string };

const POLL_MS = 4000;

export const subagents = createStore<{ agents: Record<string, Subagent[]>; open: SubagentRef | null }>({ agents: {}, open: null });

async function poll() {
  try {
    const answer = await api<{ agents?: Record<string, Subagent[]> }>('/api/subagents');
    subagents.set({ agents: answer.agents ?? {} });
  } catch {}
}

// Asked every few seconds while an agent works, forgotten when none does.
export function useSubagentPoll() {
  const working = useSelector(domains, (state) => state.tasks.some((task) => task.agent && task.working === '1'));
  usePoll(poll, POLL_MS, working);
  useEffect(() => {
    if (!working && Object.keys(subagents.get().agents).length) subagents.set({ agents: {} });
  }, [working]);
}

export const useSubagents = (path: string) => useSelector(subagents, (state) => state.agents[path]);

export function openSubagent(ref: SubagentRef) {
  select(ref.path);
  subagents.set({ open: ref });
}

export const closeSubagent = () => subagents.set({ open: null });

export async function readSubagent(ref: SubagentRef): Promise<SubagentTranscript | null> {
  const query = new URLSearchParams({ path: ref.path, ...(ref.id ? { id: ref.id } : { call: ref.call ?? '' }) });
  try {
    const answer = await api<SubagentTranscript & { error?: string }>(`/api/subagent?${query}`);
    return answer.error ? null : answer;
  } catch {
    return null;
  }
}

// How long a sub-agent has run: until now while it runs, until its last line once done.
export function ranFor(agent: Pick<Subagent, 'started' | 'updated' | 'finished'>, now = Date.now() / 1000) {
  if (agent.started === null) return '';
  const seconds = Math.max(0, Math.round((agent.finished ? agent.updated : now) - agent.started));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}
