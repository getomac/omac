import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, toast } from './api.ts';
import { confirmed } from './Ask.tsx';
import { Button } from './Button.tsx';
import { language, t } from './i18n.ts';
import { Pill } from './Pill.tsx';
import { queryClient } from './query.ts';
import { spokenMomentInSentence } from './routines.ts';
import { ServiceLogo, serviceName, type Service } from './ServiceLogo.tsx';
import { settings } from './settings.ts';
import { useSelector } from './store.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import './Credentials.css';

// Settings › Credentials (#1580): the accounts omac holds itself for the services its routines read
// (packages/conversation/core/credentials.ts). The server never sends a secret back: a line shows the service, the name,
// the project, the state, the last use and what to do; adding one picks the service first, then its own form.

export type CredentialType = 'google' | 'slack' | 'asana' | 'slack-bot' | 'telegram-bot';
export type CredentialStatus = 'untested' | 'ok' | 'error' | 'expired';
export type Credential = {
  id: number; name: string; type: CredentialType; root: string; account: string; status: CredentialStatus; lastError: string;
  createdAt: number; lastUsedAt: number | null; lastTestedAt: number | null; usedBy: { id: number; name: string }[];
};
export type CredentialProject = { path: string; label: string };
// Gmail and the calendar through Claude's own connectors (#2130), for a project no Google account reads for: '' for what
// Claude never said it has, else how its last read went.
type ClaudeState = '' | 'connected' | 'claude_refused' | 'claude_limit' | 'claude_silent';
export type ClaudeAccess = { root: string; gmail: ClaudeState; calendar: ClaudeState; account: string };
export type GoogleClientState = { client: boolean; redirect: string };
// A companion's Slack bot as the server runs it (packages/conversation/core/slackBot.ts): connected, or why not.
export type SlackBotState = { id: number; root: string; name: string; account: string; connected: boolean; error: string };
// A companion's Telegram bot (packages/conversation/core/telegramBot.ts): its @name, the user it answers, else the code that pairs them.
export type TelegramBotState = SlackBotState & { username: string; user: string; pairing: string };
type TokenType = 'slack' | 'asana' | 'slack-bot' | 'telegram-bot';

type Saved = { ok: boolean; output?: string; credential?: Credential };

export type CredentialHandlers = {
  addToken: (input: { name: string; type: CredentialType; root: string; token: string; appToken?: string; userId?: string }) => Promise<Saved>;
  replaceToken: (id: number, token: string, more?: { appToken?: string; userId?: string }) => Promise<Saved>;
  test: (id: number) => Promise<Saved>;
  remove: (credential: Credential) => Promise<void>;
  googleClient: (clientId: string, clientSecret: string) => Promise<Saved>;
  googleStart: (input: { name: string; root: string; replace: number | null }) => Promise<{ ok: boolean; output?: string; url?: string }>;
  googleFinish: (address: string) => Promise<Saved>;
  // Claude asked now: what it has, null when it did not say.
  claudeCheck: (root: string) => Promise<{ gmail: string; calendar: string } | null>;
};

const TYPES: CredentialType[] = ['google', 'slack', 'asana', 'slack-bot', 'telegram-bot'];
const STATUS_TONES = { ok: 'good', error: 'bad', expired: 'warn', untested: 'dim' } as const;
const TOKEN_HELP: Record<TokenType, string> = {
  slack: 'https://api.slack.com/apps',
  'slack-bot': 'https://api.slack.com/apps',
  'telegram-bot': 'https://t.me/BotFather',
  asana: 'https://app.asana.com/0/my-apps',
};

const STATUS_LABELS: Record<CredentialStatus, () => string> = {
  ok: () => t('credentials.state.ok'), error: () => t('credentials.state.error'), expired: () => t('credentials.state.expired'), untested: () => t('credentials.state.untested'),
};
const SERVICE_TEXTS: Record<CredentialType, () => string> = {
  google: () => t('credentials.service.google'), slack: () => t('credentials.service.slack'), asana: () => t('credentials.service.asana'), 'slack-bot': () => t('credentials.service.slack_bot'),
  'telegram-bot': () => t('credentials.service.telegram_bot'),
};
const TOKEN_LABELS = { slack: () => t('credentials.token.slack'), asana: () => t('credentials.token.asana'), 'slack-bot': () => t('credentials.token.slack_bot'), 'telegram-bot': () => t('credentials.token.telegram_bot') };
const TOKEN_HELP_TEXTS = {
  slack: () => t('credentials.token_help.slack'), asana: () => t('credentials.token_help.asana'), 'slack-bot': () => t('credentials.token_help.slack_bot'),
  'telegram-bot': () => t('credentials.token_help.telegram_bot'),
};
const TOKEN_PLACEHOLDERS: Record<TokenType, string> = { slack: 'xoxb-…', 'slack-bot': 'xoxb-…', asana: '2/1200…', 'telegram-bot': '123456789:AAH…' };
const statusLabel = (status: CredentialStatus) => STATUS_LABELS[status]();
const typeLabel = (type: CredentialType) => {
  if (type === 'google') return 'Google';
  if (type === 'slack-bot') return t('credentials.type.slack_bot');
  if (type === 'telegram-bot') return t('credentials.type.telegram_bot');
  return serviceName(type);
};
const logoOf = (type: CredentialType): Service => (type === 'slack-bot' ? 'slack' : type === 'telegram-bot' ? 'telegram' : (type as Service));
const isBotType = (type: CredentialType | null) => type === 'slack-bot' || type === 'telegram-bot';

function ServiceMarks({ type, size }: { type: CredentialType; size: number }) {
  if (type !== 'google') return <ServiceLogo service={logoOf(type)} size={size} />;
  return (
    <span className="credential-marks">
      <ServiceLogo service="gmail" size={size} />
      <ServiceLogo service="calendar" size={size} />
    </span>
  );
}

// ── A line ──────────────────────────────────────────────────────────────────

// A companion's bot says whether its connection is up now (a Telegram bot, whether its user is paired), else the
// credential's last test.
function botPill(credential: Credential, bot: SlackBotState | TelegramBotState | undefined): { tone: 'good' | 'bad' | 'dim' | 'accent'; label: string } | null {
  if (!isBotType(credential.type)) return null;
  if (bot?.connected && !bot.error && bot && 'pairing' in bot && !bot.user) return { tone: 'accent', label: t('credentials.telegram.pairing') };
  if (bot?.connected && !bot.error) return { tone: 'good', label: t('credentials.bot.connected') };
  if (bot?.error || credential.status === 'error' || credential.status === 'expired') return { tone: 'bad', label: t('credentials.state.error') };
  return { tone: 'dim', label: t('credentials.bot.disconnected') };
}

// The pairing of a Telegram bot: the code to send it, and the link that opens its conversation with the code typed.
function TelegramPairing({ bot }: { bot: TelegramBotState }) {
  const link = `https://t.me/${bot.username}?start=${bot.pairing}`;
  return (
    <div className="credential-pairing">
      <div className="credential-pairing-text">
        <b>{t('credentials.telegram.pair_title')}</b>
        <span>{t('credentials.telegram.pair_text', { bot: `@${bot.username}` })}</span>
      </div>
      <code className="credential-pairing-code" aria-label={t('credentials.telegram.code')}>{bot.pairing}</code>
      {bot.username ? (
        <a className="credential-pairing-open" href={link} target="_blank" rel="noopener noreferrer">
          <ServiceLogo service="telegram" size={16} />
          <span>{t('credentials.telegram.open', { bot: `@${bot.username}` })}</span>
        </a>
      ) : null}
    </div>
  );
}

function botReach(credential: Credential, bot: SlackBotState | TelegramBotState | undefined): string {
  if (credential.type === 'slack-bot') return t('credentials.bot.reaches');
  if (bot && 'user' in bot && bot.user) return t('credentials.telegram.paired_with', { user: bot.user });
  return t('credentials.telegram.reaches');
}

const CLAUDE_PAGE = 'https://claude.ai/settings/connectors';
const claudeLabel = (access: ClaudeAccess) => {
  const states = [access.gmail, access.calendar];
  if (states.every((state) => !state)) return { tone: 'dim' as const, label: t('credentials.claude.off') };
  if (states.includes('claude_refused')) return { tone: 'warn' as const, label: t('credentials.claude.refused') };
  if (states.some((state) => state === 'claude_limit' || state === 'claude_silent')) return { tone: 'warn' as const, label: t('credentials.claude.silent') };
  if (!access.calendar) return { tone: 'good' as const, label: t('credentials.claude.mails') };
  return { tone: 'good' as const, label: access.gmail ? t('credentials.claude.on') : t('credentials.claude.agenda') };
};

// What to do about it, under its line: nothing while both are read.
function claudeNote({ gmail, calendar }: ClaudeAccess): string {
  if (gmail === 'claude_refused' || calendar === 'claude_refused') return t('credentials.claude.fix_refused');
  if (gmail === 'claude_limit' || calendar === 'claude_limit') return t('credentials.claude.fix_limit');
  if (gmail === 'claude_silent' || calendar === 'claude_silent') return t('credentials.claude.fix_silent');
  return gmail && calendar ? '' : t('credentials.claude.how');
}

function ClaudeRow({ access, project, onCheck }: { access: ClaudeAccess; project?: CredentialProject; onCheck: CredentialHandlers['claudeCheck'] }) {
  const [busy, setBusy] = useState(false);
  const { tone, label } = claudeLabel(access);
  const whole = access.gmail === 'connected' && access.calendar === 'connected';
  const note = claudeNote(access);
  const check = async () => {
    setBusy(true);
    const said = await onCheck(access.root);
    setBusy(false);
    const known = said && said.gmail !== 'unknown' && said.calendar !== 'unknown';
    const both = said?.gmail === 'connected' && said.calendar === 'connected';
    toast(!known ? t('credentials.claude.unknown') : both ? t('credentials.claude.checked') : said.gmail === 'connected' ? t('credentials.claude.no_agenda') : said.calendar === 'connected' ? t('credentials.claude.no_mail') : t('credentials.claude.none'), !both);
  };
  return (
    <li className="credential-row credential-claude">
      <div className="credential-main">
        <span className="credential-logo"><ServiceLogo service="claude" size={22} /></span>
        <div className="credential-name"><b>{t('credentials.claude.name')}</b><small>{access.account || t('credentials.claude.services')}</small></div>
        <span className="credential-scope"><ProjectIcon name={project?.label ?? access.root} size={14} />{project?.label ?? access.root.split('/').pop()}</span>
        <span className="credential-state"><Pill tone={busy ? 'accent' : tone} working={busy}>{busy ? t('credentials.testing') : label}</Pill></span>
        <span className="credential-used">{t('credentials.claude.plan')}</span>
        <span className="credential-actions">
          <Button tone="ghost" disabled={busy} onClick={() => void check()}>{t('credentials.claude.check')}</Button>
          <Button tone={whole || !note ? 'ghost' : 'primary'} onClick={() => window.open(CLAUDE_PAGE, '_blank', 'noopener')}>{t('credentials.claude.open')}</Button>
        </span>
      </div>
      {note ? <div className={tone === 'warn' ? 'credential-trouble' : 'credential-hint'} role={tone === 'warn' ? 'alert' : undefined}>{note}</div> : null}
    </li>
  );
}

function CredentialRow({ credential, project, now, busy, bot, onTest, onReconnect, onRemove }: {
  credential: Credential; project?: CredentialProject; now: number; busy: boolean; bot?: SlackBotState | TelegramBotState; onTest: () => void; onReconnect: () => void; onRemove: () => void;
}) {
  const botError = isBotType(credential.type) && bot?.error ? bot.error : '';
  const pairing = credential.type === 'telegram-bot' && bot && 'pairing' in bot && bot.connected && !bot.error && bot.pairing ? bot : null;
  const trouble = credential.status === 'error' || credential.status === 'expired' || !!botError;
  const pill = botPill(credential, bot);
  return (
    <li className={`credential-row state-${credential.status}`}>
      <div className="credential-main">
        <span className="credential-logo"><ServiceLogo service={logoOf(credential.type)} size={22} /></span>
        <div className="credential-name">
          <b>{credential.name}</b>
          <small>{credential.account || typeLabel(credential.type)}</small>
        </div>
        <span className="credential-scope">
          {credential.root ? <ProjectIcon name={project?.label ?? credential.root} size={14} /> : null}
          {credential.root ? project?.label ?? credential.root.split('/').pop() : t('credentials.common')}
        </span>
        <span className="credential-state">
          <Pill tone={busy ? 'accent' : pill?.tone ?? STATUS_TONES[credential.status]} working={busy}>{busy ? t('credentials.testing') : pill?.label ?? statusLabel(credential.status)}</Pill>
        </span>
        <span className="credential-used">
          {isBotType(credential.type) ? botReach(credential, bot) : credential.lastUsedAt ? t('credentials.used', { when: spokenMomentInSentence(credential.lastUsedAt, now, language()) }) : t('credentials.never_used')}
        </span>
        <span className="credential-actions">
          <Button tone="ghost" disabled={busy} onClick={onTest}>{t('credentials.test')}</Button>
          <Button tone={trouble ? 'primary' : 'ghost'} onClick={onReconnect}>{t('credentials.reconnect')}</Button>
          <Button tone="ghost" className="credential-delete" onClick={onRemove}>{t('credentials.delete')}</Button>
        </span>
      </div>
      {trouble ? (
        <div className="credential-trouble" role="alert">
          <b>{botError || credential.lastError || statusLabel(credential.status)}</b>
          <span>{credential.status === 'expired' ? t('credentials.fix.expired') : t('credentials.fix.error')}</span>
        </div>
      ) : pairing ? (
        <TelegramPairing bot={pairing} />
      ) : credential.status === 'untested' ? (
        <div className="credential-hint">{t('credentials.fix.untested')}</div>
      ) : null}
    </li>
  );
}

// ── Adding or reconnecting ─────────────────────────────────────────────────

type Outcome = { ok: boolean; text: string } | null;

function OutcomeLine({ outcome }: { outcome: Outcome }) {
  if (!outcome) return null;
  return (
    <div className={`credential-outcome ${outcome.ok ? 'good' : 'bad'}`} role="status">
      <b>{outcome.ok ? t('credentials.outcome.ok') : t('credentials.outcome.bad')}</b>
      <span>{outcome.text}</span>
    </div>
  );
}

const outcomeOf = (answer: Saved): Outcome => {
  const credential = answer.credential;
  if (!credential) return { ok: false, text: answer.output || t('credentials.failed') };
  if (credential.status === 'ok') return { ok: true, text: credential.account || credential.name };
  return { ok: false, text: credential.lastError || statusLabel(credential.status) };
};

function ServicePicker({ onPick }: { onPick: (type: CredentialType) => void }) {
  return (
    <div className="credential-services">
      {TYPES.map((type) => (
        <button key={type} type="button" className="credential-service" onClick={() => onPick(type)}>
          <ServiceMarks type={type} size={28} />
          <b>{typeLabel(type)}</b>
          <small>{SERVICE_TEXTS[type]()}</small>
        </button>
      ))}
    </div>
  );
}

export type BotFields = { appToken: string; userId: string };

function TokenFields({ type, token, setToken, bot, setBot }: { type: TokenType; token: string; setToken: (token: string) => void; bot: BotFields; setBot: (bot: BotFields) => void }) {
  return (
    <>
      <label htmlFor="credential-token">{TOKEN_LABELS[type]()}</label>
      <div className="credential-field">
        <input id="credential-token" type="password" autoComplete="off" spellCheck={false} value={token} placeholder={TOKEN_PLACEHOLDERS[type]} onChange={(event) => setToken(event.target.value)} />
        <small>
          {TOKEN_HELP_TEXTS[type]()}{' '}
          <a href={TOKEN_HELP[type]} target="_blank" rel="noopener noreferrer">{t('credentials.where')}</a>
        </small>
      </div>
      {type === 'slack-bot' ? (
        <>
          <label htmlFor="credential-app-token">{t('credentials.token.slack_app')}</label>
          <div className="credential-field">
            <input id="credential-app-token" type="password" autoComplete="off" spellCheck={false} value={bot.appToken} placeholder="xapp-…" onChange={(event) => setBot({ ...bot, appToken: event.target.value })} />
            <small>{t('credentials.token_help.slack_app')}</small>
          </div>
          <label htmlFor="credential-member">{t('credentials.bot.member')}</label>
          <div className="credential-field">
            <input id="credential-member" autoComplete="off" spellCheck={false} value={bot.userId} placeholder="U0123ABCD" onChange={(event) => setBot({ ...bot, userId: event.target.value })} />
            <small>{t('credentials.bot.member_help')}</small>
          </div>
        </>
      ) : null}
    </>
  );
}

function GoogleClientFields({ handlers, onSaved }: { handlers: CredentialHandlers; onSaved: () => void }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [outcome, setOutcome] = useState<Outcome>(null);
  const save = async () => {
    const answer = await handlers.googleClient(clientId.trim(), clientSecret.trim());
    if (answer.ok) onSaved();
    else setOutcome({ ok: false, text: answer.output || t('credentials.failed') });
  };
  return (
    <div className="credential-client">
      <p>{t('credentials.google.client_note')}</p>
      <div className="credential-form">
        <label htmlFor="google-client-id">{t('credentials.google.client_id')}</label>
        <input id="google-client-id" autoComplete="off" spellCheck={false} value={clientId} placeholder="….apps.googleusercontent.com" onChange={(event) => setClientId(event.target.value)} />
        <label htmlFor="google-client-secret">{t('credentials.google.client_secret')}</label>
        <input id="google-client-secret" type="password" autoComplete="off" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} />
      </div>
      <OutcomeLine outcome={outcome} />
      <div className="credential-buttons">
        <Button tone="primary" disabled={!clientId.trim() || !clientSecret.trim()} onClick={() => void save()}>{t('credentials.google.client_save')}</Button>
      </div>
    </div>
  );
}

function GoogleSignIn({ name, root, replace, handlers, google, onDone }: {
  name: string; root: string; replace: number | null; handlers: CredentialHandlers; google: GoogleClientState; onDone: () => void;
}) {
  const [waiting, setWaiting] = useState(false);
  const [address, setAddress] = useState('');
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [working, setWorking] = useState(false);
  const start = async () => {
    const opened = window.open('', '_blank');
    const answer = await handlers.googleStart({ name, root, replace });
    if (!answer.ok || !answer.url) {
      opened?.close();
      setOutcome({ ok: false, text: answer.output || t('credentials.failed') });
      return;
    }
    if (opened) opened.location.href = answer.url;
    else window.open(answer.url, '_blank', 'noopener');
    setWaiting(true);
    setOutcome(null);
  };
  const finish = async () => {
    setWorking(true);
    const saved = await handlers.googleFinish(address.trim());
    const tested = saved.ok && saved.credential ? await handlers.test(saved.credential.id) : saved;
    setWorking(false);
    setOutcome(outcomeOf(tested));
    if (tested.credential?.status === 'ok') onDone();
  };
  return (
    <div className="credential-google">
      <button type="button" className="google-sign-in" disabled={!name.trim() || working} onClick={() => void start()}>
        <ServiceLogo service="google" size={18} />
        <span>{t('credentials.google.sign_in')}</span>
      </button>
      <small className="credential-scopes">{t('credentials.google.scopes')}</small>
      {waiting ? (
        <div className="credential-paste">
          <p>{t('credentials.google.paste_note', { redirect: google.redirect.replace(/\/api\/.*$/, '') })}</p>
          <input aria-label={t('credentials.google.paste')} autoComplete="off" spellCheck={false} value={address} placeholder={`${google.redirect}?state=…&code=…`} onChange={(event) => setAddress(event.target.value)} />
          <div className="credential-buttons">
            <Button tone="primary" disabled={!/[?&]code=/.test(address) || working} onClick={() => void finish()}>{working ? t('credentials.testing') : t('credentials.google.finish')}</Button>
          </div>
        </div>
      ) : null}
      <OutcomeLine outcome={outcome} />
    </div>
  );
}

export type Adding = { type: CredentialType | null; replace: Credential | null };

function CredentialForm({ adding, projects, google, handlers, onClose, onPick }: {
  adding: Adding; projects: CredentialProject[]; google: GoogleClientState; handlers: CredentialHandlers; onClose: () => void; onPick: (type: CredentialType | null) => void;
}) {
  const replacing = adding.replace;
  const type = adding.type;
  const [name, setName] = useState(replacing?.name ?? (type ? typeLabel(type) : ''));
  const [root, setRoot] = useState(replacing?.root ?? '');
  const [token, setToken] = useState('');
  const [bot, setBot] = useState<BotFields>({ appToken: '', userId: '' });
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [working, setWorking] = useState(false);
  const [clientSaved, setClientSaved] = useState(false);
  const isBot = isBotType(type);
  const botProjects = isBot && !replacing && !root && projects.length ? projects[0].path : root;
  const saveToken = async () => {
    if (!type || type === 'google') return;
    setWorking(true);
    const more = type === 'slack-bot' ? { appToken: bot.appToken.trim(), userId: bot.userId.trim() } : {};
    const saved = replacing ? await handlers.replaceToken(replacing.id, token.trim(), more) : await handlers.addToken({ name: name.trim(), type, root: botProjects, token: token.trim(), ...more });
    const tested = saved.ok && saved.credential ? await handlers.test(saved.credential.id) : saved;
    setWorking(false);
    setOutcome(outcomeOf(tested));
    if (tested.credential?.status === 'ok') setTimeout(onClose, 1200);
  };
  return (
    <section className="credential-add" aria-label={t('credentials.add')}>
      <header>
        {type && !replacing ? <button type="button" className="credential-back" onClick={() => onPick(null)} aria-label={t('credentials.back')}>‹</button> : null}
        {type ? <ServiceMarks type={type} size={22} /> : null}
        <h3>{replacing ? t('credentials.reconnect_title', { name: replacing.name }) : type ? t('credentials.add_service', { service: typeLabel(type) }) : t('credentials.pick')}</h3>
        <Button tone="ghost" onClick={onClose}>{t('credentials.cancel')}</Button>
      </header>
      {!type ? <ServicePicker onPick={onPick} /> : (
        <>
          {replacing ? null : (
            <div className="credential-form">
              <label htmlFor="credential-name">{t('credentials.name')}</label>
              <input id="credential-name" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
              <label htmlFor="credential-project">{t('credentials.project')}</label>
              <select id="credential-project" value={botProjects} onChange={(event) => setRoot(event.target.value)}>
                {isBot ? null : <option value="">{t('credentials.common_all')}</option>}
                {projects.map((project) => <option key={project.path} value={project.path}>{project.label}</option>)}
              </select>
            </div>
          )}
          {type === 'google' ? (
            google.client || clientSaved ? (
              <GoogleSignIn name={name} root={root} replace={replacing?.id ?? null} handlers={handlers} google={google} onDone={() => setTimeout(onClose, 1200)} />
            ) : (
              <GoogleClientFields handlers={handlers} onSaved={() => setClientSaved(true)} />
            )
          ) : (
            <>
              <div className="credential-form">
                <TokenFields type={type} token={token} setToken={setToken} bot={bot} setBot={setBot} />
              </div>
              <OutcomeLine outcome={outcome} />
              <div className="credential-buttons">
                <Button tone="primary" disabled={!token.trim() || !name.trim() || (isBot && !botProjects) || (type === 'slack-bot' && !bot.appToken.trim()) || working} onClick={() => void saveToken()}>{working ? t('credentials.testing') : t('credentials.save')}</Button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

// ── The view ───────────────────────────────────────────────────────────────

// HEAD, when given, draws the list's head in place of its own (the Settings' section head, #1765), with ADD to open the
// form while the list has a credential and none is being added.
export function CredentialsView({ credentials, projects, google, handlers, loading = false, now = Date.now() / 1000, initialAdding = null, slackBots = [], telegramBots = [], claude = [], head }: {
  credentials: Credential[]; projects: CredentialProject[]; google: GoogleClientState; handlers: CredentialHandlers; loading?: boolean; now?: number; initialAdding?: Adding | null;
  slackBots?: SlackBotState[]; telegramBots?: TelegramBotState[]; claude?: ClaudeAccess[];
  head?: (add: (() => void) | null) => ReactNode;
}) {
  const [adding, setAdding] = useState<Adding | null>(initialAdding);
  const [testing, setTesting] = useState<number | null>(null);
  const test = async (credential: Credential) => {
    setTesting(credential.id);
    const answer = await handlers.test(credential.id);
    setTesting(null);
    const outcome = outcomeOf(answer);
    toast(outcome?.ok ? t('credentials.tested_ok', { name: credential.name }) : `${credential.name} : ${outcome?.text}`, !outcome?.ok);
  };
  const form = adding ? (
    <CredentialForm
      key={`${adding.type ?? ''}-${adding.replace?.id ?? ''}`}
      adding={adding} projects={projects} google={google} handlers={handlers}
      onClose={() => setAdding(null)} onPick={(type) => setAdding({ type, replace: null })}
    />
  ) : null;
  return (
    <div className="credentials">
      {head ? head(credentials.length > 0 && !adding ? () => setAdding({ type: null, replace: null }) : null) : (
        <div className="credentials-head">
          <p className="hint">{t('credentials.note')}</p>
          {credentials.length > 0 && !adding ? <Button tone="primary" onClick={() => setAdding({ type: null, replace: null })}>{t('credentials.add')}</Button> : null}
        </div>
      )}
      {form}
      {claude.length && !loading ? (
        <ul className="credential-list">
          {claude.map((access) => <ClaudeRow key={access.root} access={access} project={projects.find((project) => project.path === access.root)} onCheck={handlers.claudeCheck} />)}
        </ul>
      ) : null}
      {loading ? (
        <ul className="credential-list" aria-busy="true">
          {[0, 1, 2].map((index) => <li key={index} className="credential-skeleton"><i /><span /><span /></li>)}
        </ul>
      ) : credentials.length ? (
        <ul className="credential-list">
          {credentials.map((credential) => (
            <CredentialRow
              key={credential.id} credential={credential} project={projects.find((project) => project.path === credential.root)} now={now} busy={testing === credential.id}
              bot={[...slackBots, ...telegramBots].find((bot) => bot.id === credential.id)}
              onTest={() => void test(credential)} onReconnect={() => setAdding({ type: credential.type, replace: credential })} onRemove={() => void handlers.remove(credential)}
            />
          ))}
        </ul>
      ) : adding ? null : (
        <div className="credentials-empty">
          <div className="credentials-empty-marks">
            <ServiceLogo service="gmail" size={28} />
            <ServiceLogo service="calendar" size={28} />
            <ServiceLogo service="slack" size={28} />
            <ServiceLogo service="asana" size={28} />
            <ServiceLogo service="telegram" size={28} />
          </div>
          <b>{t('credentials.empty.title')}</b>
          <p>{t('credentials.empty.text')}</p>
          <Button tone="primary" onClick={() => setAdding({ type: null, replace: null })}>{t('credentials.add')}</Button>
        </div>
      )}
    </div>
  );
}

// ── Wired to the server ────────────────────────────────────────────────────

const refresh = () => queryClient.invalidateQueries({ queryKey: ['credentials'] });

async function post<T extends { ok: boolean; output?: string }>(route: string, body: object): Promise<T> {
  const answer = await api<T>(route, body).catch((error) => ({ ok: false, output: String(error.message ?? error) }) as T);
  void refresh();
  return answer;
}

export const credentialHandlers: CredentialHandlers = {
  addToken: (input) => post('/api/credentials', input),
  replaceToken: (id, token, more = {}) => post('/api/credentials/token', { id, token, ...more }),
  test: (id) => post('/api/credentials/test', { id }),
  googleClient: (clientId, clientSecret) => post('/api/credentials/google/client', { clientId, clientSecret }),
  googleStart: (input) => post('/api/credentials/google/start', input),
  googleFinish: (address) => post('/api/credentials/google/finish', { address }),
  claudeCheck: async (root) => (await post<{ ok: boolean; states?: { gmail: string; calendar: string } }>('/api/credentials/claude', { root })).states ?? null,
  remove: async (credential) => {
    const routines = credential.usedBy.map((routine) => routine.name).join(', ');
    const text = routines ? t('credentials.delete_used', { routines }) : t('credentials.delete_text');
    if (!(await confirmed(t('credentials.delete_confirm', { name: credential.name }), t('credentials.delete'), text))) return;
    const answer = await post('/api/credentials/delete', { id: credential.id, confirm: true });
    toast(answer.ok ? t('credentials.deleted', { name: credential.name }) : answer.output || t('credentials.failed'), !answer.ok);
  },
};

export function CredentialsBody({ head }: { head?: (add: (() => void) | null) => ReactNode }) {
  const projects = (useSelector(settings, (state) => state.projects) ?? []).map((project): CredentialProject => ({ path: String(project.path), label: String(project.label) }));
  const { data, isPending } = useQuery({
    queryKey: ['credentials'],
    queryFn: () => api<{ ok: boolean; credentials: Credential[]; google: GoogleClientState; slackBots?: SlackBotState[]; telegramBots?: TelegramBotState[]; claude?: ClaudeAccess[] }>('/api/credentials'),
    refetchInterval: 30000,
  });
  return (
    <CredentialsView
      credentials={(data?.credentials ?? []).filter((one) => (one.type as string) !== 'secret')} projects={projects} google={data?.google ?? { client: false, redirect: '' }}
      handlers={credentialHandlers} loading={isPending} slackBots={data?.slackBots ?? []} telegramBots={data?.telegramBots ?? []} claude={data?.claude ?? []} head={head}
    />
  );
}
