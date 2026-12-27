import { useQuery } from '@tanstack/react-query';
import { diffLines } from 'diff';
import { type ReactNode, useState } from 'react';
import { api, toast } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { queryClient } from '@omac/cockpit/web/query.ts';
import { PROOF_KEY } from './EnvironmentProof.tsx';
import './ProjectEnvironment.css';

// What /api/environment answers (packages/cockpit/core/api.ts environmentStatus, #1221).
export type EnvironmentStatus = {
  file: string | null;
  sha: string;
  errors: string[];
  conflicts: { setting: string; value: string; key: string; file: string }[];
  draft: { environment: unknown; notes: Record<string, { source: string; confidence: 'sure' | 'inferred' | 'unknown' }>; unknowns: string[]; blockers: string[]; missingVariables: string[] } | null;
  draftYaml?: string;
  validated: { sha: string; content: string; at: number } | null;
  trust: { state: 'none' | 'unvalidated' | 'validated' | 'changed'; commands: string[] };
  // The environment omac keeps itself, no file in the repository (#1809), and where the one omac runs comes from.
  kept?: { sha: string; content: string; at: number } | null;
  source?: 'omac' | 'repo' | 'settings';
};

const trustPill = (state: EnvironmentStatus['trust']['state']) =>
  state === 'validated' ? <Pill tone="good">{t('envfile.validated')}</Pill>
    : state === 'changed' ? <Pill tone="warn">{t('envfile.changed')}</Pill>
      : state === 'unvalidated' ? <Pill tone="warn">{t('envfile.unvalidated')}</Pill>
        : <Pill tone="dim">{t('envfile.none')}</Pill>;

// The proof's card says whether the file is validated: it is read again too.
const refresh = () => Promise.all([['environment'], [PROOF_KEY]].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
const failed = (error: unknown) => toast(error instanceof Error ? error.message : String(error), true);

// The editor of an environment kept in omac: YAML in the .omac.yml schema, checked by the Core on save (its errors shown here).
function KeptEditor({ initial, saveLabel, changedOnly, onKeep, extra }: {
  initial: string; saveLabel: string; changedOnly?: boolean; onKeep: (yaml: string) => Promise<unknown>; extra?: (draft: string) => ReactNode;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    setError('');
    onKeep(draft).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure))).finally(() => setBusy(false));
  };
  return (
    <>
      <textarea className="envfile-text" value={draft} rows={Math.min(30, Math.max(8, draft.split('\n').length + 1))} spellCheck={false} aria-label={t('envfile.kept.editor')} onChange={(event) => setDraft(event.target.value)} />
      {error ? <ul className="envfile-notes"><li className="warn">{error}</li></ul> : null}
      <div className="envfile-actions">
        <Button tone="primary" disabled={busy || !draft.trim() || (changedOnly === true && draft === initial)} onClick={save}>{saveLabel}</Button>
        {extra?.(draft)}
      </div>
    </>
  );
}

// The environment of a project (docs/ENVIRONMENTS.md § 8.3, § 9.1): the one omac keeps itself (#1809), which wins; else its
// .omac.yml, whose commands omac runs only once the user validated this very file (a change since shows its diff and waits).
// Without either, the detection's draft, editable, kept in omac or proposed on a branch.
export function ProjectEnvironmentView({ root, status, onValidate, onPropose, onKeep }: {
  root: string;
  status: EnvironmentStatus;
  onValidate?: (root: string, sha: string) => unknown;
  onPropose?: (root: string, yaml: string) => unknown;
  onKeep?: (root: string, yaml: string) => Promise<unknown>;
}) {
  const validate = onValidate ?? ((r: string, sha: string) => api('/api/environment/validate', { root: r, sha }).then(() => { toast(t('envfile.validated.toast')); return refresh(); }).catch(failed));
  const propose = onPropose ?? ((r: string, yaml: string) => api<{ url?: string; number?: number; already?: boolean }>('/api/environment/propose', { root: r, yaml })
    .then((answer) => toast(answer.already ? t('envfile.proposed.already') : t('envfile.proposed', { number: String(answer.number ?? '') })))
    .catch(failed));
  const keep = onKeep ?? ((r: string, yaml: string) => api('/api/environment/keep', { root: r, yaml }).then(() => { toast(t('envfile.kept.toast')); return refresh(); }));
  if (status.kept) {
    return (
      <div className="envfile">
        <p className="envfile-head"><Pill tone="good">{t('envfile.kept')}</Pill> {t('envfile.kept.hint')}</p>
        {status.file !== null ? <p className="envfile-commands">{t('envfile.kept.repo')}</p> : null}
        <KeptEditor initial={status.kept.content} saveLabel={t('envfile.kept.save')} changedOnly onKeep={(yaml) => keep(root, yaml)} />
      </div>
    );
  }
  if (status.file === null) {
    const notes = Object.entries(status.draft?.notes ?? {}).filter(([, note]) => note.confidence !== 'sure');
    return (
      <div className="envfile">
        <p className="envfile-head">{trustPill('none')} {t('envfile.none.hint')}</p>
        {notes.length || status.draft?.unknowns.length || status.draft?.blockers.length ? (
          <ul className="envfile-notes">
            {notes.map(([key, note]) => <li key={key}><code>{key}</code> {note.confidence === 'unknown' ? t('envfile.note.unknown') : t('envfile.note.inferred', { source: note.source })}</li>)}
            {(status.draft?.unknowns ?? []).map((line) => <li key={line} className="warn">{line}</li>)}
            {(status.draft?.blockers ?? []).map((line) => <li key={line} className="warn">{t('envfile.brake')} {line}</li>)}
          </ul>
        ) : null}
        <KeptEditor initial={status.draftYaml ?? ''} saveLabel={t('envfile.keep')} onKeep={(yaml) => keep(root, yaml)}
          extra={(draft: string) => <Button tone="ghost" disabled={!draft.trim()} onClick={() => void propose(root, draft)}>{t('envfile.propose')}</Button>} />
      </div>
    );
  }
  const file = status.file;
  const changes = status.trust.state === 'changed' && status.validated ? diffLines(status.validated.content, file) : [];
  return (
    <div className="envfile">
      <p className="envfile-head">{trustPill(status.trust.state)} {status.trust.state === 'validated' ? t('envfile.validated.hint') : t('envfile.waiting.hint')}</p>
      {status.errors.length ? <ul className="envfile-notes">{status.errors.map((line) => <li key={line} className="warn">{line}</li>)}</ul> : null}
      {status.conflicts.length ? (
        <ul className="envfile-notes">
          {status.conflicts.map((conflict) => <li key={conflict.setting}>{t('envfile.conflict', { setting: conflict.setting, value: conflict.value, key: conflict.key, file: conflict.file })}</li>)}
        </ul>
      ) : null}
      {status.trust.commands.length ? <p className="envfile-commands">{t('envfile.commands', { list: status.trust.commands.join(', ') })}</p> : null}
      {changes.length ? (
        <pre className="envfile-diff">
          {changes.map((part, index) => <span key={index} className={part.added ? 'added' : part.removed ? 'removed' : undefined}>{part.value.replace(/\n$/, '').split('\n').map((line) => `${part.added ? '+' : part.removed ? '-' : ' '} ${line}`).join('\n')}{'\n'}</span>)}
        </pre>
      ) : <pre className="envfile-text">{file}</pre>}
      <div className="envfile-actions">
        {status.trust.state !== 'validated' ? (
          <Button tone="primary" disabled={status.errors.length > 0} onClick={() => void validate(root, status.sha)}>{t('envfile.validate')}</Button>
        ) : null}
        <Button tone="ghost" disabled={status.errors.length > 0} title={t('envfile.keep.file.title')} onClick={() => void keep(root, file).catch(failed)}>{t('envfile.keep')}</Button>
      </div>
    </div>
  );
}

export function ProjectEnvironmentPanel({ root }: { root: string }) {
  const { data, error } = useQuery({
    queryKey: ['environment', root],
    queryFn: () => api<EnvironmentStatus & { ok: boolean }>(`/api/environment?root=${encodeURIComponent(root)}`),
  });
  if (error) return <p className="none">{error instanceof Error ? error.message : String(error)}</p>;
  if (!data) return <p className="none">{t('envfile.loading')}</p>;
  return <ProjectEnvironmentView key={data.sha || 'draft'} root={root} status={data} />;
}
