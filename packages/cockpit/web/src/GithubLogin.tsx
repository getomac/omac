import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from './api.ts';
import { Button } from './Button.tsx';
import { copyText } from './conversation/clipboard.ts';
import { t } from './i18n.ts';
import { Loader } from './Loader.tsx';
import { ServiceLogo } from './ServiceLogo.tsx';
import { reloadSettings, settingCall } from './settings.ts';
import { parseGithubLogin, type GithubLogin } from './githubLogin.ts';
import './GithubLogin.css';

const EVERY_MS = 2000;

// The card of a GitHub sign-in (#1723): gh runs on omac's machine without a terminal, the card shows its one-time
// code to copy and the GitHub page to type it on, waits for the approval, and says why when it failed.
export function GithubLoginCard({ login, onCopy, onCancel, onRetry, onClose }: {
  login: GithubLogin | null;
  onCopy: (code: string) => void;
  onCancel: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const failed = login && (login.state === 'failed' || login.state === 'cancelled');
  return (
    <div className={['github-login', failed ? 'failed' : ''].filter(Boolean).join(' ')} role="group" aria-label={t('github_login.title')}>
      <div className="github-login-head">
        <ServiceLogo service="github" size={22} />
        <h4>{t('github_login.title')}</h4>
      </div>
      {failed ? (
        <>
          <p className="github-login-why">{login.state === 'cancelled' ? t('github_login.cancelled') : login.output || t('github_login.failed')}</p>
          <div className="github-login-actions">
            <Button tone="primary" onClick={onRetry}>{t('github_login.retry')}</Button>
            <Button tone="ghost" onClick={onClose}>{t('github_login.close')}</Button>
          </div>
        </>
      ) : login?.code ? (
        <>
          <ol className="github-login-steps">
            <li>
              <span className="github-login-step">{t('github_login.step_copy')}</span>
              <div className="github-login-code">
                <output aria-label={t('github_login.code')}>{login.code}</output>
                <Button onClick={() => onCopy(login.code)}>{t('github_login.copy')}</Button>
              </div>
            </li>
            <li>
              <span className="github-login-step">{t('github_login.step_open')}</span>
              <Button tone="primary" className="github-login-open" onClick={() => window.open(login.url, '_blank', 'noopener,noreferrer')}>
                <ServiceLogo service="github" size={16} />
                {t('github_login.open')}
              </Button>
            </li>
          </ol>
          <p className="github-login-wait"><Loader label={t('github_login.waiting')} /></p>
          <div className="github-login-actions"><Button tone="ghost" onClick={onCancel}>{t('github_login.cancel')}</Button></div>
        </>
      ) : (
        <>
          <p className="github-login-wait"><Loader label={t('github_login.starting')} /></p>
          <div className="github-login-actions"><Button tone="ghost" onClick={onCancel}>{t('github_login.cancel')}</Button></div>
        </>
      )}
    </div>
  );
}

// The sign-in's state for the Accounts page: a running one is picked up again when the page opens, followed every
// two seconds while gh waits; done, the accounts are read again and the card goes.
// Kept outside the component: the page laid out again (a phone turned, a narrower window) mounts it afresh.
const kept: { login: GithubLogin | null; open: boolean } = { login: null, open: false };

// ONDONE: what follows a sign-in that ends well here, called before the accounts are read again.
export function useGithubLogin(onDone?: () => void) {
  const told = useRef(onDone);
  told.current = onDone;
  const [login, setKeptLogin] = useState<GithubLogin | null>(kept.login);
  const [open, setKeptOpen] = useState(kept.open);
  const setLogin = useCallback((value: GithubLogin | null) => { kept.login = value; setKeptLogin(value); }, []);
  const setOpen = useCallback((value: boolean) => { kept.open = value; setKeptOpen(value); }, []);
  const [round, setRound] = useState(0);
  const show = useCallback(async () => {
    const result = await settingCall('github-login-show', [], undefined, { failed: () => undefined });
    return result ? parseGithubLogin(result.output) : null;
  }, []);

  useEffect(() => {
    if (kept.open) return;
    void show().then((next) => {
      if (next?.state !== 'running') return;
      setLogin(next);
      setOpen(true);
    });
  }, [show, setLogin, setOpen]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const run = async () => {
      while (alive) {
        await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
        if (!alive) return;
        const next = await show();
        if (!alive || !next) return;
        if (next.state === 'done') {
          toast(t('github_login.done'));
          setOpen(false);
          setLogin(null);
          told.current?.();
          reloadSettings();
          return;
        }
        setLogin(next);
        if (next.state !== 'running') return;
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [open, round, show, setLogin, setOpen]);

  const start = async () => {
    setLogin(null);
    setOpen(true);
    setRound((value) => value + 1);
    if (!(await settingCall('github-login'))) return setOpen(false);
    const next = await show();
    if (next) setLogin(next);
  };
  const cancel = async () => {
    await settingCall('github-login-cancel');
    setOpen(false);
    setLogin(null);
  };
  const copy = async (code: string) => toast((await copyText(code)) ? t('github_login.copied') : t('github_login.copy_failed'), false);
  return { open, login, start, cancel, copy, close: () => { setOpen(false); setLogin(null); } };
}
