import type { CSSProperties } from 'react';
import { domains } from './data.ts';
import { projectColor, projectIcon } from './model.ts';
import { PROJECT_ICON_PATHS } from './projectIconPaths.tsx';
import type { RailStatus } from './railProjects.ts';
import { useSelector } from './store.ts';
import './ProjectIcon.css';

// A project's mark, the same everywhere (#2011): the icon the Core keeps for it, in its colour. Alone in a list, a menu or
// a head, beside its name; on a TILE in the rail and on the Projects page, where a dot says that it waits on you (STATUS,
// railStatus's) and the project OPEN fills it. LABELLED: its name is not written beside it, so the mark says it. What goes
// on in it is said in words by whoever holds the tile.
export function ProjectIcon({ name, tile = false, size = tile ? 40 : 18, open = false, status = '', labelled = false }: {
  name: string; tile?: boolean; size?: number; open?: boolean; status?: RailStatus; labelled?: boolean;
}) {
  useSelector(domains, (state) => state.projectIcons);
  useSelector(domains, (state) => state.projectColors);
  const says = labelled ? { role: 'img', 'aria-label': name } : { 'aria-hidden': true };
  return (
    <span className={`project-icon${tile ? ' on-tile' : ''}${open ? ' full' : ''}`} style={{ '--c': projectColor(name), '--s': `${size}px` } as CSSProperties} title={labelled ? name : undefined} {...says}>
      <svg viewBox="0 0 24 24">{PROJECT_ICON_PATHS[projectIcon(name)]}</svg>
      {tile && status === 'warn' ? <i /> : null}
    </span>
  );
}
