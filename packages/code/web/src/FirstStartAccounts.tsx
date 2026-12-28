// omac — the accounts of the guided first start (#1887, #2096, #2100): Google and Claude's access to her drafts, her
// repositories, then the tools that speak to her. One main action at a time: while a row is open, its own.
import { useState, type FormEvent } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { DraftsRow } from './FirstStartDrafts.tsx';
import { ClaudeGoogleRows, ClaudeGoogleStep } from './FirstStartGoogle.tsx';
import { GithubRow, githubOpen } from './FirstStartGithub.tsx';
import { ServiceRow, type ServiceState } from './FirstStartParts.tsx';
import { byClaude, toolsOf } from './firstStartPath.ts';
import { ConnectorRow } from './FirstStartTools.tsx';
import type { AccountCard, FirstStartHandlers, FirstStartProps, TokenService } from './FirstStartView.tsx';

const TOKEN_PAGES: Record<TokenService, string> = { slack: 'https://api.slack.com/apps', asana: 'https://app.asana.com/0/my-apps' };

// WITHOUT: her way on without it, from the row itself, when it failed.
function GoogleRow({ google, main, on, without }: { google: AccountCard; main: boolean; on: FirstStartHandlers; without: () => void }) {
  const sub = google.state === 'ok' ? google.account : google.state === 'skip' ? t('first.svc.later') : main ? t('first.google.desc') : t('first.google.tool');
  const mailsAlone = google.partial === 'calendar';
  return (
    <ServiceRow logos={['gmail', 'calendar']} name="Google" main={main} state={google.state} sub={sub} onConnect={on.google}>
      {google.state === 'run' ? (
        <div className="fs-more fs-in">{t('first.google.run')}<div className="fs-acts"><button type="button" className="ghost" onClick={() => on.cancel('google')}>{t('first.svc.cancel')}</button></div></div>
      ) : null}
      {google.state === 'ko' ? (
        <div className="fs-more fs-in bad" role="alert">
          {google.error || t('first.google.ko')}
          <div className="fs-acts">
            <button type="button" className="primary" onClick={on.google}>{t('first.svc.retry')}</button>
            {main ? <button type="button" className="ghost" onClick={without}>{mailsAlone ? t('first.google.mails_alone') : t('first.google.without')}</button> : null}
          </div>
        </div>
      ) : null}
    </ServiceRow>
  );
}

// Slack or Asana: its key asked in a field of its own, its page beside, never in the conversation.
function TokenRow({ service, card, on }: { service: TokenService; card: AccountCard; on: FirstStartHandlers }) {
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token.trim() || saving) return;
    setSaving(true);
    const refused = await on.saveToken(service, token.trim());
    setSaving(false);
    setError(refused);
    if (!refused) setToken('');
  };
  const slack = service === 'slack';
  const name = slack ? 'Slack' : 'Asana';
  const sub = card.state === 'ok' ? card.account || name : slack ? t('first.slack.desc') : t('first.asana.desc');
  const steps = (slack ? t('first.slack.steps') : t('first.asana.steps')).split('\n');
  return (
    <ServiceRow logos={[service]} name={name} main={false} state={card.state} sub={sub} onConnect={() => on.token(service)}>
      {card.state === 'run' ? (
        <div className="fs-more fs-in">
          <ol>{steps.map((line) => <li key={line}>{line}</li>)}</ol>
          <a className="fs-page" href={TOKEN_PAGES[service]} target="_blank" rel="noopener noreferrer">{slack ? t('first.slack.page') : t('first.asana.page')}<Glyph name="external" /></a>
          <form onSubmit={(event) => void submit(event)}>
            <input type="password" value={token} onChange={(event) => setToken(event.target.value)} aria-label={slack ? t('first.slack.field') : t('first.asana.field')}
              placeholder={t('first.token.placeholder')} autoComplete="off" spellCheck={false} disabled={saving} />
            <button type="submit" className="primary" disabled={saving || !token.trim()}>{t('first.token.save')}</button>
          </form>
          <p className="fs-help">{t('first.token.help')}</p>
          {error || card.error ? <p className="fs-error" role="alert">{t('first.token.ko')}</p> : null}
          <div className="fs-acts"><button type="button" className="ghost" onClick={() => on.cancel(service)}>{t('first.svc.cancel')}</button></div>
        </div>
      ) : null}
      {card.state === 'ko' ? (
        <div className="fs-more bad fs-in" role="alert">{t('first.token.ko_kept')}
          <div className="fs-acts"><button type="button" className="primary" onClick={() => on.token(service)}>{t('first.svc.retry')}</button></div>
        </div>
      ) : null}
    </ServiceRow>
  );
}

const settling = (state: ServiceState) => state === 'run' || state === 'ko';

// Her own Google application, else Claude's connectors (#2130).
export function GoogleStep({ google, claudeGoogle, drafts, on }: FirstStartProps) {
  const without = () => on.without('google');
  if (claudeGoogle === undefined) return null;
  if (claudeGoogle) return <ClaudeGoogleStep card={claudeGoogle} on={on} onNext={on.next} onWithout={without} />;
  const asked = drafts === 'absent' || drafts === 'unknown';
  return (
    <>
      <div className="fs-box"><GoogleRow google={google} main on={on} without={without} />{google.state === 'ok' ? <DraftsRow drafts={drafts} on={{ ...on, skipDrafts: on.next }} /> : null}</div>
      {google.state === 'ok' && !asked ? <div className="fs-acts fs-foot"><button type="button" className="primary" onClick={on.next}>{t('first.go_on')}</button></div> : null}
      {google.state === 'todo' || google.state === 'skip' || google.state === 'run' ? <div className="fs-acts fs-foot"><button type="button" className="ghost" onClick={without}>{t('first.google.without')}</button></div> : null}
    </>
  );
}

export function CodeStep({ github, on }: FirstStartProps) {
  const added = github.repos.some((one) => one.state !== 'failed');
  return (
    <>
      <div className="fs-box"><GithubRow card={github} on={on} /></div>
      {github.state === 'ok' && githubOpen(github) ? null : (
        <div className="fs-acts fs-foot"><button type="button" className={added && !githubOpen(github) ? 'primary' : 'ghost'} onClick={on.next}>{added ? t('first.go_on') : t('first.next')}</button></div>
      )}
    </>
  );
}

export function ToolsStep({ uses, google, claudeGoogle, slack, asana, tools, onOther, on }: FirstStartProps & { onOther: () => void }) {
  const rows = toolsOf(uses).filter((row) => row !== 'google' || claudeGoogle !== undefined);
  const accounts = { google, slack, asana };
  const claudeOpen = !!claudeGoogle && !['checking', 'todo', 'ok'].includes(claudeGoogle.screen);
  const claudeReads = !!claudeGoogle && Object.values(claudeGoogle.known.states ?? {}).includes('connected');
  const open = rows.some((row) => (byClaude(row) ? tools.open === row : row === 'google' && claudeGoogle ? claudeOpen : settling(accounts[row].state)));
  const some = rows.some((row) => (byClaude(row) ? tools.states[row] === 'connected' : row === 'google' && claudeGoogle ? claudeReads : accounts[row].state === 'ok'));
  return (
    <>
      <div className="fs-box">
        {rows.map((row) => (byClaude(row) ? <ConnectorRow key={row} tool={row} tools={tools} on={on} />
          : row === 'google' && claudeGoogle ? <ClaudeGoogleRows key={row} card={claudeGoogle} on={on} />
          : row === 'google' ? <GoogleRow key={row} google={google} main={false} on={on} without={on.next} /> : <TokenRow key={row} service={row} card={accounts[row]} on={on} />))}
      </div>
      <div className="fs-acts fs-foot">
        <button type="button" className={open ? 'secondary' : 'primary'} onClick={on.next}>{some ? t('first.go_on') : t('first.next')}</button>
        <button type="button" className="ghost" onClick={onOther}>{t('first.tools.other')}</button>
      </div>
    </>
  );
}
