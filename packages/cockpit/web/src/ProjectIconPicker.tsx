import type { CSSProperties } from 'react';
import { PROJECT_ICONS, type ProjectIconName } from '@omac/base/projectIcons.ts';
import { api, toast } from './api.ts';
import { allDomains, keepProjectIcons } from './data.ts';
import { t } from './i18n.ts';
import { projectColor } from './model.ts';
import { PROJECT_ICON_PATHS } from './projectIconPaths.tsx';
import './ProjectIconPicker.css';

const ICON_NAMES: Record<ProjectIconName, () => string> = {
  orbit: () => t('project.icon.orbit'),
  flower: () => t('project.icon.flower'),
  layers: () => t('project.icon.layers'),
  triangle: () => t('project.icon.triangle'),
  asterisk: () => t('project.icon.asterisk'),
  sun: () => t('project.icon.sun'),
  'building-2': () => t('project.icon.building_2'),
  'audio-lines': () => t('project.icon.audio_lines'),
  library: () => t('project.icon.library'),
  aperture: () => t('project.icon.aperture'),
  shapes: () => t('project.icon.shapes'),
  archive: () => t('project.icon.archive'),
  leaf: () => t('project.icon.leaf'),
  compass: () => t('project.icon.compass'),
  anchor: () => t('project.icon.anchor'),
  rocket: () => t('project.icon.rocket'),
  gem: () => t('project.icon.gem'),
  'key-round': () => t('project.icon.key_round'),
  hammer: () => t('project.icon.hammer'),
  'shopping-bag': () => t('project.icon.shopping_bag'),
  truck: () => t('project.icon.truck'),
  palette: () => t('project.icon.palette'),
  camera: () => t('project.icon.camera'),
  'book-open': () => t('project.icon.book_open'),
  globe: () => t('project.icon.globe'),
  heart: () => t('project.icon.heart'),
  flame: () => t('project.icon.flame'),
  mountain: () => t('project.icon.mountain'),
  coffee: () => t('project.icon.coffee'),
  sprout: () => t('project.icon.sprout'),
};
export const iconName = (icon: ProjectIconName) => ICON_NAMES[icon]();

// The icon of the project NAME, at ROOT, changed (#2011): shown at once on every mark of the project, back as it was with
// a word when the Core refuses it or cannot be reached.
export async function pickProjectIcon(root: string, name: string, icon: ProjectIconName) {
  const before = allDomains.get().projectIcons ?? {};
  keepProjectIcons({ ...before, [name]: icon });
  let reason = '';
  try {
    const answer = await api<{ ok?: boolean; error?: string }>('/api/project-icon', { root, icon });
    if (!answer?.ok) reason = answer?.error || t('rail.pin_unknown');
  } catch (error) {
    reason = (error as Error).message;
  }
  if (!reason) return;
  keepProjectIcons({ ...allDomains.get().projectIcons, [name]: before[name] });
  toast(t('project.icon.failed', { reason }), true);
}

// The set, in the project's colour, the one it has ringed.
export function ProjectIconPicker({ name, value, onPick }: { name: string; value: ProjectIconName; onPick: (icon: ProjectIconName) => void }) {
  return (
    <div className="project-icons" role="radiogroup" aria-label={t('project.field.icon')} style={{ '--c': projectColor(name) } as CSSProperties}>
      {PROJECT_ICONS.map((icon) => (
        <button key={icon} type="button" role="radio" aria-checked={icon === value} aria-label={iconName(icon)} title={iconName(icon)} onClick={() => icon !== value && onPick(icon)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{PROJECT_ICON_PATHS[icon]}</svg>
        </button>
      ))}
    </div>
  );
}
