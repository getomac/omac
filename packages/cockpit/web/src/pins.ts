// omac — the projects pinned in the rail (#1934): one list per workspace, in the Core (GET/POST /api/pins,
// packages/base/core/projectPins.ts), the state bringing it to every device. A pin set here shows at once; when the Core
// refuses it or cannot be reached, the pins come back as they were and a toast says why.

import { useMemo } from 'react';
import { api, toast } from './api.ts';
import { allDomains, currentWorkspace, domains, keepPins, launchProjects, workspacePick } from './data.ts';
import { t } from './i18n.ts';
import { useSelector } from './store.ts';

const rootOf = (name: string) => launchProjects().find((one) => one.project === name)?.root ?? '';

// The names pinned in the workspace shown, in their order, from its roots (a root no project has any more is left out).
export function pinnedNames(pins: Record<string, string[]>, workspace: string, projects: { root: string; project: string }[]): string[] {
  const names = new Map(projects.map((one) => [one.root, one.project]));
  return (pins[workspace] ?? []).map((root) => names.get(root) ?? '').filter(Boolean);
}

// The project NAME pinned, at the end of the pins, or unpinned.
export async function togglePin(name: string) {
  const root = rootOf(name);
  if (!root) return;
  const workspace = currentWorkspace();
  const before = allDomains.get().projectPins ?? {};
  const mine = before[workspace] ?? [];
  const roots = mine.includes(root) ? mine.filter((one) => one !== root) : [...mine, root];
  keepPins({ ...before, [workspace]: roots });
  let reason = '';
  try {
    const answer = await api<{ ok?: boolean; error?: string; roots?: string[] }>('/api/pins', { workspace, roots });
    if (answer?.ok && answer.roots) keepPins({ ...allDomains.get().projectPins, [workspace]: answer.roots });
    else reason = answer?.error || t('rail.pin_unknown');
  } catch (error) {
    reason = (error as Error).message;
  }
  if (!reason) return;
  keepPins({ ...allDomains.get().projectPins, [workspace]: mine });
  toast(t('rail.pin_failed', { reason }), true);
}

// The names pinned in the workspace shown, read where the rail, the project picker, the phone's drawer and a project's page show them.
export function usePinnedNames(): string[] {
  const pins = useSelector(domains, (state) => state.projectPins);
  const projects = useSelector(domains, (state) => state.projects);
  const tasks = useSelector(domains, (state) => state.tasks);
  const picked = useSelector(workspacePick, (state) => state.picked);
  return useMemo(() => pinnedNames(pins ?? {}, currentWorkspace(), launchProjects()), [pins, projects, tasks, picked]);
}
