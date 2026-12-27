// omac — a companion's threads in its project's panel (#2010, docs/mockups/cockpit-iso.html): a line each, the message's icon
// in its state's colour (a dot more when it works and waits on you), its first message cut to one line, how long since it
// moved; one another project asked for is set in a little, under that project's icon. Its state in words is its title; « Close » comes over the age on hover or focus. Under each, its tasks under way, a line each (#2029). The rows, their states and their order are the
// threads list's (inboxRows, Threads.tsx). An open one is dragged to another place (TaskDrag.tsx), or moved by its menu ⋯ (#2073).
import { useMemo, useState } from 'react';
import type { Message } from '@omac/cockpit/web/conversation/index.ts';
import { pendingLabel } from '@omac/cockpit/web/conversation/index.ts';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { runningFor } from '@omac/cockpit/web/model.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { PanelQuiet, PanelRow } from '@omac/cockpit/web/SidePanel.tsx';
import type { TaskState } from '@omac/cockpit/web/taskState.ts';
import type { Exchanges } from './Launched.tsx';
import { taskTone } from './ProjectHome.tsx';
import { prNumberOf } from './taskFlow.ts';
import { GiveMenu } from './GiveMenu.tsx';
import { settleTask } from './TaskDrag.tsx';
import { CloseThread, inboxRows, inboxSending, type InboxRow } from './Threads.tsx';
import { movedLast } from './threadMove.ts';
import { keyOf, threadAt, threadTree } from './threadTree.ts';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import './ThreadTree.css';

const DONE_WORDS = { closed: () => t('thread.rested'), archived: () => t('thread.closed'), done: () => t('thread.back') };
const wordsOf = (row: InboxRow) => (row.group !== 'done' ? [row.word, row.also?.word].filter(Boolean).join(' · ') : DONE_WORDS[row.archived ? 'archived' : row.closed ? 'closed' : 'done']());
const dotOf = (row: InboxRow) => ((row.closed || row.archived) && (row.tone === 'quiet' || row.tone === 'rest') ? 'rest' : row.tone);

const threadMovedAt = (exchanges: Exchanges) => (row: InboxRow) => exchanges[row.id]?.last ?? row.time;

const known = (value: string | undefined) => (value && value !== '-' ? value : '');

// Green a PR ready even when it waits on your merge, red a failure even when it waits on you (taskState.ts, WAIT_TONES).
const taskDot = (state: TaskState) => (state.waitsOnYou ? state.tone : taskTone(state));

// A task under way: its state's dot, its number (« Free » for a free session) and title, how long it has run; its state,
// its repo, its PR and the closed thread it comes FROM in its title. It is dragged to a thread (TaskDrag.tsx), or given by its
// menu ⋯ (#2040).
export function TaskRow({ state, from, on, now, onOpen }: { state: TaskState; from?: string; on: boolean; now: number; onOpen: () => void }) {
  const { task } = state;
  const number = known(task.issue) ? `#${task.issue}` : task.mode === 'free' ? t('free.chip') : '';
  const name = task.title || task.branch || task.path;
  const since = Number(task.since || 0);
  const pr = prNumberOf(task);
  const more = [state.waitsOnYou ? t('home.task.waits') : state.text, task.root.split('/').filter(Boolean).pop() ?? '', pr ? t('home.task.pr', { pr }) : ''].filter(Boolean).join(' · ');
  const title = [[number, name].filter(Boolean).join(' '), more, from ? t('panel.task_from', { thread: from }) : ''].filter(Boolean).join('\n');
  return (
    <div className="tt-task" data-task={task.path}>
      <PanelRow lead={<i className={`dot ${taskDot(state)}`} aria-hidden="true" />} number={number} label={name} title={title} count={since ? runningFor(Math.max(0, now - since)) : undefined} on={on} onClick={onOpen} />
      <GiveMenu task={task} onOpen={onOpen} onGiven={() => settleTask(task.path, true)} />
    </div>
  );
}

// UNDER: each thread's tasks under way (threadTree.ts, tasksByThread); OPENTASK: the path of the task open, its line lit.
export function ThreadTree({ path, exchanges, messages, pending, busy, selected, now, onOpen, brief, under = {}, openTask, onTask }: {
  path: string; exchanges: Exchanges; messages: Message[]; pending: Message[]; busy: boolean; selected: string | null; now: number; onOpen: (id: string) => void;
  brief?: { is: (message: Message) => boolean; text: string };
  under?: Record<string, TaskState[]>; openTask?: string; onTask?: (task: TaskState['task']) => void;
}) {
  const [all, setAll] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const listed = useMemo(() => inboxRows(exchanges, messages, busy, brief), [exchanges, messages, busy, brief]);
  const movedAt = threadMovedAt(exchanges);
  const moved = useSelector(movedLast, (state) => state.key);
  const { rows, more, closed } = threadTree(listed, selected, all, under, moved === null ? null : threadAt(exchanges, [], moved));
  const sending = inboxSending(pending);
  const line = (row: InboxRow) => {
    const words = wordsOf(row);
    const closable = !!exchanges[row.id]?.closable;
    const child = row.from ? ' child' : '';
    return (
      <li key={row.id} data-move={row.archived || row.fresh ? undefined : keyOf(exchanges, row.id)} data-drop={exchanges[row.id]?.thread && !row.archived ? exchanges[row.id].thread : undefined}>
        <div className={`tt-item${closable ? ' closable' : ''}${child}`}>
          <button type="button" className={`sp-row${row.id === selected ? ' on' : ''}`} aria-current={row.id === selected ? 'page' : undefined} title={`${row.text}\n${words}`} aria-label={`${row.text} · ${words}`} disabled={row.fresh} onClick={() => onOpen(row.id)}>
            <Glyph name="chat" className={`sp-state ${dotOf(row)}${row.tone === 'accent' ? ' live' : ''}`} />
            {row.from ? <ProjectIcon name={row.from} size={14} labelled /> : null}
            <span className="sp-name">{row.text}</span>
            {row.also ? <i className={`dot ${row.also.tone}`} /> : null}
            <span className="sp-n">{runningFor(Math.max(0, now - movedAt(row)))}</span>
            <span className="tt-hint">{t('give.here')}</span>
          </button>
          <CloseThread path={path} id={row.id} exchange={exchanges[row.id]} className="tt-end" />
        </div>
        {under[row.id] ? (
          <ul className={`tt-tasks${child}`} role="list" aria-label={t('panel.thread_tasks', { thread: row.text })}>
            {under[row.id].map((state) => <li key={state.task.path}><TaskRow state={state} on={state.task.path === openTask} now={now} onOpen={() => onTask?.(state.task)} /></li>)}
          </ul>
        ) : null}
      </li>
    );
  };
  if (!rows.length && !sending.length && !closed.length) return <PanelQuiet>{t('panel.threads_none')}</PanelQuiet>;
  return (
    <ul className="tt" role="list">
      {sending.map((message) => (
        <li key={`p${message.id}`} className="tt-item">
          <div className="sp-row" role="status" title={`${message.text}\n${pendingLabel(message.state ?? 'sending')}`}>
            <Glyph name="chat" className="sp-state accent live" />
            <span className="sp-name">{message.text}</span>
          </div>
        </li>
      ))}
      {rows.map(line)}
      {more || all ? (
        <li className="tt-item"><button type="button" className="sp-row tt-more" aria-expanded={all} onClick={() => setAll(!all)}><span className="sp-name">{all ? t('panel.threads_less') : tn('panel.threads_more', more)}</span></button></li>
      ) : null}
      {closed.length ? (
        <>
          <li className="tt-item"><button type="button" className="sp-row tt-more" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}><span className="sp-name">{t('panel.threads_closed', { n: closed.length })}</span><Glyph name="chevron" /></button></li>
          {unfolded ? closed.map(line) : null}
        </>
      ) : null}
    </ul>
  );
}

// The threads while they are not read yet: three lines at their place.
export function ThreadTreeSkeleton() {
  return (
    <div className="tt" role="status" aria-label={t('chat.loading')} aria-busy="true">
      {[72, 54, 63].map((width) => <div key={width} className="tt-item"><div className="sp-row"><i className="skeleton-bar" style={{ width: `${width}%` }} /></div></div>)}
    </div>
  );
}
