import { api, noAnswer, toast, upload } from '@omac/cockpit/web/api.ts';
import { composeRoot } from './composeRoot.ts';
import { addJob, jobs, knownProjects, launchProjects } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import type { Uploaded } from '@omac/cockpit/web/attaching.ts';
import { inOrder, insertAt } from './inOrder.ts';
import { createStore } from '@omac/cockpit/web/store.ts';
import type { Job } from '@omac/cockpit/web/types.ts';
import { leaveFor, selectItem } from '@omac/cockpit/web/ui.ts';

export type Ready = { title: string; body: string };
export type Draft = { title: string; body: string; job: string; ready: Ready | null; error: string; at?: number };

// A draft left alone this long is forgotten: a new issue never opens on one written days ago.
const DRAFT_KEEP_MS = 2 * 24 * 3600 * 1000;

const EMPTY: Draft = { title: '', body: '', job: '', ready: null, error: '' };

const readKept = (): { last: string; drafts: Record<string, Draft> } => {
  try {
    const kept = JSON.parse(localStorage.getItem('omac.compose') ?? 'null');
    const fresh = Object.entries((kept?.drafts ?? {}) as Record<string, Draft>)
      .filter(([, draft]) => Date.now() - (draft.at ?? 0) < DRAFT_KEEP_MS)
      .map(([root, draft]): [string, Draft] => [root, { ...draft, error: '' }]);
    return { last: kept?.last ?? '', drafts: Object.fromEntries(fresh) };
  } catch {
    return { last: '', drafts: {} };
  }
};

export const compose = createStore({ ...readKept(), creating: false, attaching: 0 });

export const draftOf = (drafts: Record<string, Draft>, root: string): Draft => drafts[root] ?? EMPTY;

const emptyDraft = (draft: Draft) => !draft.title && !draft.body && !draft.job && !draft.ready && !draft.error;

function keep(drafts: Record<string, Draft>, last = compose.get().last) {
  const kept = Object.fromEntries(Object.entries(drafts).filter(([, draft]) => !emptyDraft(draft)));
  compose.set({ drafts: kept, last });
  try {
    const saved = Object.fromEntries(Object.entries(kept).map(([root, draft]) => [root, { ...draft, error: '' }]));
    localStorage.setItem('omac.compose', JSON.stringify({ last, drafts: saved }));
  } catch {}
}

export function updateDraft(root: string, patch: Partial<Draft>) {
  const { drafts } = compose.get();
  keep({ ...drafts, [root]: { ...draftOf(drafts, root), ...patch, at: Date.now() } });
}

export function discardDraft(root: string) {
  const { [root]: _gone, ...rest } = compose.get().drafts;
  keep(rest);
}

export const composeProjects = knownProjects;

export const currentComposeRoot = () => composeRoot(composeProjects(), compose.get().last);

// The projects an agent starts in, folders without a git repo too (#1466), and the one picked among them.
export const launchComposeProjects = launchProjects;
export const currentLaunchRoot = () => composeRoot(launchComposeProjects(), compose.get().last);

export function openComposer(root?: string) {
  keep(compose.get().drafts, root || compose.get().last);
  leaveFor('backlog');
  selectItem('new', 'new');
}

// The project a new issue goes to, chosen without moving any draft (the Dashboard's field keeps its own text).
export const pickComposeRoot = (root: string) => keep(compose.get().drafts, root);

export function switchProject(root: string) {
  const { drafts } = compose.get();
  const last = currentComposeRoot();
  const from = draftOf(drafts, last);
  const to = draftOf(drafts, root);
  if (!to.title && !to.body && !from.job && !from.ready) {
    keep({ ...drafts, [root]: { ...to, title: from.title, body: from.body, at: Date.now() }, [last]: { ...from, title: '', body: '', error: '' } }, root);
    return;
  }
  keep(drafts, root);
}

export function useDraft(root: string) {
  const draft = draftOf(compose.get().drafts, root);
  if (draft.ready) updateDraft(root, { title: draft.ready.title, body: draft.ready.body, ready: null, error: '' });
}

export function parseDraft(text: string): Ready {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const first = Math.max(0, lines.findIndex((line) => line.trim()));
  return { title: lines[first].replace(/^#+\s*/, '').trim(), body: lines.slice(first + 1).join('\n').trim() };
}

function syncDrafts(list: Job[], listed: boolean) {
  const { drafts } = compose.get();
  const next = { ...drafts };
  let changed = false;
  for (const job of list) {
    if (job.kind !== 'draft' || job.state !== 'running' || !job.root) continue;
    const draft = draftOf(next, job.root);
    if (draft.job !== job.id) {
      next[job.root] = { ...draft, job: job.id, ready: null, error: '' };
      changed = true;
    }
  }
  for (const [root, draft] of Object.entries(next)) {
    if (!draft.job) continue;
    const job = list.find((known) => known.id === draft.job);
    if (job?.state === 'running' || (!job && !listed)) continue;
    const settled = job?.state === 'done' ? { ready: parseDraft(job.output ?? ''), error: '' } : { error: job ? job.reason || job.output || t('compose.no_draft') : t('compose.draft_lost') };
    next[root] = { ...draft, job: '', ...settled };
    changed = true;
  }
  if (changed) keep(next);
}

jobs.subscribe(() => syncDrafts(jobs.get().list, jobs.get().loaded));

export async function draftIssue() {
  const { drafts } = compose.get();
  const root = currentComposeRoot();
  const draft = draftOf(drafts, root);
  const idea = [draft.title.trim(), draft.body.trim()].filter(Boolean).join('\n\n');
  if (!idea) return toast(t('compose.idea_first'), true);
  try {
    const result = await api('/api/issue/draft', { root, text: idea });
    if (!result.ok) return toast(result.output || t('compose.draft_failed'), true);
    updateDraft(root, { job: result.job.id, ready: null, error: '' });
    addJob(result.job);
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
  }
}

// In the project picked in the composer, or in `root` (a start box's project).
export async function createIssue(stayHere = false, afterCreate?: (number: string) => Promise<void>, root = currentComposeRoot()) {
  const { drafts, creating } = compose.get();
  const draft = draftOf(drafts, root);
  if (creating) return false;
  if (!draft.title.trim()) {
    toast(t('compose.title_needed'), true);
    return false;
  }
  compose.set({ creating: true });
  let result: { ok: boolean; output?: string; number?: string; warning?: string };
  try {
    result = await api('/api/issue/create', { root, title: draft.title.trim(), body: draft.body });
  } catch (error) {
    result = { ok: false, output: (error as Error).message === 'token' ? '' : noAnswer(error) };
  }
  compose.set({ creating: false });
  if (!result.ok) {
    const error = result.output || t('compose.create_failed');
    updateDraft(root, { error });
    if (result.output) toast(error, true);
    return false;
  }
  discardDraft(root);
  toast(t('compose.created', { number: result.number ?? '' }));
  if (afterCreate && result.number) await afterCreate(result.number);
  if (stayHere) return true;
  leaveFor('backlog');
  selectItem('issue', `${root}#${result.number}`);
  return true;
}

// A file put on the project's GitHub for an issue: the markdown that shows it, or why it failed.
export async function uploadIssueFile(root: string, file: File): Promise<Uploaded> {
  let result: { ok: boolean; output?: string; markdown?: string };
  try {
    const name = file.name || (file.type.startsWith('image/') ? `image.${file.type.split('/')[1]}` : 'file');
    result = await upload(`/api/issue/attach?${new URLSearchParams({ root, name })}`, file, file.type || 'application/octet-stream');
  } catch (error) {
    result = { ok: false, output: (error as Error).message };
  }
  if (result.ok) return { ok: true, line: result.markdown ?? '' };
  const reason = result.output || t('compose.attach_failed');
  toast(file.name ? `${file.name} : ${reason}` : reason, true);
  return { ok: false, reason };
}

async function uploadToIssue(root: string, file: File): Promise<string | null> {
  toast(file.name ? t('compose.sending_file', { name: file.name }) : t('compose.sending_a_file'));
  const result = await uploadIssueFile(root, file);
  compose.set({ attaching: compose.get().attaching - 1 });
  return result.ok ? result.line : null;
}

export type BodyText = { read: () => string; write: (body: string) => void };

export const draftBody = (root: string): BodyText => ({
  read: () => draftOf(compose.get().drafts, root).body,
  write: (body) => updateDraft(root, { body }),
});

export async function attachToIssue(root: string, files: File[], at: number, text: BodyText = draftBody(root)) {
  compose.set({ attaching: compose.get().attaching + files.length });
  let cursor = at;
  await inOrder(
    files.map((file) => uploadToIssue(root, file)),
    (markdown) => {
      const inserted = insertAt(text.read(), cursor, markdown);
      text.write(inserted.body);
      cursor = inserted.next;
    },
  );
}
