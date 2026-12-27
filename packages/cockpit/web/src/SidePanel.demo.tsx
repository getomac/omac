import { useState } from 'react';
import type { Demo } from './ds/demos.ts';
import { DemoSheet } from './ds/DemoSheet.tsx';
import type { IconName } from './icons.tsx';
import { ProjectIcon } from './ProjectIcon.tsx';
import { PanelContent, PanelGroup, PanelQuiet, PanelRow, PanelToggle } from './SidePanel.tsx';

const FILTERS: { icon: IconName; label: string; count?: number; warn?: boolean }[] = [
  { icon: 'inbox', label: 'Tout', count: 5, warn: true }, { icon: 'agents', label: 'Agents', count: 2 }, { icon: 'decision', label: 'Propositions', count: 3 }, { icon: 'calendar', label: 'Agenda' },
];
const PROJECTS: [string, number][] = [['OMA suite', 3], ['Initech', 2], ['Une agence dont le nom dépasse largement la ligne', 1]];

function ViewPanel({ folded = false, empty = false }: { folded?: boolean; empty?: boolean }) {
  const [filter, setFilter] = useState('Tout');
  const [project, setProject] = useState('');
  return (
    <DemoSheet height={480} folded={folded}>
      <PanelContent title="À traiter">
        {FILTERS.map((one) => <PanelRow key={one.label} {...one} count={empty ? undefined : one.count} on={filter === one.label} onClick={() => setFilter(one.label)} />)}
        <PanelGroup id="demo-projects" label="Par projet">
          {empty ? <PanelQuiet>Rien n'attend dans un projet.</PanelQuiet> : PROJECTS.map(([name, count]) => (
            <PanelRow key={name} lead={<ProjectIcon name={name} size={17} />} label={name} count={count} on={project === name} onClick={() => setProject(project === name ? '' : name)} />
          ))}
        </PanelGroup>
      </PanelContent>
      <div className="view-bar"><PanelToggle /><h1>À traiter</h1></div>
    </DemoSheet>
  );
}

export const sidePanelDemos: Demo[] = [
  {
    id: 'side-panel', title: 'Panel beside the rail',
    note: 'Wide (#2010, docs/mockups/cockpit-iso.html): 300 px beside the rail that show what is open in it, the rail, the panel and the page parted by hairlines. A view sets its own list or filters in it, moved, never copied; a line is a line icon, a name cut to one line (whole in its title) and a quiet count, on light citron when it waits on you; the one open on a veil of ink. A group folds under its label. The week\'s usage at the foot, under a rule, its card on a click. A project\'s panel is in the project home page\'s demos.',
    render: () => <ViewPanel />,
  },
  {
    id: 'side-panel-folded', title: 'Panel beside the rail, folded',
    note: 'Folded by its button, the page takes the whole width and its bar keeps the button that opens it again; the panel\'s content keeps its width while it slides, at once with less motion asked. The fold is kept on the device; an entry of the rail opens the panel again. The Home\'s has its own fold (#2022): folded until you open it there.',
    render: () => <ViewPanel folded />,
  },
  {
    id: 'side-panel-empty', title: 'Panel beside the rail, nothing to list',
    note: 'No count, and a group says it is empty in one quiet line.',
    render: () => <ViewPanel empty />,
  },
];
