import type { Filter } from './model.ts';
import { inDemo } from './demo.ts';
import { createStore } from './store.ts';
import type { Message, Row, View } from './types.ts';
import type { AttachedFile } from './attachedFiles.ts';

export type Move = { to: string; from: string; at: number; done?: boolean; job?: string; look?: boolean };

export const MOVES: Record<string, string> = { ship: 'shipping', draft: 'shipping', merge: 'merging', clean: 'cleaning', discard: 'discarding' };

export type { Item } from './route.ts';
import { go, shown } from './address.ts';

const read = <T>(key: string, fallback: T): T => {
  try {
    const kept = localStorage.getItem(key);
    return kept ? (JSON.parse(kept) as T) : fallback;
  } catch {
    return fallback;
  }
};

// A list of project names; anything else kept under its key is dropped (the Settings kept
// their cache of projects, objects, under omac.projects too).
const readNames = (key: string): string[] => {
  const kept = read<unknown>(key, []);
  return Array.isArray(kept) ? kept.filter((name): name is string => typeof name === 'string') : [];
};

const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};

export type Panel = '' | 'jobs' | 'usage' | 'health';

export const ui = createStore({
  filter: { projects: readNames('omac.projects'), excluded: readNames('omac.excluded'), query: '' } as Filter,
  suggest: 0,
  panel: '' as Panel,
  navOpen: false,
  panelAuto: false,
  folded: read<Record<string, boolean>>('omac.folded', {}),
  // The home box's environment switch, last set per project root (#1145); kept on this browser.
  homeEnv: read<Record<string, boolean>>('omac.home.env', {}),
  cleaning: [] as string[],
  pushing: [] as string[],
  committing: [] as string[],
  moves: {} as Record<string, Move>,
  drafts: {} as Record<string, string>,
  // The files joined to each task's draft (AttachedFiles.tsx), sent with its next message.
  attached: {} as Record<string, AttachedFile[]>,
  pending: {} as Record<string, Message[]>,
});

// Another view opens on its first folder or tab; the Agents asked again leave their History for their list.
export function leaveFor(asked: View) {
  go(asked === shown().view ? { task: '', item: null, tab: '' } : { view: asked, task: '', item: null, source: 'all', mail: '', tab: '' });
}

export function select(path: string) {
  if (inDemo()) return;
  go({ task: path, item: null });
}
export const selectItem = (kind: string, id: string) => { if (!inDemo()) go({ item: { kind, id }, task: '' }); };
// The item open in the pane closes, the view stays.
export const closeItem = () => go({ item: null });
export const drag: { current: { id: string; from: string } | null } = { current: null };

// An issue opened shows its panel in the Backlog; to start it, startInHome (homeIssue.ts) puts it in the Dashboard's home.
export function openIssue(root: string, number: string) {
  leaveFor('backlog');
  selectItem('issue', `${root}#${number}`);
}

// The recap the Merged tab opens unfolded, asked by the notification of a merge (#960).
export const recapAsked = { current: 0 };

// The part of a project's Environment tab to open on (`openProject`'s $part, e.g. 'files' from the companion's context, #1402).
export const environmentPartAsked = { current: '' };

// A project's page (#1143) by its label, on its $tab (and, on its Environment tab, its $part).
export function openProject(label: string, tab = '', part = '') {
  environmentPartAsked.current = part;
  go({ view: 'project', project: label, tab, task: '', item: null });
}

// The page of the projects, with what adds one ($kind: newproject, clone, create) open beside it.
export function openProjects(kind = '') {
  go({ view: 'project', project: '', tab: '', task: '', item: kind ? { kind, id: kind } : null });
}

// Settings › Projects, where a project's page goes back to.
export function openProjectsSettings() {
  leaveFor('settings');
  selectItem('omac', 'projects');
}

// Settings › Accounts, where a service (Google, Asana…) is connected (#1866: the home's empty states).
export function openAccountsSettings() {
  leaveFor('settings');
  selectItem('omac', 'comptes');
}

export function openAgentsSettings() {
  leaveFor('settings');
  selectItem('omac', 'agents');
}

export const back = () => go({ task: '', item: null }, 'close');

const FOLDED_BY_DEFAULT = ['inbox:other-prs', 'dash:running', 'dash:resting', 'dash:done'];
export const isFolded = (folded: Record<string, boolean>, key: string) => (key in folded ? folded[key] : FOLDED_BY_DEFAULT.includes(key));

export function fold(key: string) {
  const folded = { ...ui.get().folded, [key]: !isFolded(ui.get().folded, key) };
  ui.set({ folded });
  write('omac.folded', folded);
}

export function setHomeEnv(root: string, on: boolean) {
  const homeEnv = { ...ui.get().homeEnv, [root]: on };
  ui.set({ homeEnv });
  write('omac.home.env', homeEnv);
}

export function setDraft(path: string, text: string) {
  ui.set({ drafts: { ...ui.get().drafts, [path]: text } });
}

export function setAttached(path: string, files: AttachedFile[]) {
  ui.set({ attached: { ...ui.get().attached, [path]: files } });
}

export function setPending(path: string, messages: Message[]) {
  ui.set({ pending: { ...ui.get().pending, [path]: messages } });
}

export function setQuery(query: string) {
  ui.set({ filter: { ...ui.get().filter, query }, suggest: 0 });
}

function setProjects(filter: Filter) {
  ui.set({ filter });
  write('omac.projects', filter.projects);
  write('omac.excluded', filter.excluded);
}

const toggled = (list: string[], project: string) => (list.includes(project) ? list.filter((known) => known !== project) : list.concat(project));

export function pickProject(project: string) {
  const { filter } = ui.get();
  setProjects({ ...filter, projects: toggled(filter.projects, project), excluded: filter.excluded.filter((known) => known !== project) });
}

export function excludeProject(project: string) {
  const { filter } = ui.get();
  setProjects({ ...filter, excluded: toggled(filter.excluded, project), projects: filter.projects.filter((known) => known !== project) });
}

export function openPanel(panel: Panel, auto = false) {
  ui.set({ panel, panelAuto: auto });
}
