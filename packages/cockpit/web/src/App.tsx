import { type FormEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { setAppPushBadge } from './nativePush.ts';
import { focusDraft } from './viewport.ts';
import { followSwipeBack } from './swipeBack.ts';
import { Glyph, type IconName } from './icons.tsx';
import { session, signIn } from './api.ts';
import { Button } from './Button.tsx';
import { Toast } from './Toast.tsx';
import { AskDialog } from './Ask.tsx';
import { useWide } from './Items.tsx';
import { EXTENSION, hasView, settingsTab, useViewCounts, viewList } from './extend.tsx';
import { PanelGrip } from './PanelGrip.tsx';
import { SecretDialog } from './Secret.tsx';
import { domains, link } from './data.ts';
import { bench } from './bench.ts';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { t, tn } from './i18n.ts';
import { MachinesList, useMachinesAlert } from './Machines.tsx';
import { lazyPart } from './lazyPart.tsx';
import { useUnreadMessages } from './Messages.tsx';
import { TodoView, todoUi, useTodoCount } from './Todo.tsx';
import { HomeView } from './Home.tsx';
import { SideNav } from './SideNav.tsx';
import { WorkspacePicker } from './WorkspacePicker.tsx';
import { followNavSwipe } from './navSwipe.ts';
import { QuotaDock } from './QuotaCard.tsx';
import { SettingsList } from './SettingsList.tsx';
import { SETTINGS_KINDS, loadSettings, settings } from './settings.ts';
import { ASKED_EVENT, type Asked, askedHash, initialAsked, taskPathOf } from './shell.ts';
import { noticeMoments, useBump } from './moments.ts';
import { useSelector } from './store.ts';
import { HealthPanel } from './Health.tsx';
import { HealthPage, QuotaView, SystemPanel } from './System.tsx';
import { JobsButton, JobsPanel, TopButtons, UsagePanel, useTopLife } from './Top.tsx';
import { ProjectSwitch } from './ProjectPicker.tsx';
import { openCardTask, type RailItem, RailView, useRailProjects } from './Rail.tsx';
import { PhoneProjectsView } from './SideNav.tsx';
import { togglePin } from './pins.ts';
import { PALETTE_KEY, openPalette } from './CommandPalette.tsx';
import { health } from './panels.ts';
import { useTick } from './hooks.ts';
import type { View } from './types.ts';
import { go, navigateAs, useShown } from './address.ts';
import { COLUMN_VIEWS, SYSTEM_VIEWS, isHealth, isKnownView, panelOf, panesOf, shownOf, type SidePanel } from './route.ts';
import { keeper, readFolded, writeFolded } from './panelWidth.ts';
import { PanelScope, PanelSheet } from './SidePanel.tsx';
import { back, leaveFor, openPanel, openProject, openProjects, select, selectItem, setQuery, ui } from './ui.ts';
import { useSubagentPoll } from './subagents.ts';
import { useWorkListPoll } from './worklists.ts';
import { isSettingsAddress, settingsCatalog } from './settingsCatalog.ts';
import { CommandPalette, type PaletteCommand } from './CommandPalette.tsx';
import { countsOf } from './waiting.ts';
import { openNext } from './waitingOpen.ts';

const JournalList = lazyPart(() => import('./Journal.tsx').then((loaded) => loaded.JournalList));
const MailboxList = lazyPart(() => import('./Mailbox.tsx').then((loaded) => loaded.MailboxList));

const TAB_VIEWS: View[] = ['home', 'agents', 'dashboard', 'mytasks', 'todo', 'messages', 'backlog'];

const viewName = (view: string) =>
  ({ home: t('view.home'), dashboard: t('view.dashboard'), agents: t('view.agents'), settings: t('top.settings'), todo: t('view.todo'), mytasks: t('view.mytasks'), backlog: t('view.backlog'), journal: t('view.journal'), machines: t('view.machines'), quota: t('view.quota'), messages: t('view.messages'), project: t('side.projects') })[view] ?? view;

// What the product says is wrong besides the link (extend.tsx, linkProblems), one line.
const linkProblems = (state: Record<string, unknown>) => EXTENSION.linkProblems.map((problem) => problem(state)).filter(Boolean).join(' ');

function Live() {
  const online = useSelector(link, (state) => state.online);
  const unreached = useSelector(link, (state) => state.unreached);
  const beat = useSelector(domains, (state) => state.beat);
  const github = useSelector(domains, (state) => linkProblems(state as unknown as Record<string, unknown>));
  const watched = !online ? 'off' : beat != null && beat < 15 ? 'live' : 'stale';
  const state = watched === 'live' && github ? 'stale' : watched;
  const offline = !online && (unreached || navigator.onLine === false);
  const title = offline
    ? t('live.offline_title')
    : !online ? t('live.reconnecting_title')
    : beat == null ? t('live.no_watch_title')
    : beat < 15 ? github || t('live.live_title')
    : t('live.stale_title', { seconds: beat });
  const label = offline
    ? t('live.offline')
    : watched === 'off' ? t('live.reconnecting')
    : watched === 'live' ? (github ? t('live.github_failed') : t('live.live'))
    : beat == null ? t('live.no_watch')
    : t('live.stale', { seconds: beat });
  return (
    <div className="brand" role="button" tabIndex={0} title={t('top.back_to_home')} onClick={() => leaveFor('home')}>
      <span className="logo" aria-hidden="true" />
      omac
      <span className="live-state" title={title}>
        <span id="live" className={`dot ${state}`} />
        <span id="live-label" className={`live-label ${state}`}>
          {label}
        </span>
      </span>
    </div>
  );
}


// On a narrow screen, a row above the list for what the product puts there (a search, a new item: extend.tsx, phoneRow).
function FilterRow() {
  const view = useShown().view;
  const row = EXTENSION.phoneRow(view);
  if (!row) return null;
  return <div id="filter-row">{row}</div>;
}

function ViewHead() {
  const view = useShown().view;
  const wide = useWide();
  const actions = EXTENSION.viewActions(view, wide);
  if (!actions) return null;
  return (
    <div className="list-actions view-head">
      {wide ? <h1>{viewName(view)}</h1> : null}
      {actions}
    </div>
  );
}

function useTabs(counts: ReturnType<typeof countsOf>) {
  const messages = useUnreadMessages();
  const todo = useTodoCount();
  return { tabs: TAB_VIEWS.filter((name) => name in LISTS || hasView(name)), counts: { ...counts, messages, todo } };
}

// Wide, the side navigation is the rail (Rail.tsx, #1755) and, beside it, the panel of what is open in it (SidePanel.tsx,
// #2010): the views, the projects opened last, then the pool's quota (while no panel says the week's usage), the search, the jobs' bell, the ⋯ of the System and the settings, the workspace's avatar at the
// very bottom. Hovered, each says its name in a bubble; the jobs' panel and the quota's card open on a click (#1762).

// The jobs' panel opens level with its icon: its bottom on the icon's (--foot-panel-bottom, app.css).
function usePanelAtIcon() {
  const panel = useSelector(ui, (state) => state.panel);
  useLayoutEffect(() => {
    const icon = panel ? document.querySelector(`#side-col #${panel}`) : null;
    if (!icon) return;
    const bottom = Math.max(8, Math.round(window.innerHeight - icon.getBoundingClientRect().bottom));
    document.documentElement.style.setProperty('--foot-panel-bottom', `${bottom}px`);
  }, [panel]);
}

// The rail's views, in the mockup's order: To do counts what waits on you (orange), To read its unread. The
// Backlog is reached by Ctrl K.
const RAIL_VIEWS: { view: View; icon: IconName }[] = [
  { view: 'home', icon: 'home' },
  { view: 'agents', icon: 'agents' },
  { view: 'mytasks', icon: 'backlog' },
  { view: 'todo', icon: 'inbox' },
  { view: 'messages', icon: 'messages' },
];

// The ⋯ at the rail's foot: the System panel and its pages (System.tsx), from the machines; a dot when the health or a
// machine asks for a look.
function SystemButton({ on, onOpen }: { on: boolean; onOpen: () => void }) {
  const machinesAlert = useMachinesAlert();
  const level = useSelector(health, (state) => state.data?.worst?.level ?? 'ok');
  const dot = level === 'bad' ? 'bad' : level === 'warn' || machinesAlert ? 'warn' : '';
  return (
    <button id="rail-system" type="button" className={`rail-i${on ? ' on' : ''}`} data-tip={t('rail.system')} data-sub={machinesAlert || t('rail.system_sub')} aria-label={`${t('rail.system')} · ${machinesAlert || t('rail.system_sub')}`} aria-current={on ? 'page' : undefined} onClick={onOpen}>
      <Glyph name="more" />
      {dot ? <em className={`rail-d ${dot}`} /> : null}
    </button>
  );
}

// The detail of a view's bubble: the agents alive and those waiting on you, what is to do, what is unread.
function railSub(view: View, { alive, waiting, todo, unread }: { alive: number; waiting: number; todo: number; unread: number }) {
  if (view === 'agents') return [alive ? tn('rail.alive', alive) : '', waiting ? tn('side.waiting', waiting) : ''].filter(Boolean).join(' · ');
  if (view === 'home') return t('rail.home_sub');
  if (view === 'mytasks') return t('rail.mytasks_sub');
  if (view === 'todo') return todo ? tn('side.waiting', todo) : '';
  if (view === 'messages') return unread ? tn('side.unread', unread) : '';
  return '';
}

// The rail's entries: on a project's page (/agents?item=home:LABEL, #1752) or one of its tasks, its tile is the entry
// open, no view is. A press on an entry opens the panel again (UNFOLD), the
// Home's apart: it has none, and leaves the others' fold as it is (#2044).
function WideSide({ counts: allCounts, panel, folded, unfold }: { counts: ReturnType<typeof countsOf>; panel: SidePanel | null; folded: boolean; unfold: () => void }) {
  usePanelAtIcon();
  const { view, project } = useShown();
  const { counts } = useTabs(allCounts);
  const home = panel?.kind === 'project' ? panel.project : view === 'project' ? project : '';
  const open = (action: () => void) => {
    unfold();
    action();
  };
  const { tiles, cards } = useRailProjects(home);
  useTick(60_000);
  const now = Date.now();
  const shownTab = home ? '' : view;
  const items: RailItem[] = RAIL_VIEWS.filter(({ view: tab }) => tab in LISTS || hasView(tab)).map(({ view: tab, icon }) => ({
    view: tab, icon, name: viewName(tab), on: shownTab === tab,
    count: tab === 'todo' ? counts.todo : tab === 'messages' ? counts.messages : 0, tone: tab === 'todo' ? 'warn' : '',
    sub: railSub(tab, { alive: allCounts.alive, waiting: allCounts.waiting, todo: counts.todo, unread: counts.messages }),
  }));
  return (
    <aside id="side-col" className="rail">
      <RailView
        items={items}
        tiles={tiles}
        cards={cards}
        current={home}
        now={now}
        top={<span className="logo" role="img" aria-label="omac" />}
        all={<ProjectSwitch rail on={!home && view === 'project'} current={home} onPick={(name) => open(() => openProject(name))} onAll={() => open(() => openProjects())} />}
        bottom={<WorkspacePicker />}
        onView={(tab) => (tab === 'home' || tab === 'mytasks' ? leaveFor(tab) : open(() => leaveFor(tab)))}
        onProject={(name) => open(() => openProject(name))}
        onTask={openCardTask}
        onPin={(name) => void togglePin(name)}
        foot={
          <>
            {/* The panel's foot says it while it is open; its place is kept, so that nothing moves as the panel folds. */}
            <span className={`rail-quota${panel && !folded ? ' off' : ''}`}><QuotaDock beside /></span>
            <button id="palette" type="button" className="rail-i" data-tip={t('rail.search')} data-sub={PALETTE_KEY} aria-label={`${t('palette.title')} · ${PALETTE_KEY}`} onClick={openPalette}>
              <Glyph name="search" />
            </button>
            <JobsButton rail />
            <SystemButton on={!home && SYSTEM_VIEWS.includes(view)} onOpen={() => open(() => leaveFor('machines'))} />
            <button type="button" className={`rail-i${view === 'settings' ? ' on' : ''}`} data-tip={viewName('settings')} aria-label={viewName('settings')} aria-current={view === 'settings' ? 'page' : undefined} onClick={() => open(() => leaveFor('settings'))}>
              <Glyph name="settings" />
            </button>
          </>
        }
      />
    </aside>
  );
}

// The side navigation's views, then the Machines (with a dot when
// OMAC or a machine is to update, #1292), the Journal and the Settings.
function Side({ counts: allCounts }: { counts: ReturnType<typeof countsOf> }) {
  const { tabs, counts } = useTabs(allCounts);
  const machinesAlert = useMachinesAlert();
  const viewCounts = useViewCounts();
  const { view, project, item } = useShown();
  const home = item?.kind === 'home' ? item.id : view === 'project' ? project : '';
  // The bar at the bottom already has the Home, the Agents, the Projects and To do: the drawer keeps the rest.
  const rest = [...tabs, 'machines', 'journal', 'settings'].filter((tab) => !PHONE_TABS.some((one) => one.view === tab)) as View[];
  return <SideNav tabs={rest} counts={{ ...viewCounts, todo: counts.todo }} messages={counts.messages} alerts={{ machines: machinesAlert }} name={viewName} home={home} after={<PhoneProjects home={home} />} />;
}

// A phone has no rail: the drawer lists every project under the views, in the rail's order (SideNav.tsx).
function PhoneProjects({ home }: { home: string }) {
  const { tiles, others } = useRailProjects(home);
  return <PhoneProjectsView projects={[...tiles, ...others]} home={home} onProject={openProject} />;
}

// Neither the rail nor a phone has a live dot in sight to say the link is lost: a pill at the top of the screen says it while it lasts,
// as when the settings read in the background did not get through and are tried again (#1973).
function LinkPill() {
  const online = useSelector(link, (state) => state.online);
  const unreached = useSelector(link, (state) => state.unreached);
  const retrying = useSelector(settings, (state) => state.retrying);
  if (online && !retrying) return null;
  const offline = (!online && unreached) || navigator.onLine === false;
  return (
    <div id="link-pill" role="status">
      <span className="dot off" />
      {offline ? t('live.offline') : t('live.reconnecting')}
    </div>
  );
}

// A phone's navigation: a round fixed at the bottom right (an orange dot when something waits on you) that slides the
// page aside to show the side navigation under it at the left (the page veiled), the small buttons and the pool's quota
// at its foot. A view or a
// button picked closes it, as the veil, the round again or Escape do.
// A task or an item open ($cardOpen) takes the screen: no round over it.
function PhoneNav({ counts, cardOpen }: { counts: ReturnType<typeof countsOf>; cardOpen: boolean }) {
  const open = useSelector(ui, (state) => state.navOpen);
  const view = useShown().view;
  const { counts: shown } = useTabs(counts);
  const panel = useSelector(ui, (state) => state.panel);
  const close = () => ui.set({ navOpen: false });
  const drawer = useRef<HTMLDivElement>(null);
  const veil = useRef<HTMLDivElement>(null);
  // A swipe to the right opens it, to the left closes it (navSwipe.ts).
  useEffect(() => (drawer.current && veil.current ? followNavSwipe(drawer.current, veil.current, () => ui.get().navOpen, (navOpen) => ui.set({ navOpen })) : undefined), []);
  // A view picked or a panel opened from its foot closes it.
  useEffect(() => close(), [view]);
  useEffect(() => {
    if (panel) close();
  }, [panel]);
  // Open, it stands over everything, the Dashboard's rounds too (`body.nav-open`).
  useEffect(() => {
    document.body.classList.toggle('nav-open', open);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && close();
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open]);
  return (
    <>
      <div id="nav-veil" ref={veil} className={open ? 'open' : undefined} onClick={close} />
      <LinkPill />
      <div id="nav-drawer" ref={drawer} className={open ? 'open' : undefined} aria-hidden={!open} onClick={(event) => (event.target as Element).closest('button:not(.quota-switch):not(.workspace-toggle)') && close()}>
        <div className="nav-brand">
          <Live />
        </div>
        <WorkspacePicker />
        <Side counts={counts} />
        {/* Remounted at each opening, so the quota's card starts closed. */}
        <div className="nav-foot" key={String(open)}>
          <QuotaDock />
          <div id="top-actions">
            <TopButtons />
          </div>
        </div>
      </div>
      {cardOpen ? null : <PhoneTabs counts={shown} open={open} />}
    </>
  );
}

// A phone's bar at the bottom (#1455): the Agents, To do and To read, each with what waits on you, then the menu
// opening the rest of the navigation.
const PHONE_TABS: { view: View; icon: IconName; name: () => string }[] = [
  { view: 'home', icon: 'home', name: () => t('view.home') },
  { view: 'agents', icon: 'agents', name: () => t('view.agents') },
  { view: 'project', icon: 'folder', name: () => t('side.projects') },
  { view: 'mytasks', icon: 'backlog', name: () => t('view.mytasks') },
  { view: 'todo', icon: 'inbox', name: () => t('view.todo') },
];

function PhoneTabs({ counts, open }: { counts: ReturnType<typeof useTabs>['counts']; open: boolean }) {
  const { view, item } = useShown();
  const viewCounts = useViewCounts();
  // A project's home belongs to the Projects (it shows over the Agents' view, route.ts).
  const home = item?.kind === 'home';
  const count = (tab: View) => (tab === 'messages' ? counts.messages : tab === 'todo' ? counts.todo : viewCounts[tab] ?? 0);
  return (
    <nav id="phone-tabs" aria-label={t('side.label')}>
      {PHONE_TABS.filter(({ view: tab }) => tab in LISTS || hasView(tab)).map(({ view: tab, icon, name }) => {
        const on = tab === 'project' ? view === 'project' || home : view === tab && !(tab === 'agents' && home);
        const n = count(tab);
        return (
          <button key={tab} type="button" data-view={tab} className={on ? 'on' : undefined} aria-current={on ? 'page' : undefined} onClick={() => (tab === 'project' ? openProjects() : leaveFor(tab))}>
            <span className="phone-tab-icon">
              <Glyph name={icon} />
              {n ? <span className={`phone-tab-count${tab === 'messages' ? ' unread' : ''}`}>{n}</span> : null}
            </span>
            {name()}
          </button>
        );
      })}
      <button type="button" className="phone-tab-menu" aria-expanded={open} aria-label={open ? t('nav.close') : t('nav.open')} onClick={() => ui.set({ navOpen: !open })}>
        <span className="phone-tab-icon">
          <Glyph name="menu" />
        </span>
        {t('nav.menu')}
      </button>
    </nav>
  );
}

function Login() {
  const [value, setValue] = useState('');
  const error = useSelector(session, (state) => state.loginError);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void signIn(value);
  };
  return (
    <div id="login">
      <form id="login-form" onSubmit={submit}>
        <h1>OMAC</h1>
        <p>{t('login.hint')}</p>
        <input
          id="login-token"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={t('login.placeholder')}
        />
        <Button type="submit" tone="primary">
          {t('login.connect')}
        </Button>
        <p id="login-error" className="error">
          {error}
        </p>
      </form>
    </div>
  );
}

const NOTHING_ASKED = { view: '', card: '' };
const WIDE_SCREEN = window.matchMedia('(min-width: 900px)');

function openAsked(card: string, view = ''): boolean {
  const parts = card.split('|');
  const { tasks } = domains.get();
  if (parts[0] === 'settings' && parts[1] === 'project' && parts[2]) {
    openProject(decodeURIComponent(parts[2]));
    return true;
  }
  if (parts[0] === 'settings' && ['projects', 'project', 'newproject', 'clone', 'create'].includes(parts[1])) {
    openProjects(['projects', 'project'].includes(parts[1]) ? '' : parts[1]);
    return true;
  }
  if (parts[0] === 'settings' && (SETTINGS_KINDS.includes(parts[1]) || isSettingsAddress(parts[1]))) {
    leaveFor('settings');
    if (['design', 'changelog'].includes(parts[1])) selectItem(parts[1], parts[1]);
    else selectItem('omac', parts[1]);
    return true;
  }
  // A phone notification of the inbox (inbox|ID, inbox|proposal-ID): the message in To read, the proposal in To do (#1560).
  if (parts[0] === 'inbox' && parts[1]) {
    const proposal = /^proposal-([0-9]+)$/.exec(parts[1]);
    if (proposal) return openAsked(`todo|proposal:${proposal[1]}`);
    go({ view: 'messages', task: '', item: null, source: 'messages', mail: `messages:${parts[1]}` });
    return true;
  }
  if (parts[0] === 'todo') {
    leaveFor('todo');
    todoUi.set({ open: parts.slice(1).join('|'), view: 'feed', filter: 'all', project: '' });
    return true;
  }
  // A notification about no task in particular (a loop that ended) names a view.
  if (parts.length === 1 && isKnownView(card)) {
    go(shownOf(card, {}));
    return true;
  }
  if (EXTENSION.openCard.some((open) => open(parts, view))) return true;
  const task = tasks.find((known) => known.path === taskPathOf(card));
  if (!task) return false;
  leaveFor('agents');
  select(task.path);
  return true;
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

function useNextWaitingKey() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== ']' || !(event.metaKey || event.ctrlKey) || event.altKey || typing(event.target)) return;
      event.preventDefault();
      openNext();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

// What an old address, a notification or `omac inbox` asks (its view « inbox »: To do, then the next thing that waits on you once the state is read).
function useAskedCard() {
  const tasks = useSelector(domains, (state) => state.tasks);
  const reviews = useSelector(domains, (state) => state.reviews);
  const backlog = useSelector(domains, (state) => state.backlog);
  const loaded = useSelector(link, (state) => state.loaded);
  const [asked, setAsked] = useState(initialAsked);
  useEffect(() => {
    const follow = () => {
      const next = askedHash();
      if (next.view || next.card) setAsked(next);
    };
    const heard = (event: Event) => setAsked({ ...(event as CustomEvent<Asked>).detail });
    window.addEventListener('hashchange', follow);
    window.addEventListener(ASKED_EVENT, heard);
    return () => {
      window.removeEventListener('hashchange', follow);
      window.removeEventListener(ASKED_EVENT, heard);
    };
  }, []);
  // An old ask (#view=, #card=: the shell, a notification, a script) takes the place of the address it came with.
  useEffect(() => {
    if (asked.view) navigateAs('replace');
    if (isKnownView(asked.view)) go(shownOf(asked.view, {}));
  }, [asked.view]);
  useEffect(() => {
    if (!asked.card && asked.view === 'inbox' && !loaded) return;
    if (asked.card || asked.view === 'inbox') navigateAs('replace');
    if (!asked.card) {
      if (asked.view === 'inbox') openNext();
      return setAsked(NOTHING_ASKED);
    }
    if (openAsked(asked.card, asked.view)) setAsked(NOTHING_ASKED);
  }, [asked, tasks, reviews, backlog, loaded]);
}

function useMoments() {
  const tasks = useSelector(domains, (state) => state.tasks);
  const loaded = useSelector(link, (state) => state.loaded);
  useEffect(() => {
    if (loaded) noticeMoments(tasks);
  }, [tasks, loaded]);
}

// The machines, or the health of this one, both pages of the System panel.
const MachinesPages = () => (isHealth(useShown()) ? <HealthPage /> : <><SystemPanel /><MachinesList /></>);

// The cockpit's own views; a product's are registered (extend.tsx, registerView).
const LISTS: Partial<Record<View, ReactNode>> = {
  journal: <JournalList />, machines: <MachinesPages />, quota: <QuotaView />, messages: <MailboxList />, todo: <TodoView />, home: <HomeView />, settings: <SettingsList />,
};

// The command palette's entries: every view the cockpit has, then each tab of the Settings (#1576).
const PALETTE_VIEWS: View[] = ['home', 'agents', 'dashboard', 'mytasks', 'todo', 'messages', 'backlog', 'journal', 'machines'];

function Palette() {
  const view = useShown().view;
  const commands = useMemo<PaletteCommand[]>(() => {
    const pages: [string, string][] = [
      ...settingsCatalog().map((group): [string, string] => [group.id, group.title]),
      ['routines', t('settings.tab.routines')],
      ...(settingsTab('watches') ? [['watches', settingsTab('watches')!.label()] as [string, string]] : []),
    ];
    return [
      ...PALETTE_VIEWS.filter((name) => name in LISTS || hasView(name)).map((name) => ({ id: `view:${name}`, label: viewName(name), group: t('palette.group.views'), run: () => leaveFor(name) })),
      { id: 'view:history', label: t('history.title'), group: t('palette.group.views'), run: () => go(shownOf('agents', { tab: 'history' })) },
      { id: 'view:project', label: viewName('project'), group: t('palette.group.views'), run: () => openProjects() },
      ...pages.map(([page, label]) => ({ id: `settings:${page}`, label, group: t('palette.group.settings'), run: () => void openAsked(`settings|${page}`) })),
    ];
  }, []);
  return <CommandPalette commands={commands} spare={view === 'backlog'} />;
}

function Effects() {
  for (const effect of EXTENSION.effects) effect();
  return null;
}

function DetailPane() {
  const Detail = EXTENSION.detail;
  return Detail ? <Detail /> : null;
}

// The red number on the home screen icon (Badging API): what waits on you, kept where the service worker adds one for
// each notification that rings while no page is in sight (sw.js); in the iOS app, the icon's badge and the count APNs
// adds one to (nativePush.ts).
function useAppBadge(count: number) {
  useEffect(() => {
    setAppPushBadge(count);
    const nav = navigator as Navigator & { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (!nav.setAppBadge) return;
    (count ? nav.setAppBadge(count) : nav.clearAppBadge?.())?.catch(() => {});
    globalThis.caches?.open('omac-badge').then((cache) => cache.put('/badge', new Response(String(count)))).catch(() => {});
  }, [count]);
}

function Cockpit() {
  const tasks = useSelector(domains, (state) => state.tasks);
  const view = useShown().view;
  const selected = useShown().task;
  const item = useShown().item;
  const moves = useSelector(ui, (state) => state.moves);
  const counts = countsOf(tasks, { moves });
  useAppBadge(useTodoCount());
  const wide = useWide();
  const rebuilt = useSelector(bench, (state) => state);
  // The Backlog and the Settings each have their search: its words stay with the view they were typed in.
  useEffect(() => {
    if (ui.get().filter.query) setQuery('');
  }, [view]);
  useTopLife();
  useSubagentPoll();
  useWorkListPoll();
  useMoments();
  useAskedCard();
  useNextWaitingKey();
  useEffect(() => {
    void loadSettings();
  }, []);
  useEffect(() => {
    const detail = document.getElementById('detail');
    return detail ? followSwipeBack(detail, back) : undefined;
  }, [rebuilt.detail]);
  useEffect(() => {
    if (selected || item) document.body.classList.remove('swiped');
    // The card a tap opened is shown now: its composer takes the focus the tap kept for it.
    if (document.activeElement?.id === 'keyboard-primer') focusDraft();
  }, [selected, item]);
  useEffect(() => {
    const closeBeside = (event: MouseEvent) => {
      const pane = document.getElementById('detail')?.dataset.pane;
      if (pane !== 'over') return;
      const target = event.target as Element;
      if (document.getElementById('list')?.contains(target) && !target.closest('.card, button')) back();
    };
    document.addEventListener('click', closeBeside);
    return () => document.removeEventListener('click', closeBeside);
  }, []);
  useEffect(() => {
    // Dressing only, the columns' look: what is shown is the route's (panesOf, route.ts).
    document.body.classList.toggle('kanban', COLUMN_VIEWS.includes(view) && wide);
  }, [view, wide]);
  const project = useShown().project;
  const { tab, thread } = useShown();
  // The projects read, a task's path knows its own (panelOf).
  useSelector(settings, (state) => state.projects);
  const panes = panesOf({ view, task: selected, item, project }, wide);
  const panel = panelOf({ view, task: selected, item, tab, thread }, EXTENSION.projectOf);
  const [folded, setFolded] = useState(() => readFolded(keeper()));
  const fold = useCallback((next: boolean) => {
    setFolded(next);
    writeFolded(keeper(), next);
  }, []);
  const open = !!selected || (!!item && !isHealth({ view, item }));
  return (
    <div id="app">
      <Effects />
      {/* A phone's row for the Backlog's search and the new issue button. */}
      {!wide && !open && <FilterRow />}
      <JobsPanel />
      <UsagePanel />
      <HealthPanel />
      <main id="main">
        {wide ? <WideSide counts={counts} panel={panel} folded={folded} unfold={() => folded && fold(false)} /> : null}
        {wide ? <LinkPill /> : null}
        <PanelSheet id="page" shown={wide && !!panel} folded={folded} onFold={fold}>
          <div id="pull" aria-hidden="true" />
          <section id="list" key={`list-${rebuilt.list}`} data-view={view} data-pane={panes.list} hidden={panes.list === 'none'}>
            <ViewHead />
            <PanelScope off={panes.list === 'none' || panel?.kind !== 'view'}>
              <ErrorBoundary key={view}>{LISTS[view] ?? viewList(view)}</ErrorBoundary>
            </PanelScope>
          </section>
          <section id="detail" key={`detail-${rebuilt.detail}`} data-pane={panes.detail} data-open={open || undefined} hidden={panes.detail === 'none'}>
            <PanelGrip />
            <ErrorBoundary>
              <DetailPane />
            </ErrorBoundary>
          </section>
        </PanelSheet>
      </main>
      {!wide ? <PhoneNav counts={counts} cardOpen={open} /> : null}
    </div>
  );
}

// The product's takeover, fixed before the page renders: its hook is called on every render, or never.
const TAKEOVER = EXTENSION.takeover;
const useTakeover = TAKEOVER ? TAKEOVER.useShown : () => false;

export function App() {
  const signedIn = useSelector(session, (state) => state.signedIn);
  const taken = useTakeover(signedIn);
  useEffect(() => {
    const splash = document.getElementById('splash');
    if (!splash) return;
    splash.classList.add('gone');
    const timer = setTimeout(() => splash.remove(), 400);
    return () => clearTimeout(timer);
  }, [signedIn]);
  return (
    <>
      {!signedIn ? <Login /> : taken === null ? null : taken && TAKEOVER ? <TAKEOVER.Screen /> : <Cockpit />}
      <AskDialog />
      <SecretDialog />
      {EXTENSION.dialogs.map((Dialog, at) => <Dialog key={at} />)}
      <Toast />
      <Palette />
    </>
  );
}
