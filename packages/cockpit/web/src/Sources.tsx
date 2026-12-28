import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, toast } from './api.ts';
import { confirmed } from './Ask.tsx';
import { Button } from './Button.tsx';
import { copyText } from './conversation/clipboard.ts';
import type { Credential } from './Credentials.tsx';
import { language, t } from './i18n.ts';
import { Pill } from './Pill.tsx';
import { queryClient } from './query.ts';
import { spokenMomentInSentence } from './routines.ts';
import { ServiceLogo, serviceName, type Service } from './ServiceLogo.tsx';
import { settings } from './settings.ts';
import { useSelector } from './store.ts';
import { selectItem } from './ui.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import './Credentials.css';
import './Sources.css';

// Settings › Sources (#1581): what each project reads without any model (packages/conversation/core/sources.ts). A card
// per source: the service's mark, its filters, the credential it reads with and its state, what it has read up to, the new
// items of its last read, its error with the way out, and « Read now ». A webhook: its address and its token (hidden,
// shown or renewed on demand) and a curl ready to paste.

export type SourceFilters = { query?: string; channels?: string[]; projects?: string[]; calendars?: string[] };
export type SourceCard = {
  name: string; credentialType: string; credential: Credential | null; connector?: { account: string; tokens: number } | null; filters: SourceFilters; cursor: string;
  readAt: number | null; readUntil: number | null; count: number; error: string; waiting: number;
};
export type SourceHook = { id: number; root: string; name: string; source: string; createdAt: number; lastAt: number | null; count: number; waiting: number };
export type SourceProject = { root: string; sources: SourceCard[]; webhooks: SourceHook[] };
export type SourcesProject = { path: string; label: string };

type Answer = { ok: boolean; output?: string };
export type SourcesHandlers = {
  read: (root: string, source: string) => Promise<Answer & { outcomes?: { source: string; count: number; error: string }[] }>;
  createHook: (root: string, name: string) => Promise<Answer & { token?: string }>;
  reveal: (id: number) => Promise<Answer & { token?: string }>;
  regenerate: (hook: SourceHook) => Promise<Answer & { token?: string }>;
  removeHook: (hook: SourceHook) => Promise<void>;
};

type State = 'ok' | 'error' | 'never' | 'nocred';
const STATE_TONES = { ok: 'good', error: 'bad', never: 'dim', nocred: 'warn' } as const;
const STATE_LABELS: Record<State, () => string> = {
  ok: () => t('sources.state.ok'), error: () => t('sources.state.error'), never: () => t('sources.state.never'), nocred: () => t('sources.state.nocred'),
};
const CREDENTIAL_TONES = { ok: 'good', error: 'bad', expired: 'warn', untested: 'dim' } as const;
const CREDENTIAL_LABELS: Record<Credential['status'], () => string> = {
  ok: () => t('credentials.state.ok'), error: () => t('credentials.state.error'), expired: () => t('credentials.state.expired'), untested: () => t('credentials.state.untested'),
};

const stateOf = (card: SourceCard): State => (!card.credential && !card.connector ? 'nocred' : card.error ? 'error' : card.readAt ? 'ok' : 'never');

const exactMoment = (at: number) => new Date(at * 1000).toLocaleString(language() || [], { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

function filtersText(card: SourceCard): string {
  const { query, channels, projects, calendars } = card.filters;
  if (card.name === 'gmail') return t('sources.filter.query', { query: query || 'in:inbox' });
  if (card.name === 'slack') return channels?.length ? t('sources.filter.channels', { n: channels.length }) : t('sources.filter.dms');
  if (card.name === 'asana') return projects?.length ? t('sources.filter.projects', { n: projects.length }) : t('sources.filter.assigned');
  return calendars?.length ? t('sources.filter.calendars', { n: calendars.length }) : t('sources.filter.primary');
}

const refused = (error: string) => /credential was refused|no \w+ credential/.test(error);
const openCredentials = () => selectItem('omac', 'credentials');

function SourceRow({ card, now, busy, onRead }: { card: SourceCard; now: number; busy: boolean; onRead: () => void }) {
  const state = stateOf(card);
  const credential = card.credential;
  return (
    <li className={`credential-row source-row state-${state}`}>
      <div className="credential-main source-main">
        <span className="credential-logo"><ServiceLogo service={card.name as Service} size={22} /></span>
        <div className="credential-name">
          <b>{serviceName(card.name as Service)}</b>
          <small>{filtersText(card)}</small>
        </div>
        <span className="source-credential">
          {credential ? (
            <>
              <span className="source-credential-name" title={credential.account}>{t('sources.via', { name: credential.name })}</span>
              <Pill tone={CREDENTIAL_TONES[credential.status]}>{CREDENTIAL_LABELS[credential.status]()}</Pill>
            </>
          ) : card.connector ? <span className="source-credential-name" title={card.connector.account}>{t('sources.via_claude')}{card.connector.tokens ? ` · ${card.connector.tokens.toLocaleString(language())} tokens` : ''}</span>
            : <button type="button" className="source-link" onClick={openCredentials}>{t('sources.add_credential')}</button>}
        </span>
        <span className="credential-state">
          <Pill tone={busy ? 'accent' : STATE_TONES[state]} working={busy}>{busy ? t('sources.reading') : STATE_LABELS[state]()}</Pill>
        </span>
        <span className="source-read">
          <b>{card.readUntil ? t('sources.read_until', { at: exactMoment(card.readUntil) }) : t('sources.never_read')}</b>
          <small>{card.readAt ? t('sources.last_count', { n: card.count, when: spokenMomentInSentence(card.readAt, now, language()) }) : t('sources.first_read')}</small>
        </span>
        <span className="credential-actions">
          <Button tone={state === 'never' ? 'primary' : 'ghost'} disabled={busy || (!credential && !card.connector)} onClick={onRead}>{t('sources.read_now')}</Button>
        </span>
      </div>
      {card.error ? (
        <div className="credential-trouble" role="alert">
          <b>{card.error}</b>
          <span>{refused(card.error) ? t('sources.fix.credential') : t('sources.fix.retry')}</span>
          {refused(card.error) ? <button type="button" className="source-link" onClick={openCredentials}>{t('sources.open_credentials')}</button> : null}
        </div>
      ) : !credential && !card.connector ? (
        <div className="credential-hint">{t('sources.fix.nocred', { service: card.credentialType === 'google' ? 'Google' : serviceName(card.credentialType as Service) })}</div>
      ) : null}
    </li>
  );
}

const hookUrl = (path: string, id: number) => `${typeof location === 'undefined' ? '' : location.origin}${path}${id}`;
const curlOf = (url: string, token: string) =>
  `curl -X POST '${url}' \\\n  -H 'Authorization: Bearer ${token}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"id": "lead-42", "subject": "New lead", "from": "form@example.com", "text": "Hello"}'`;

async function copy(text: string, what: string) {
  toast((await copyText(text)) ? t('sources.copied', { what }) : t('sources.copy_failed'), false);
}

function HookRow({ hook, hookPath, now, handlers, initialToken = '' }: { hook: SourceHook; hookPath: string; now: number; handlers: SourcesHandlers; initialToken?: string }) {
  const [token, setToken] = useState(initialToken);
  const url = hookUrl(hookPath, hook.id);
  const shown = token || '••••••••••••••••••••••••';
  const reveal = async () => {
    if (token) return setToken('');
    const answer = await handlers.reveal(hook.id);
    if (answer.token) setToken(answer.token);
    else toast(answer.output || t('sources.failed'), true);
  };
  const regenerate = async () => {
    const answer = await handlers.regenerate(hook);
    if (answer.token) setToken(answer.token);
  };
  return (
    <li className="credential-row source-hook">
      <div className="credential-main source-main">
        <span className="credential-logo"><ServiceLogo service="webhook" size={22} /></span>
        <div className="credential-name">
          <b>{hook.name}</b>
          <small>{t('sources.hook.kind')}</small>
        </div>
        <span className="source-credential"><Pill tone={hook.lastAt ? 'good' : 'dim'}>{hook.lastAt ? t('sources.state.ok') : t('sources.hook.waiting')}</Pill></span>
        <span />
        <span className="source-read">
          <b>{hook.lastAt ? t('sources.hook.last', { when: spokenMomentInSentence(hook.lastAt, now, language()) }) : t('sources.hook.never')}</b>
          <small>{hook.lastAt ? t('sources.hook.count', { n: hook.count }) : t('sources.hook.hint')}</small>
        </span>
        <span className="credential-actions">
          <Button tone="ghost" className="credential-delete" onClick={() => void handlers.removeHook(hook)}>{t('sources.hook.delete')}</Button>
        </span>
      </div>
      <dl className="source-hook-fields">
        <dt>{t('sources.hook.url')}</dt>
        <dd>
          <code>{url}</code>
          <Button tone="ghost" onClick={() => void copy(url, t('sources.hook.url'))}>{t('sources.copy')}</Button>
        </dd>
        <dt>{t('sources.hook.token')}</dt>
        <dd>
          <code className={token ? '' : 'masked'}>{shown}</code>
          <Button tone="ghost" onClick={() => void reveal()}>{token ? t('sources.hook.hide') : t('sources.hook.show')}</Button>
          <Button tone="ghost" onClick={() => void regenerate()}>{t('sources.hook.regenerate')}</Button>
        </dd>
        <dt>{t('sources.hook.example')}</dt>
        <dd className="source-curl">
          <pre>{curlOf(url, token || '<token>')}</pre>
          <Button tone="ghost" disabled={!token} title={token ? undefined : t('sources.hook.show_first')} onClick={() => void copy(curlOf(url, token), 'curl')}>{t('sources.copy')}</Button>
        </dd>
      </dl>
    </li>
  );
}

function NewHook({ projects, initialRoot, handlers, onCreated, onClose }: {
  projects: SourcesProject[]; initialRoot: string; handlers: SourcesHandlers; onCreated: (id: string, token: string) => void; onClose: () => void;
}) {
  const [root, setRoot] = useState(initialRoot || projects[0]?.path || '');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const create = async () => {
    const answer = await handlers.createHook(root, name.trim());
    if (answer.ok && answer.token) onCreated(`${root}\u0000${name.trim().toLowerCase()}`, answer.token);
    else setError(answer.output || t('sources.failed'));
  };
  return (
    <section className="credential-add" aria-label={t('sources.hook.new')}>
      <header>
        <ServiceLogo service="webhook" size={22} />
        <h3>{t('sources.hook.new')}</h3>
        <Button tone="ghost" onClick={onClose}>{t('credentials.cancel')}</Button>
      </header>
      <div className="credential-form">
        <label htmlFor="hook-project">{t('credentials.project')}</label>
        <select id="hook-project" value={root} onChange={(event) => setRoot(event.target.value)}>
          {projects.map((project) => <option key={project.path} value={project.path}>{project.label}</option>)}
        </select>
        <label htmlFor="hook-name">{t('credentials.name')}</label>
        <div className="credential-field">
          <input id="hook-name" value={name} maxLength={40} placeholder="n8n-leads" spellCheck={false} onChange={(event) => setName(event.target.value)} />
          <small>{t('sources.hook.name_help')}</small>
        </div>
      </div>
      {error ? <div className="credential-outcome bad" role="status"><b>{t('credentials.outcome.bad')}</b><span>{error}</span></div> : null}
      <div className="credential-buttons">
        <Button tone="primary" disabled={!root || !/^[a-z0-9][a-z0-9_-]*$/i.test(name.trim())} onClick={() => void create()}>{t('sources.hook.create')}</Button>
      </div>
    </section>
  );
}

// HEAD, when given, draws the list's head in place of its own (the Settings' section head, #1765), with ADD to open the
// new webhook's form when one can be added.
export function SourcesView({ projects, known, hookPath, handlers, loading = false, now = Date.now() / 1000, initialAdding = false, initialTokens = {}, head }: {
  projects: SourceProject[]; known: SourcesProject[]; hookPath: string; handlers: SourcesHandlers; loading?: boolean; now?: number; initialAdding?: boolean; initialTokens?: Record<number, string>;
  head?: (add: (() => void) | null) => ReactNode;
}) {
  const [adding, setAdding] = useState(initialAdding);
  const [reading, setReading] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Record<string, string>>({});
  const labelOf = (root: string) => known.find((project) => project.path === root)?.label ?? root.split('/').pop() ?? root;
  const read = async (root: string, card: SourceCard) => {
    setReading(`${root}\u0000${card.name}`);
    const answer = await handlers.read(root, card.name);
    setReading(null);
    const outcome = answer.outcomes?.[0];
    const name = serviceName(card.name as Service);
    if (outcome && !outcome.error) toast(t('sources.read_ok', { name, n: outcome.count }));
    else toast(`${name} : ${outcome?.error || answer.output || t('sources.failed')}`, true);
  };
  const form = adding ? (
    <NewHook projects={known} initialRoot={projects[0]?.root ?? ''} handlers={handlers} onClose={() => setAdding(false)}
      onCreated={(key, token) => { setFresh({ ...fresh, [key]: token }); setAdding(false); toast(t('sources.hook.created')); }} />
  ) : null;
  return (
    <div className="credentials sources">
      {head ? head(projects.length > 0 && !adding && known.length ? () => setAdding(true) : null) : (
        <div className="credentials-head">
          <p className="hint">{t('sources.note')}</p>
          {projects.length > 0 && !adding && known.length ? <Button tone="primary" onClick={() => setAdding(true)}>{t('sources.hook.add')}</Button> : null}
        </div>
      )}
      {form}
      {loading ? (
        <ul className="credential-list" aria-busy="true">
          {[0, 1, 2].map((index) => <li key={index} className="credential-skeleton"><i /><span /><span /></li>)}
        </ul>
      ) : projects.length ? projects.map((project) => (
        <section key={project.root} className="source-project">
          <h3><ProjectIcon name={labelOf(project.root)} size={16} />{labelOf(project.root)}</h3>
          <ul className="credential-list">
            {project.sources.map((card) => (
              <SourceRow key={card.name} card={card} now={now} busy={reading === `${project.root}\u0000${card.name}`} onRead={() => void read(project.root, card)} />
            ))}
            {project.webhooks.map((hook) => (
              <HookRow key={hook.id} hook={hook} hookPath={hookPath} now={now} handlers={handlers} initialToken={initialTokens[hook.id] ?? fresh[`${hook.root}\u0000${hook.name}`] ?? ''} />
            ))}
          </ul>
        </section>
      )) : adding ? null : (
        <div className="credentials-empty">
          <div className="credentials-empty-marks">
            {(['gmail', 'calendar', 'slack', 'asana', 'webhook'] as Service[]).map((service) => <ServiceLogo key={service} service={service} size={28} />)}
          </div>
          <b>{t('sources.empty.title')}</b>
          <p>{t('sources.empty.text')}</p>
          {known.length ? <Button tone="primary" onClick={() => setAdding(true)}>{t('sources.hook.add')}</Button> : null}
        </div>
      )}
    </div>
  );
}

// ── Wired to the server ────────────────────────────────────────────────────

const refresh = () => queryClient.invalidateQueries({ queryKey: ['sources'] });

async function post<T extends Answer>(route: string, body: object): Promise<T> {
  const answer = await api<T>(route, body).catch((error) => ({ ok: false, output: String(error.message ?? error) }) as T);
  void refresh();
  return answer;
}

export const sourcesHandlers: SourcesHandlers = {
  read: (root, source) => post('/api/sources/read', { root, source }),
  createHook: (root, name) => post('/api/sources/webhook', { root, name }),
  reveal: (id) => api<Answer & { token?: string }>('/api/sources/webhook/reveal', { id }).catch((error) => ({ ok: false, output: String(error.message ?? error) })),
  regenerate: async (hook) => {
    if (!(await confirmed(t('sources.hook.regenerate_confirm', { name: hook.name }), t('sources.hook.regenerate'), t('sources.hook.regenerate_text')))) return { ok: false };
    const answer = await post<Answer & { token?: string }>('/api/sources/webhook/regenerate', { id: hook.id });
    toast(answer.ok ? t('sources.hook.regenerated') : answer.output || t('sources.failed'), !answer.ok);
    return answer;
  },
  removeHook: async (hook) => {
    if (!(await confirmed(t('sources.hook.delete_confirm', { name: hook.name }), t('sources.hook.delete'), t('sources.hook.delete_text')))) return;
    const answer = await post('/api/sources/webhook/delete', { id: hook.id });
    toast(answer.ok ? t('sources.hook.deleted', { name: hook.name }) : answer.output || t('sources.failed'), !answer.ok);
  },
};

export function SourcesBody({ head }: { head?: (add: (() => void) | null) => ReactNode }) {
  const known = (useSelector(settings, (state) => state.projects) ?? []).map((project): SourcesProject => ({ path: String(project.path), label: String(project.label) }));
  const { data, isPending } = useQuery({
    queryKey: ['sources'],
    queryFn: () => api<{ ok: boolean; projects: SourceProject[]; hookPath: string }>('/api/sources'),
    refetchInterval: 30000,
  });
  return <SourcesView projects={data?.projects ?? []} known={known} hookPath={data?.hookPath ?? '/api/hooks/source/'} handlers={sourcesHandlers} loading={isPending} head={head} />;
}
