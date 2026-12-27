// The artifacts of a project on its home page (#1728): who made each one (its companion or a task), its kind's glyph, and
// the filter of the Artifacts tab. The list itself is the Core's (GET /api/artifacts with the project's roots).

import type { Artifact, ArtifactKind } from '@omac/cockpit/web/Artifacts.tsx';

export const ARTIFACT_KIND_ORDER: ArtifactKind[] = ['html', 'markdown', 'csv', 'image', 'demo', 'file'];

// Who made it: '' for the companion (its project's path '', or the checkout of a companion's task), else the task's issue
// as `#N`, read from the task when it is still there, else from its worktree's name (`1721-…`), else that name.
export function artifactAuthor(artifact: Artifact, tasks: { path: string; issue?: string; orchestrator?: string }[]): string {
  if (!artifact.path) return '';
  const task = tasks.find((one) => one.path === artifact.path);
  if (task && String(task.orchestrator ?? '') === '1') return '';
  const issue = String(task?.issue ?? '').trim();
  if (/^[0-9]+$/.test(issue)) return `#${issue}`;
  const folder = artifact.path.split('/').filter(Boolean).pop() ?? '';
  const number = /^([0-9]+)-/.exec(folder)?.[1];
  return number ? `#${number}` : folder;
}

export function filterArtifacts(list: Artifact[], text: string, kind: ArtifactKind | 'all'): Artifact[] {
  const words = text.trim().toLowerCase();
  return list.filter((artifact) => (kind === 'all' || artifact.kind === kind) && (!words || artifact.name.toLowerCase().includes(words)));
}
