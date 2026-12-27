import type { Demo } from './ds/demos.ts';
import { railProjects } from './railProjects.ts';
import { PhoneProjectsView, SideNavView } from './SideNav.tsx';
import { select } from './ui.ts';

const TABS = [
  { view: 'agents' as const, name: 'Agents', on: true, waiting: 2 },
  { view: 'dashboard' as const, name: 'Dashboard', on: false, waiting: 0 },
  { view: 'messages' as const, name: 'Inbox', on: false, waiting: 0, unread: 3 },
  { view: 'backlog' as const, name: 'Backlog', on: false, waiting: 0 },
  { view: 'machines' as const, name: 'Machines', on: false, waiting: 0, alert: 'OMAC can be updated' },
  { view: 'journal' as const, name: 'Journal', on: false, waiting: 0 },
  { view: 'settings' as const, name: 'Settings', on: false, waiting: 0 },
];

// A phone's drawer with its projects: Acme Mobile and Hooli pinned lead, then the ones opened last (#1934).
const PROJECTS = railProjects(
  [['Atelier', 5, false], ['OMA suite', 0, true], ['Agence', 0, false], ['Acme Mobile', 0, false], ['Hooli', 0, false], ['O-ZE', 0, false]].map(([name, waiting, working]) => ({ name: name as string, waiting: waiting as number, working: working as boolean })),
  { Atelier: 6, 'OMA suite': 5, Agence: 4, 'O-ZE': 1 }, 'Atelier', ['Acme Mobile', 'Hooli'],
);

export const sideNavDemos: Demo[] = [
  {
    id: 'sidenav', title: 'SideNav',
    note: 'The cockpit\'s navigation: every view, none folded. What waits on you is a small orange number, the Inbox\'s unread a blue one, the Machines a dot when something is to update. Wide, it is a rail of icons (#side-col.rail): the counts fold into a dot on the icon\'s corner, and the name comes in a bubble on hover that slides down into place (App.tsx, SideTip). The open view is picked by its background.',
    render: () => (
      <div className="ds-side">
        <SideNavView tabs={TABS} onTab={() => select('')} />
      </div>
    ),
  },
  {
    id: 'sidenav-projects', title: 'SideNav · projects',
    note: 'A phone\'s drawer after its views: every project in the rail\'s order, the pinned ones first, then the ones opened last; an orange number when an agent waits on you, a blue dot when one works.',
    render: () => (
      <div className="ds-side">
        <SideNavView tabs={TABS.slice(0, 3)} onTab={() => select('')} after={<PhoneProjectsView projects={[...PROJECTS.tiles, ...PROJECTS.others]} home="Atelier" onProject={() => select('')} />} />
      </div>
    ),
  },
];
