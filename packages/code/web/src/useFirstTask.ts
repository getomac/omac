// omac — her first task in the guided first start, live (#2102): where it stands, asked to the Core every two seconds while
// something moves (packages/code/core/firstTask.ts); the issue she writes, kept with the cockpit's own drafts (compose.ts),
// so that a reload loses nothing; and the agent at work, from its task and its list of steps.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '@omac/cockpit/web/api.ts';
import { addJob, domains, link } from '@omac/cockpit/web/data.ts';
import { queryClient } from '@omac/cockpit/web/query.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { taskState } from '@omac/cockpit/web/taskState.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { useWorkListPoll, worklists } from '@omac/cockpit/web/worklists.ts';
import { compose, discardDraft, draftOf, updateDraft } from './compose.ts';
import { type IssuePick, type TaskCard } from './FirstStartTask.tsx';

const KEY = ['first-start-task'];
const EVERY_MS = 2000;
type Screen = { ok: boolean; output?: string } & Pick<TaskCard, 'phase' | 'picks' | 'repos' | 'task'>;
const moving = (screen: Screen | undefined) => !screen || ['cloning', 'reading'].includes(screen.phase) || screen.task?.state === 'starting';

// A task started that long ago and not in the state is over: a new one shows within seconds, a distant one within minutes.
const SHOWN_WITHIN = 600;

function agentOf(row: Task | undefined, lists: ReturnType<typeof worklists.get>['lists'], over: boolean): TaskCard['agent'] {
  if (!row) return { state: over ? 'gone' : 'preparing', steps: [] };
  const { waitsOnYou, kind, stage } = taskState(row);
  const steps = lists[row.path] ?? [];
  if (['ship', 'review', 'merge', 'ci', 'shipping', 'merging', 'cleanup'].includes(stage)) return { state: 'ready', steps };
  if (waitsOnYou && kind !== 'setup') return { state: kind === 'finished' ? 'ready' : 'waits', steps };
  return { state: row.agent ? 'working' : 'preparing', steps };
}

const firstLine = (text: string) => text.trim().split('\n')[0].slice(0, 200).trim();

// CLONES: where her repositories stand, each change of which may move the step.
export function useFirstTask(shown: boolean, clones: string, failed: (what: string, said?: string) => void) {
  const { data, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<Screen>('/api/first-start/task'), enabled: shown, refetchInterval: (query) => (moving(query.state.data) ? EVERY_MS : false) });
  useEffect(() => {
    if (shown) void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clones]);
  useWorkListPoll();
  const { lists } = useSelector(worklists, (state) => state);
  const task = data?.task ?? null;
  const row = useSelector(domains, (state) => (task ? state.tasks.find((one) => one.main !== '1' && (task.free ? !!task.path && one.path === task.path : one.root === task.root && String(one.issue) === task.number)) : undefined));
  const loaded = useSelector(link, (state) => state.loaded);
  const over = loaded && !!task && Date.now() / 1000 - task.at > SHOWN_WITHIN;
  const [handing, setHanding] = useState(false);
  // Set at once, before the page draws again: a double click asks for one draft.
  const drafting = useRef(false);
  const [chosen, setChosen] = useState('');

  const drafts = useSelector(compose, (state) => state.drafts);
  const repos = data?.repos ?? [];
  const known = (root: string) => repos.some((one) => one.root === root);
  const root = known(chosen) ? chosen : repos.find((one) => drafts[one.root])?.root ?? repos[0]?.root ?? '';
  const draft = draftOf(drafts, root);
  const written = draft.ready ?? draft;
  // Still the issue to read again while she writes another title, its field empty for a moment.
  const rereads = useRef('');
  if (written.title) rereads.current = root;
  else if (!written.body) rereads.current = '';
  const card: TaskCard = {
    phase: data?.phase ?? 'reading', picks: data?.picks ?? null, repos, task, handing,
    draft: { root, state: draft.job ? 'look' : rereads.current === root ? 'read' : 'ask', title: written.title, body: written.body, failed: !!draft.error },
    agent: agentOf(task?.state === 'started' ? row : undefined, lists, over),
  };

  const post = async (route: string, body: object): Promise<Screen | null> => {
    const answer = await api<Screen>(route, body).catch((error): Partial<Screen> => ({ ok: false, output: String((error as Error).message) }));
    if (!answer.ok) {
      failed(route, answer.output);
      return null;
    }
    queryClient.setQueryData(KEY, answer);
    return answer as Screen;
  };
  const hand = async (body: object) => {
    if (handing) return null;
    setHanding(true);
    const screen = await post('/api/first-start/task', body);
    setHanding(false);
    return screen;
  };
  const write = (words: { title?: string; body?: string }) => updateDraft(root, { title: written.title, body: written.body, ready: null, error: '', ...words });
  return {
    card,
    on: {
      handIssue: (issue: IssuePick) => void hand({ root: issue.root, number: issue.number }),
      handWritten: () => void hand({ root, title: written.title || firstLine(written.body), body: written.body }).then((screen) => {
        if (screen?.task) discardDraft(root);
      }),
      prepare: () => {
        if (drafting.current) return;
        drafting.current = true;
        void api<{ ok: boolean; output?: string; job: Parameters<typeof addJob>[0] }>('/api/issue/draft', { root, text: written.body })
          .then((answer) => {
            if (!answer.ok) throw new Error(answer.output);
            updateDraft(root, { job: answer.job.id, ready: null, error: '' });
            addJob(answer.job);
          })
          .catch((error) => updateDraft(root, { error: String((error as Error).message) || 'no answer' }))
          .finally(() => (drafting.current = false));
      },
      byHand: () => write({ title: firstLine(written.body) }),
      write,
      writeIn: (to: string) => {
        if (!written.title && !written.body) return setChosen(to);
        updateDraft(to, { title: written.title, body: written.body, ready: null, job: '', error: '' });
        discardDraft(root);
        setChosen(to);
      },
      taskAgain: () => void hand({ retry: true }),
      readIssues: () => void post('/api/first-start/task/read', {}),
    },
  };
}
