import { settingResend } from '@omac/base/settingVerbs.ts';
import { InterruptedError, actionKey, api, noAnswer, sendAgain, toast } from './api.ts';
import { addJob, jobs } from './data.ts';
import { invalidateStartOptions } from './query.ts';
import { t } from './i18n.ts';
import { freshLoad } from './freshLoad.ts';
import { growingWait, nextTry } from './live.ts';
import { createStore } from './store.ts';

export type Project = Record<string, any>;
export type SettingsData = Record<string, any>;

// Not omac.projects: that one is the filter's list of project names (ui.ts).
const PROJECTS_KEY = 'omac.settings.projects';

const keptProjects = (): Project[] | null => {
  try {
    const kept = JSON.parse(localStorage.getItem(PROJECTS_KEY) ?? 'null');
    return Array.isArray(kept) && kept.every((project) => typeof project === 'object' && project !== null) ? kept : null;
  } catch {
    return null;
  }
};

// readAt: when the settings were last read (ms), for the lists read from elsewhere and their Refresh (#1690).
// retrying: the last read did not reach the server, it is tried again by itself. refused: why omac could not read them.
export const settings = createStore<{ projects: Project[] | null; data: SettingsData | null; loading: boolean; retrying: boolean; refused: string; readAt: number }>({ projects: keptProjects(), data: null, loading: false, retrying: false, refused: '', readAt: 0 });

// A Settings verb asked, again on return when the page went away meanwhile (#1990), as settingVerbs.ts says the verb can be:
// as it is, with its key, or never.
export function askSetting<T = any>(verb: string, args?: string[], text?: string): Promise<T> {
  const how = settingResend(verb);
  const body = { verb, args, text, ...(how === 'keyed' && { key: actionKey() }) };
  const ask = () => api<T>('/api/settings', body);
  return how === 'never' ? ask() : sendAgain(ask);
}

// A Settings verb: its answer, null when it failed, said in a toast unless QUIET (the page says it where it was asked,
// useSaving in SaveMark.tsx), which then gets the reason as `failed`. One the page's going away cut for good says nothing:
// what is shown is read again, and so says what was done.
export async function settingCall(verb: string, args: string[] = [], text?: string, quiet?: { failed?: (reason: string) => void }): Promise<Record<string, any> | null> {
  const failed = (reason: string) => (quiet ? quiet.failed?.(reason) : toast(reason, true));
  try {
    const result = await askSetting(verb, args, text);
    if (!result.ok) {
      failed(result.output || t('settings.call_failed', { verb }));
      return null;
    }
    void invalidateStartOptions();
    return result;
  } catch (error) {
    if (error instanceof InterruptedError && !quiet) void loadSettings();
    else if ((error as Error).message !== 'token') failed(noAnswer(error));
    return null;
  }
}

export type SettingJobEnd = { ok: boolean; output: string; reason: string };

// A long Settings verb as a job (#1663): in the jobs' bar at once, titled TITLE and SAID once done; the promise ends
// with the job, on what omac printed or why it failed.
export async function settingJob(verb: string, args: string[], { title, said, text }: { title: string; said: string; text?: string }): Promise<SettingJobEnd> {
  let job: { id: string } | undefined;
  try {
    const body = { verb, args, text, title, said, key: actionKey() };
    const result = await sendAgain(() => api('/api/settings/job', body));
    if (!result.ok || !result.job) return { ok: false, output: '', reason: result.output || result.error || t('settings.call_failed', { verb }) };
    job = result.job;
    addJob(result.job);
  } catch (error) {
    return { ok: false, output: '', reason: noAnswer(error) };
  }
  const id = job!.id;
  return new Promise((resolve) => {
    const settle = () => {
      const known = jobs.get().list.find((one) => one.id === id);
      if (!known || known.state === 'running') return false;
      void invalidateStartOptions();
      resolve({ ok: known.state === 'done', output: String(known.output ?? ''), reason: String(known.reason || known.output || '') });
      return true;
    };
    if (settle()) return;
    const stop = jobs.subscribe(() => {
      if (settle()) stop();
    });
  });
}

const keepRead: Record<'projects' | 'settings', (answer: Record<string, any>) => void> = {
  projects: ({ projects }) => {
    try {
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects));
    } catch {
      // A full or forbidden storage only loses the offline copy.
    }
    settings.set({ projects });
  },
  settings: (data) => settings.set({ data, readAt: Date.now() }),
};

// VERB read into the store; false when it did not reach the server (to try again), true when there is nothing to wait for.
async function readInto(verb: keyof typeof keepRead): Promise<boolean> {
  try {
    const answer = await api('/api/settings', { verb, args: [] });
    if (answer.ok) {
      keepRead[verb](answer);
      void invalidateStartOptions();
    } else settings.set({ refused: answer.output || t('settings.call_failed', { verb }) });
    return true;
  } catch (error) {
    return (error as Error).message === 'token';
  }
}

// A read in the background: never a toast, what is shown stays, and what did not reach the server is tried again by
// itself (#1973); it ends once read, so a write read back waits for the real value.
// A reload asked while one runs waits for one begun after it (#614, #1690): the one begun before the change would else
// win, and a write would be said saved on a read that did not see it.
export const loadSettings = freshLoad(async () => {
  settings.set({ loading: true, refused: '' });
  const wait = growingWait();
  let left: (keyof typeof keepRead)[] = ['projects', 'settings'];
  try {
    for (;;) {
      const read = await Promise.all(left.map(readInto));
      left = left.filter((_, at) => !read[at]);
      if (!left.length) return;
      settings.set({ retrying: true });
      await nextTry(wait.next());
    }
  } finally {
    settings.set({ loading: false, retrying: false });
  }
});

// A key of the declared project at ROOT as Settings writes it then reads it back (#1690, useSaving's savingValue): the
// write says why it failed, the read loads the projects again and gives FIELD of the project there.
export const projectSettingWrite = (root: string, key: string, field: string) => ({
  write: async (value: string) => {
    let reason = '';
    const done = await settingCall('project-setting', [root, key, value], undefined, { failed: (said) => (reason = said) });
    return done ? '' : reason || t('save.failed');
  },
  read: async () => {
    await loadSettings();
    return String(settings.get().projects?.find((project) => project.path === root && project.kind === 'declared')?.[field] ?? '');
  },
});

// A setting of omac (config-set, config-unset) as Settings writes it then reads it back (#1690).
export const configWrite = (key: string) => ({
  write: async (value: string) => {
    let reason = '';
    const failed = { failed: (said: string) => (reason = said) };
    const done = value ? await settingCall('config-set', [key, value], undefined, failed) : await settingCall('config-unset', [key], undefined, failed);
    return done ? '' : reason || t('save.failed');
  },
  read: async () => {
    await loadSettings();
    return String(settings.get().data?.settings?.find((row: { key: string }) => row.key === key)?.value ?? '');
  },
});

export const reloadSettings = () => void loadSettings();

export const SETTINGS_KINDS = ['newproject', 'clone', 'create', 'omac', 'sources', 'workflow', 'notifications', 'server', 'agents', 'share', 'checks', 'disk', 'prompts', 'appearance', 'design', 'changelog'];
