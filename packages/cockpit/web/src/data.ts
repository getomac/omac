import { useMemo } from 'react';
import { followLanguage } from './i18n.ts';
import { keepLook } from './look.ts';
import { setProjectFolders, setProjectIcons, setProjectSlots } from './model.ts';
import { heldReads } from './readHold.ts';
import { freshDomains, freshJobs, noRevisions } from './revisions.ts';
import { createStore, useSelector } from './store.ts';
import type { Domains, Job } from './types.ts';
import { inWorkspace, NO_WORKSPACES, shownRows, shownWorkspace } from './workspace.ts';

export const emptyDomains: Domains = {
  tasks: [], backlog: [], reviews: [], queue: [], loop: [], 'usage-warnings': [], projects: [], github: [], update: null,
  beat: null, quickReplies: [], lang: '', userName: '', look: {}, qa: [], qaRunning: [], qaContracts: [], dismissals: [], inbox: [], agentProposals: { proposals: [], kinds: {} }, feedMarks: [], events: [], batches: [], watches: [], checklist: null, nightTests: null, projectColors: {}, projectIcons: {}, projectPins: {}, workspaces: NO_WORKSPACES, here: false, workers: false, vpsLabel: '', boot: '',
};

// The state as the server says it, every workspace (allDomains); the state the cockpit shows, that of the workspace this
// device picked (domains, #1679): what reads the state reads domains, so every view shows the one workspace.
export const allDomains = createStore<Domains>(emptyDomains);
export const domains = createStore<Domains>(emptyDomains);
const WORKSPACE_KEY = 'omac.workspace';
const storedWorkspace = () => {
  try {
    return localStorage.getItem(WORKSPACE_KEY) ?? '';
  } catch {
    return '';
  }
};
export const workspacePick = createStore({ picked: storedWorkspace() });
export const currentWorkspace = () => shownWorkspace(allDomains.get().workspaces, workspacePick.get().picked);
export const jobs = createStore<{ list: Job[]; skew: number; loaded: boolean }>({ list: [], skew: 0, loaded: false });
export const link = createStore({ online: false, unreached: false, loaded: false });

// ROWS, read outside the state (an /api list naming each row's project, its root), as the workspace shown keeps them.
// A view reads it again when the workspace picked, the workspaces or the state's loading change.
export function useInShownWorkspace<T>(rows: T[]): T[] {
  const workspaces = useSelector(allDomains, (state) => state.workspaces);
  const picked = useSelector(workspacePick, (state) => state.picked);
  const loaded = useSelector(link, (state) => state.loaded);
  return useMemo(() => shownRows(rows, workspaces, shownWorkspace(workspaces, picked), loaded), [rows, workspaces, picked, loaded]);
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function reuseRows(previous: unknown, next: unknown[]) {
  if (!Array.isArray(previous)) return next;
  const known = new Map(previous.map((row) => [JSON.stringify(row), row]));
  return next.map((row) => known.get(JSON.stringify(row)) ?? row);
}

// What the server said kept whole, then shown for the workspace picked: a change of the workspaces (one added, a project
// moved) shows the whole state again.
function keepChanged(heard: Partial<Domains>) {
  allDomains.set(heard);
  const all = allDomains.get();
  let fresh = inWorkspace(heard.workspaces ? all : heard, all.workspaces, currentWorkspace()) as Partial<Domains>;
  const current = domains.get();
  if (fresh.tasks) fresh = { ...fresh, tasks: heldReads(fresh.tasks) };
  const changed: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(fresh)) {
    if (same(current[name as keyof Domains], value)) continue;
    changed[name] = Array.isArray(value) ? reuseRows(current[name as keyof Domains], value) : value;
  }
  if (changed.projectColors) setProjectSlots(changed.projectColors as Record<string, number>);
  if (changed.projectIcons) setProjectIcons(changed.projectIcons as Record<string, string>);
  if (heard.tasks || heard.backlog || heard.reviews) setProjectFolders([...(all.tasks ?? []), ...(all.backlog ?? []), ...(all.reviews ?? [])]);
  if (Object.keys(changed).length) domains.set(changed as Partial<Domains>);
  followLanguage(heard.lang);
  keepLook(heard.look);
}

// The pins and the icons as this device sets them (pins.ts, ProjectIconPicker.tsx), shown at once, before the state brings them back.
export const keepPins = (projectPins: Record<string, string[]>) => keepChanged({ projectPins });
export const keepProjectIcons = (projectIcons: Record<string, string>) => keepChanged({ projectIcons });

// The lines of the checklists as a write of this page answered them, shown before the state brings them back.
export const keepChecklist = (checklist: Domains['checklist']) => keepChanged({ checklist });

// A private window keeps the workspace for the page only.
const keepWorkspace = (id: string) => {
  try {
    localStorage.setItem(WORKSPACE_KEY, id);
  } catch {
    return;
  }
};

// The workspace this device shows (#1679): kept in the browser, the state shown again at once.
export function showWorkspace(id: string) {
  keepWorkspace(id);
  workspacePick.set({ picked: id });
  keepChanged(allDomains.get());
}

const seen = noRevisions();

export const applyState = (snapshot: Partial<Domains>) => {
  keepChanged(freshDomains(seen, snapshot, true) as Partial<Domains>);
  link.set({ loaded: true });
};
export const applyPatch = (patch: Partial<Domains>) => keepChanged(freshDomains(seen, patch, false) as Partial<Domains>);

export function applyJobs(data: { jobs?: Job[]; now?: number; version?: number }) {
  if (!freshJobs(seen, data.version)) return;
  jobs.set({ list: data.jobs ?? [], skew: data.now ? Number(data.now) - Date.now() / 1000 : 0, loaded: true });
}

export function addJob(job: Job) {
  const { list } = jobs.get();
  if (list.some((known) => known.id === job.id)) return;
  jobs.set({ list: [job, ...list.filter((known) => !(known.key === job.key && known.state !== 'running'))] });
}

// The projects the state names (their issues, tasks, reviews, repositories), by name; a repo of a project whose
// root is elsewhere (projects.tsv kind repo, #1526) is not one of its own: its project is.
export function knownProjects(): { root: string; project: string }[] {
  const { backlog, tasks, reviews, github, projects } = domains.get();
  const repos = new Set(projects.filter((row) => row.kind === 'repo').map((row) => row.root));
  const seen = new Map<string, string>();
  for (const rows of [backlog, tasks, reviews, github.filter((row) => row.repo && row.repo !== '-')]) {
    for (const row of rows) if (row.root && !repos.has(row.root) && !seen.has(row.root)) seen.set(row.root, row.project || row.root.split('/').pop() || row.root);
  }
  return [...seen].map(([root, project]) => ({ root, project })).sort((a, b) => a.project.localeCompare(b.project));
}

// The projects an agent or a routine starts in: knownProjects, then the declared projects none of those names,
// one with nothing yet but its companion, a new workspace's (#1683), and the folders without a git repo (#1466). A repo
// of a project (kind repo, #1526) is not one: its project is.
export function launchProjects(): { root: string; project: string }[] {
  const known = knownProjects();
  const roots = new Set(known.map((one) => one.root));
  const folders = domains.get().projects.filter((row) => row.root && (row.kind === 'declared' || (row.kind !== 'repo' && row.repo !== '1')) && !roots.has(row.root))
    .map((row) => ({ root: row.root, project: row.project || row.root.split('/').pop() || row.root }));
  return [...known, ...folders].sort((a, b) => a.project.localeCompare(b.project));
}
