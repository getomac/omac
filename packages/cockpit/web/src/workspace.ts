// The workspaces (#1679, docs/WORKSPACES.md): the cockpit shows one at a time, the one this device picked. Every row of the
// state that names a project (its `root`) is kept only when that project is in the workspace shown; what names none (omac's
// own messages, the update) stays. A project no workspace claims is in « Travail » (`work`).

// connectors: what the workspace changes of each metier's claude.ai connectors for its projects (#1684).
export type WorkspaceInfo = { id: string; name: string; color: number; position: number; settings: Record<string, string>; phone: boolean; connectors?: Record<string, { add: string[]; remove: string[] }> };
export type Workspaces = { list: WorkspaceInfo[]; projects: Record<string, string> };

export const DEFAULT_WORKSPACE = 'work';
export const NO_WORKSPACES: Workspaces = { list: [], projects: {} };

export const workspaceOfRoot = (workspaces: Workspaces, root: string): string => workspaces.projects[root] ?? DEFAULT_WORKSPACE;

// The workspace a device shows: the one it picked while it exists, else Travail.
export const shownWorkspace = (workspaces: Workspaces, picked: string): string =>
  workspaces.list.some((one) => one.id === picked) ? picked : DEFAULT_WORKSPACE;

export const workspaceById = (workspaces: Workspaces, id: string): WorkspaceInfo =>
  workspaces.list.find((one) => one.id === id) ?? workspaces.list.find((one) => one.id === DEFAULT_WORKSPACE)
    ?? { id: DEFAULT_WORKSPACE, name: 'Travail', color: 0, position: 0, settings: {}, phone: true };

// A workspace's avatar: the first letter of its name.
export const workspaceInitial = (name: string) => (name.trim()[0] ?? '?').toLocaleUpperCase();

const rootOf = (row: unknown): string => (row && typeof row === 'object' && typeof (row as { root?: unknown }).root === 'string' ? (row as { root: string }).root : '');

// The rows of ROWS in the workspace ID: those without a project stay.
export function rowsIn<T>(rows: T[], workspaces: Workspaces, id: string): T[] {
  return rows.filter((row) => {
    const root = rootOf(row);
    return !root || workspaceOfRoot(workspaces, root) === id;
  });
}

// The rows of a list the cockpit reads outside the state (GET /api/routines…) as the workspace ID shows them, filtered
// as the state is: none before the state is read (loaded), when the workspaces are not known yet, so that a project of
// another workspace never shows, not even while the cockpit loads (#1683).
export function shownRows<T>(rows: T[], workspaces: Workspaces, id: string, loaded: boolean): T[] {
  if (!loaded) return [];
  return workspaces.list.length < 2 ? rows : rowsIn(rows, workspaces, id);
}

// The part of the state PART as the workspace ID shows it: each list filtered on its rows' project, the companions'
// proposals too. With one workspace, all is shown as before.
export function inWorkspace<T extends Record<string, unknown>>(part: T, workspaces: Workspaces, id: string): T {
  if (workspaces.list.length < 2) return part;
  const shown: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(part)) {
    if (name === 'workspaces') shown[name] = value;
    else if (Array.isArray(value)) shown[name] = rowsIn(value, workspaces, id);
    else if (name === 'agentProposals' && value && Array.isArray((value as { proposals?: unknown }).proposals)) {
      shown[name] = { ...(value as object), proposals: rowsIn((value as { proposals: unknown[] }).proposals, workspaces, id) };
    } else shown[name] = value;
  }
  return shown as T;
}

// How many rows of ROWS wait in each workspace but ID: the badge of the picker says what waits elsewhere.
export function elsewhere<T>(rows: T[], workspaces: Workspaces, id: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const root = rootOf(row);
    const of = root ? workspaceOfRoot(workspaces, root) : id;
    if (of !== id) counts[of] = (counts[of] ?? 0) + 1;
  }
  return counts;
}
