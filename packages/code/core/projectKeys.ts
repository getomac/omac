// omac — one key per project (#1521): the companion's files in the state dir (its notebook, its brief and first
// message, its handoffs, its marks) and a routine's hooks are named after the project's root, as the bash names them
// (state_slug "$PROJECT_ROOT", packages/code/lib/orchestrator.sh); its label is only the name shown, changed without
// moving anything. Those named after the label before are renamed once, at the server's start; a file already there
// under the root is kept, and the old one left as it is.

import fs from 'node:fs';
import path from 'node:path';

export const stateSlug = (text: string) => text.replace(/[^A-Za-z0-9]/gu, '_');

const HANDOFFS_KEPT = 5;

export const projectStateFiles = (slug: string) => [
  `orchestrator-${slug}.md`,
  `orchestrator-${slug}.first.md`,
  `orchestrator-${slug}.refused`,
  `orchestrator-${slug}.tried`,
  `orchestrator-${slug}.fresh`,
  `orchestrator-notes-${slug}.md`,
  `orchestrator-handoff-${slug}.md`,
  ...Array.from({ length: HANDOFFS_KEPT }, (_, i) => `orchestrator-handoff-${slug}.${i + 1}.md`),
  `routine-hooks-${slug}.json`,
];

export type Moved = { label: string; moved: string[]; kept: string[] };

export function migrateProjectKeys(stateDir: string, projects: { label: string; root: string }[]): Moved[] {
  const done: Moved[] = [];
  for (const { label, root } of projects) {
    const from = stateSlug(label);
    const to = stateSlug(root);
    if (!from || from === to) continue;
    const targets = projectStateFiles(to);
    const moved: string[] = [];
    const kept: string[] = [];
    projectStateFiles(from).forEach((name, i) => {
      const source = path.join(stateDir, name);
      if (!fs.existsSync(source)) return;
      const target = path.join(stateDir, targets[i]);
      if (fs.existsSync(target)) {
        kept.push(name);
        return;
      }
      fs.renameSync(source, target);
      moved.push(name);
    });
    if (moved.length || kept.length) done.push({ label, moved, kept });
  }
  return done;
}
