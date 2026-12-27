import { Skeleton } from './Skeleton.tsx';
import type { ReactNode } from 'react';
import { api } from './api.ts';
import { t } from './i18n.ts';
import { EmptyState } from './EmptyState.tsx';
import { ItemHead } from './Items.tsx';
import { loadSettings, settings } from './settings.ts';
import { useSelector } from './store.ts';
import { openProject } from './ui.ts';
import { SaveMark, type Saved } from './SaveMark.tsx';

// A field of a settings page: its label, its hint, the control, then what its last change did (SaveMark, #1663).
export function Field({ label, hint, mark, children }: { label: ReactNode; hint?: string; mark?: Saved | null; children: ReactNode }) {
  return (
    <label aria-busy={mark?.state === 'busy' || undefined}>
      <span className="field-label">
        {label}
        {hint ? (
          <span className="hint-tip" tabIndex={0} role="note" aria-label={hint} onClick={(event) => event.preventDefault()}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9.5" />
              <path d="M12 11v6M12 7.5v.01" />
            </svg>
            <span className="tip" aria-hidden="true">{hint}</span>
          </span>
        ) : null}
      </span>
      {children}
      {mark ? <span className="field-mark"><SaveMark mark={mark} /></span> : null}
    </label>
  );
}

export const useSettingsData = () => useSelector(settings, (state) => state.data);

export function SettingsWaiting() {
  const refused = useSelector(settings, (state) => state.refused);
  if (refused) return <EmptyState icon="alert" text={refused} />;
  return <Skeleton label={t('loader.settings')} />;
}

export function SettingsLoading({ title }: { title: string }) {
  return (
    <>
      <ItemHead project="dim" title={title} line="" />
      <Skeleton label={t('loader.settings')} />
    </>
  );
}

export const githubAccounts = (prefs: Record<string, string> | undefined) => (prefs?.github_accounts ?? '').split(',').filter(Boolean);

export const settingValue = (data: Record<string, any> | null, key: string): string => data?.settings?.find((row: any) => row.key === key)?.value ?? '';

export function shortPath(data: Record<string, any> | null, path: string) {
  const home = (data?.prefs?.projects_dir ?? '').match(/^(\/home\/[^/]+|\/Users\/[^/]+)/);
  return home && path.startsWith(`${home[1]}/`) ? `~${path.slice(home[1].length)}` : path;
}

export async function projectsChanged(selectPath?: string, refreshBoard = true) {
  settings.set({ projects: null });
  try {
    if (refreshBoard) await api('/api/refresh', {});
  } catch {}
  await loadSettings();
  const added = settings.get().projects?.find((known) => known.path === selectPath);
  if (added) openProject(added.label);
}

export const tsvRows = (output: string | undefined) =>
  (output ?? '')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));

export function keyedRows(output: string | undefined): Record<string, string> {
  const rows: Record<string, string> = {};
  for (const line of (output ?? '').split('\n')) {
    const tab = line.indexOf('\t');
    if (tab > 0) rows[line.slice(0, tab)] = line.slice(tab + 1);
  }
  return rows;
}
