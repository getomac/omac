import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { MINUTE_MS, queryKeys } from '@omac/cockpit/web/query.ts';
import { addJob } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { CheckRow } from '@omac/cockpit/web/CheckRow.tsx';
import { defaultsOf, isProduction, missingInputs, type Listing, type Values, type Workflow, type WorkflowInput } from './workflowForm.ts';
import './Workflows.css';

export type { Listing, Workflow, WorkflowInput };

type Answer = ({ ok: true } & Listing) | { ok: false; output: string };

const dialog = createStore<{ root: string | null; file?: string }>({ root: null });

export const openWorkflows = (root: string, file = '') => dialog.set({ root, file });

export const loadWorkflows = (root: string, ref = ''): Promise<Answer> => api<Answer>(`/api/workflows?${new URLSearchParams({ root, ...(ref ? { ref } : {}) })}`);

// A project's listing at REF, kept between visits; GitHub's refusal is an answer too, read again at the next visit.
const workflowsQuery = (root: string, ref = '') => ({
  queryKey: queryKeys.workflows(root, ref),
  queryFn: () => loadWorkflows(root, ref),
  staleTime: ({ state }: { state: { data?: Answer } }) => (state.data?.ok ? 5 * MINUTE_MS : 0),
});

// What a project can start by hand, empty when GitHub says no; `loading` while the first answer is awaited (a cached
// one shows at once): the menu entry appears only for a project with at least one workflow.
export function useStartable(root: string, on = true): { workflows: Workflow[]; loading: boolean } {
  const query = useQuery({ ...workflowsQuery(root), enabled: on && !!root });
  const listing = on && root ? query.data : undefined;
  return { workflows: listing?.ok ? listing.workflows : [], loading: on && !!root && query.isLoading };
}

export function WorkflowsButton({ root }: { root: string }) {
  const startable = useStartable(root).workflows;
  if (!startable.length) return null;
  return (
    <div className="actions">
      <Button type="button" onClick={() => openWorkflows(root)}>
        {t('gha.open')}
      </Button>
    </div>
  );
}

function InputField({ input, value, listing, set }: { input: WorkflowInput; value: string | boolean; listing: Listing; set: (value: string | boolean) => void }) {
  const label = (
    <>
      {input.key}
      {input.required ? <span className="hint"> · {t('gha.required')}</span> : null}
    </>
  );
  if (input.type === 'boolean') return <CheckRow checked={value === true} onChange={set} label={input.key} hint={input.description} />;
  const choices = input.type === 'choice' ? input.options : input.type === 'environment' && listing.environments.length ? ['', ...listing.environments] : null;
  return (
    <label>
      {label}
      {choices ? (
        <select value={String(value)} onChange={(event) => set(event.target.value)}>
          {choices.map((choice) => (
            <option key={choice} value={choice}>
              {choice || t('gha.none')}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={input.type === 'number' ? 'number' : 'text'}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={String(value)}
          onChange={(event) => set(event.target.value)}
        />
      )}
      {input.description ? <span className="hint">{input.description}</span> : null}
    </label>
  );
}

export function WorkflowsForm({ root, listing, loaded, onRef, close, chosen = '' }: { root: string; listing: Listing; loaded: string; onRef: (ref: string) => void; close: () => void; chosen?: string }) {
  const [file, setFile] = useState((listing.workflows.find((candidate) => candidate.file === chosen) ?? listing.workflows[0])?.file ?? '');
  const workflow = listing.workflows.find((candidate) => candidate.file === file) ?? listing.workflows[0];
  const [ref, setRef] = useState(loaded);
  const [values, setValues] = useState<Values>(() => (workflow ? defaultsOf(workflow) : {}));
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!listing.workflows.some((candidate) => candidate.file === file)) setFile(listing.workflows[0]?.file ?? '');
  }, [listing, file]);
  const pick = (next: string) => {
    setFile(next);
    const chosen = listing.workflows.find((candidate) => candidate.file === next);
    setValues(chosen ? defaultsOf(chosen) : {});
  };
  const missing = workflow ? missingInputs(workflow, values) : [];
  const strong = isProduction(ref.trim(), listing);
  const run = async () => {
    if (!workflow) return;
    setSending(true);
    setError('');
    try {
      const result = await api<{ ok: boolean; output?: string; job?: any }>('/api/workflow/run', { root, workflow: workflow.file, ref: ref.trim(), inputs: values });
      if (!result.ok) return setError(result.output || t('gha.refused'));
      if (result.job) addJob(result.job);
      toast(t('gha.started', { name: workflow.name, ref: ref.trim() }));
      close();
    } catch (failure) {
      if ((failure as Error).message !== 'token') setError(noAnswer(failure));
    } finally {
      setSending(false);
    }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!workflow || !ref.trim()) return;
    if (step === 'form') {
      if (!missing.length) setStep('confirm');
      return;
    }
    if (!strong || typed === ref.trim()) void run();
  };
  const sent = (workflow?.inputs ?? []).filter((input) => String(values[input.key] ?? '') !== '' && values[input.key] !== false);
  return (
    <form className="ask secret" role="dialog" aria-modal="true" aria-label={t('gha.title')} autoComplete="off" onSubmit={submit}>
      <div className="jobs-head">
        <b>{t('gha.title')}</b>
        <Button type="button" tone="ghost" onClick={close}>
          esc
        </Button>
      </div>
      {step === 'form' ? (
        <div className="form secret-fields workflows-fields">
          {workflow ? (
            <label>
              {t('gha.workflow')}
              <select value={workflow.file} onChange={(event) => pick(event.target.value)}>
                {listing.workflows.map((candidate) => (
                  <option key={candidate.file} value={candidate.file}>
                    {candidate.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label>
            {t('gha.branch')}
            <input
              list="gha-branches"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={ref}
              onChange={(event) => setRef(event.target.value)}
              onBlur={() => ref.trim() && ref.trim() !== loaded && onRef(ref.trim())}
            />
            <datalist id="gha-branches">
              {listing.branches.map((branch) => (
                <option key={branch} value={branch} />
              ))}
            </datalist>
            <span className="hint">{t('gha.branch_hint')}</span>
          </label>
          {workflow ? null : <span className="hint">{t('gha.empty', { ref: ref.trim() })}</span>}
          {workflow && !workflow.inputs.length ? <span className="hint">{t('gha.no_inputs')}</span> : null}
          {(workflow?.inputs ?? []).map((input) => (
            <InputField key={input.key} input={input} value={values[input.key] ?? ''} listing={listing} set={(value) => setValues({ ...values, [input.key]: value })} />
          ))}
        </div>
      ) : (
        <>
          <p className="ask-text">{t('gha.confirm', { name: workflow?.name ?? '', ref: ref.trim() })}</p>
          <dl className="workflows-summary">
            <dt>{t('gha.branch')}</dt>
            <dd>{ref.trim()}</dd>
            {sent.map((input) => (
              <FragmentRow key={input.key} name={input.key} value={String(values[input.key])} />
            ))}
          </dl>
          {strong ? (
            <div className="form secret-fields">
              <label>
                <span className="workflows-prod">{t('gha.production', { ref: ref.trim() })}</span>
                <input autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label={t('gha.type_branch')} placeholder={ref.trim()} value={typed} onChange={(event) => setTyped(event.target.value)} />
              </label>
            </div>
          ) : null}
        </>
      )}
      {error ? <p className="ask-text bad">{error}</p> : null}
      <div className="ask-choices">
        <button type="button" onClick={step === 'form' ? close : () => setStep('form')}>
          {step === 'form' ? t('ask.cancel') : t('gha.back')}
        </button>
        {step === 'form' ? (
          <Button type="submit" tone="primary" disabled={!workflow || !ref.trim() || missing.length > 0}>
            {t('gha.continue')}
          </Button>
        ) : (
          <Button type="submit" tone={strong ? 'danger' : 'primary'} disabled={sending || (strong && typed !== ref.trim())}>
            {t('gha.run')}
          </Button>
        )}
      </div>
    </form>
  );
}

function FragmentRow({ name, value }: { name: string; value: string }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </>
  );
}

function Opened({ root, chosen }: { root: string; chosen: string }) {
  const [ref, setRef] = useState('');
  // The listing of the ref asked stays shown while another one is read; the form starts over on the new one.
  const query = useQuery({ ...workflowsQuery(root, ref), placeholderData: keepPreviousData });
  const loadedRef = useRef(ref);
  if (query.data && !query.isPlaceholderData) loadedRef.current = ref;
  const listing: Answer | null = query.data ?? (query.isError ? { ok: false, output: (query.error as Error).message } : null);
  const reload = () => void query.refetch();
  const close = () => dialog.set({ root: null });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div id="ask-overlay" onClick={(event) => event.target === event.currentTarget && close()}>
      {!listing ? (
        <div className="ask" role="dialog" aria-modal="true" aria-label={t('gha.title')}>
          <p className="ask-text">{t('gha.loading')}</p>
          <div className="ask-choices">
            <button type="button" onClick={close}>{t('ask.cancel')}</button>
          </div>
        </div>
      ) : !listing.ok ? (
        <div className="ask" role="dialog" aria-modal="true" aria-label={t('gha.title')}>
          <p className="ask-text bad">{listing.output || t('gha.refused')}</p>
          <div className="ask-choices">
            <button type="button" onClick={close}>{t('ask.cancel')}</button>
            <Button type="button" tone="primary" onClick={reload}>{t('gha.retry')}</Button>
          </div>
        </div>
      ) : (
        <WorkflowsForm key={loadedRef.current} root={root} listing={listing} loaded={loadedRef.current || listing.base} onRef={setRef} close={close} chosen={chosen} />
      )}
    </div>
  );
}

export function WorkflowsDialog() {
  const root = useSelector(dialog, (state) => state.root);
  const chosen = useSelector(dialog, (state) => state.file ?? '');
  return root ? <Opened key={`${root}\n${chosen}`} root={root} chosen={chosen} /> : null;
}
