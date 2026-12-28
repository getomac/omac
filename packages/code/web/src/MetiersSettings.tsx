// omac — Settings › Metiers (#1490): the metiers common to every project (#1517), omac's (metiers/) and those the user
// changed or wrote (STATE/metiers/), then those the workspace shown keeps to itself (STATE/metiers/<workspace>/, #1684),
// each marked « Commun » or with its workspace's colour, opened on its description, its model, its prompt and its
// claude.ai connectors: every connector of the shown workspace's Claude account (named above the list), a switch each,
// on when the metier lists it. A metier decides the
// connectors of its agents (a task's agent: the metier code); a project adds or removes some for its own agents from its
// page (Settings › Projects). Save writes the common file (packages/code/core/metiers.ts, saveMetier): omac's becomes a
// common copy, for every project; Back to omac's removes that copy.
// + Metier (#1491): a few words, Enrich has an agent draft the whole metier (omac metier draft, a job, run on the account
// of a project of the workspace shown), opened in the same editor with its name; saved in the workspace shown. Redraft
// gives the opened one a new draft from an instruction. Nothing is written before Save.
import { useQuery } from '@tanstack/react-query';
import { RefreshList } from '@omac/cockpit/web/RefreshList.tsx';
import { type ReactNode, useEffect, useState } from 'react';
import { api, toast } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { CheckRow } from '@omac/cockpit/web/CheckRow.tsx';
import { addJob, allDomains, currentWorkspace, jobs, workspacePick } from '@omac/cockpit/web/data.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { invalidateStartOptions, queryClient } from '@omac/cockpit/web/query.ts';
import { settings } from '@omac/cockpit/web/settings.ts';
import { ServiceLogo, serviceOf } from '@omac/cockpit/web/ServiceLogo.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { avatarStyle } from '@omac/cockpit/web/WorkspacePicker.tsx';
import { type WorkspaceInfo, workspaceById, workspaceOfRoot } from '@omac/cockpit/web/workspace.ts';
import type { Job } from '@omac/cockpit/web/types.ts';
import { skillAbsent } from './metierSkills.ts';
import './MetiersSettings.css';

export type Routine = { name: string; cron: string; prompt: string };
// workspace: the workspace a metier of source workspace belongs to (#1684).
export type MetierRow = { name: string; description: string; prompt: string; model?: string; connectors: string[]; skills?: string[]; routines?: Routine[]; triageText?: string; brings?: { routines: number; preferences: number }; source: 'omac' | 'common' | 'workspace' | 'project'; overrides: boolean; workspace?: string };
export type ShownWorkspace = Pick<WorkspaceInfo, 'id' | 'name' | 'color'>;
// skills: those installed on the account, undefined when they were not read.
export type Account = { known: string[]; auth: string[]; skills?: string[] };
// skills and routines: undefined keeps the metier's on Save; a draft gives them. triage: the triage block as YAML text
// ('' removes it), undefined keeps it.
export type MetierDraft = { description: string; prompt: string; model: string; connectors: string[]; skills?: string[]; routines?: Routine[]; triage?: string };
export type DraftNote = { kind: 'connector' | 'skill' | 'model' | 'routine' | 'name' | 'taken' | 'empty' | 'failed'; value: string };
export type AiDraft = MetierDraft & { name: string; notes: DraftNote[] };
export type ConnectorLine = { name: string; on: boolean; absent: boolean; auth: boolean };

const keyOf = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase();

// Every connector of the account, then those the metier lists that the account lacks, each with its switch and its marks.
export function connectorLines(account: Account, listed: string[]): ConnectorLine[] {
  const on = new Set(listed.map(keyOf));
  const known = new Set(account.known.map(keyOf));
  const auth = new Set(account.auth.map(keyOf));
  const absent = listed.filter((name, index) => !known.has(keyOf(name)) && listed.findIndex((other) => keyOf(other) === keyOf(name)) === index);
  return [...account.known, ...absent].map((name) => ({ name, on: on.has(keyOf(name)), absent: !known.has(keyOf(name)), auth: auth.has(keyOf(name)) }));
}

const sourceWord = (metier: MetierRow) => (metier.overrides ? t('metiers.source.overrides') : metier.source === 'common' ? t('metiers.source.common') : metier.source === 'project' ? t('metiers.source.project') : t('metiers.source.omac'));

// A connector as its switch says it: the service's mark when omac has it, then its name.
export function ConnectorName({ name }: { name: string }) {
  const words = name.replace(/_/g, ' ');
  const service = serviceOf(words);
  return <span className="connector-name">{service ? <ServiceLogo service={service} size={14} /> : <span className="connector-blank" aria-hidden="true" />}{words}</span>;
}

// Where a metier belongs (#1684): the colour and name of the workspace that keeps it, « Commun » for the others.
export function MetierScope({ metier, workspace }: { metier: Pick<MetierRow, 'source' | 'workspace'>; workspace?: ShownWorkspace }) {
  if (metier.source === 'workspace' && workspace) {
    return <span className="metier-scope own" style={avatarStyle(workspace)}><i aria-hidden="true" />{workspace.name}</span>;
  }
  return <span className="metier-scope">{t('metiers.scope.common')}</span>;
}

// Whose connectors the switches list: the Claude account of the workspace shown.
// REFRESH, beside it: the button that reads the account's connectors again (#1690).
export function AccountNote({ id, refresh = null }: { id: string; refresh?: ReactNode }) {
  return <p className="metiers-account"><span>{t('metiers.account', { account: id })}</span>{refresh}</p>;
}

const draftOf = (metier: MetierRow): MetierDraft => ({
  description: metier.description, prompt: metier.prompt, model: metier.model ?? '', connectors: metier.connectors, skills: metier.skills, routines: metier.routines,
  triage: metier.triageText ?? '',
});

// The metier open in the editor as its file, for the agent that redrafts it.
export function metierMarkdown(name: string, draft: MetierDraft): string {
  const header = [`name: ${name}`, `description: ${JSON.stringify(draft.description)}`, `connectors: ${JSON.stringify(draft.connectors)}`];
  if (draft.skills?.length) header.push(`skills: ${JSON.stringify(draft.skills)}`);
  if (draft.model) header.push(`model: ${draft.model}`);
  if (draft.routines?.length) header.push(`routines: ${JSON.stringify(draft.routines)}`);
  if (draft.triage?.trim()) header.push(`triage:\n${draft.triage.trimEnd().split('\n').map((line) => `  ${line}`).join('\n')}`);
  return `---\n${header.join('\n')}\n---\n${draft.prompt.trim()}\n`;
}

function jobSettled(id: string): Promise<Job | null> {
  return new Promise((resolve) => {
    const settle = () => {
      const job = jobs.get().list.find((known) => known.id === id);
      if (job?.state === 'running' || (!job && !jobs.get().loaded)) return;
      stop();
      resolve(job ?? null);
    };
    const stop = jobs.subscribe(settle);
    settle();
  });
}

// An agent's draft of a metier from WORDS (an instruction on CURRENT, the opened metier's file, when given), read from
// its job. A draft that failed or is unreadable comes back empty, with a note that says why: the editor stays usable.
export async function draftMetierJob(root: string, words: string, current = '', name = ''): Promise<AiDraft> {
  const fallback = (reason: string): AiDraft => ({ name: '', description: words.trim(), prompt: '', model: '', connectors: [], notes: [{ kind: 'failed', value: reason }] });
  try {
    const answer = await api<{ ok: boolean; output?: string; job?: Job }>('/api/metier/draft', { root, words, ...(current ? { current, name } : {}) });
    if (!answer?.ok || !answer.job) return fallback(answer?.output || t('metiers.draft_failed'));
    addJob(answer.job);
    const job = await jobSettled(answer.job.id);
    if (!job || job.state !== 'done') return fallback(job?.reason || job?.output || t('metiers.draft_failed'));
    const draft = JSON.parse(job.output ?? '') as AiDraft;
    return { ...draft, notes: draft.notes ?? [] };
  } catch (error) {
    return fallback((error as Error).message || t('metiers.draft_failed'));
  }
}

const NOTE_WORDS: Record<DraftNote['kind'], (value: string) => string> = {
  connector: (value) => t('metiers.note.connector', { value }),
  skill: (value) => t('metiers.note.skill', { value }),
  model: (value) => t('metiers.note.model', { value }),
  routine: (value) => t('metiers.note.routine', { value }),
  name: (value) => t('metiers.note.name', { value }),
  taken: (value) => t('metiers.note.taken', { value }),
  empty: () => t('metiers.note.empty'),
  failed: (value) => t('metiers.note.failed', { value }),
};

function DraftNotes({ notes }: { notes: DraftNote[] }) {
  if (!notes.length) return null;
  return <ul className="metier-notes">{notes.map((note, index) => <li key={`${note.kind}-${index}`}>{NOTE_WORDS[note.kind]?.(note.value) ?? note.value}</li>)}</ul>;
}

function SkillChips({ names, account, onRemove }: { names: string[]; account: Account; onRemove: (name: string) => void }) {
  return (
    <div className="metier-chips">
      {names.map((name) => (
        <span key={name} className="metier-chip">{name}{skillAbsent(account.skills, name) ? <span className="metier-mark warn">{t('metiers.skill_absent')}</span> : null}<button type="button" aria-label={t('metiers.remove', { name })} onClick={() => onRemove(name)}>×</button></span>
      ))}
    </div>
  );
}

export function MetierEditor({ metier, account, draft, onChange, busy, onSave, onRevert, onClose, name, onName, notes = [], onRedraft, drafting = false }: {
  metier: Pick<MetierRow, 'name' | 'source' | 'overrides'>; account: Account; draft: MetierDraft; onChange: (draft: MetierDraft) => void; busy: boolean;
  onSave: () => void; onRevert: () => void; onClose: () => void;
  name?: string; onName?: (name: string) => void; notes?: DraftNote[]; onRedraft?: (instruction: string) => void; drafting?: boolean;
}) {
  const [instruction, setInstruction] = useState('');
  const set = (change: Partial<MetierDraft>) => onChange({ ...draft, ...change });
  const toggle = (connector: string, on: boolean) =>
    set({ connectors: on ? [...draft.connectors, connector] : draft.connectors.filter((one) => keyOf(one) !== keyOf(connector)) });
  const lines = connectorLines(account, draft.connectors);
  const id = metier.name || 'new';
  const creating = onName !== undefined;
  const redraft = () => {
    if (!onRedraft || !instruction.trim() || drafting) return;
    onRedraft(instruction.trim());
    setInstruction('');
  };
  return (
    <div className="metier-editor">
      {metier.source === 'omac' ? <p className="hint">{t('metiers.copy_note')}</p> : null}
      <DraftNotes notes={notes} />
      {creating ? (
        <>
          <label htmlFor={`metier-name-${id}`}>{t('metiers.name')}</label>
          <input id={`metier-name-${id}`} value={name ?? ''} pattern="[a-z0-9][a-z0-9_-]*" onChange={(event) => onName(event.target.value.toLowerCase().replace(/\s+/g, '-'))} />
        </>
      ) : null}
      <label htmlFor={`metier-description-${id}`}>{t('metiers.description')}</label>
      <input id={`metier-description-${id}`} value={draft.description} onChange={(event) => set({ description: event.target.value })} />
      <label htmlFor={`metier-model-${id}`}>{t('metiers.model')}</label>
      <input id={`metier-model-${id}`} value={draft.model} placeholder={t('metiers.model_none')} onChange={(event) => set({ model: event.target.value.trim() })} />
      <label htmlFor={`metier-prompt-${id}`}>{t('metiers.prompt')}</label>
      <textarea id={`metier-prompt-${id}`} rows={14} value={draft.prompt} onChange={(event) => set({ prompt: event.target.value })} />
      <h4>{t('metiers.connectors')}</h4>
      <p className="hint">{metier.name === 'code' ? t('metiers.connectors_code') : t('metiers.connectors_note')}</p>
      {lines.length ? (
        <div className="metier-connectors">
          {lines.map((line) => (
            <CheckRow
              key={line.name}
              checked={line.on}
              onChange={(on) => toggle(line.name, on)}
              label={<><ConnectorName name={line.name} />{line.absent ? <span className="metier-mark warn">{t('metiers.absent')}</span> : null}{line.auth ? <span className="metier-mark">{t('metiers.auth')}</span> : null}</>}
            />
          ))}
        </div>
      ) : <div className="none">{t('metiers.no_connectors')}</div>}
      {draft.skills?.length ? (
        <>
          <h4>{t('metiers.skills')}</h4>
          <SkillChips names={draft.skills} account={account} onRemove={(skill) => set({ skills: draft.skills?.filter((one) => one !== skill) })} />
        </>
      ) : null}
      {draft.routines?.length ? (
        <>
          <h4>{t('metiers.routines')}</h4>
          <ul className="metier-routines">
            {draft.routines.map((routine) => (
              <li key={routine.name}>
                <b>{routine.name}</b> <code>{routine.cron}</code>
                <button type="button" aria-label={t('metiers.remove', { name: routine.name })} onClick={() => set({ routines: draft.routines?.filter((one) => one !== routine) })}>×</button>
                <small>{routine.prompt}</small>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {draft.triage !== undefined ? (
        <>
          <h4><label htmlFor={`metier-triage-${id}`}>{t('metiers.triage')}</label></h4>
          <p className="hint">{t('metiers.triage_note')}</p>
          <textarea id={`metier-triage-${id}`} rows={draft.triage.trim() ? 14 : 3} spellCheck={false} value={draft.triage} placeholder={t('metiers.triage_none')} onChange={(event) => set({ triage: event.target.value })} />
        </>
      ) : null}
      {onRedraft ? (
        <div className="metier-redraft">
          <input
            value={instruction} placeholder={t('metiers.redraft_placeholder')} aria-label={t('metiers.redraft')}
            onChange={(event) => setInstruction(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') redraft(); }}
          />
          <Button tone="ghost" disabled={drafting || busy || !instruction.trim()} aria-busy={drafting || undefined} onClick={redraft}>{drafting ? <WorkDots /> : t('metiers.redraft')}</Button>
        </div>
      ) : null}
      <div className="metier-actions">
        <Button tone="primary" disabled={busy || drafting || (creating && !name?.trim()) || !draft.description.trim() || !draft.prompt.trim()} onClick={onSave}>{t('metiers.save')}</Button>
        {metier.overrides ? <Button tone="ghost" disabled={busy} onClick={onRevert}>{t('metiers.revert')}</Button> : null}
        <Button tone="ghost" disabled={busy} onClick={onClose}>{t('metiers.close')}</Button>
      </div>
    </div>
  );
}

// + Metier: a few words, then Enrich (an agent's draft) or Write it myself; the draft opens in the editor, saved as a new
// common metier (POST /api/metier/create). Nothing is written before Save; a name taken is refused there.
export function MetierCreatorView({ words, onWords, drafting, onEnrich, onBlank, onCancel, editor }: {
  words: string; onWords: (words: string) => void; drafting: boolean;
  onEnrich?: () => void; onBlank: () => void; onCancel: () => void; editor: ReactNode;
}) {
  if (editor) return <div className="metier-creator">{editor}</div>;
  return (
    <div className="metier-creator">
      <label htmlFor="metier-words">{t('metiers.words')}</label>
      <input
        id="metier-words" value={words} placeholder={t('metiers.words_placeholder')} autoFocus disabled={drafting}
        onChange={(event) => onWords(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && words.trim()) (onEnrich ?? onBlank)(); }}
      />
      <p className="hint">{drafting ? t('metiers.drafting') : onEnrich ? t('metiers.words_hint') : t('metiers.no_project')}</p>
      <div className="metier-actions">
        {onEnrich ? <Button tone="primary" disabled={drafting || !words.trim()} aria-busy={drafting || undefined} onClick={onEnrich}>{drafting ? <WorkDots /> : t('metiers.enrich')}</Button> : null}
        <Button tone="ghost" disabled={drafting} onClick={onBlank}>{t('metiers.write_myself')}</Button>
        <Button tone="ghost" onClick={onCancel}>{t('metiers.close')}</Button>
      </div>
    </div>
  );
}

// accountId: the Claude account the connectors are read from (claude, claude-perso); workspaceConnectors: what the
// workspace asked changes of each metier (asked with workspace).
export type MetiersAnswer = { ok: boolean; metiers: MetierRow[]; errors: string[]; account: Account; accountId?: string; workspace?: string; workspaceConnectors?: Record<string, { add: string[]; remove: string[] }> };
// The metiers with the connectors of a Claude account: those the project at root may take (its workspace's changes
// applied) and its account's; with workspace, the common ones and the workspace's own, and its account's; else the
// common ones and the default account's.
export const metiersQuery = (root = '', workspace = '') => ({
  queryKey: ['metiers', root, workspace, language()],
  queryFn: () => api<MetiersAnswer>(root ? `/api/metiers?root=${encodeURIComponent(root)}` : workspace ? `/api/metiers?workspace=${encodeURIComponent(workspace)}` : '/api/metiers'),
});

async function metiersChanged() {
  await queryClient.invalidateQueries({ queryKey: ['metiers'] });
  await invalidateStartOptions();
}

// root: the project whose account and checkout the drafting agent reads, '' for none (no Enrich); the metier is written
// in workspace (#1684), common without.
// shown: the workspace whose account's connectors the editor lists, the project's at root without.
export function MetierCreator({ root, workspace = '', shown = workspace, onSaved, onCancel }: { root: string; workspace?: string; shown?: string; onSaved: (name: string) => void; onCancel: () => void }) {
  const { data } = useQuery(metiersQuery(shown ? '' : root, shown));
  const account = data?.account ?? { known: [], auth: [] };
  const [words, setWords] = useState('');
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<MetierDraft | null>(null);
  const [notes, setNotes] = useState<DraftNote[]>([]);
  const [drafting, setDrafting] = useState(false);
  const [busy, setBusy] = useState(false);
  const enrich = async (instruction = '') => {
    if (drafting || !root) return;
    setDrafting(true);
    const got = await draftMetierJob(root, instruction || words, draft && instruction ? metierMarkdown(name, draft) : '', instruction ? name : '');
    setDrafting(false);
    const { name: drafted, notes: said, ...rest } = got;
    if (draft && instruction && !rest.prompt.trim()) {
      setNotes(said);
      return;
    }
    setNotes(said);
    setName(drafted || name);
    setDraft(rest.prompt.trim() ? rest : { ...rest, description: words.trim() });
  };
  const blank = () => {
    setNotes([]);
    setDraft({ description: words.trim(), prompt: t('newagent.write.template'), model: '', connectors: [] });
  };
  const save = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const answer = await api<{ ok: boolean; output?: string; metier?: { name: string } }>('/api/metier/create', { name: name.trim(), ...draft, model: draft.model || undefined, ...(workspace ? { workspace } : {}) });
      if (!answer?.ok) {
        toast(answer?.output || t('metiers.failed'), true);
        return;
      }
      await metiersChanged();
      toast(t('metiers.saved', { name: name.trim() }));
      onSaved(answer.metier?.name ?? name.trim());
    } catch (error) {
      toast((error as Error).message || t('metiers.failed'), true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <MetierCreatorView
      words={words} onWords={setWords} drafting={drafting}
      onEnrich={root ? () => void enrich() : undefined} onBlank={blank} onCancel={onCancel}
      editor={draft ? (
        <MetierEditor
          metier={{ name: '', source: 'common', overrides: false }} account={account} draft={draft} onChange={setDraft} busy={busy}
          onSave={() => void save()} onRevert={() => {}} onClose={onCancel} name={name} onName={setName} notes={notes}
          onRedraft={root ? (instruction) => void enrich(instruction) : undefined} drafting={drafting}
        />
      ) : null}
    />
  );
}

export function MetiersView({ metiers, errors, account, accountId = 'claude', workspace, opened, onOpen, draft, onDraft, busy, onSave, onRevert, notes = [], onRedraft, drafting = false, creator = null, onCreate, refresh = null }: {
  metiers: MetierRow[] | null; errors: string[]; account: Account; accountId?: string; workspace?: ShownWorkspace; refresh?: ReactNode;
  opened: string; onOpen: (name: string) => void; draft: MetierDraft | null; onDraft: (draft: MetierDraft) => void;
  busy: boolean; onSave: () => void; onRevert: () => void;
  notes?: DraftNote[]; onRedraft?: (instruction: string) => void; drafting?: boolean; creator?: ReactNode; onCreate?: () => void;
}) {
  return (
    <div className="metiers-settings">
      <div className="metiers-head">
        <p className="hint">{t('metiers.note')}</p>
        {onCreate ? <Button tone="ghost" className="metiers-new" disabled={!!creator} onClick={onCreate}>{workspace ? t('metiers.new_in', { workspace: workspace.name }) : t('metiers.new')}</Button> : null}
      </div>
      <AccountNote id={accountId} refresh={refresh} />
      {creator}
      {metiers === null ? <div className="none">{t('metiers.loading')}</div> : (
        <ul className="metier-list">
          {metiers.map((metier) => (
            <li key={metier.name} className={opened === metier.name ? 'open' : undefined}>
              <button type="button" className="metier-row" aria-expanded={opened === metier.name} onClick={() => onOpen(opened === metier.name ? '' : metier.name)}>
                <span className="metier-name"><b>{metier.name}</b><small>{metier.description}</small></span>
                <span className="metier-tags">
                  <MetierScope metier={metier} workspace={workspace} />
                  {metier.source === 'workspace' ? null : <span className={`metier-source ${metier.overrides ? 'overrides' : metier.source}`}>{sourceWord(metier)}</span>}
                </span>
                <span className="metier-count">{t('metiers.count', { count: String(metier.connectors.length) })}</span>
              </button>
              {opened === metier.name && draft ? (
                <MetierEditor metier={metier} account={account} draft={draft} onChange={onDraft} busy={busy} onSave={onSave} onRevert={onRevert} onClose={() => onOpen('')} notes={notes} onRedraft={onRedraft} drafting={drafting} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {errors.length ? <div className="metier-errors">{errors.map((error) => <p key={error}>{error}</p>)}</div> : null}
    </div>
  );
}

// The workspace the cockpit shows and the first of its projects (the one whose account and checkout a draft reads).
export function useShownWorkspace(): { workspace: WorkspaceInfo | undefined; root: string; many: boolean } {
  const workspaces = useSelector(allDomains, (state) => state.workspaces);
  useSelector(workspacePick, (state) => state.picked);
  const projects = useSelector(settings, (state) => state.projects) ?? [];
  const id = currentWorkspace();
  const workspace = workspaces.list.length ? workspaceById(workspaces, id) : undefined;
  const first = projects.find((project) => workspaceOfRoot(workspaces, String(project.path ?? '')) === id);
  return { workspace, root: String(first?.path ?? ''), many: workspaces.list.length > 1 };
}

export function MetiersBody() {
  const { workspace, root, many } = useShownWorkspace();
  const shown = workspace?.id ?? '';
  // With one workspace, a new metier is common, as before #1684: it stays for every workspace added later.
  const target = many ? shown : '';
  const [opened, setOpened] = useState('');
  const [draft, setDraft] = useState<MetierDraft | null>(null);
  const [notes, setNotes] = useState<DraftNote[]>([]);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [creating, setCreating] = useState(false);
  const query = metiersQuery(shown ? '' : root, shown);
  const { data } = useQuery(query);
  const metiers = data?.metiers ?? null;
  // The open metier's draft taken again when another opens or its file changed, not on a read that brings it unchanged
  // (Refresh reads the account's connectors again: an edit under way stays).
  const openedRow = metiers?.find((one) => one.name === opened);
  const openedFile = openedRow ? JSON.stringify(draftOf(openedRow)) : '';
  useEffect(() => {
    setDraft(openedRow ? draftOf(openedRow) : null);
    setNotes([]);
  }, [opened, openedFile]);
  const call = async (path: string, body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      const answer = await api<{ ok: boolean; output?: string }>(path, body);
      if (!answer?.ok) {
        toast(answer?.output || t('metiers.failed'), true);
        return;
      }
      await metiersChanged();
      toast(done);
    } catch (error) {
      toast((error as Error).message || t('metiers.failed'), true);
    } finally {
      setBusy(false);
    }
  };
  const redraft = async (instruction: string) => {
    if (!draft || drafting || !root) return;
    setDrafting(true);
    const { name: _name, notes: said, ...got } = await draftMetierJob(root, instruction, metierMarkdown(opened, draft), opened);
    setDrafting(false);
    setNotes(said);
    if (got.prompt.trim()) setDraft({ ...got, triage: draft.triage });
  };
  return (
    <MetiersView
      metiers={metiers} errors={data?.errors ?? []} account={data?.account ?? { known: [], auth: [] }}
      opened={opened} onOpen={(name) => { setOpened(name); if (name) setCreating(false); }} draft={draft} onDraft={setDraft} busy={busy}
      accountId={data?.accountId} workspace={many ? workspace : undefined} refresh={<RefreshList queryKey={query.queryKey} />}
      onSave={() => draft && void call('/api/metier/save', { name: opened, ...draft, ...(shown ? { workspace: shown } : {}) }, t('metiers.saved', { name: opened }))}
      onRevert={() => void call('/api/metier/revert', { name: opened }, t('metiers.reverted', { name: opened }))}
      notes={notes} onRedraft={root ? (instruction) => void redraft(instruction) : undefined} drafting={drafting}
      onCreate={() => { setCreating(true); setOpened(''); }}
      creator={creating ? <MetierCreator root={root} workspace={target} shown={shown} onSaved={(name) => { setCreating(false); setOpened(name); }} onCancel={() => setCreating(false)} /> : null}
    />
  );
}
