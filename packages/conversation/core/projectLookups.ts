// omac — what Settings › Projects looks up live with the accounts connected in omac (#1915), so that a fresh omac, without
// OMAP, finds a project's Asana project and its Gmail label: the Asana projects named like what is typed (OMAP's, when
// its base is there, added with their client) and the account's Gmail labels, those named like the project or its client
// first. Read only; the Settings verbs project-asana-search and project-gmail-labels (packages/code/core/verbs.ts) ask them. Each answer says why it has nothing: no account connected (absent: Settings › Accounts connects one)
// or a read that failed (failed, with the reason). The project's own credential comes first, else the common one.

import { resembles, type AsanaProject } from '@omac/base/projectSuggestions.ts';
import { CredentialUnavailable, credential, type Vault } from './credentials.ts';
import { gmailLabelNames, searchAsanaProjects } from './sourceCards.ts';
import { connectorOf } from './sources.ts';

// labels: those the last read through Claude's connector left (#2130), null when the mails are not read that way.
export type Lookup = { token: (type: 'asana' | 'google') => Promise<string>; fetcher: typeof fetch; labels?: string[] | null };
export type Looked<T> = ({ ok: true } & T) | { ok: false; state: 'absent' | 'failed'; output: string };
export type GmailLabel = { name: string; suggested: boolean };

async function looked<T>(read: () => Promise<T>): Promise<Looked<T>> {
  try {
    return { ok: true, ...(await read()) };
  } catch (error) {
    return { ok: false, state: error instanceof CredentialUnavailable ? 'absent' : 'failed', output: error instanceof Error ? error.message : String(error) };
  }
}

// The Asana projects named like QUERY: the account's (Asana's search), with OMAP's client when it knows the project, then
// OMAP's own that Asana did not give. OMAP alone answers when no Asana account is connected.
export async function asanaLookup(lookup: Lookup, query: string, omap: AsanaProject[]): Promise<Looked<{ projects: AsanaProject[] }>> {
  const wanted = query.trim().toLowerCase();
  const known = new Map(omap.map((asana) => [asana.gid, asana]));
  const omapMatches = omap.filter((asana) => !wanted || `${asana.name} ${asana.client}`.toLowerCase().includes(wanted));
  const found = await looked(async () => ({ projects: await searchAsanaProjects(await lookup.token('asana'), query.trim(), lookup.fetcher) }));
  if (!found.ok) return found.state === 'absent' && omapMatches.length ? { ok: true, projects: omapMatches } : found;
  const given = found.projects.map((asana) => ({ ...asana, client: known.get(asana.gid)?.client ?? '' }));
  const seen = new Set(given.map((asana) => asana.gid));
  return { ok: true, projects: [...given, ...omapMatches.filter((asana) => !seen.has(asana.gid))] };
}

// The account's Gmail labels, those whose last part is named like one of NAMES (the project's name, its folder, its
// client: Clients/Acme for acme) first, marked suggested.
export async function gmailLookup(lookup: Lookup, names: string[]): Promise<Looked<{ labels: GmailLabel[] }>> {
  return looked(async () => {
    const all = lookup.labels ?? await gmailLabelNames(await lookup.token('google'), lookup.fetcher);
    const labels = all.map((name) => ({ name, suggested: names.some((one) => resembles(one, name.split('/').pop() ?? name)) }));
    return { labels: [...labels.filter((label) => label.suggested), ...labels.filter((label) => !label.suggested)] };
  });
}

// The lookups of ROOT's project with the credentials of VAULT.
export const lookupOf = (vault: Vault, root: string): Lookup => ({ token: (type) => credential(root, type, vault), fetcher: vault.fetcher ?? fetch, labels: connectorOf(vault.db, root, 'gmail')?.labels ?? null });
