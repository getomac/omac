import { toast } from '@omac/cockpit/web/api.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { queueFor } from '@omac/cockpit/web/model.ts';
import { playMoment } from '@omac/cockpit/web/moments.ts';
import type { Job, Row } from '@omac/cockpit/web/types.ts';
import { startInHome } from './homeIssue.ts';
import { ui } from '@omac/cockpit/web/ui.ts';
import { bindJob, endJob } from './optimistic.ts';
import { endedJobs, jobSaid } from '@omac/cockpit/web/jobText.ts';

export function offeredBy(job: Job): { number: string; start: () => void } | null {
  if (job.verb !== 'clean' || job.state !== 'done' || !job.root) return null;
  const row: Row | null = queueFor(domains.get().queue, job.root);
  if (!row?.number) return null;
  return { number: row.number, start: () => startInHome({ root: row.next_root, number: row.number }) };
}

// The running jobs seen for the first time: their cards' moves and cleans bound to them (optimistic.ts).
export function addJobMoves(list: Job[]) {
  list.forEach(bindJob);
}

export function noticeJobs(before: Job[], after: Job[]) {
  const known = new Map(before.map((job) => [job.id, job.state]));
  const fresh = after.filter((job) => !known.has(job.id));
  addJobMoves(fresh);
  const ended = endedJobs(before, after, Date.now() / 1000);
  const panelOpen = ui.get().panel === 'jobs';
  for (const job of ended) {
    if (panelOpen) continue;
    if (job.state !== 'done') continue;
    const offered = offeredBy(job);
    if (job.kind === 'ci' || job.kind === 'workflow') {
      toast(jobSaid(job));
    } else if (offered) toast(jobSaid(job), false, { label: t('jobs.start_issue', { number: offered.number }), run: offered.start });
  }
  // A failure says nothing over the page: the bell counts it and the operations panel, opened by the user, says why. A
  // push says it in its task too (PushFailed.tsx).
  ended.forEach(endJob);
  if (ended.length) playMoment('bell|jobs', 'ding');
}
