import { t } from './i18n.ts';

// The events that ring the phone (OMAC_NOTIFY_EVENTS) when not only the cards of To do do, each with its name and what it
// says: every one, the inbox and the cards put off too, so that choosing some never silences the cards unsaid (#1900).
export const notifyEvents = (): [string, string, string][] => [
  ['done', t('settings.notify.event.done'), t('settings.notify.event.done.hint')],
  ['blocked', t('settings.notify.event.blocked'), t('settings.notify.event.blocked.hint')],
  ['job-done', t('settings.notify.event.job_done'), t('settings.notify.event.job_done.hint')],
  ['job-failed', t('settings.notify.event.job_failed'), t('settings.notify.event.job_failed.hint')],
  ['ci', t('settings.notify.event.ci'), t('settings.notify.event.ci.hint')],
  ['ready', t('settings.notify.event.ready'), t('settings.notify.event.ready.hint')],
  ['inbox', t('settings.notify.event.inbox'), t('settings.notify.event.inbox.hint')],
  ['later', t('settings.notify.event.later'), t('settings.notify.event.later.hint')],
];
