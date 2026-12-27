// omac — the brief omac gave a task or a companion, at the head of its conversation (Detail.tsx, ProjectHome.tsx).
import { Markdown } from '@omac/cockpit/web/conversation/index.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { companionName } from './Threads.tsx';
import './TaskBrief.css';

// The brief omac gave a task or a companion, at the head of its conversation (the mockup's « Brief » card): one folded line,
// its subject beside, « Show all » unfolds the Markdown. Never a message of yours, never a thread.
export function TaskBrief({ text, subject }: { text: string; subject: string }) {
  return (
    <details className="task-brief">
      <summary>
        <span className="task-brief-lbl">{t('brief.label')}</span>
        <span className="task-brief-sub">{subject}</span>
        <span className="task-brief-more">{t('brief.more')}</span>
      </summary>
      <div className="task-brief-body"><Markdown text={text} /></div>
    </details>
  );
}

// What the brief's folded line names: the task's issue and title, or the companion's project.
export function briefSubject(task: Task): string {
  if (task.orchestrator === '1') return companionName(task.project);
  const issue = task.issue && task.issue !== '-' ? `#${task.issue}` : '';
  const title = task.title && task.title !== '-' ? task.title : '';
  return [issue ? t('brief.issue', { issue }) : '', title].filter(Boolean).join(' · ');
}
