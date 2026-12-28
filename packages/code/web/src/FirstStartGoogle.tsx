// omac — Gmail and Google Calendar by Claude's own connectors, in the guided first start (#2130): for whoever has no Google
// application of their own, a row each and what is left to do on Claude's page. firstStartGoogle.ts says which state it is.
import type { ReactNode } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { CONNECTORS } from './FirstStartDrafts.tsx';
import { ServiceRow } from './FirstStartParts.tsx';
import { rowOf, type GoogleScreen, type Known, type Service } from './firstStartGoogle.ts';

// asking: a check she waits for is under way.
export type ClaudeGoogle = { screen: GoogleScreen; known: Known; asking?: boolean };
export type ClaudeGoogleHandlers = { claudePage: () => void; claudeCheck: () => void; ownGoogle: () => void };

// Claude's page opens in a tab of its own, and the screen follows from there.
const Open = ({ main, label, on }: { main: boolean; label: string; on: ClaudeGoogleHandlers }) => (
  <button type="button" className={main ? 'primary' : 'secondary'} onClick={() => {
    window.open(CONNECTORS, '_blank', 'noopener');
    on.claudePage();
  }}>{label}<Glyph name="external" /></button>
);

const Look = () => <p className="fs-wait"><i className="fs-spin" />{t('first.claude_google.looking')}</p>;

function Row({ card, service, children }: { card: ClaudeGoogle; service: Service; children?: ReactNode }) {
  const says = rowOf(card.screen, card.known, service);
  const action = says === 'checking' ? <span className="fs-state run"><i className="fs-spin" />{t('first.drafts.checking')}</span> : says === 'not_yet' ? <small className="fs-state">{t('first.claude_google.not_yet')}</small> : <></>;
  return (
    <ServiceRow logos={[service]} name={service === 'gmail' ? 'Gmail' : t('first.claude_google.agenda')} main={false} state={says === 'connected' ? 'ok' : 'todo'} action={action} onConnect={() => undefined}
      sub={service === 'gmail' ? t('first.claude_google.mail_does') : t('first.claude_google.agenda_does')}>{children}</ServiceRow>
  );
}

// What is said under the rows, for each state.
function Words({ screen, known, on }: ClaudeGoogle & { on: ClaudeGoogleHandlers }) {
  switch (screen) {
    case 'todo': return <><p>{t('first.claude_google.how')}</p><p><button type="button" className="ghost fs-inline" onClick={on.ownGoogle}>{t('first.claude_google.own')}</button></p></>;
    case 'waiting': return <><ol>{t('first.claude_google.steps').split('\n').map((line) => <li key={line}>{line}</li>)}</ol><Look /></>;
    case 'mails': return <><p>{t('first.claude_google.agenda_missing')}</p>{known.opened ? <Look /> : null}</>;
    case 'agenda': return <><p>{t('first.claude_google.mail_missing')}</p>{known.opened ? <Look /> : null}</>;
    case 'none': return <p>{t('first.claude_google.none')}</p>;
    case 'unknown': return <p>{t('first.claude_google.unknown')}</p>;
    default: return null;
  }
}

const Check = ({ main, label, asking, on }: { main: boolean; label: string; asking: boolean; on: ClaudeGoogleHandlers }) => (
  <button type="button" className={main ? 'primary' : 'secondary'} disabled={asking} onClick={on.claudeCheck}>{asking ? <><i className="fs-spin" />{t('first.drafts.checking')}</> : label}</button>
);

// MAIN: Google has its step, whose main action is here; else it is one of the tools, whose step has its own way on.
function Acts({ card: { screen, asking = false }, main, on }: { card: ClaudeGoogle; main: boolean; on: ClaudeGoogleHandlers }) {
  switch (screen) {
    case 'todo': return <Open main={main} label={t('first.claude_google.connect')} on={on} />;
    case 'waiting': return <><Check main asking={asking} label={t('first.drafts.check')} on={on} /><Open main={false} label={t('first.claude_google.reopen')} on={on} /></>;
    case 'mails': return <Open main label={t('first.claude_google.connect_agenda')} on={on} />;
    case 'agenda': return <Open main label={t('first.claude_google.connect_mail')} on={on} />;
    case 'none': return <><Open main label={t('first.claude_google.reopen_claude')} on={on} /><Check main={false} asking={asking} label={t('first.claude_google.again')} on={on} /></>;
    case 'unknown': return <button type="button" className="primary" onClick={on.claudeCheck}>{t('first.svc.retry')}</button>;
    default: return null;
  }
}

function Panel({ card, main, way, on }: { card: ClaudeGoogle; main: boolean; way?: ReactNode; on: ClaudeGoogleHandlers }) {
  const { screen } = card;
  const bad = screen === 'none' || screen === 'unknown';
  const silent = screen === 'checking' || screen === 'ok';
  const acts = silent && !way ? null : <div className={main ? 'fs-acts fs-foot' : 'fs-acts'}><Acts card={card} main={main} on={on} />{way}</div>;
  return (
    <>
      <div className={silent ? undefined : 'fs-more'}>
        <div role={bad ? 'alert' : 'status'} key={bad ? 'alert' : 'status'}>{screen === 'ok' ? <span className="md-said">{t('first.claude_google.ok')}</span> : <Words {...card} on={on} />}</div>
        {main ? null : acts}
      </div>
      {main ? acts : null}
    </>
  );
}

export function ClaudeGoogleStep({ card, on, onNext, onWithout }: { card: ClaudeGoogle; on: ClaudeGoogleHandlers; onNext: () => void; onWithout: () => void }) {
  const { screen } = card;
  const way = screen === 'ok' ? <button type="button" className="primary" onClick={onNext}>{t('first.go_on')}</button>
    : screen === 'mails' ? <button type="button" className="ghost" onClick={onNext}>{t('first.google.mails_alone')}</button>
      : screen === 'agenda' ? <button type="button" className="ghost" onClick={onNext}>{t('first.claude_google.agenda_alone')}</button>
        : <button type="button" className="ghost" onClick={onWithout}>{t('first.google.without')}</button>;
  return (
    <>
      <div className="fs-box"><Row card={card} service="gmail" /><Row card={card} service="calendar" /></div>
      <Panel card={card} main way={way} on={on} />
    </>
  );
}

export const ClaudeGoogleRows = ({ card, on }: { card: ClaudeGoogle; on: ClaudeGoogleHandlers }) => (
  <><Row card={card} service="gmail" /><Row card={card} service="calendar"><Panel card={card} main={false} on={on} /></Row></>
);
