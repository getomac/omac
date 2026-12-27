// The page a project's home shows (ProjectHome.tsx, #2024). The address alone says it; `onProject` is what it cannot say:
// the phone's Project tab, the column beside the chat of a wide page. Pure.
import { PROJECT_PAGES } from '@omac/cockpit/web/route.ts';

export type HomeTab = 'home' | 'project' | 'decisions' | 'checklist' | 'artifacts' | 'files' | 'repos' | 'routines' | 'settings';

// SECTION: &tab= of the address ('' the threads); any one that is not a page is a section of the settings. The checklist is a
// page of the projects that have one (#2108): elsewhere its address is the project's home.
export function homeTab({ section: asked, thread, onProject, narrow, checklist = true }: { section: string; thread: boolean; onProject: boolean; narrow: boolean; checklist?: boolean }): HomeTab {
  const section = asked === 'checklist' && !checklist ? '' : asked;
  if (section === 'decisions') return narrow ? 'project' : 'decisions';
  if (section) return PROJECT_PAGES.includes(section) ? (section as HomeTab) : 'settings';
  return narrow && onProject && !thread ? 'project' : 'home';
}

export const sectionOf = (tab: HomeTab): string => (tab === 'settings' ? 'project' : PROJECT_PAGES.includes(tab) ? tab : '');
