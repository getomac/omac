import { type CSSProperties, useEffect, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { allDomains, currentWorkspace, showWorkspace, workspacePick } from './data.ts';
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { useFloating } from './PickMenu.tsx';
import { useSelector } from './store.ts';
import { leaveFor, selectItem } from './ui.ts';
import { waitingItems } from './waiting.ts';
import { elsewhere, workspaceById, workspaceInitial, type WorkspaceInfo, type Workspaces } from './workspace.ts';
import './WorkspacePicker.css';

// The workspace picker at the head of the side navigation (#1679): the avatar of the workspace shown (its colour, its
// initial), wide alone in the rail with its name in the bubble, on a phone with its name in the drawer. Pressed, the
// workspaces float in a menu, each with what waits on you in it; a dot on the avatar says something waits in another.

export const avatarStyle = (workspace: Pick<WorkspaceInfo, 'color'>): CSSProperties => ({ '--workspace': `var(--project-${workspace.color % 15})` }) as CSSProperties;

export function WorkspaceAvatar({ workspace, size = 'md' }: { workspace: Pick<WorkspaceInfo, 'name' | 'color'>; size?: 'sm' | 'md' }) {
  return <span className={`workspace-avatar ${size}`} style={avatarStyle(workspace)} aria-hidden="true">{workspaceInitial(workspace.name)}</span>;
}

type ViewProps = {
  workspaces: WorkspaceInfo[];
  current: string;
  waiting: Record<string, number>;
  onPick: (id: string) => void;
  onAdd: () => void;
  onSettings: () => void;
};

// The view, pure (its demo shows it).
export function WorkspacePickerView({ workspaces, current, waiting, onPick, onAdd, onSettings }: ViewProps) {
  const [open, setOpen] = useState(false);
  const { place, toggle, menu, hide } = useFloating(open, () => setOpen(false), String(workspaces.length));
  const shown = workspaces.find((one) => one.id === current) ?? workspaces[0];
  const others = Object.entries(waiting).filter(([id]) => id !== current).reduce((sum, [, n]) => sum + n, 0);
  if (!shown) return null;
  const tip = others ? `${shown.name} · ${tn('workspace.waiting_elsewhere', others)}` : shown.name;
  return (
    <div className={`workspace-picker${open ? ' open' : ''}`}>
      <button
        ref={toggle}
        type="button"
        className="workspace-toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('workspace.label', { name: shown.name })}
        data-tip={tip}
        onClick={(event) => {
          event.stopPropagation();
          flushSync(() => {
            hide();
            setOpen(!open);
          });
        }}
      >
        <WorkspaceAvatar workspace={shown} />
        <span className="workspace-name">{shown.name}</span>
        {others ? <span className="workspace-dot dot warn" role="img" aria-label={tn('workspace.waiting_elsewhere', others)} /> : null}
        <Glyph name="chevron" className="workspace-chevron" />
      </button>
      {open
        ? createPortal(
            <div ref={menu} className="more-menu pick-menu workspace-menu" role="menu" aria-label={t('workspace.menu')} style={place} onClick={() => setOpen(false)}>
              <span className="pick-group" role="presentation">{t('workspace.menu')}</span>
              {workspaces.map((one) => (
                <button key={one.id} type="button" role="menuitemradio" aria-checked={one.id === current} onClick={() => onPick(one.id)}>
                  <WorkspaceAvatar workspace={one} size="sm" />
                  <span className="pick-label">{one.name}</span>
                  {waiting[one.id] ? <span className="side-count warn" aria-label={tn('side.waiting', waiting[one.id])}>{waiting[one.id]}</span> : null}
                  {one.id === current ? <Glyph name="check" className="pick-check" /> : null}
                </button>
              ))}
              <span className="workspace-rule" role="separator" />
              <button type="button" role="menuitem" onClick={onAdd}>
                <Glyph name="plus" />
                <span className="pick-label">{t('workspace.add')}</span>
              </button>
              <button type="button" role="menuitem" onClick={onSettings}>
                <Glyph name="settings" />
                <span className="pick-label">{t('workspace.settings')}</span>
              </button>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

// What waits on you in each workspace: the tasks and the reviews of Needs you, counted by their project's workspace.
const waitingByWorkspace = (workspaces: Workspaces, tasks: Parameters<typeof waitingItems>[0], reviews: Parameters<typeof waitingItems>[1]) => {
  const rows = waitingItems(tasks, reviews).map((item) => ({ root: item.kind === 'task' ? item.task.root : item.review.root }));
  return elsewhere(rows, workspaces, '\u0000');
};

const openWorkspaces = (adding: boolean) => {
  leaveFor('settings');
  selectItem('omac', adding ? 'workspaces-new' : 'workspaces');
};

// The picker wired to the cockpit, Travail alone until another workspace is added from its menu.
export function WorkspacePicker() {
  const workspaces = useSelector(allDomains, (state) => state.workspaces);
  const tasks = useSelector(allDomains, (state) => state.tasks);
  const reviews = useSelector(allDomains, (state) => state.reviews);
  useSelector(workspacePick, (state) => state.picked);
  useEffect(() => {
    const name = workspaces.list.length > 1 ? workspaceById(workspaces, currentWorkspace()).name : '';
    document.title = name ? `OMAC · ${name}` : 'OMAC';
  });
  const current = currentWorkspace();
  return (
    <WorkspacePickerView
      workspaces={workspaces.list}
      current={current}
      waiting={waitingByWorkspace(workspaces, tasks, reviews)}
      onPick={showWorkspace}
      onAdd={() => openWorkspaces(true)}
      onSettings={() => openWorkspaces(false)}
    />
  );
}
