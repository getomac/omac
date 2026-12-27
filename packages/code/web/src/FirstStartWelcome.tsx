// omac — the welcome of the guided first start (#1887, #2100): the logo at the size of the page, her first name and Claude,
// before anyone speaks.
import { useState, type FormEvent } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Brand, Hill } from './FirstStartBands.tsx';
import { ServiceRow } from './FirstStartParts.tsx';
import type { FirstStartHandlers, FirstStartProps, ClaudeCard } from './FirstStartView.tsx';
import type { SignInCause } from './firstStartSignIn.ts';

const CLAUDE_INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash';
const NEW_ACCOUNT = 'https://claude.ai/login';

function claudeFailure(cause: SignInCause): string {
  if (cause === 'code') return t('first.claude.ko');
  if (cause === 'timeout') return t('first.claude.ko_timeout');
  if (cause === 'claude') return t('first.claude.ko_claude');
  return t('first.claude.ko_open');
}

function ClaudeRow({ claude, on }: { claude: ClaudeCard; on: FirstStartHandlers }) {
  const [code, setCode] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim() || claude.sent) return;
    on.claudeCode(code.trim());
    setCode('');
  };
  const sub = claude.state === 'ok' ? claude.account || t('first.claude.ok') : t('first.claude.desc');
  const refused = claude.state === 'run' && claude.cause === 'code';
  return (
    <ServiceRow logos={['claude']} name="Claude" state={claude.missing ? 'unready' : refused ? 'ko' : claude.state} sub={sub} onConnect={on.claude}>
      {claude.missing ? <div className="fs-more bad fs-in" role="alert">{t('first.claude.missing')}<div className="fs-code"><code>{CLAUDE_INSTALL}</code></div></div> : null}
      {claude.state === 'run' ? (
        <div className="fs-more fs-in">
          {!claude.url ? <p className="fs-wait"><i className="fs-spin" />{t('first.claude.starting')}</p> : (
            <>
              {refused ? <p role="alert"><b>{t('first.claude.code_refused')}</b> {t('first.claude.code_refused_why')} <button type="button" className="ghost fs-inline" onClick={on.claude}>{t('first.claude.restart')}</button></p> : null}
              <ol>
                <li>{t('first.claude.open')} <a href={claude.url} target="_blank" rel="noopener noreferrer">{t('first.claude.open_button')}</a></li>
                <li>{t('first.claude.paste')}</li>
              </ol>
              <form onSubmit={submit}>
                <input value={code} onChange={(event) => setCode(event.target.value)} aria-label={t('first.claude.code')} placeholder={t('first.claude.code_placeholder')}
                  autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} disabled={claude.sent || !claude.prompt} />
                <button type="submit" className="primary" disabled={claude.sent || !code.trim()}>{t('first.claude.send')}</button>
              </form>
              {claude.sent ? <p className="fs-wait"><i className="fs-spin" />{t('first.claude.checking')}</p> : null}
            </>
          )}
        </div>
      ) : null}
      {claude.state === 'ko' ? (
        <div className="fs-more bad fs-in" role="alert">{claudeFailure(claude.cause)}<div className="fs-acts"><button type="button" className="primary" onClick={on.claude}>{t('first.svc.retry')}</button></div></div>
      ) : null}
    </ServiceRow>
  );
}

export function Welcome({ name, claude, making, on }: Pick<FirstStartProps, 'name' | 'claude' | 'making' | 'on'>) {
  return (
    <main className="fs-welcome">
      <div className="fs-words">
        <Brand />
        <h1>{t('first.welcome.title')}</h1>
        <p className="fs-lead">{t('first.welcome.lead')}</p>
        <div className="fs-field">
          <label htmlFor="fs-name">{t('first.welcome.name')}</label>
          <input id="fs-name" value={name} onChange={(event) => on.name(event.target.value)} autoComplete="given-name" maxLength={60} />
        </div>
        <div className="fs-box"><ClaudeRow claude={claude} on={on} /></div>
        {claude.state === 'ok' ? (
          <button type="button" className="primary fs-meet fs-in" onClick={on.meet} disabled={making}>{making ? t('first.welcome.making') : t('first.welcome.meet')}</button>
        ) : <p className="fs-quiet">{t('first.welcome.no_claude')} <a href={NEW_ACCOUNT} target="_blank" rel="noopener noreferrer">{t('first.welcome.new_account')}</a></p>}
      </div>
      <Hill />
    </main>
  );
}
