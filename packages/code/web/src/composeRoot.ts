export const composeRoot = (projects: { root: string }[], last: string): string =>
  projects.some((project) => project.root === last) ? last : (projects[0]?.root ?? last);

type HomeProject = { root: string; project: string };
type ProjectRow = { root?: string; project?: string; kind?: string; role?: string };

const repoLabel = (root: string, rows: ProjectRow[]) => {
  const own = rows.find((row) => row.root === root);
  const name = root.split('/').filter(Boolean).pop() || root;
  return own?.project ? `${own.project} · ${own.role || name}` : name;
};

// The home's projects, the one it shows and the issue it holds. An issue put there whose root no project lists (a repo
// of a project folder, projects.tsv kind repo, #1660) brings its root in, named after its project: the box keeps it and
// starts it on that repo, as the start of its own panel would.
export function homeChoice<T extends { root: string }>(known: HomeProject[], last: string, picked: T | null, rows: ProjectRow[] = []) {
  const outside = !!picked && !known.some((one) => one.root === picked.root);
  const projects = picked && outside ? [...known, { root: picked.root, project: repoLabel(picked.root, rows) }] : known;
  const root = picked && outside ? picked.root : composeRoot(known, last);
  return { projects, root, outside, issue: picked && picked.root === root ? picked : null };
}
