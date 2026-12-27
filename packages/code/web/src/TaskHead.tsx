import { PanelToggle } from '@omac/cockpit/web/SidePanel.tsx';
import type { CSSProperties, ReactNode } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import type { TaskState } from '@omac/cockpit/web/taskState.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { headChips, TASK_LAYOUTS, type TaskLayout } from './taskLayout.ts';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import './TaskView.css';

// The four layouts' buttons, each drawn by its shares: bars of 4 and 1, one of 5, 1 and 4, and 5 with a small window.
const SHARES: Record<TaskLayout, number[]> = { '41': [4, 1], '50': [5], '14': [1, 4], '05': [5] };
const LAYOUT_TITLES: Record<TaskLayout, () => string> = {
  '41': () => `${t('taskview.layout_41')} · ${t('taskview.layout_41_sub')}`,
  '50': () => `${t('taskview.layout_50')} · ${t('taskview.layout_50_sub')}`,
  '14': () => `${t('taskview.layout_14')} · ${t('taskview.layout_14_sub')}`,
  '05': () => `${t('taskview.layout_05')} · ${t('taskview.layout_05_sub')}`,
};
export function LayoutSwitch({ layout, onPick }: { layout: TaskLayout; onPick: (layout: TaskLayout) => void }) {
  return (
    <div className="tk-lay" role="group" aria-label={t('taskview.layout')}>
      {TASK_LAYOUTS.map((one) => (
        <button key={one} type="button" data-lay={one} className={one === layout ? 'on' : ''} aria-pressed={one === layout} title={LAYOUT_TITLES[one]()} onClick={() => onPick(one)}>
          {SHARES[one].map((share, index) => <i key={index} style={{ '--c': share } as CSSProperties} />)}
          {one === '05' ? <em /> : null}
        </button>
      ))}
    </div>
  );
}

// The open task's header, over its chat and its panel (#1764): its project's tile, its number, its title cut by « … »,
// its state, the step and the machine when the panel that says them is away (5/0, 0/5), then Diff, Front, the four
// layouts and ⋯ (the task's actions).
export function TaskHead({ task, state, step, layout, onLayout, onDiff, front, more }: { task: Task; state: TaskState; step: string; layout: TaskLayout; onLayout: (layout: TaskLayout) => void; onDiff?: () => void; front?: ReactNode; more: ReactNode }) {
  const issue = task.issue && task.issue !== '-' ? task.issue : '';
  const title = task.title && task.title !== '-' ? task.title : task.path.split('/').pop();
  const worker = task.worker && task.worker !== '-' ? task.worker : '';
  return (
    <header className="tk-bar">
      <PanelToggle />
      <ProjectIcon name={task.project} size={20} labelled />
      {issue ? <span className="tk-num">#{issue}</span> : null}
      <h1 className="tk-title" title={title}>{title}</h1>
      {state.text ? (
        <span className={`chip tk-state ${state.tone}`}>
          {state.live ? <span className="dot accent pulse" /> : null}
          {state.text}
        </span>
      ) : null}
      {headChips(layout) && (step || worker) ? (
        <span className="tk-focus-chips">
          {step ? <span className="chip">{step}</span> : null}
          {worker ? <span className="chip"><Glyph name="machine" /> {worker}</span> : null}
        </span>
      ) : null}
      <span className="spacer" />
      {onDiff ? (
        <button type="button" className="tk-btn" onClick={onDiff}><Glyph name="diff" />{t('task.diff')}</button>
      ) : null}
      {front}
      <LayoutSwitch layout={layout} onPick={onLayout} />
      {more}
    </header>
  );
}
