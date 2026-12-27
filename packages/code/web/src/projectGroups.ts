// omac — the projects as the Projects list and a project's page show them (#1663): one line per project, its code repos
// under it. A repo goes under the project whose folder holds it (~/Projets/<p>/dev/<role>, even when it was declared as
// a project of its own) or that names it as its repo resource; a repo no project holds (~/Dev/omac) stays a line,
// marked as a repo. Pure: the rows are settings.projects'.

type Row = { label?: string; path?: string; repo?: string; remote?: string; resources?: string };
type RepoResource = { id?: number; kind?: string; ref?: string; role?: string; main?: boolean; remote?: string; missing?: boolean };

// id: its resource's, 0 when the project only holds it in its folder.
export type ProjectRepo = { id: number; path: string; role: string; main: boolean; remote: string; github: string; label: string; missing: boolean };
export type ProjectGroup<P extends Row> = { project: P; repos: ProjectRepo[]; loneRepo: boolean };

const trimmed = (folder = '') => folder.replace(/\/+$/, '');
const baseName = (folder: string) => trimmed(folder).split('/').pop() || folder;

const repoResources = (row: Row): RepoResource[] => {
  try {
    const listed = JSON.parse(row.resources || '[]');
    return Array.isArray(listed) ? listed.filter((one) => one?.kind === 'repo' && typeof one.ref === 'string') : [];
  } catch {
    return [];
  }
};

// The GitHub owner/repo of a remote URL (https or ssh), '' for another host.
export const githubOf = (remote = '') => remote.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/)?.[1] ?? '';

// The role proposed for a repo: its name (owner/repo, an https or ssh URL), .git dropped, as a folder's slug.
export const repoRole = (source: string) =>
  baseName(source.trim().replace(/\.git$/, '').replace(/^.*:/, '/'))
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '');

// The row that holds ROW: the one naming it as a repo, else the one whose folder holds it (the deepest), none for a project.
function holderOf<P extends Row>(row: P, rows: P[]): P | undefined {
  const path = trimmed(row.path);
  const others = rows.filter((other) => trimmed(other.path) !== path);
  const naming = others.find((other) => repoResources(other).some((one) => trimmed(one.ref) === path));
  if (naming) return naming;
  return others.filter((other) => trimmed(other.path) && path.startsWith(`${trimmed(other.path)}/`))
    .sort((a, b) => trimmed(b.path).length - trimmed(a.path).length)[0];
}

export function projectGroups<P extends Row>(rows: P[]): ProjectGroup<P>[] {
  const top = (row: P): P => {
    let at = row;
    for (let hops = 0, up = holderOf(at, rows); up && hops < rows.length; hops++, up = holderOf(at, rows)) at = up;
    return at;
  };
  const groups = new Map<P, ProjectRepo[]>();
  for (const row of rows) if (top(row) === row) groups.set(row, []);
  const add = (group: ProjectRepo[], repo: Omit<ProjectRepo, 'github'>) => {
    const known = group.find((one) => one.path === repo.path);
    if (!known) group.push({ ...repo, github: githubOf(repo.remote) });
    else Object.assign(known, { id: known.id || repo.id, label: known.label || repo.label, remote: known.remote || repo.remote, main: known.main || repo.main, github: githubOf(known.remote || repo.remote) });
  };
  for (const [project, group] of groups) {
    for (const one of repoResources(project)) {
      const path = trimmed(one.ref);
      if (path === trimmed(project.path)) continue;
      const row = rows.find((other) => trimmed(other.path) === path);
      add(group, { id: Number(one.id) || 0, path, role: one.role || repoRole(path), main: !!one.main, remote: one.remote || row?.remote || '', label: row?.label ?? '', missing: !!one.missing });
    }
  }
  for (const row of rows) {
    const project = top(row);
    if (project === row) continue;
    const path = trimmed(row.path);
    add(groups.get(project)!, { id: 0, path, role: baseName(path), main: false, remote: row.remote || '', label: row.label ?? '', missing: false });
  }
  return [...groups].map(([project, repos]) => ({
    project, loneRepo: project.repo === '1',
    repos: repos.map((repo, i) => ({ repo, i })).sort((a, b) => Number(b.repo.main) - Number(a.repo.main) || a.i - b.i).map(({ repo }) => repo),
  }));
}

// The project whose folder PATH is, or whose repo it is: its row, none when no project holds it.
export function projectHolding<P extends Row>(path: string, rows: P[]): P | undefined {
  const folder = trimmed(path);
  return projectGroups(rows).find(({ project, repos }) => trimmed(project.path) === folder || repos.some((repo) => repo.path === folder))?.project;
}
