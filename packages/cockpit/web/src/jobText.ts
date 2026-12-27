import { t } from './i18n.ts';
import type { Job } from './types.ts';

type Words = { heading: string; ref: string };

// A job's title, short label and outcome in the page's language (#616), by its words (the verb
// the Core names, JOB_VERBS of packages/base/core/jobs.ts) with its heading and ref; a job without words (a
// setup first, an older server) keeps the Core's English.
const WORDS: Record<string, (p: Words) => [string, string, string]> = {
  ship: (p) => [t('job.ship.title', p), t('job.ship.short'), t('job.ship.said', p)],
  push: (p) => [t('job.push.title', p), t('job.push.short'), t('job.push.said', p)],
  'restart-front': (p) => [t('job.restart-front.title', p), t('job.restart-front.short'), t('job.restart-front.said', p)],
  draft: (p) => [t('job.draft.title', p), t('job.draft.short'), t('job.draft.said', p)],
  feedback: (p) => [t('job.feedback.title', p), t('job.feedback.short'), t('job.feedback.said', p)],
  shell: (p) => [t('job.shell.title', p), t('job.shell.short'), t('job.shell.said', p)],
  clean: (p) => [t('job.clean.title', p), t('job.clean.short'), t('job.clean.said', p)],
  discard: (p) => [t('job.discard.title', p), t('job.discard.short'), t('job.discard.said', p)],
  park: (p) => [t('job.park.title', p), t('job.park.short'), t('job.park.said', p)],
  unpark: (p) => [t('job.unpark.title', p), t('job.unpark.short'), t('job.unpark.said', p)],
  merge: (p) => [t('job.merge.title', p), t('job.merge.short'), t('job.merge.said', p)],
  review: (p) => [t('job.review.title', p), t('job.review.short'), t('job.review.said', p)],
  takeover: (p) => [t('job.takeover.title', p), t('job.takeover.short'), t('job.takeover.said', p)],
  'group-start': (p) => [t('job.group-start.title', p), t('job.group-start.short'), t('job.group-start.said', p)],
  'batch-start': (p) => [t('job.batch-start.title', p), t('job.batch-start.short'), t('job.batch-start.said', p)],
  start: (p) => [t('job.start.title', p), t('job.start.short'), t('job.start.said', p)],
  close: (p) => [t('job.close.title', p), t('job.close.short'), t('job.close.said', p)],
  assign: (p) => [t('job.assign.title', p), t('job.assign.short'), t('job.assign.said', p)],
  unassign: (p) => [t('job.unassign.title', p), t('job.unassign.short'), t('job.unassign.said', p)],
  place: (p) => [t('job.place.title', p), t('job.place.short'), t('job.place.said', p)],
  pin: (p) => [t('job.pin.title', p), t('job.pin.short'), t('job.pin.said', p)],
  move: (p) => [t('job.move.title', p), t('job.move.short'), t('job.move.said', p)],
  sync: (p) => [t('job.sync.title', p), t('job.sync.short'), t('job.sync.said', p)],
  capture: (p) => [t('job.capture.title', p), t('job.capture.short'), t('job.capture.said', p)],
  'orchestrator-fresh': (p) => [t('job.orchestrator-fresh.title', p), t('job.orchestrator-fresh.short'), t('job.orchestrator-fresh.said', p)],
  'orchestrator-pause': (p) => [t('job.orchestrator-pause.title', p), t('job.orchestrator-pause.short'), t('job.orchestrator-pause.said', p)],
  'orchestrator-resume': (p) => [t('job.orchestrator-resume.title', p), t('job.orchestrator-resume.short'), t('job.orchestrator-resume.said', p)],
  'stack-hold': (p) => [t('job.stack-hold.title', p), t('job.stack-hold.short'), t('job.stack-hold.said', p)],
  'worker-lost': (p) => [t('job.worker-lost.title', p), t('job.worker-lost.short'), t('job.worker-lost.said', p)],
  'agent-update': (p) => [t('job.agent-update.title', p), t('job.agent-update.short'), t('job.agent-update.said', p)],
};

const said = (job: Job, part: 0 | 1 | 2, fallback: string | undefined) => {
  const words = job.words ? WORDS[job.words] : undefined;
  return words ? words({ heading: job.heading ?? '', ref: job.ref ?? '' })[part] : (fallback ?? '');
};

export const jobTitle = (job: Job) => said(job, 0, job.title);
export const jobShort = (job: Job) => (job.state === 'running' && job.queued ? t('jobs.queued') : said(job, 1, job.short));
export const jobSaid = (job: Job) => said(job, 2, job.said);

const JUST_ENDED_SECONDS = 300;

// The jobs that ended between two lists: those seen running that no longer are, and those that appear already ended
// (a quick action can finish between two reads, and was never seen `running`) when they ended just now.
export function endedJobs(before: Job[], after: Job[], atSeconds: number): Job[] {
  const known = new Map(before.map((job) => [job.id, job.state]));
  return after.filter((job) => job.state !== 'running' && (known.get(job.id) === 'running' || (!known.has(job.id) && atSeconds - (job.finished ?? 0) <= JUST_ENDED_SECONDS)));
}
