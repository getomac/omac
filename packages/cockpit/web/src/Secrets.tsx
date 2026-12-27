import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, toast } from './api.ts';
import { confirmed } from './Ask.tsx';
import { Button } from './Button.tsx';
import { copyText } from './conversation/clipboard.ts';
import { language, t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { queryClient } from './query.ts';
import { spokenMomentInSentence } from './routines.ts';
import { ServiceLogo, type Service } from './ServiceLogo.tsx';
import { settings } from './settings.ts';
import { useSelector } from './store.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import './Credentials.css';
import './Secrets.css';

// Settings › Access › Secrets (#1878): the values omac gives a routine's script alone (packages/conversation/core/credentials.ts,
// type secret). The value is pasted, or generated here by the browser, copied before it is saved, then never shown again:
// the server never sends it back. A line says what the secret is for (its routines and their variables), when it last served,
// and a routine waiting for a secret deleted since shows as missing, with « Create ». The routine's form picks its secrets
// with SecretBindings.

export type SecretUse = { id: number; name: string; env?: string };
export type Secret = { id: number; name: string; note: string; root: string; createdAt: number; lastUsedAt: number | null; usedBy: SecretUse[] };
export type SecretProject = { path: string; label: string };
export type SecretBinding = { credential: number; env: string };
// A routine as the list reads it: the secrets it was given, to tell a missing one.
export type SecretRoutine = { id: number; name: string; root: string; script?: string; secrets?: SecretBinding[] };
// What the form starts from: a new secret, one asked for by an agent's card (its proposal), or one a routine waits for.
export type SecretDraft = { name: string; note: string; root: string; routine?: { id: number; name: string }; env?: string; proposal?: number };
export type SecretSaved = { ok: boolean; output?: string; credential?: Secret };
export type SecretHandlers = {
  create: (draft: SecretDraft & { value: string }) => Promise<SecretSaved>;
  replace: (id: number, value: string) => Promise<SecretSaved>;
  remove: (secret: Secret) => Promise<void>;
};

// The service a secret is for, when its name or its note names one: its mark, else a key.
const SERVICE_WORDS: [RegExp, Service][] = [
  [/\bn8n\b/i, 'n8n'], [/hubspot/i, 'hubspot'], [/slack/i, 'slack'], [/github/i, 'github'], [/asana/i, 'asana'], [/gmail/i, 'gmail'],
  [/google/i, 'google'], [/\bgtm\b|tag manager/i, 'gtm'], [/webhook/i, 'webhook'],
];
export const secretService = (secret: Pick<Secret, 'name' | 'note'>): Service | null => SERVICE_WORDS.find(([words]) => words.test(`${secret.name} ${secret.note}`))?.[1] ?? null;

export function SecretMark({ secret, size = 16 }: { secret: Pick<Secret, 'name' | 'note'>; size?: number }) {
  const service = secretService(secret);
  return <span className="rg-lead secret-mark">{service ? <ServiceLogo service={service} size={size} /> : <Glyph name="key" />}</span>;
}

// 32 random bytes in hexadecimal, drawn by the browser: what `openssl rand -hex 32` gave.
export function generatedSecret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// ── The value: generated or pasted ─────────────────────────────────────────

type ValueMode = 'generate' | 'paste';

function SecretValue({ mode, setMode, value, setValue, copied, setCopied }: {
  mode: ValueMode; setMode: (mode: ValueMode) => void; value: string; setValue: (value: string) => void; copied: boolean; setCopied: (copied: boolean) => void;
}) {
  const pick = (next: ValueMode) => {
    setMode(next);
    setCopied(false);
    setValue(next === 'generate' ? generatedSecret() : '');
  };
  const copy = async () => {
    const done = await copyText(value);
    setCopied(done);
    if (!done) toast(t('secrets.copy_failed'), true);
  };
  return (
    <div className="secret-value">
      <div className="seg" role="radiogroup" aria-label={t('secrets.value')}>
        {(['generate', 'paste'] as const).map((choice) => (
          <button key={choice} type="button" role="radio" aria-checked={mode === choice} className={mode === choice ? 'on' : undefined} onClick={() => mode !== choice && pick(choice)}>
            {choice === 'generate' ? t('secrets.mode.generate') : t('secrets.mode.paste')}
          </button>
        ))}
      </div>
      {mode === 'generate' ? (
        <>
          <div className="secret-generated">
            <code>{value}</code>
            <Button type="button" className="sm" onClick={() => void copy()}>{copied ? <><Glyph name="check" />{t('secrets.copied')}</> : t('secrets.copy')}</Button>
          </div>
          <p className="secret-warn" role="note"><b>{t('secrets.copy_now')}</b> {t('secrets.copy_now_text')}</p>
        </>
      ) : (
        <input type="password" autoComplete="off" spellCheck={false} aria-label={t('secrets.value')} placeholder={t('secrets.paste_placeholder')} value={value} onChange={(event) => setValue(event.target.value)} />
      )}
    </div>
  );
}

// ── Creating or replacing ──────────────────────────────────────────────────

export function SecretForm({ draft, replacing, projects, handlers, onClose, onSaved, initialMode = 'generate' }: {
  draft: SecretDraft; replacing?: Secret | null; projects: SecretProject[]; handlers: SecretHandlers; onClose: () => void; onSaved?: (secret: Secret) => void; initialMode?: ValueMode;
}) {
  const [name, setName] = useState(draft.name);
  const [note, setNote] = useState(draft.note);
  const [root, setRoot] = useState(draft.root);
  const [give, setGive] = useState(Boolean(draft.routine && draft.env));
  const [mode, setMode] = useState<ValueMode>(initialMode);
  const [value, setValue] = useState(() => (initialMode === 'generate' ? generatedSecret() : ''));
  const [copied, setCopied] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setWorking(true);
    const answer = replacing
      ? await handlers.replace(replacing.id, value)
      : await handlers.create({ ...draft, name: name.trim(), note: note.trim(), root, value, ...(give ? {} : { routine: undefined, env: undefined }) });
    setWorking(false);
    if (!answer.ok) return setError(answer.output || t('secrets.failed'));
    setValue('');
    if (answer.credential) onSaved?.(answer.credential);
    onClose();
  };
  const ready = value.trim() !== '' && (replacing ? true : name.trim() !== '') && !working;
  return (
    <section className="credential-add secret-form" aria-label={replacing ? t('secrets.replace_title', { name: replacing.name }) : t('secrets.new')}>
      <header>
        <h3>{replacing ? t('secrets.replace_title', { name: replacing.name }) : draft.proposal ? t('secrets.asked_title') : t('secrets.new')}</h3>
        <Button tone="ghost" type="button" onClick={onClose}>{t('secrets.cancel')}</Button>
      </header>
      <div className="credential-form">
        {replacing ? null : (
          <>
            <label htmlFor="secret-name">{t('secrets.name')}</label>
            <input id="secret-name" value={name} maxLength={80} spellCheck={false} onChange={(event) => setName(event.target.value)} />
            <label htmlFor="secret-note">{t('secrets.note_label')}</label>
            <input id="secret-note" value={note} maxLength={200} placeholder={t('secrets.note_placeholder')} onChange={(event) => setNote(event.target.value)} />
            <label htmlFor="secret-project">{t('secrets.project')}</label>
            <select id="secret-project" value={root} disabled={Boolean(draft.routine)} onChange={(event) => setRoot(event.target.value)}>
              <option value="">{t('secrets.all_projects')}</option>
              {projects.map((project) => <option key={project.path} value={project.path}>{project.label}</option>)}
            </select>
          </>
        )}
        <span className="secret-label">{t('secrets.value')}</span>
        <SecretValue mode={mode} setMode={setMode} value={value} setValue={setValue} copied={copied} setCopied={setCopied} />
        {!replacing && draft.routine && draft.env ? (
          <>
            <span className="secret-label">{t('secrets.give')}</span>
            <label className="secret-give">
              <input type="checkbox" checked={give} onChange={(event) => setGive(event.target.checked)} />
              <span>{t('secrets.give_to', { routine: draft.routine.name })} <code>{draft.env}</code></span>
            </label>
          </>
        ) : null}
      </div>
      {error ? <div className="credential-outcome bad" role="alert"><b>{t('secrets.refused')}</b><span>{error}</span></div> : null}
      <div className="credential-buttons secret-buttons">
        {mode === 'generate' && copied ? <span className="secret-copied"><Glyph name="check" />{t('secrets.copied')}</span> : null}
        <Button tone="primary" type="button" disabled={!ready} onClick={() => void save()}>{working ? t('secrets.saving') : t('secrets.save')}</Button>
      </div>
    </section>
  );
}

// ── The list ───────────────────────────────────────────────────────────────

// A routine's secret deleted since it was given: the routine waits for it under its variable.
export type MissingSecret = { routine: SecretRoutine; env: string };
export function missingSecrets(secrets: Secret[], routines: SecretRoutine[]): MissingSecret[] {
  const known = new Set(secrets.map((secret) => secret.id));
  return routines.flatMap((routine) => (routine.secrets ?? []).filter((binding) => !known.has(binding.credential)).map((binding) => ({ routine, env: binding.env })));
}

function Scope({ root, projects }: { root: string; projects: SecretProject[] }) {
  const project = projects.find((one) => one.path === root);
  return (
    <span className="secret-scope">
      {root ? <ProjectIcon name={project?.label ?? root} size={14} /> : <i className="all" />}
      {root ? project?.label ?? root.split('/').pop() : t('secrets.all_projects')}
    </span>
  );
}

function SecretRow({ secret, projects, now, onReplace, onRemove }: { secret: Secret; projects: SecretProject[]; now: number; onReplace: () => void; onRemove: () => void }) {
  const used = secret.usedBy.length > 0;
  return (
    <div className="rg-row rg-item secret-row">
      <SecretMark secret={secret} />
      <div className="rg-l secret-name">
        <b>{secret.name}</b>
        <span>{secret.note || <Scope root={secret.root} projects={projects} />}</span>
      </div>
      <span className="secret-where">{secret.note ? <Scope root={secret.root} projects={projects} /> : null}</span>
      <span className={`rg-state ${used ? 'good' : ''}`}><i />{used ? t('secrets.state.used') : t('secrets.state.never')}</span>
      <div className="secret-use">
        {used ? secret.usedBy.map((routine) => <span key={`${routine.id}-${routine.env}`}><b>{routine.name}</b> {t('secrets.as')} <code>{routine.env}</code></span>) : <span>{t('secrets.no_routine')}</span>}
        <small>{secret.lastUsedAt ? t('secrets.served', { when: spokenMomentInSentence(secret.lastUsedAt, now, language()) }) : t('secrets.created', { when: spokenMomentInSentence(secret.createdAt, now, language()) })}</small>
      </div>
      <div className="rg-c secret-actions">
        <Button tone="ghost" className="sm" onClick={onReplace}>{t('secrets.replace')}</Button>
        <Button tone="ghost" className="sm secret-delete" onClick={onRemove}>{t('secrets.delete')}</Button>
      </div>
    </div>
  );
}

function MissingRow({ missing, projects, onCreate }: { missing: MissingSecret; projects: SecretProject[]; onCreate: () => void }) {
  return (
    <div className="rg-row rg-item secret-row missing">
      <span className="rg-lead secret-mark"><Glyph name="key" /></span>
      <div className="rg-l secret-name">
        <b>{missing.env}</b>
        <span><Scope root={missing.routine.root} projects={projects} /></span>
      </div>
      <span className="secret-where" />
      <span className="rg-state warn"><i />{t('secrets.state.missing')}</span>
      <div className="secret-use">
        <span>{t('secrets.awaited_by')} <b>{missing.routine.name}</b></span>
        <small>{t('secrets.runs_without')}</small>
      </div>
      <div className="rg-c secret-actions">
        <Button tone="primary" className="sm" onClick={onCreate}>{t('secrets.create')}</Button>
      </div>
    </div>
  );
}

type Opened = { draft: SecretDraft; replacing: Secret | null } | null;

export function SecretsView({ secrets, routines, projects, handlers, loading = false, now = Date.now() / 1000, initial = null, initialMode, head }: {
  secrets: Secret[]; routines: SecretRoutine[]; projects: SecretProject[]; handlers: SecretHandlers; loading?: boolean; now?: number;
  initial?: Opened; initialMode?: ValueMode; head?: (add: (() => void) | null) => ReactNode;
}) {
  const [opened, setOpened] = useState<Opened>(initial);
  const missing = missingSecrets(secrets, routines);
  const add = () => setOpened({ draft: { name: '', note: '', root: projects[0]?.path ?? '' }, replacing: null });
  const create = (one: MissingSecret) => setOpened({ draft: { name: one.env, note: '', root: one.routine.root, routine: { id: one.routine.id, name: one.routine.name }, env: one.env }, replacing: null });
  return (
    <div className="secrets">
      {head ? head(opened ? null : add) : null}
      {opened ? (
        <SecretForm key={`${opened.replacing?.id ?? 'new'}-${opened.draft.env ?? ''}`} draft={opened.draft} replacing={opened.replacing} projects={projects} handlers={handlers} initialMode={initialMode} onClose={() => setOpened(null)} />
      ) : null}
      {loading ? (
        <div className="rg-card" aria-busy="true"><div className="rg-row rg-item secret-skeleton"><i /><span /></div></div>
      ) : secrets.length || missing.length ? (
        <div className="rg-card secret-list">
          {missing.map((one) => <MissingRow key={`${one.routine.id}-${one.env}`} missing={one} projects={projects} onCreate={() => create(one)} />)}
          {secrets.map((secret) => (
            <SecretRow
              key={secret.id} secret={secret} projects={projects} now={now}
              onReplace={() => setOpened({ draft: { name: secret.name, note: secret.note, root: secret.root }, replacing: secret })}
              onRemove={() => void handlers.remove(secret)}
            />
          ))}
        </div>
      ) : opened ? null : (
        <div className="secrets-empty">
          <span className="rg-lead secret-mark"><Glyph name="key" /></span>
          <div>
            <b>{t('secrets.empty.title')}</b>
            <p>{t('secrets.empty.text')}</p>
          </div>
          <Button tone="primary" onClick={add}>{t('secrets.new')}</Button>
        </div>
      )}
    </div>
  );
}

// ── In a routine's form ────────────────────────────────────────────────────

// The secrets a routine's script gets, each under its variable; « New secret… » opens the form under it, the secret it makes
// picked at once. STALE: its script changed since they were given (by an agent, its file): saving the form gives them again.
export function SecretBindings({ bindings, secrets, root, projects, handlers, stale = false, onChange }: {
  bindings: SecretBinding[]; secrets: Secret[]; root: string; projects: SecretProject[]; handlers: SecretHandlers; stale?: boolean; onChange: (bindings: SecretBinding[]) => void;
}) {
  const [creating, setCreating] = useState<number | null>(null);
  const offered = secrets.filter((secret) => !secret.root || secret.root === root);
  const set = (index: number, patch: Partial<SecretBinding>) => onChange(bindings.map((binding, at) => (at === index ? { ...binding, ...patch } : binding)));
  const pick = (index: number, choice: string) => {
    if (choice === 'new') return setCreating(index);
    const secret = offered.find((one) => String(one.id) === choice);
    set(index, { credential: Number(choice), env: bindings[index].env || envOf(secret?.name ?? '') });
  };
  return (
    <div className="secret-bindings">
      {stale ? <p className="secret-warn" role="alert"><b>{t('secrets.stale')}</b> {t('secrets.stale_text')}</p> : null}
      {bindings.map((binding, index) => {
        const secret = secrets.find((one) => one.id === binding.credential);
        return (
          <div key={index} className="secret-binding">
            <span className="secret-binding-mark">{secret ? <SecretMark secret={secret} size={14} /> : <span className="rg-lead secret-mark"><Glyph name="key" /></span>}</span>
            <select aria-label={t('secrets.which')} value={secret ? String(secret.id) : ''} onChange={(event) => pick(index, event.target.value)}>
              {secret ? null : <option value="">{t('secrets.pick')}</option>}
              {offered.map((one) => <option key={one.id} value={String(one.id)}>{one.name}</option>)}
              <option value="new">{t('secrets.new_option')}</option>
            </select>
            <span className="secret-arrow" aria-hidden="true">→</span>
            <input aria-label={t('secrets.env')} className="secret-env" value={binding.env} spellCheck={false} placeholder="MY_SECRET" onChange={(event) => set(index, { env: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} />
            <button type="button" className="ghost sm secret-unbind" aria-label={t('secrets.unbind')} onClick={() => onChange(bindings.filter((_, at) => at !== index))}><Glyph name="close" /></button>
          </div>
        );
      })}
      <div className="secret-bindings-foot">
        <Button tone="ghost" type="button" className="sm" disabled={!offered.length && bindings.length > 0} onClick={() => (offered.length ? onChange([...bindings, { credential: 0, env: '' }]) : setCreating(bindings.length))}>
          <Glyph name="plus" />{t('secrets.add_to_routine')}
        </Button>
      </div>
      <small className="hint">{t('secrets.routine_hint')}</small>
      {creating !== null ? (
        <SecretForm
          draft={{ name: '', note: '', root }} projects={projects} handlers={handlers} onClose={() => setCreating(null)}
          onSaved={(secret) => {
            const binding = { credential: secret.id, env: envOf(secret.name) };
            onChange(creating < bindings.length ? bindings.map((one, at) => (at === creating ? { ...binding, env: one.env || binding.env } : one)) : [...bindings, binding]);
          }}
        />
      ) : null}
    </div>
  );
}

// A variable's name drawn from a secret's: BILAN_ADS_N8N for « Bilan Ads · n8n ».
export const envOf = (name: string) => name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(?=[0-9])/, '_').slice(0, 64);

// ── Wired to the server ────────────────────────────────────────────────────

const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['credentials'] }), queryClient.invalidateQueries({ queryKey: ['routines'] })]);

async function post(route: string, body: object): Promise<SecretSaved> {
  const answer = await api<SecretSaved>(route, body).catch((error) => ({ ok: false, output: String(error.message ?? error) }));
  void refresh();
  return answer;
}

export const secretHandlers: SecretHandlers = {
  create: ({ name, note, root, value, routine, env, proposal }) => post('/api/secrets', { name, note, root, value, ...(routine && env ? { routine: routine.id, env } : {}), ...(proposal ? { proposal } : {}) }),
  replace: (id, value) => post('/api/secrets/value', { id, value }),
  remove: async (secret) => {
    const routines = secret.usedBy.map((routine) => routine.name).join(', ');
    if (!(await confirmed(t('secrets.delete_confirm', { name: secret.name }), t('secrets.delete'), routines ? t('secrets.delete_used', { routines }) : t('secrets.delete_text')))) return;
    const answer = await post('/api/credentials/delete', { id: secret.id, confirm: true });
    toast(answer.ok ? t('secrets.deleted', { name: secret.name }) : answer.output || t('secrets.failed'), !answer.ok);
  },
};

type CredentialsAnswer = { ok: boolean; credentials: (Secret & { type: string })[] };

// The vault's secrets, as the list and a routine's form read them.
export function useSecrets(): { secrets: Secret[]; loading: boolean } {
  const { data, isPending } = useQuery({ queryKey: ['credentials'], queryFn: () => api<CredentialsAnswer>('/api/credentials'), refetchInterval: 30000 });
  return { secrets: (data?.credentials ?? []).filter((one) => one.type === 'secret'), loading: isPending };
}

export function SecretsBody({ head }: { head?: (add: (() => void) | null) => ReactNode }) {
  const projects = (useSelector(settings, (state) => state.projects) ?? []).map((project): SecretProject => ({ path: String(project.path), label: String(project.label) }));
  const { secrets, loading } = useSecrets();
  const { data } = useQuery({ queryKey: ['routines'], queryFn: () => api<{ ok: boolean; routines: SecretRoutine[] }>('/api/routines'), refetchInterval: 30000 });
  return <SecretsView secrets={secrets} routines={data?.routines ?? []} projects={projects} handlers={secretHandlers} loading={loading} head={head} />;
}
