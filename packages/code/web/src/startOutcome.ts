import { jobs } from '@omac/cockpit/web/data.ts';
import type { Job } from '@omac/cockpit/web/types.ts';

export type StartOutcome = { started: true } | { started: false; reason: string };

// Whether a start from the home has ended, read from the job list: null while its job runs.
// A job gone from the list once ended counts as started; only a failed one keeps the draft (#1300).
export function startOutcome(list: Job[], id: string, failedWord: string): StartOutcome | null {
  const job = list.find((known) => known.id === id);
  if (!job) return { started: true };
  if (job.state === 'running') return null;
  if (job.state === 'failed') return { started: false, reason: job.reason || job.output || failedWord };
  return { started: true };
}

export function startEnded(id: string, failedWord: string): Promise<StartOutcome> {
  return new Promise((resolve) => {
    const settle = () => {
      const outcome = startOutcome(jobs.get().list, id, failedWord);
      if (!outcome) return false;
      stop();
      resolve(outcome);
      return true;
    };
    const stop = jobs.subscribe(() => void settle());
    settle();
  });
}
