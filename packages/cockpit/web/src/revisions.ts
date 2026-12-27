// The server numbers what it says (packages/base/core/bus.ts): every domain has a revision that only goes up while the server
// runs, and a snapshot carries them with its cursor. A page that heard a revision refuses a lower one, so that a
// snapshot or a patch overtaken by a reconnection never brings back what a newer one replaced.

export type Revisions = { boot: string; domains: Record<string, number>; jobs: number };

export const noRevisions = (): Revisions => ({ boot: '', domains: {}, jobs: -1 });

type Heard = Record<string, unknown> & { revs?: Record<string, number>; boot?: string; cursor?: number };

// The domains of a state or a patch that are not older than what was heard. A snapshot repeats the revision it
// had (equal is accepted); a patch brings a new one (equal is the same patch again). A new boot starts over.
export function freshDomains<T extends Heard>(seen: Revisions, heard: T, snapshot: boolean): Record<string, unknown> {
  const { revs = {}, cursor: _cursor, ...domains } = heard;
  if (snapshot && heard.boot !== undefined && heard.boot !== seen.boot) {
    seen.boot = heard.boot;
    seen.domains = {};
    seen.jobs = -1;
  }
  const fresh: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(domains)) {
    const rev = revs[name];
    const known = seen.domains[name];
    if (rev !== undefined && known !== undefined && (snapshot ? rev < known : rev <= known)) continue;
    if (rev !== undefined) seen.domains[name] = rev;
    fresh[name] = value;
  }
  return fresh;
}

// A jobs list is not older than the last one heard.
export function freshJobs(seen: Revisions, version: number | undefined): boolean {
  if (version === undefined) return true;
  if (version < seen.jobs) return false;
  seen.jobs = version;
  return true;
}
