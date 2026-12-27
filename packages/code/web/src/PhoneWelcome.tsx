// omac — what a phone just linked sees (#2096, docs/mockups/premier-demarrage-usage.html « Sur le téléphone »): that it
// is linked and how to keep omac on its home screen, where an iPhone allows notifications; then, opened from that icon
// the first time, the notifications to accept (a browser asks for them on a click only). Each once per phone. Every
// browser says hello once with its own token: that is how the computer knows the phone arrived.
import { useEffect, useState, type ReactNode } from 'react';
import { api, session } from '@omac/cockpit/web/api.ts';
import { standaloneDisplay } from '@omac/cockpit/web/attachmentLink.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { inApp } from '@omac/cockpit/web/nativePush.ts';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import { enableWebPush, pushSupported } from '@omac/cockpit/web/webPush.ts';
import './FirstStart.css';
import { Hill, Logo } from './FirstStartBands.tsx';
import { phoneScreen, type PhoneScreen } from './phoneWelcome.ts';

const WAIT_MS = 3000;

const Frame = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="fs-app fs-phone">
    <Hill />
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  </main>
);
const Words = ({ text }: { text: string }) => <span>{text.split('**').map((part, at) => (at % 2 ? <b key={at}>{part}</b> : part))}</span>;

// APPLE: the gestures of an iPhone, else Android's; SECURE: omac has an https address, without which no phone installs it.
export function PhoneLinked({ apple, secure, onGo }: { apple: boolean; secure: boolean; onGo: () => void }) {
  if (!secure) return <Frame title={t('phone_link.linked.title')}><p>{t('phone_link.linked.insecure')}</p><button type="button" className="primary" onClick={onGo}>{t('phone_link.linked.open')}</button></Frame>;
  const steps: [ReactNode, string][] = apple
    ? [[<Glyph name="share" />, t('phone_link.linked.apple_share')], [<Glyph name="plus" />, t('phone_link.linked.apple_add')], [<Logo />, t('phone_link.linked.icon')]]
    : [[<Glyph name="more" />, t('phone_link.linked.android_menu')], [<Glyph name="plus" />, t('phone_link.linked.android_add')], [<Logo />, t('phone_link.linked.icon')]];
  return (
    <Frame title={t('phone_link.linked.title')}>
      <p>{t('phone_link.linked.lead')}</p>
      <ol className="fs-how">{steps.map(([icon, text]) => <li key={text}><i>{icon}</i><Words text={text} /></li>)}</ol>
      <button type="button" className="ghost" onClick={onGo}>{t('phone_link.linked.stay')}</button>
    </Frame>
  );
}

export function PhoneNotify({ busy, error, onAllow, onGo }: { busy: boolean; error: string; onAllow: () => void; onGo: () => void }) {
  return (
    <Frame title={t('phone_link.notify.title')}>
      <p>{t('phone_link.notify.lead')}</p>
      {error ? <p className="fs-error" role="alert">{error}</p> : null}
      <div className="fs-go">
        <button type="button" className="primary" disabled={busy} onClick={onAllow}>{busy ? t('phone_link.notify.busy') : t('phone_link.notify.allow')}</button>
        <button type="button" className="ghost" onClick={onGo}>{t('first.leave')}</button>
      </div>
    </Frame>
  );
}

const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const handheld = () => apple() || /Android/.test(navigator.userAgent);

// Said once per phone and per way of opening omac (its browser, its icon), and again when it is linked anew.
const seenKey = () => `omac.phone-link.${standaloneDisplay() ? 'icon' : 'browser'}`;
const mark = () => session.get().token.slice(0, 8);
function seen(): boolean {
  try {
    return localStorage.getItem(seenKey()) === mark();
  } catch {
    return false;
  }
}
function keepSeen() {
  try {
    localStorage.setItem(seenKey(), mark());
  } catch {}
}

const shown = createStore<{ screen: PhoneScreen; known: boolean }>({ screen: '', known: false });
export const usePhoneScreen = () => useSelector(shown, (state) => state.screen);
const go = () => {
  keepSeen();
  shown.set({ screen: '', known: true });
};

async function hello() {
  const answer = await api<{ ok: boolean; linked?: boolean; subscribed?: boolean }>('/api/phone-link/hello', {}).catch(() => null);
  if (!answer?.ok) return shown.set({ screen: '', known: true });
  const screen = phoneScreen({
    linked: !!answer.linked, handheld: handheld(), standalone: standaloneDisplay(),
    canNotify: pushSupported() && !answer.subscribed && Notification.permission === 'default',
  });
  shown.set({ screen, known: true });
  if (!screen) keepSeen();
}

// null while a phone waits for the answer, a short moment: a slow or older server opens the cockpit.
export function usePhoneWelcome(signedIn: boolean): boolean | null {
  const screen = usePhoneScreen();
  const known = useSelector(shown, (state) => state.known);
  const [late, setLate] = useState(false);
  const ask = signedIn && !inApp() && !seen();
  useEffect(() => {
    if (!ask || shown.get().known) return;
    void hello();
    const timer = setTimeout(() => setLate(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, [ask]);
  if (!ask) return false;
  if (known) return screen !== '';
  return handheld() && !late ? null : false;
}

export function PhoneWelcome() {
  const screen = usePhoneScreen();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const allow = async () => {
    setBusy(true);
    const why = await enableWebPush();
    setBusy(false);
    setError(why);
    if (!why) go();
  };
  if (screen === 'notify') return <PhoneNotify busy={busy} error={error} onAllow={() => void allow()} onGo={go} />;
  return <PhoneLinked apple={apple()} secure={window.isSecureContext} onGo={go} />;
}
