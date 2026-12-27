import type { ReactNode } from 'react';
import { t, tn } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import type { RailProject } from './railProjects.ts';
import type { View } from './types.ts';
import { useShown } from './address.ts';
import { leaveFor } from './ui.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import './SideNav.css';

// The side navigation (App.tsx): the views with what waits on you, every one in sight. Wide, a rail of icons whose names
// come in a bubble on hover (App.tsx, SideTip); on a phone, the drawer's list.

// alert: a dot beside the view's name and in its bubble, e.g. an update of OMAC or a machine behind on the Machines entry (#1292).
export type SideTab = { view: View; name: string; on: boolean; waiting: number; unread?: number; alert?: string; icon?: IconName };

// The view, pure (its demo shows it).
// after: what follows the views in the same list (a phone's drawer: its projects, App.tsx).
export function SideNavView({ tabs, onTab, cockpit = false, after }: { cockpit?: boolean; tabs: SideTab[]; onTab: (view: View) => void; after?: ReactNode }) {
  return (
    <nav id={cockpit ? 'side' : undefined} className="side-nav" aria-label={t('side.label')}>
      {tabs.map(({ view, name, on, waiting, unread, alert, icon }) => (
        <button key={view} className={`side-item${on ? ' on' : ''}`} data-view={view} data-tip={alert ? `${name} · ${alert}` : name} aria-current={on ? 'page' : undefined} onClick={() => onTab(view)}>
          <Glyph name={icon ?? (view as IconName)} />
          <span className="side-name">{name}</span>
          {waiting ? <span className="side-count warn" aria-label={tn('side.waiting', waiting)}>{waiting}</span> : null}
          {unread ? <span className="side-count unread" aria-label={tn('side.unread', unread)}>{unread}</span> : null}
          {alert ? <span className="side-alert dot warn" role="img" aria-label={alert} /> : null}
        </button>
      ))}
      {after}
    </nav>
  );
}

// The navigation wired to the cockpit: the views App.tsx gives, the one shown picked.
// home: the project whose page is open (no view is then); after: SideNavView's.
export function SideNav({ tabs, counts = {}, messages = 0, alerts = {}, name, home = '', after }: { tabs: View[]; counts?: Record<string, number>; messages?: number; alerts?: Partial<Record<View, string>>; name: (view: View) => string; home?: string; after?: ReactNode }) {
  const { view } = useShown();
  return (
    <SideNavView
      cockpit
      tabs={tabs.map((tab) => ({ view: tab, name: name(tab), icon: tab === 'todo' ? ('inbox' as const) : tab === 'mytasks' ? ('backlog' as const) : undefined, on: !home && view === tab, waiting: counts[tab] ?? 0, unread: tab === 'messages' ? messages : 0, alert: alerts[tab] }))}
      onTab={leaveFor}
      after={after}
    />
  );
}

// A phone's drawer, after the views (#1934): every project in the rail's order, the pinned ones first, then the ones opened last; its colour, its name and what goes on in it; one picked opens its page.
export function PhoneProjectsView({ projects, home, onProject }: { projects: RailProject[]; home: string; onProject: (name: string) => void }) {
  if (!projects.length) return null;
  return (
    <>
      <div className="side-label">{t('rail.projects')}</div>
      {projects.map((one) => (
        <button key={one.name} type="button" className={`side-item${one.name === home ? ' on' : ''}`} aria-current={one.name === home ? 'page' : undefined} onClick={() => onProject(one.name)}>
          <ProjectIcon name={one.name} size={18} />
          <span className="side-name">{one.name}</span>
          {one.waiting ? <span className="side-count warn" aria-label={tn('side.waiting', one.waiting)}>{one.waiting}</span> : one.status === 'accent' ? <span className="side-alert dot accent" /> : null}
        </button>
      ))}
    </>
  );
}
