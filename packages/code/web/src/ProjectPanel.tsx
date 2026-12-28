// omac — a project's panel beside the rail (#2010, docs/mockups/cockpit-iso.html): its name, that opens the other projects,
// and its pin; « New task »; what waits on a decision; its companion's threads, « New thread » on their label, each with its tasks under way, the tasks of no thread (#2029) and its pages, a group each. It says
// what the home page already reads (HomeData) and asks nothing more. It stays while a page or a task of the project is open.
import { useEffect } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { ProjectSwitch } from '@omac/cockpit/web/ProjectPicker.tsx';
import { PanelContent, PanelGroup, PanelRow } from '@omac/cockpit/web/SidePanel.tsx';
import { openCount } from './Checklist.tsx';
import type { HomeTab } from './homeTab.ts';
import { HomePin, type HomeData } from './ProjectHome.tsx';
import { TaskDrag } from './TaskDrag.tsx';
import { TaskRow } from './ThreadTree.tsx';

const PAGES: { tab: HomeTab; icon: IconName; label: () => string; count: (data: HomeData) => number }[] = [
  { tab: 'checklist', icon: 'backlog', label: () => t('checklist.title'), count: (data) => openCount(data.checklist?.lines) },
  { tab: 'artifacts', icon: 'artifacts', label: () => t('home.artifacts'), count: (data) => data.artifacts.list?.length ?? 0 },
  { tab: 'files', icon: 'folder', label: () => t('home.files'), count: () => 0 },
  { tab: 'repos', icon: 'branch', label: () => t('home.repos'), count: (data) => data.repos.length },
  { tab: 'routines', icon: 'later', label: () => t('home.routines'), count: (data) => data.routines?.length ?? 0 },
  { tab: 'settings', icon: 'settings', label: () => t('home.settings'), count: () => 0 },
];

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export function ProjectPanel({ data, row }: { data: HomeData; row: string }) {
  const { onNewThread } = data;
  const canWrite = !!data.companion;
  // N writes a new thread, out of a field and of a dialog.
  useEffect(() => {
    if (!canWrite) return undefined;
    const keys = (event: KeyboardEvent) => {
      if (event.key !== 'n' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || document.querySelector('[role="dialog"], dialog[open]')) return;
      event.preventDefault();
      onNewThread();
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [canWrite, onNewThread]);
  const decisions = data.decisions.points.length + data.decisions.proposals.length;
  return (
    <PanelContent
      title={data.name}
      head={<ProjectSwitch current={data.name} />}
      tools={<HomePin name={data.name} className="sp-tool" />}
    >
      <TaskDrag>
      <button type="button" className={`sp-new${row === 'launch' ? ' on' : ''}`} aria-current={row === 'launch' ? 'page' : undefined} onClick={data.onLaunch}><Glyph name="plus" /><span>{t('panel.new_task')}</span></button>
      <div className="tt-dim"><PanelRow icon="inbox" label={t('home.decisions')} count={decisions || undefined} warn on={row === 'decisions'} onClick={() => data.onTab('decisions')} /></div>
      <PanelGroup id="threads" label={t('panel.threads')} drop={canWrite ? 'new' : undefined} tools={canWrite ? (
        <>
          <span className="tt-hint">{t('give.create')}</span>
          <button type="button" className={`sp-tool${row === 'new' ? ' on' : ''}`} title={t('panel.new_thread_key')} aria-label={t('panel.new_thread_key')} aria-current={row === 'new' ? 'page' : undefined} onClick={onNewThread}><Glyph name="plus" /></button>
        </>
      ) : null}>
        {data.tree}
      </PanelGroup>
      {/* Empty, it only shows while a task that has a thread is held over the panel. */}
      <div className={`tt-apart${data.apart.length ? '' : ' empty'}`} data-drop="none">
        <PanelGroup id="apart" label={t('panel.apart')} tools={<span className="tt-hint">{t('give.detach')}</span>}>
          {data.apart.length ? null : <p className="tt-apart-none">{t('give.drop_out')}</p>}
          {data.apart.map(({ state, from }) => <TaskRow key={state.task.path} state={state} from={from} on={row === `task:${state.task.path}`} now={data.now} onOpen={() => data.onTask(state.task)} />)}
        </PanelGroup>
      </div>
      <div className="tt-dim-group"><PanelGroup id="project" label={t('home.tab.project')}>
        {PAGES.filter((page) => page.tab !== 'checklist' || data.checklist).map((page) => <PanelRow key={page.tab} icon={page.icon} label={page.label()} count={page.count(data) || undefined} on={row === page.tab} onClick={() => data.onTab(page.tab === 'settings' ? 'project' : page.tab)} />)}
      </PanelGroup></div>
      </TaskDrag>
    </PanelContent>
  );
}
