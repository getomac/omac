import { useState } from 'react';
import { PROJECT_ICONS, type ProjectIconName } from '@omac/base/projectIcons.ts';
import type { Demo } from './ds/demos.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import { ProjectIconPicker } from './ProjectIconPicker.tsx';
import { ProjectPicker } from './ProjectPicker.tsx';

const NAMES = ['OMA suite', 'Acme Mobile', 'Hooli', 'Initech', 'Agence', 'Acme Docs', 'Maison Cobalt', 'Vandelay', 'shop-ops', 'Une agence dont le nom dépasse largement la ligne'];

function Chosen() {
  const [icon, setIcon] = useState<ProjectIconName>(PROJECT_ICONS[0]);
  return <ProjectIconPicker name="OMA suite" value={icon} onPick={setIcon} />;
}

function Picked() {
  const [current, setCurrent] = useState('OMA suite');
  return <div style={{ width: 240, display: 'flex' }}><ProjectPicker projects={NAMES} pinned={['Acme Mobile', 'OMA suite']} current={current} onPick={setCurrent} onAll={() => {}} /></div>;
}

export const projectIconDemos: Demo[] = [
  {
    id: 'project-icon', title: 'ProjectIcon',
    note: 'A project\'s mark, the same everywhere (#2011): its icon in its colour, both given by the Core and kept when it is renamed. On a tile in the rail (32) and on the Projects page (40): at rest, waiting on you (a citron dot), open (full). Alone in a list, a menu or a head, 14 to 24 px, where the line already says the state.',
    render: () => (
      <div style={{ display: 'grid', gap: 18 }}>
        {[32, 40].map((size) => (
          <div key={size} className="ds-row">
            {([['at rest', '', false], ['waits on you', 'warn', false], ['open', '', true]] as const).map(([label, status, open]) => (
              <span key={label} className="ds-swatch"><ProjectIcon name="OMA suite" tile size={size} status={status} open={open} labelled /><code>{label} · {size}</code></span>
            ))}
          </div>
        ))}
        <div className="ds-row">{[14, 16, 18, 20, 24].map((size) => <span key={size} className="ds-swatch"><ProjectIcon name="Acme Mobile" size={size} labelled /><code>{size}</code></span>)}</div>
        <div className="ds-row">{NAMES.map((name) => <span key={name} className="ds-swatch"><ProjectIcon name={name} tile labelled /><code>{name.slice(0, 12)}</code></span>)}</div>
      </div>
    ),
  },
  {
    id: 'project-icon-picker', title: 'ProjectIconPicker', note: 'The 30 icons a project can have, in its colour, in its settings; the one it has is ringed, each named for the keyboard and a screen reader.',
    render: () => <Chosen />,
  },
  {
    id: 'project-picker', title: 'ProjectPicker',
    note: 'The project\'s name at the head of its panel opens the workspace\'s others: a search that ignores accents and case, the pinned first, the open one ticked. The arrows move, Enter opens, Escape gives the focus back to the name; « Aucun projet à ce nom » when none matches. At its foot, « Tous les projets » opens their page, reached by the arrows too. The rail\'s grid opens the same menu beside the rail (see Rail). Lines of 44 px under the finger.',
    render: () => <Picked />,
  },
];
