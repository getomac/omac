// omac — why a merged task's worktree is still there (#2046, `kept` of packages/code/core/taskLook.ts), in one line above the
// chat's field, with what ends it: Clean up, and Discard the changes when what is left would refuse it.
import { Button } from '@omac/cockpit/web/Button.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { cleanTask, discardChanges } from './actions.ts';
import { useAwaitedAction } from './Delivery.tsx';
import './KeptLine.css';

function whyOf(task: Task): string {
  if (task.kept === 'dirty') return t('kept.dirty');
  if (task.kept === 'commits') return t('kept.commits');
  if (task.kept === 'resumed') return t('kept.resumed');
  if (task.kept === 'offline') return t('kept.offline', { worker: task.worker });
  return t('kept.failed', { reason: task.kept.replace(/^failed:/, '') });
}

export function KeptLine({ task }: { task: Task }) {
  const { busy, label } = useAwaitedAction(task);
  return (
    <div className="kept-line" role="status">
      <p>{busy ? label : whyOf(task)}</p>
      {busy || task.kept === 'offline' ? null : (
        <div className="kept-acts">
          {task.kept === 'dirty' || task.kept.startsWith('failed:') ? <Button tone="danger" onClick={() => void discardChanges(task)}>{t('kept.discard')}</Button> : null}
          <Button onClick={() => void cleanTask(task)}>{t('task.clean_up')}</Button>
        </div>
      )}
    </div>
  );
}
