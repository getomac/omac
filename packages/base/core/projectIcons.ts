// omac — the icons a project can have (#2011), a closed set named as Lucide names them, in the order they are given to new
// projects. The cockpit draws them (packages/cockpit/web/src/projectIconPaths.tsx); projectColors.ts gives and keeps each one's.

export const PROJECT_ICONS = [
  'orbit', 'flower', 'layers', 'triangle', 'asterisk', 'sun', 'building-2', 'audio-lines', 'library', 'aperture',
  'shapes', 'archive', 'leaf', 'compass', 'anchor', 'rocket', 'gem', 'key-round', 'hammer', 'shopping-bag',
  'truck', 'palette', 'camera', 'book-open', 'globe', 'heart', 'flame', 'mountain', 'coffee', 'sprout',
] as const;

export type ProjectIconName = (typeof PROJECT_ICONS)[number];

export const isProjectIcon = (name: unknown): name is ProjectIconName => PROJECT_ICONS.includes(name as ProjectIconName);

// The icon of each of PROJECTS, in their order: KNOWN keeps its own; each other one, the first of the set the fewest hold.
export function assignIcons(projects: string[], known: Record<string, string>): Record<string, ProjectIconName> {
  const icons: Record<string, ProjectIconName> = {};
  const held = PROJECT_ICONS.map(() => 0);
  const give = (project: string, icon: ProjectIconName) => {
    icons[project] = icon;
    held[PROJECT_ICONS.indexOf(icon)] += 1;
  };
  for (const project of projects) {
    const icon = known[project];
    if (isProjectIcon(icon)) give(project, icon);
  }
  for (const project of projects) if (!icons[project]) give(project, PROJECT_ICONS[held.indexOf(Math.min(...held))]);
  return icons;
}
