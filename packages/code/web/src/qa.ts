import { t } from '@omac/cockpit/web/i18n.ts';
import type { QaVerdict, Row } from '@omac/cockpit/web/types.ts';

export const qaRunningSince = (running: { path: string; since: number }[], path: string) => running.find((run) => run.path === path)?.since ?? null;

export const qaOf = (verdicts: QaVerdict[], path: string) => verdicts.find((verdict) => verdict.path === path) ?? null;

export const qaRouteName = (route: string) =>
  ({ pass: t('qa.route.pass'), back: t('qa.route.back'), unclear: t('qa.route.unclear'), ignore: t('qa.route.ignore') })[route] ?? route;

export const qaTone = (route: string) => ({ pass: 'good', back: 'bad' })[route] ?? 'warn';


// The route's reason (packages/code/core/qa.ts decideQa) in the user's words.
export const qaReasonText = (reason: string) =>
  ({
    'no valid verdict': t('qa.reason.invalid'),
    'no acceptance criteria': t('qa.reason.no_criteria'),
    'the agent could not decide': t('qa.reason.undecided'),
    'low confidence': t('qa.reason.low'),
    'fixed with medium confidence, a human validates': t('qa.reason.medium'),
    'not fixed, with proof': t('qa.reason.not_fixed'),
    'not fixed without any proof': t('qa.reason.no_proof'),
  })[reason] ?? reason;

// The keys of the test account a login stopped the QA for (#842), none otherwise.
export const qaAccountKeys = (verdict: QaVerdict | null) => (verdict && verdict.route === 'unclear' ? verdict.needs_account ?? [] : []);

// What the QA asks of you, readable: the test account it needs, its question when it could not decide, else its reason
// in the user's words.
export const qaQuestionText = (verdict: QaVerdict) => {
  const keys = qaAccountKeys(verdict);
  if (keys.length) return t('qa.needs_account', { keys: keys.join(', ') });
  return verdict.route === 'unclear' && verdict.question ? verdict.question : qaReasonText(verdict.reason);
};

// The text sent back to the task's agent, as the loop sends it (packages/code/core/loop.ts): each ko criterion and its proof.
export const qaBackText = (verdict: QaVerdict) => {
  const ko = verdict.criteria.filter((criterion) => criterion.status === 'ko').map((criterion, index) => `${index + 1}) ${criterion.criterion} — ${criterion.proof.trim() || 'no proof'}`);
  return `QA: not fixed. ${ko.join(' ; ') || verdict.summary}`;
};

// A proof that is a screenshot of the task's proof folder, by its file name (served by /api/proof/shot).
export const qaShot = (proof: string) => {
  const name = proof.trim().split('/').pop() ?? '';
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.png$/.test(name) ? name : '';
};

// A QA verdict can be validated from the task only while the loop waits for it (needs/qa); outside the loop, it moves nothing.
export const qaValidatable = (rows: Row[], path: string) => rows.some((row) => row.path === path && row.step === 'needs' && row.need === 'qa');
