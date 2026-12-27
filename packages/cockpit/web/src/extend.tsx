// omac — the cockpit's extension point for a product's views (docs/BRICKS.md § 3): what a product (omac's code brick,
// packages/code/web/src/omac.tsx) registers before the page renders, and what the cockpit's own screens ask of it. The cockpit names
// no view, verb or card of the product: a list of the side navigation is a registered view, a Settings page a
// registered panel, the jobs' notices registered notices, and the rest the slots below, empty by default.
import type { ComponentType, ReactNode } from 'react';
import type { Job, Message } from './types.ts';
import type { TodoEntry } from './Todo.tsx';
import type { WorkspaceInfo } from './workspace.ts';

// A view of the side navigation: its list, drawn in the list column, and what of it waits on you, counted beside its name.
export type ViewSpec = { list: () => ReactNode; useCount?: () => number };
const VIEWS = new Map<string, ViewSpec>();
export function registerView(view: string, spec: ViewSpec) {
  VIEWS.set(view, spec);
}
export const viewList = (view: string): ReactNode => VIEWS.get(view)?.list() ?? null;
export const hasView = (view: string) => VIEWS.has(view);
// Each counted view's count, its hooks called in the order the views were registered, before the page renders.
export function useViewCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [view, spec] of VIEWS) if (spec.useCount) counts[view] = spec.useCount();
  return counts;
}

// A page of the Settings' detail, by the kind of the item picked (a new project, a clone…).
export type SettingsPanel = (item: { kind: string; id: string }) => ReactNode;
const SETTINGS_PANELS = new Map<string, SettingsPanel>();
export function registerSettingsPanel(kind: string, panel: SettingsPanel) {
  SETTINGS_PANELS.set(kind, panel);
}
export const settingsPanel = (kind: string): SettingsPanel | undefined => SETTINGS_PANELS.get(kind);

// A section of the Settings the product adds (Settings › Metiers, #1490): its title, its glyph, the words its search finds,
// and its body. PLACE puts it in a group (#1765): in the section of that id, or as a section of its own at ORDER; a tab with
// no place is a page out of the groups, reached by its address (selectItem('omac', name)).
export type SettingsTab = { label: () => string; icon: string; text: () => string; body: ComponentType; note?: () => string; place?: { group: string; section: string; order: number } };
const SETTINGS_TABS = new Map<string, SettingsTab>();
export function registerSettingsTab(name: string, tab: SettingsTab) {
  SETTINGS_TABS.set(name, tab);
}
export const settingsTab = (name: string): SettingsTab | undefined => SETTINGS_TABS.get(name);
export const settingsTabNames = (): string[] => [...SETTINGS_TABS.keys()];

// What the product says of the jobs as they change (Top.tsx follows them): the list first seen, then each change; and a
// follow-up a job done offers in the jobs panel (a button), if any.
export type TopNotice = {
  first?: (list: Job[]) => void;
  changed?: (before: Job[], after: Job[]) => void;
  offer?: (job: Job) => { label: string; run: () => void } | null;
};
const TOP_NOTICES: TopNotice[] = [];
export function registerTopNotice(notice: TopNotice) {
  TOP_NOTICES.push(notice);
}
export const topNotices = () => TOP_NOTICES;

export type ProductDemo = { id: string; title: string; note: string; render: () => ReactNode };
// The product's demos once the design system's page loaded them (Settings.tsx).
export const PRODUCT_DEMOS: Record<string, ProductDemo[]> = {};

// The slots: each a part of a cockpit's screen the product draws, or a rule it adds.
// A note of a machine's panel in the Machines view (#1772): a fact in bold, its detail, and its action.
export type MachineNote = { tone: 'warn' | 'bad'; title: string; sub: string; action?: { label: string; run: () => void } };

export type Extension = {
  // The detail pane (a task, an item open), beside the list.
  detail: ComponentType | null;
  // The project (its label) a task's path or a folder belongs to, '' for none: whose panel stands beside it (panelOf, route.ts).
  projectOf: (path: string) => string;
  // Dialogs over the whole page.
  dialogs: ComponentType[];
  // Beside the switch of a view's pair (wide) or in the phone's row above the list.
  viewActions: (view: string, wide: boolean) => ReactNode;
  phoneRow: (view: string) => ReactNode;
  // Hooks the cockpit calls on each render of its page, for what the product follows (moves settled).
  effects: (() => void)[];
  // A card asked by the address (#card=KIND|…, a notification): true once opened.
  openCard: ((parts: string[], view: string) => boolean)[];
  // What is wrong with the link besides it (the GitHub reads that fail), from the state's domains.
  linkProblems: ((state: Record<string, unknown>) => string)[];
  // The chat's card for a contract tool (Chat.tsx), by the task's path.
  contract: ((path: string) => ReactNode) | null;
  // The chat's card for a call that wrote a line of the project's list (Chat.tsx).
  line: ((tool: Message) => ReactNode) | null;
  // A message of the inbox: its body's links, and the task that can be made of it.
  messageBody: (root: string, body: ReactNode) => ReactNode;
  messageTask: ((message: { root: string; title: string; body: string }) => void) | null;
  // The To-do feed's cards a product adds (Todo.tsx, #1540): an issue to start, each with its ready action.
  todoSources: { useEntries: () => TodoEntry[] }[];
  // The Home's part of what the user has to do (#2109), and how much of it is for today (late included) and tomorrow; null
  // counts while it is read.
  homeTasks: { useCounts: () => { today: number; tomorrow: number } | null; Part: ComponentType } | null;
  // Notes the product adds to this server's panel of the Machines view (#1772: the night's tests red), each a hook that
  // says its note, null when there is nothing to say.
  serverNotes: { key: string; useNote: () => MachineNote | null }[];
  // Sections the product adds to a workspace's page of Settings › Workspaces (#1684: the connectors it changes of each
  // metier), drawn under its projects.
  workspaceSections: ComponentType<{ workspace: WorkspaceInfo }>[];
  // The design system's demos of the product, by name, each set in its place among the cockpit's (ds/demos.ts): loaded
  // with the design system's page, not before.
  demos: () => Promise<Record<string, ProductDemo[]>>;
  // A screen that takes the cockpit's place once signed in, while its hook says so (#1887: the guided first start of a
  // fresh install): true to show it, false for the cockpit, null while it is not known yet (nothing drawn).
  takeover: { useShown: (signedIn: boolean) => boolean | null; Screen: ComponentType } | null;
};

const LISTS = ['dialogs', 'effects', 'openCard', 'linkProblems', 'todoSources', 'serverNotes', 'workspaceSections'] as const;

export const EXTENSION: Extension = {
  detail: null,
  projectOf: () => '',
  dialogs: [],
  viewActions: () => null,
  phoneRow: () => null,
  effects: [],
  openCard: [],
  linkProblems: [],
  contract: null,
  line: null,
  messageBody: (_root, body) => body,
  messageTask: null,
  todoSources: [],
  homeTasks: null,
  serverNotes: [],
  workspaceSections: [],
  demos: async () => ({}),
  takeover: null,
};

// What a product adds: a list slot's items are appended, any other slot replaced.
export function extend(part: Partial<Extension>) {
  for (const [key, value] of Object.entries(part) as [keyof Extension, never][]) {
    if ((LISTS as readonly string[]).includes(key)) (EXTENSION[key] as unknown[]).push(...(value as unknown[]));
    else (EXTENSION as Record<string, unknown>)[key] = value;
  }
}

