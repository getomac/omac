// omac — a phone linked to this omac, as it draws (#2096, docs/mockups/premier-demarrage-telephone.html « Ton téléphone »):
// this computer on its owner's Tailscale network, the code to scan, then a notification tried; each row opens when the one
// before is done. The last step of the first start and the settings' section draw this same box; usePhoneLink.ts gives
// the Core's state, the demos their own.
import type { ReactNode } from 'react';
import { agoText } from '@omac/cockpit/web/cardWords.ts';
import { agoOf } from '@omac/cockpit/web/deckCard.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { QrCode } from '@omac/cockpit/web/QrCode.tsx';
import './FirstStart.css';
import { ServiceRow, Waiting, type ServiceState } from './FirstStartParts.tsx';

export type ComputerState = 'ready' | 'absent' | 'stopped' | 'signed-out' | 'consent' | 'address' | 'denied' | 'failed' | 'opening' | 'unanswered';
export type Computer = { state: ComputerState; account: string; machine: string; url: string; secure: boolean; page: string; command: string; reason: string };
export type Phone = { label: string; arrivedAt: number | null; subscribed: boolean };
export type TestState = '' | 'sent' | 'late' | 'refused' | 'received';
export type PhoneLinkHandlers = {
  start: () => void; stop: () => void; address: () => void; copy: (text: string) => void; stuck: (stuck: boolean) => void; test: () => void; end: () => void;
};
// started: she asked for it; computer: null while it is read; code: the address the code opens ('' while it is made);
// phone: the one that arrived; ends: the words of the box's way out, by where it stands.
export type PhoneLinkState = { started: boolean; computer: Computer | null; code: string; stuck: boolean; phone: Phone | null; test: TestState };
export type PhoneLinkProps = PhoneLinkState & { ends: { phone: string; bell: string; done: string }; on: PhoneLinkHandlers };

const DOWNLOAD = 'https://tailscale.com/download';
const Open = ({ href, label }: { href: string; label: string }) => <a className="fs-open" href={href} target="_blank" rel="noopener noreferrer">{label}<Glyph name="external" /></a>;
// A text of the catalogue with the words between ** in bold.
const Bold = ({ text }: { text: string }): ReactNode => text.split('**').map((part, at) => (at % 2 ? <b key={at}>{part}</b> : part));
const Steps = ({ lines }: { lines: string[] }) => <ol>{lines.map((line) => <li key={line}><Bold text={line} /></li>)}</ol>;

export const phoneDone = ({ phone, test }: Pick<PhoneLinkState, 'phone' | 'test'>) => !!phone && test === 'received';

function computerState(computer: Computer | null): ServiceState {
  if (!computer) return 'run';
  if (computer.state === 'ready') return 'ok';
  return ['denied', 'failed', 'unanswered'].includes(computer.state) ? 'ko' : 'run';
}

function ComputerPart({ computer, on }: { computer: Computer; on: PhoneLinkHandlers }) {
  const { state, page, command } = computer;
  const cancel = <button type="button" className="ghost" onClick={on.stop}>{t('first.svc.cancel')}</button>;
  const retry = <button type="button" className="primary" onClick={on.address}>{t('first.svc.retry')}</button>;
  if (state === 'absent') {
    return <div className="fs-more fs-in"><Steps lines={[t('phone_link.install.page'), t('phone_link.install.sign_in')]} /><div className="fs-acts"><Open href={DOWNLOAD} label={t('phone_link.install.button')} />{cancel}</div><Waiting text={t('phone_link.install.waiting')} /></div>;
  }
  if (state === 'stopped' || state === 'signed-out') {
    return <div className="fs-more fs-in"><Steps lines={state === 'stopped' ? [t('phone_link.stopped.open'), t('phone_link.stopped.on')] : [t('phone_link.stopped.open'), t('phone_link.signed_out.account')]} /><Waiting text={t('phone_link.install.waiting')} /><div className="fs-acts">{cancel}</div></div>;
  }
  if (state === 'consent' && page) {
    return (
      <div className="fs-more fs-in">
        <p><b>{t('phone_link.consent.title')}</b></p>
        <p>{t('phone_link.consent.why')}</p>
        <div className="fs-acts"><Open href={page} label={t('phone_link.consent.button')} />{cancel}</div>
        <Waiting text={t('phone_link.consent.waiting')} />
        <p className="fs-help">{t('phone_link.consent.other')} <button type="button" className="ghost fs-inline" onClick={() => on.copy(page)}>{t('phone_link.consent.copy')}</button></p>
      </div>
    );
  }
  if (state === 'denied') {
    return (
      <div className="fs-more bad fs-in">
        <p>{t('phone_link.denied')}</p>
        <div className="fs-code"><code>{command}</code><button type="button" className="secondary" onClick={() => on.copy(command)}>{t('github_login.copy')}</button></div>
        <div className="fs-acts">{cancel}</div>
      </div>
    );
  }
  if (state === 'failed' || state === 'unanswered') return <div className="fs-more bad fs-in" role="alert">{state === 'failed' ? t('phone_link.failed') : t('phone_link.unanswered')}{computer.reason ? <p className="fs-help">{computer.reason}</p> : null}<div className="fs-acts">{retry}{cancel}</div></div>;
  return <div className="fs-more fs-in"><Waiting text={t('phone_link.opening')} /></div>;
}

function computerSub(started: boolean, computer: Computer | null): string {
  if (computer?.state === 'ready') return computer.machine || t('phone_link.computer.ready');
  if (!started || !computer) return t('phone_link.computer.desc');
  if (computer.state === 'absent') return t('phone_link.computer.absent');
  if (computer.state === 'stopped') return t('phone_link.computer.stopped');
  return computer.account || t('phone_link.computer.desc');
}

const sameAccount = (account: string) => (account ? t('phone_link.scan.same', { account }) : t('phone_link.scan.same_unnamed'));

function ScanPart({ computer, code, stuck, on }: { computer: Computer; code: string; stuck: boolean; on: PhoneLinkHandlers }) {
  if (stuck) {
    return (
      <div className="fs-more bad fs-in">
        <p><b>{t('phone_link.stuck.title')}</b></p>
        <Steps lines={[t('phone_link.stuck.on'), computer.account ? t('phone_link.stuck.account', { account: computer.account }) : t('phone_link.stuck.account_unnamed'), t('phone_link.stuck.awake')]} />
        <div className="fs-acts"><button type="button" className="primary" onClick={() => on.stuck(false)}>{t('phone_link.stuck.again')}</button></div>
      </div>
    );
  }
  return (
    <div className="fs-more fs-in">
      <div className="fs-pair">
        <div>
          <Steps lines={[t('phone_link.scan.install'), sameAccount(computer.account), t('phone_link.scan.scan')]} />
          <p className="fs-help">{t('phone_link.scan.private')}</p>
        </div>
        <div className="fs-qr">{code ? <QrCode text={code} label={t('phone_link.scan.alt')} /> : <i className="fs-spin" />}</div>
      </div>
      <Waiting text={t('phone_link.scan.waiting')} />
      <div className="fs-acts"><button type="button" className="ghost" onClick={() => on.stuck(true)}>{t('phone_link.stuck.ask')}</button></div>
    </div>
  );
}

const APPLE = ['iPhone', 'iPad'];
const nameOf = (phone: Phone) => (phone.label && phone.label !== 'device' ? phone.label : t('phone_link.phone'));

function BellRow({ computer, phone, test, on }: { computer: Computer | null; phone: Phone | null; test: TestState; on: PhoneLinkHandlers }) {
  const icon = <Glyph name="bell" />;
  const row = { icon, name: t('phone_link.bell'), optional: true, onConnect: on.test };
  if (!phone) return <ServiceRow {...row} state="wait" sub={t('phone_link.bell.after')} />;
  if (computer && !computer.secure) return <ServiceRow {...row} state="wait" sub={t('phone_link.bell.insecure')} />;
  if (test === 'received') return <ServiceRow {...row} state="ok" sub={t('phone_link.bell.received', { name: nameOf(phone) })} />;
  if (test === 'sent') return <ServiceRow {...row} state="run" sub={t('phone_link.bell.desc')} opened="sent"><div className="fs-more fs-in"><Waiting text={t('phone_link.bell.sent')} /></div></ServiceRow>;
  if (phone.subscribed && test) {
    return (
      <ServiceRow {...row} state="ko" sub={t('phone_link.bell.desc')} opened="ko">
        <div className="fs-more bad fs-in" role="alert">{test === 'late' ? t('phone_link.bell.late') : t('phone_link.bell.refused')}<div className="fs-acts"><button type="button" className="primary" onClick={on.test}>{t('phone_link.bell.again')}</button></div></div>
      </ServiceRow>
    );
  }
  const action = <button type="button" className="primary" disabled={!phone.subscribed} onClick={on.test}>{t('phone_link.bell.test')}</button>;
  return (
    <ServiceRow {...row} state="todo" action={action} sub={t('phone_link.bell.desc')} opened={phone.subscribed ? '' : 'guide'}>
      {phone.subscribed ? null : <div className="fs-more fs-in"><p>{APPLE.includes(phone.label) ? t('phone_link.bell.apple', { name: phone.label }) : t('phone_link.bell.android')}</p><Waiting text={t('phone_link.bell.waiting')} /></div>}
    </ServiceRow>
  );
}

export function PhoneLinkBox(props: PhoneLinkProps) {
  const { started, computer, code, stuck, phone, test, ends, on } = props;
  const ready = computer?.state === 'ready';
  const begin = <button type="button" className="primary" onClick={on.start}>{t('phone_link.start')}</button>;
  const phoneState: ServiceState = phone ? 'ok' : !ready ? 'wait' : !started ? 'todo' : stuck ? 'ko' : 'run';
  return (
    <div className="fs-box fs-in">
      <ServiceRow logos={['tailscale']} name={t('phone_link.computer')} state={ready ? 'ok' : started ? computerState(computer) : 'todo'} action={begin} sub={computerSub(started, computer)} onConnect={on.start}
        opened={started && computer && !ready ? `${computer.state}${computer.page ? '-page' : ''}` : ''}>
        {started && computer && !ready ? <ComputerPart computer={computer} on={on} /> : null}
      </ServiceRow>
      <ServiceRow icon={<Glyph name="phone" />} name={t('phone_link.phone')} state={phoneState} action={begin} onConnect={on.start}
        sub={phone ? `${nameOf(phone)}${phone.arrivedAt ? ` · ${agoText(agoOf(phone.arrivedAt, Date.now() / 1000), phone.arrivedAt)}` : ''}` : ready ? t('phone_link.phone.desc') : t('phone_link.phone.after')}
        opened={ready && started && !phone ? (stuck ? 'stuck' : 'scan') : ''}>
        {ready && started && !phone ? <ScanPart computer={computer} code={code} stuck={stuck} on={on} /> : null}
      </ServiceRow>
      <BellRow computer={computer} phone={phone} test={test} on={on} />
      <div className="fs-box-f">
        <button type="button" className={phoneDone(props) ? 'primary' : 'ghost'} onClick={on.end}>{phoneDone(props) ? ends.done : phone ? ends.bell : ends.phone}</button>
      </div>
    </div>
  );
}
