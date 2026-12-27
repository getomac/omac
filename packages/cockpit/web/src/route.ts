// omac — the cockpit's address (#1089) without React nor a router: what a path and its search show, and the
// address of what is shown. The address is /VIEW?task=…&item=KIND:ID&source=…&mail=…, a project's home page
// /agents?item=home:LABEL&tab=SECTION or &thread=ID, one of its companion's threads (#2010) (#1752; /project/LABEL?tab=… leads there), the Agents' History /agents?tab=history&source=…&mail=… (#1560, #2045) and their loops ?tab=loops; a view that is gone, an old folder of the
// Inbox, or a view that does not exist, reads as the place that replaced it, so no address leaves the screen empty.
import { type HistoryFilter, type ReadFolder, HISTORY_FILTERS, movedFolder } from './places.ts';
import { type View, VIEWS } from './types.ts';

export type Item = { kind: string; id: string };

// What the cockpit shows: its view, the task open over it, the item open in its pane, To read's folder or the History's
// filter (source, 'all' elsewhere) and the row open in it (mail), the project whose page is shown (its label, none for
// the page that adds one) and that page's tab, or the Agents' (history, loops); on a project's home, the companion's thread open
// (its first message's id, NEW_THREAD to write one).
export type Source = ReadFolder | HistoryFilter;
export type Shown = { view: View; task: string; item: Item | null; source: Source; mail: string; project: string; tab: string; thread: string };

export type Search = { task?: string; item?: string; source?: string; mail?: string; tab?: string; thread?: string };

const SEARCH_KEYS = ['task', 'item', 'source', 'mail', 'tab', 'thread'] as const;

export const NEW_THREAD = 'new';

// The views an address names. messages is To read (#1560), the Inbox's old address.
export const ROUTED_VIEWS: readonly View[] = VIEWS;

export const DEFAULT_VIEW: View = 'home';

// Where the cockpit starts: a phone on the Agents, the main view; a wide screen on the view it showed last.
export const startView = (kept: string, phone: boolean) => (phone ? 'home' : kept);

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : typeof value === 'number' ? String(value) : undefined);

// The search an address carries, only its known fields, each a non-empty string.
export function searchOf(raw: Record<string, unknown>): Search {
  const search: Search = {};
  for (const key of SEARCH_KEYS) {
    const value = text(raw[key]);
    if (value) search[key] = value;
  }
  return search;
}

export const itemText = (item: Item) => `${item.kind}:${item.id}`;

export function itemOf(value: string | undefined): Item | null {
  const at = value?.indexOf(':') ?? -1;
  if (!value || at < 1 || at === value.length - 1) return null;
  return { kind: value.slice(0, at), id: value.slice(at + 1) };
}

// The views that are gone, and the place that took each in (#2045): the only place their names are kept, for the links of
// old notifications, messages and bookmarks, and for what the shell asks (#view=…).
export const MOVED_VIEWS = new Map<string, { view: View; tab?: 'history' | 'loops'; source?: HistoryFilter }>([
  ['board', { view: 'agents' }], ['canvas', { view: 'agents' }], ['chats', { view: 'agents' }], ['loops', { view: 'agents', tab: 'loops' }],
  ['done', { view: 'agents', tab: 'history', source: 'done' }], ['inbox', { view: 'todo' }], ['reviews', { view: 'todo' }], ['proposals', { view: 'todo' }],
]);

export const isRouted = (name: string): name is View => (ROUTED_VIEWS as readonly string[]).includes(name);
/** Whether a name opens a view: one of today's, or one that is gone. */
export const isKnownView = (name: string) => isRouted(name) || MOVED_VIEWS.has(name);

// The view a name in the path stands for: itself, the one that took it in, else the Home.
export function viewOf(name: string): { view: View } {
  if (isRouted(name)) return { view: name };
  return { view: MOVED_VIEWS.get(name)?.view ?? DEFAULT_VIEW };
}

// The items that add a project, opened beside the page of the projects.
export const ADD_PROJECT_KINDS = ['newproject', 'clone', 'create'];

const lastPart = (path: string) => path.replace(/\/+$/, '').split('/').pop() ?? '';

// What an address shows. A task and an item never open together (the item wins, as selectItem does); a source and a mail
// only mean something in To read and the Agents' History, the tab only on a project's home page (the section of its settings) and the Agents' list. An old folder
// of the Inbox opens the place that took it in (places.ts). The projects left the Settings
// (#1143): an old /settings?item=project:ROOT opens that project's page, by its folder's name until the page knows its
// label (projectNamed), and the Settings' projects and their adding open the page of the projects.
export function shownOf(name: string, raw: Record<string, unknown>, label = ''): Shown {
  const search = searchOf(raw);
  let item = itemOf(search.item);
  const moved = MOVED_VIEWS.get(name);
  let { view } = viewOf(name);
  let asked = moved?.source ?? search.source;
  let listTab = moved?.tab ?? search.tab;
  // A gone view that To do took in: what was open over it opens among the agents.
  if (moved && view === 'todo' && (item || search.task)) view = 'agents';
  if (view === 'messages') {
    const folder = movedFolder(search.source);
    view = folder.view;
    if (folder.view !== 'todo') asked = folder.source;
    if (folder.view === 'agents') listTab = folder.tab;
  }
  let project = view === 'project' ? label : '';
  if (view === 'settings' && item && ['project', 'projects', ...ADD_PROJECT_KINDS].includes(item.kind)) {
    view = 'project';
    project = item.kind === 'project' ? lastPart(item.id) : '';
    if (!ADD_PROJECT_KINDS.includes(item.kind)) item = null;
  }
  // A project's home page opens in the Agents view, its list beside it (#1696): /project/LABEL, and the Settings' old
  // address of a project, read as /agents?item=home:LABEL. Its settings are in that page (#1752): /project/LABEL?tab=…,
  // their old address, opens it on that section.
  if (view === 'project' && project && !item) return { ...shownOf('agents', {}), item: { kind: 'home', id: project }, tab: search.tab ?? '', thread: search.tab ? '' : (search.thread ?? '') };
  const history = view === 'agents' && !item && listTab === 'history';
  const loops = view === 'agents' && !item && listTab === 'loops';
  const reading = view === 'messages';
  const source: Source = reading ? (asked as ReadFolder) : history && (HISTORY_FILTERS as string[]).includes(asked ?? '') ? (asked as HistoryFilter) : 'all';
  const tab = project || item?.kind === 'home' ? (search.tab ?? '') : history || loops ? listTab! : '';
  // A thread is on the home itself, not on one of its other pages.
  const thread = item?.kind === 'home' && !tab ? (search.thread ?? '') : '';
  return { view, task: item ? '' : (search.task ?? ''), item, source, mail: reading || history ? (search.mail ?? '') : '', project, tab, thread };
}

// The project an address names: by its label, else by its folder's name (an old address, or a label renamed since);
// none when no project answers, and its page then gives way to the page of the projects.
export function projectNamed<P extends { label?: string; path?: string }>(name: string, projects: P[]): P | undefined {
  if (!name) return undefined;
  return projects.find((known) => known.label === name) ?? projects.find((known) => lastPart(known.path ?? '') === name);
}

export type Place = { view: View; project?: string; search: Search };

// The address of what is shown: the path and its search, without the fields left at their default.
export function placeOf(shown: Shown): Place {
  const { view } = shown;
  const search: Search = {};
  if (shown.item) search.item = itemText(shown.item);
  else if (shown.task) search.task = shown.task;
  const history = view === 'agents' && !shown.item && shown.tab === 'history';
  if (history || (view === 'agents' && !shown.item && shown.tab === 'loops')) search.tab = shown.tab;
  if (view === 'messages' || history) {
    const { source } = shown;
    if (source && source !== 'all' && source !== 'messages') search.source = source;
    if (shown.mail) search.mail = shown.mail;
  }
  if (shown.item?.kind === 'home' && shown.tab) search.tab = shown.tab;
  else if (shown.item?.kind === 'home' && shown.thread) search.thread = shown.thread;
  if (view === 'project' && shown.project) {
    if (shown.tab) search.tab = shown.tab;
    else if (shown.thread) search.thread = shown.thread;
    return { view, project: shown.project, search };
  }
  return { view, search };
}

// What is shown once said as an address: a view or folder taken in opens the place that took it, a task gives way to an item.
export const settled = (shown: Shown): Shown => {
  const place = placeOf(shown);
  return shownOf(place.view, place.search, place.project);
};

// What a location shows, its path read as a view and its query as the search.
export function shownAt(pathname: string, searchStr: string): Shown {
  const [name = '', label = ''] = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  return shownOf(name, Object.fromEntries(new URLSearchParams(searchStr)), label);
}

// One string per address, to tell two apart.
export function hrefOf(place: { view: string; project?: string; search: Search }): string {
  const query = new URLSearchParams();
  for (const key of SEARCH_KEYS) {
    const value = place.search[key];
    if (value) query.set(key, value);
  }
  const rest = query.toString();
  return `/${place.view}${place.project ? `/${encodeURIComponent(place.project)}` : ''}${rest ? `?${rest}` : ''}`;
}

// The entries this cockpit pushed, oldest first. Closing what is open ($how 'close') steps back to the entry before when
// it is that view (the phone's swipe and the browser's button then agree), else replaces the entry: opened from a
// notification, the task closes on its view without leaving the cockpit. `went` is what to do to show $href.
export type How = 'push' | 'replace' | 'close';

export function trailStep(trail: string[], href: string, how: How): { trail: string[]; went: 'none' | 'back' | 'push' | 'replace' } {
  const current = trail[trail.length - 1];
  if (current === href) return { trail, went: 'none' };
  if (how === 'close' && trail[trail.length - 2] === href) return { trail: trail.slice(0, -1), went: 'back' };
  if (how !== 'push' || !current) return { trail: [...trail.slice(0, -1), href], went: 'replace' };
  return { trail: [...trail, href], went: 'push' };
}

// The browser moved to $href by itself (its back or forward button, a link): the entry before it when it is the one we
// pushed, else a trail that starts there.
export function trailHeard(trail: string[], href: string): string[] {
  if (trail[trail.length - 1] === href) return trail;
  if (trail[trail.length - 2] === href) return trail.slice(0, -1);
  return [href];
}

// The views laid out as columns across the width, wide: an item opens over them, a task in their place.
export const COLUMN_VIEWS: View[] = ['backlog'];

// What a route shows (#1103): the list alone, filling the pane or as columns, the list beside the detail, the detail
// in place of the list, or over it. A project's page takes the detail's whole width (#1143). Nothing else hides #list nor #detail, so every address
// shows one of these and none is empty. A phone shows one pane at a time: the detail when something is open.
export type ListPane = 'none' | 'side' | 'fill' | 'columns';
export type DetailPane = 'none' | 'side' | 'full' | 'over';
export type Panes = { list: ListPane; detail: DetailPane };

export function panesOf(shown: Pick<Shown, 'view' | 'task' | 'item'> & { project?: string }, wide: boolean): Panes {
  if (isHealth(shown)) return { list: 'fill', detail: 'none' };
  const { view } = shown;
  const page = view === 'project' && !!shown.project && !shown.item;
  const open = !!shown.task || !!shown.item || page;
  if (!wide) return open ? { list: 'none', detail: 'full' } : { list: view === 'messages' || view === 'todo' || view === 'agents' || view === 'project' || view === 'dashboard' || view === 'home' || view === 'mytasks' || view === 'quota' ? 'fill' : 'side', detail: 'none' };
  // Wide, the Agents are the control tower filling the pane, their own list and detail (#1759); a task, a project's home
  // page opens in its place (the projects are in the rail).
  if (view === 'agents') return open ? { list: 'none', detail: 'full' } : { list: 'fill', detail: 'none' };
  if (shown.task) return { list: 'none', detail: 'full' };
  // The Dashboard, the Home and My tasks fill the pane: an issue opens over them.
  if (view === 'dashboard' || view === 'home' || view === 'mytasks') return { list: 'fill', detail: shown.item ? 'over' : 'none' };
  if (COLUMN_VIEWS.includes(view)) return { list: 'columns', detail: shown.item ? 'over' : 'none' };
  if (view === 'journal' || view === 'machines' || view === 'quota' || view === 'todo') return { list: 'fill', detail: 'none' };
  // The settings carry their own navigation beside their page (Settings.tsx, SettingsShell).
  if (view === 'settings' && !shown.item?.kind.match(/^(newproject|clone|create)$/)) return { list: 'none', detail: 'full' };
  if (page) return { list: 'none', detail: 'full' };
  if (view === 'project' && !shown.item) return { list: 'fill', detail: 'none' };
  if (view === 'messages' && !shown.item) return { list: 'fill', detail: 'none' };
  return { list: 'side', detail: 'side' };
}

// The panel beside the rail (#2010), wide: a project's, with its line lit, or a view's own list or filters; null for a page
// with nothing to list, which takes the whole width. A task shows its project's panel whatever the view it was opened
// from: PROJECT_OF says which project a task's path, or a folder, belongs to ('' for none).
export type SidePanel = { kind: 'project'; project: string; row: string } | { kind: 'view'; view: View };
// The pages of the System panel (System.tsx, #2022), the rail's ⋯; the machine's health is one of them, an item of the Machines.
export const SYSTEM_VIEWS: View[] = ['machines', 'quota', 'journal', 'dashboard'];
export const healthItem: Item = { kind: 'system', id: 'health' };
export const isHealth = ({ view, item }: Pick<Shown, 'view' | 'item'>) => view === 'machines' && item?.kind === healthItem.kind;
export const PANEL_VIEWS: View[] = ['agents', 'todo', 'messages', 'settings', ...SYSTEM_VIEWS];
export const PROJECT_PAGES = ['decisions', 'checklist', 'artifacts', 'files', 'repos', 'routines'];

export function panelOf(shown: Pick<Shown, 'view' | 'task' | 'item' | 'tab' | 'thread'>, projectOf: (path: string) => string): SidePanel | null {
  const { view, task, item, tab, thread } = shown;
  const ofProject = (project: string, row: string): SidePanel | null => (project ? { kind: 'project', project, row } : null);
  if (item?.kind === 'home') return ofProject(item.id, tab ? (PROJECT_PAGES.includes(tab) ? tab : 'settings') : thread === NEW_THREAD ? 'new' : 'threads');
  if (item?.kind === 'agent' && item.id.startsWith('new@')) return ofProject(projectOf(item.id.slice('new@'.length)), 'launch');
  if (task) return ofProject(projectOf(task), `task:${task}`);
  // The Agents' list is not drawn under an item opened in its place.
  if (view === 'agents' && item) return null;
  return PANEL_VIEWS.includes(view) ? { kind: 'view', view } : null;
}

export type Asked = { view: string; card: string };

// What an old address asks (#view=…&card=…: the shell, a notification, a script). A form-encoded hash (URLSearchParams)
// writes a space as +, a literal + as %2B.
export function askedOf(hash: string): Asked {
  const view = hash.match(/[#&]view=([a-z]+)/)?.[1] ?? '';
  const card = hash.match(/[#&]card=([^&]+)/)?.[1] ?? '';
  try {
    return { view, card: decodeURIComponent(card.replace(/\+/g, ' ')) };
  } catch {
    return { view, card: '' };
  }
}
