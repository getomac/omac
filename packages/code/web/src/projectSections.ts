// omac — the sections of a project's settings (#1752), one page in its home page: what the settings' tabs were, in their
// order, and the anchor an old /project/LABEL?tab=… (and its Environment part) scrolls to. Pure.

export type ProjectSection = 'project' | 'environment' | 'workflow' | 'qa' | 'recaps' | 'share' | 'lessons';
export type EnvironmentPart = 'proof' | 'config' | 'files' | 'description';

const SECTIONS: ProjectSection[] = ['project', 'environment', 'workflow', 'qa', 'recaps', 'share', 'lessons'];
// What a project without a git repo keeps (#1466): the others are the code brick's issues, PRs, worktrees and loop.
const FOLDER_SECTIONS: ProjectSection[] = ['project', 'lessons'];
export const ENVIRONMENT_PARTS: EnvironmentPart[] = ['proof', 'config', 'files', 'description'];

export const projectSections = (folderOnly: boolean): ProjectSection[] => (folderOnly ? FOLDER_SECTIONS : SECTIONS);

export const sectionId = (name: ProjectSection, part = '') => `project-section-${name}${part ? `-${part}` : ''}`;

// The section $asked names, the first one when the project has none by that name.
export function sectionAsked(asked: string, folderOnly: boolean): ProjectSection {
  const sections = projectSections(folderOnly);
  return sections.find((name) => name === asked) ?? sections[0];
}

export function sectionAnchor(asked: string, part: string, folderOnly: boolean): string {
  const name = sectionAsked(asked, folderOnly);
  return sectionId(name, name === 'environment' && (ENVIRONMENT_PARTS as string[]).includes(part) ? part : '');
}
