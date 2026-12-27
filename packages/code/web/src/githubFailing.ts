// The repos whose last GitHub read failed (github.tsv): their PRs and CI are as last read (#615).
export type GithubFailure = { project: string; error: string; updated: number };

export const githubFailing = (rows: Record<string, string>[]): GithubFailure[] =>
  rows.filter((row) => row.error && row.error !== '-').map((row) => ({ project: row.project, error: row.error, updated: Number(row.updated) || 0 }));
