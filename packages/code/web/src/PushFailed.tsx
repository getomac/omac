// omac — a push that did not go through, said in its task (#2066): why, and what to do. At the foot of the panel, over the
// button that pushes again; over the chat's field where the panel is not beside it. The bell keeps git's own words too.
import { jobs } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { pushFailure, type PushFailure } from './pushFailure.ts';
import './PushFailed.css';

function wordsOf({ cause, reason }: PushFailure): string {
  if (cause === 'behind') return t('push_failed.behind');
  if (cause === 'rules') return t('push_failed.rules');
  if (cause === 'access') return t('push_failed.access');
  if (cause === 'remote') return t('push_failed.remote');
  if (cause === 'network') return t('push_failed.network');
  return reason ? t('push_failed.other', { reason }) : t('push_failed.unknown');
}

export function PushFailedLine({ failure }: { failure: PushFailure }) {
  return (
    <div className="push-failed" role="status" title={failure.reason || undefined}>
      <Glyph name="alert" />
      <p><b>{t('push_failed.title')}</b> {wordsOf(failure)}</p>
    </div>
  );
}

export function PushFailed({ task }: { task: Task }) {
  const list = useSelector(jobs, (state) => state.list);
  const failure = pushFailure(task, list);
  return failure ? <PushFailedLine failure={failure} /> : null;
}
