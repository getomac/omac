import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { domains, launchProjects } from './data.ts';
import { language, t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { runningFor } from './model.ts';
import { isOrchestrator } from './orchestrators.ts';
import { type CardTone, projectCardTasks, type RailProject, railProjects } from './railProjects.ts';
import { createStore, useSelector } from './store.ts';
import { agentWorking, liveStatuses, taskState } from './taskState.ts';
import type { View } from './types.ts';
import { waitingTasks } from './waiting.ts';
import { go } from './address.ts';
import { ui } from './ui.ts';
import { usePinnedNames } from './pins.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import './Rail.css';

// The cockpit's one bar on the left, wide (#1755, #1762, docs/mockups/cockpit-iso.html): omac's logo, the views as the cockpit's
// icons in line, the projects pinned (all of them, filled up to four with those opened last) as tiles of their colour with their
// icon, the only part that scrolls when the screen is short, a grid that opens the
// projects' picker beside the rail (ProjectPicker.tsx, the menu of the project's name), then at the very bottom the foot (usage, search, bell, ⋯, settings)
// and the workspace's avatar. A name and its detail come in a bubble beside the rail, a project's card too, as soon as the
// pointer enters: no wait, no request, no animation. The entry open is on a veil of ink, the
// project open is full, a mark at its left; what it holds shows in the panel beside (SidePanel.tsx, #2010).

export type RailItem = { view: View; name: string; icon: string; on: boolean; count?: number; tone?: 'warn' | ''; sub?: string };

// The time to go from a tile to its card before it closes.
const POP_CLOSE_MS = 150;
const BESIDE = 8;

type Tip = { text: string; sub: string; top: number; left: number };

const railRight = (from: Element) => (from.closest('.rail1')?.getBoundingClientRect().right ?? 0) + BESIDE;

// What goes on in a project, in words: its tile's dot says only that it waits on you.
export const projectGoesOn = (project: RailProject) => (project.waiting ? tn('rail.project.waiting', project.waiting) : project.working ? t('rail.project.working') : t('project.status.quiet'));
const projectLabel = (project: RailProject) => [project.name, project.pinned ? t('rail.pinned') : '', projectGoesOn(project)].filter(Boolean).join(' · ');

// The pin of a project (#1934): pressed when pinned; its title says what a click does.
function PinButton({ project, className, onPin }: { project: RailProject; className: string; onPin: (name: string) => void }) {
  const label = project.pinned ? t('rail.unpin') : t('rail.pin');
  return (
    <button type="button" className={`${className}${project.pinned ? ' on' : ''}`} aria-pressed={project.pinned} aria-label={`${label} · ${project.name}`} title={label} onClick={(event) => { event.stopPropagation(); onPin(project.name); }}>
      <Glyph name="pin" />
    </button>
  );
}

// A project's card (#1771): its companion's state and its tasks under way, given by useRailProjects.
export type CardTask = { path: string; number: string; title: string; tone: CardTone; since: number };
export type ProjectCard = { companion: 'waiting' | 'working' | 'ready'; decisions: number; tasks: CardTask[]; total: number; more: number };
const NO_CARD: ProjectCard = { companion: 'ready', decisions: 0, tasks: [], total: 0, more: 0 };

const companionLine = (card: ProjectCard) =>
  card.companion === 'waiting' ? tn('rail.card.companion.waiting', card.decisions) : card.companion === 'working' ? t('rail.card.companion.working') : t('rail.card.companion.ready');
const COMPANION_TONES = { waiting: 'warn', working: 'accent', ready: 'good' } as const;
const taskTail = (task: CardTask, now: number) =>
  task.tone === 'warn' ? t('rail.card.waits') : task.tone === 'good' ? t('rail.card.ready') : task.since ? runningFor(now / 1000 - task.since) : '';

// The card of a hovered project's tile, beside the rail, level with the tile: its companion, its tasks under way (a click
// opens one), and its home at the foot. It glides from one tile to the next.
function ProjectCardPop({ project, card, anchor, now, onTask, onHome, onPin, onEnter, onLeave }: {
  project: RailProject; card: ProjectCard; anchor: HTMLElement; now: number;
  onTask: (path: string) => void; onHome: () => void; onPin?: (name: string) => void; onEnter: () => void; onLeave: () => void;
}) {
  const pop = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const at = anchor.getBoundingClientRect();
    const height = pop.current?.offsetHeight ?? 0;
    setPlace({ left: railRight(anchor), top: Math.max(BESIDE, Math.min(at.top - 10, innerHeight - height - BESIDE)) });
  }, [anchor, card.tasks.length]);
  return createPortal(
    <div ref={pop} className="rail-card" role="dialog" aria-label={project.name} style={place} onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <div className="rail-card-head">
        <ProjectIcon name={project.name} size={22} />
        <div>
          <b>{project.name}</b>
          <small><i className={`rail-card-dot ${COMPANION_TONES[card.companion]}`} />{companionLine(card)}</small>
        </div>
        {onPin ? <PinButton project={project} className="rail-pin-btn" onPin={onPin} /> : null}
      </div>
      {card.tasks.length ? (
        <>
          <span className="rail-card-label">{t('rail.card.running', { n: card.total })}</span>
          <div className="rail-card-list">
            {card.tasks.map((task) => (
              <button key={task.path} type="button" className="rail-card-task" onClick={() => onTask(task.path)}>
                <i className={`rail-card-dot ${task.tone}`} />
                {task.number ? <span className="rail-card-n">#{task.number}</span> : null}
                <span className="rail-card-title">{task.title}</span>
                <span className={`rail-card-st${task.tone === 'accent' ? '' : ` ${task.tone}`}`}>{taskTail(task, now)}</span>
              </button>
            ))}
            {card.more > 0 ? <div className="rail-card-more">{tn('rail.card.more', card.more)}</div> : null}
          </div>
        </>
      ) : <div className="rail-card-empty">{t('rail.card.none')}</div>}
      <button type="button" className="rail-card-foot" onClick={onHome}>{t('rail.card.open')} <span aria-hidden="true">→</span></button>
    </div>,
    document.body,
  );
}

// A tile's own menu, on a right click where the pointer is: pin or unpin it.
function TileMenu({ project, x, y, onPin, onClose }: { project: RailProject; x: number; y: number; onPin: (name: string) => void; onClose: () => void }) {
  useEffect(() => {
    const close = (event: Event) => (event instanceof KeyboardEvent ? event.key === 'Escape' && onClose() : !(event.target as Element).closest?.('.rail-tile-menu') && onClose());
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  return createPortal(
    <div className="rail-pop rail-tile-menu" role="menu" aria-label={project.name} style={{ left: x, top: Math.min(y, innerHeight - 60) }}>
      <button type="button" role="menuitem" autoFocus className="rail-pop-row" onClick={() => { onClose(); onPin(project.name); }}>
        <Glyph name="pin" />
        <span className="rail-pop-name">{project.pinned ? t('rail.unpin') : t('rail.pin')}</span>
      </button>
    </div>,
    document.body,
  );
}

// The view, pure (its demo shows it; no card while the projects' picker is open in its place): $all the grid after the projects, $top omac's logo, $foot the buttons after the projects, $bottom the workspace's
// avatar at the very bottom.
export function RailView({ items, tiles, cards = {}, current, now, all, top, foot, bottom, onView, onProject, onTask, onPin }: {
  items: RailItem[]; tiles: RailProject[]; cards?: Record<string, ProjectCard>; current: string; now: number;
  all?: ReactNode; top?: ReactNode; foot?: ReactNode; bottom?: ReactNode; onView: (view: View) => void; onProject: (name: string) => void; onTask?: (path: string) => void;
  onPin?: (name: string) => void;
}) {
  const [tip, setTip] = useState<Tip | null>(null);
  const [tileMenu, setTileMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  const [cardAt, setCardAt] = useState<{ name: string; anchor: HTMLElement } | null>(null);
  const cardClose = useRef(0);
  const hovered = useRef<Element | null>(null);
  const openTile = useRef<HTMLButtonElement>(null);
  useEffect(() => () => window.clearTimeout(cardClose.current), []);
  useEffect(() => { openTile.current?.scrollIntoView({ block: 'nearest' }); }, [current, tiles.length]);
  const hide = () => {
    hovered.current = null;
    setTip(null);
  };
  const show = (item: HTMLElement) => {
    if (item.matches('.open, [aria-expanded="true"], .quota-dock:focus-visible')) return;
    const rect = item.getBoundingClientRect();
    setTip({ text: item.dataset.tip ?? '', sub: item.dataset.sub ?? '', top: rect.top + rect.height / 2, left: railRight(item) });
  };
  const over = (event: React.SyntheticEvent) => {
    const item = (event.target as Element).closest<HTMLElement>('[data-tip]');
    if (item === hovered.current) return;
    hide();
    if (!item) return;
    hovered.current = item;
    leaveCard(0);
    show(item);
  };
  const enterTile = (name: string, anchor: HTMLElement) => {
    if (anchor.closest('.rail-projs')?.querySelector('[aria-expanded="true"]')) return;
    holdCard();
    setCardAt({ name, anchor });
  };
  const leaveCard = (wait = POP_CLOSE_MS) => {
    window.clearTimeout(cardClose.current);
    if (wait) cardClose.current = window.setTimeout(() => setCardAt(null), wait);
    else setCardAt(null);
  };
  const holdCard = () => window.clearTimeout(cardClose.current);
  const pickProject = (name: string) => {
    leaveCard(0);
    hide();
    onProject(name);
  };
  const pickTask = (path: string) => {
    leaveCard(0);
    onTask?.(path);
  };
  const cardProject = cardAt ? tiles.find((project) => project.name === cardAt.name) : undefined;
  const menuProject = tileMenu ? tiles.find((project) => project.name === tileMenu.name) : undefined;
  return (
    <nav className="rail1" aria-label={t('side.label')} onPointerOver={(event) => { if (event.pointerType !== 'touch') over(event); }} onFocus={over} onPointerLeave={hide} onBlur={hide} onClick={hide}>
      <div className="rail-sec">
        {top}
        <div className="rail-grp">
          {items.map(({ view, name, icon, on, count, tone, sub }) => (
            <button key={view} type="button" className={`rail-i${on ? ' on' : ''}`} data-view={view} data-tip={name} data-sub={sub || undefined} aria-label={sub ? `${name} · ${sub}` : name} aria-current={on ? 'page' : undefined} onClick={() => onView(view)}>
              <Glyph name={icon} />
              {count ? <em className={`rail-b${tone ? ` ${tone}` : ''}`}>{count}</em> : null}
            </button>
          ))}
        </div>
      </div>
      {tiles.length ? (
        <div className="rail-grp rail-projs" role="group" aria-label={t('rail.projects')}>
          <div className="rail-tiles">
            {tiles.map((project) => {
              const menu = onPin ? (event: React.MouseEvent) => { event.preventDefault(); leaveCard(0); hide(); setTileMenu({ name: project.name, x: event.clientX, y: event.clientY }); } : undefined;
              return (
                <button key={project.name} ref={project.name === current ? openTile : undefined} type="button" className={`rail-pj${project.name === current ? ' cur' : ''}`} aria-label={projectLabel(project)} aria-current={project.name === current ? 'page' : undefined} onPointerEnter={(event) => { if (event.pointerType !== 'touch') enterTile(project.name, event.currentTarget); }} onPointerLeave={() => leaveCard()} onClick={() => pickProject(project.name)} onContextMenu={menu}>
                  <ProjectIcon name={project.name} tile size={32} open={project.name === current} status={project.status} />
                </button>
              );
            })}
          </div>
          {all}
        </div>
      ) : null}
      <div className="rail-sec">
        <div className="rail-grp rail-foot">{foot}</div>
        {bottom}
      </div>
      {tip ? (
        <span key={`${tip.text}-${tip.top}`} className="rail-tip" role="tooltip" style={{ top: tip.top, left: tip.left }}>
          {tip.text}
          {tip.sub ? <small>{tip.sub}</small> : null}
        </span>
      ) : null}
      {cardAt && cardProject && !tileMenu ? <ProjectCardPop project={cardProject} card={cards[cardProject.name] ?? NO_CARD} anchor={cardAt.anchor} now={now} onTask={pickTask} onHome={() => pickProject(cardProject.name)} onPin={onPin} onEnter={holdCard} onLeave={() => leaveCard()} /> : null}
      {tileMenu && menuProject && onPin ? <TileMenu project={menuProject} x={tileMenu.x} y={tileMenu.y} onPin={onPin} onClose={() => setTileMenu(null)} /> : null}
    </nav>
  );
}

// When each project's page was last opened (ms, by its name), kept in this browser.
const OPENED_KEY = 'omac.rail.opened';
const readOpened = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(OPENED_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
};
export const railOpened = createStore<Record<string, number>>(readOpened());

export function noteOpened(name: string, at = Date.now()) {
  if (!name) return;
  railOpened.set({ [name]: at });
  try {
    localStorage.setItem(OPENED_KEY, JSON.stringify(railOpened.get()));
  } catch {}
}

// The rail's projects from the state: the workspace's projects, each with how many of its agents wait on you and
// whether one works, and the card its tile shows on hover.
const present = (value: string | undefined) => (value && value !== '-' ? value : '');
export const openCardTask = (path: string) => go({ task: path, item: null });
export function useRailProjects(current: string) {
  const tasks = useSelector(domains, (state) => state.tasks);
  const rows = useSelector(domains, (state) => state.projects);
  const moves = useSelector(ui, (state) => state.moves);
  const lives = useSelector(liveStatuses, (state) => state);
  const opened = useSelector(railOpened, (state) => state);
  const pinned = usePinnedNames();
  useEffect(() => noteOpened(current), [current]);
  return useMemo(() => {
    const waiting = new Map<string, number>();
    for (const task of waitingTasks(tasks, { moves })) waiting.set(task.project, (waiting.get(task.project) ?? 0) + 1);
    const names = [...new Set(launchProjects().map((one) => one.project))];
    const projects = names.map((name) => ({ name, waiting: waiting.get(name) ?? 0, working: tasks.some((task) => task.project === name && agentWorking(task, lives)) }));
    const states = tasks.map((task) => taskState(task, { moves, live: lives[task.path] }));
    const cards: Record<string, ProjectCard> = {};
    for (const { name, waiting: decisions } of projects) {
      const { lines, total, more } = projectCardTasks(states, name);
      const companion = tasks.find((task) => task.project === name && isOrchestrator(task) && task.stage !== 'cleanup');
      cards[name] = {
        companion: decisions ? 'waiting' : companion && agentWorking(companion, lives) ? 'working' : 'ready', decisions, total, more,
        tasks: lines.map(({ state: { task }, tone }) => ({ path: task.path, number: present(task.issue), title: task.title || task.branch || task.path, tone, since: Number(task.since || 0) })),
      };
    }
    return { ...railProjects(projects, opened, current, pinned), cards };
  }, [tasks, rows, moves, lives, opened, current, pinned]);
}
