// omac — the sources of omac's projects (#1581, packages/conversation/core/sources.ts): those of the triage block of each
// declared project's bot metier (PROJECT_BOT_METIER), with their filters (query, channels, projects, calendars).
// Imported by register.ts; as a command, one read without any model, to try a project's sources on its real accounts:
//
//   node packages/code/core/sourceSpecs.ts read ROOT [SOURCE]   prints each source's new items and error as JSON

import type { DatabaseSync } from 'node:sqlite';
import { runAsCommand } from '@omac/base/main.ts';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { readSources, registerSourceSpecs, type ProjectSources } from '@omac/conversation/sources.ts';
import { findMetier, projectScope, type Triage } from './metiers.ts';

export function triageSpecs(triage: Triage | undefined): ProjectSources['sources'] {
  return (triage?.sources ?? []).map(({ name, query, channels, projects, calendars }) => ({ name, query, channels, projects, calendars }));
}

export function omacSources(db: DatabaseSync, find = findMetier): ProjectSources[] {
  return declaredProjects(db).flatMap((project) => {
    const name = project.settings.PROJECT_BOT_METIER ?? '';
    if (!name) return [];
    const scope = projectScope(db, project.root);
    const found = find(project.root, name, scope.folders, scope.changes);
    const sources = found.ok ? triageSpecs(found.metier.triage) : [];
    return sources.length ? [{ root: project.root, sources }] : [];
  });
}

registerSourceSpecs((db) => omacSources(db));

if (runAsCommand(import.meta)) {
  const [command, root, only] = process.argv.slice(2);
  if (command !== 'read' || !root) {
    console.error('usage: sourceSpecs.ts read ROOT [SOURCE]');
    process.exit(2);
  }
  const { STATE, db } = await import('@omac/base/state.ts');
  console.log(JSON.stringify(await readSources(root, { db: db(), stateDir: STATE, only }), null, 2));
}
