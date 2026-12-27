// omac — the Settings verbs long enough to run as a job (#1663): a project created, a repo cloned or created, a project's
// companion started, followed in the jobs' bar with what they end on, the page that asked for it free
// (POST /api/settings/job, actions.ts settingCommand).

export const SETTING_JOBS = ['project-save', 'project-clone', 'project-create', 'project-repo-add', 'project-repo-create', 'project-companion'];

export const isSettingJob = (verb: unknown): verb is string => typeof verb === 'string' && SETTING_JOBS.includes(verb);

// How a Settings job ends on omac's exit CODE and OUT: done with what it printed, or failed on its last line.
export function settingJobEnd(code: number, out: string) {
  const last = out.split('\n').map((line) => line.trim()).filter(Boolean).pop() ?? '';
  return code === 0 ? { state: 'done', reason: '', output: out } : { state: 'failed', reason: last || `exit ${code}`, output: out };
}
