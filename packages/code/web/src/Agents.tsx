// omac — the agents as the cockpit reads them (#1455): every agent of every project (useAgentList), its name, tag, line
// and time, and how one opens. The Agents view itself, the control tower of the agents alive, is AgentsTower.tsx
// (#1759); a project's home page lists its own (ProjectContext.tsx).
import { useQueries, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from '@omac/cockpit/web/api.ts';
import { domains, launchProjects, useInShownWorkspace } from '@omac/cockpit/web/data.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { agentStatus } from '@omac/cockpit/web/model.ts';
import { isOrchestrator } from '@omac/cockpit/web/orchestrators.ts';
import { routineHandlers } from '@omac/cockpit/web/Routines.tsx';
import { type Routine, routineState } from '@omac/cockpit/web/routines.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { liveStatuses, taskState, waitName } from '@omac/cockpit/web/taskState.ts';
import { present, type Message, type Row, type Task } from '@omac/cockpit/web/types.ts';
import { leaveFor, openProject, select, selectItem, ui } from '@omac/cockpit/web/ui.ts';
import { primeKeyboard } from '@omac/cockpit/web/viewport.ts';
import { worklists } from '@omac/cockpit/web/worklists.ts';
import { type AgentList, type AgentLook, type AgentRow, agentList, lastSaid } from './agentList.ts';
import { look } from './optimistic.ts';
import './Agents.css';

const ROUTINE_WORDS: Record<ReturnType<typeof routineState>, () => string> = {
  paused: () => t('routines.state.paused'), running: () => t('routines.state.running'), waiting: () => t('routines.state.waiting'),
  ok: () => t('routines.state.ok'), error: () => t('routines.state.error'), never: () => t('routines.state.never'),
};


export function agentName(row: AgentRow): string {
  if (row.kind === 'companion') return t('agentlist.companion');
  if (row.kind === 'task') return present(row.task?.issue) ? t('agentlist.task', { n: row.task!.issue }) : row.title;
  return row.title;
}

export function agentLine(row: AgentRow): string {
  if (row.kind === 'routine' && row.routine) return row.line || ROUTINE_WORDS[routineState(row.routine)]();
  return row.line;
}

// The hour of the last message today, "yesterday", else its day.
export function agentTime(at: number, now: number): string {
  if (!at) return '';
  const date = new Date(at * 1000);
  const today = new Date(now * 1000);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === yesterday.toDateString()) return t('agentlist.yesterday');
  return date.toLocaleDateString(language(), { day: 'numeric', month: 'short' });
}

// Under a project, the shape says what an agent is and its colour its state: ● a task, ▲ a free session, ■ a routine;
// ready (to merge) green, waiting on you orange, at work the accent, else grey.
export const SHAPES: Record<AgentRow['kind'], string> = { companion: 'shape-task', task: 'shape-task', free: 'shape-free', routine: 'shape-bot' };
export const toneOf = (row: AgentRow) => (row.wait === 'merge' ? 'tone-ready' : row.waits ? 'tone-wait' : row.state === 'working' ? 'tone-work' : 'tone-idle');

// What a row says on its right: what it waits on you for, else when it last moved.
export const metaOf = (row: AgentRow, now: number) => (row.waits ? waitName(row.wait) : agentTime(row.at, now));

const NO_ROUTINES: Routine[] = [];

// The routines, read as the Settings read them (GET /api/routines, the same query), those of the workspace shown (#1683).
export function useRoutines(): Routine[] {
  const { data } = useQuery({ queryKey: ['routines'], queryFn: () => api<{ ok: boolean; routines: Routine[] }>('/api/routines'), refetchInterval: 10000 });
  return useInShownWorkspace(data?.routines ?? NO_ROUTINES);
}

// How the cockpit sees each task's agent (taskState, as everywhere), and its last words: its question, the step its work
// list is on, else its state.
function useLook(): (task: Task) => AgentLook {
  const moves = useSelector(ui, (state) => state.moves);
  const lives = useSelector(liveStatuses, (state) => state);
  const lists = useSelector(worklists, (state) => state.lists);
  return useMemo(() => {
    return (task: Task) => {
      const state = taskState(task, { moves, live: lives[task.path] });
      const step = lists[task.path]?.find((one) => one.status === 'in_progress')?.text ?? '';
      const status = state.waitsOnYou ? waitName(state.kind) : (state.bot === 'working' && step) || agentStatus(state.task.agent_status) || state.text;
      return { bot: state.bot, waits: state.waitsOnYou, kind: state.kind, status };
    };
  }, [moves, lives, lists]);
}

const SAID_POLL_MS = 10000;
const saidKept = new Map<string, { said: string; hash: string }>();

// What each project's companion said last, read from its transcript as the chat reads it (GET /api/transcript), asked
// again every few seconds with what it has already (since): an unchanged one costs a few bytes.
function useCompanionsSaid(paths: string[]): Record<string, string> {
  const results = useQueries({
    queries: paths.map((path) => ({
      queryKey: ['companion-said', path],
      refetchInterval: SAID_POLL_MS,
      queryFn: async () => {
        const kept = saidKept.get(path);
        try {
          const data = await api<{ messages?: Message[]; hash?: string; unchanged?: boolean; error?: string }>(`/api/transcript?path=${encodeURIComponent(path)}${kept ? `&since=${kept.hash}` : ''}`);
          if (data.unchanged && kept) return kept.said;
          if (data.error || !data.messages) return kept?.said ?? '';
          const said = lastSaid(data.messages);
          saidKept.set(path, { said, hash: data.hash ?? '' });
          return said;
        } catch {
          return kept?.said ?? '';
        }
      },
    })),
  });
  const said = results.map((result) => result.data ?? '').join('\n');
  return useMemo(() => Object.fromEntries(paths.map((path, index) => [path, results[index]?.data ?? ''])), [paths.join('\n'), said]);
}

// The folder of the project of each repo whose root is elsewhere (projects.tsv kind repo, #1526), by the repo's root.
const repoOwners = (projects: Row[]): Record<string, string> => {
  const folders = new Map(projects.filter((row) => row.kind !== 'repo').map((row) => [row.project, row.root]));
  return Object.fromEntries(projects.filter((row) => row.kind === 'repo' && folders.has(row.project)).map((row) => [row.root, folders.get(row.project) ?? row.root]));
};

// lines: read what the companions said (the view), not for the navigation's count alone.
export function useAgentList(routines: Routine[], lines = true): AgentList {
  const tasks = useSelector(domains, (state) => state.tasks);
  const roots = useSelector(domains, (state) => [state.backlog, state.tasks, state.reviews].flat().map((row) => row.root).join('\n'));
  const companions = useMemo(() => tasks.filter((task) => lines && isOrchestrator(task) && task.stage !== 'cleanup').map((task) => task.path), [tasks, lines]);
  const said = useCompanionsSaid(companions);
  const projects = useSelector(domains, (state) => state.projects);
  const lookOf = useLook();
  return useMemo(
    () => agentList({ tasks, routines, projects: launchProjects(), owners: repoOwners(projects), look: lookOf, said }),
    [tasks, routines, roots, projects, lookOf, said],
  );
}

// What waits on you among the agents, for the navigation's count: no routine waits on you.
export function useAgentsWaiting(): number {
  return useAgentList([], false).mine.length;
}

export const openAgent = (row: AgentRow) => {
  if (row.kind === 'routine') {
    const message = row.routine?.runs.find((run) => run.messageId)?.messageId;
    if (message) return routineHandlers.onOpenMessage(message);
    leaveFor('settings');
    selectItem('omac', 'routines');
    return;
  }
  // A companion lives on its project's home page (#1736).
  if (row.kind === 'companion') return openProject(row.project);
  if (!row.path) return;
  const task = row.task ?? domains.get().tasks.find((one) => one.path === row.path);
  primeKeyboard(row.wait);
  if (task) look(task);
  select(row.path);
};
