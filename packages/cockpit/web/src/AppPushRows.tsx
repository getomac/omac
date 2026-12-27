// omac — what Settings shows of the iOS app's notifications (#1830), drawn from what it is given: the app's row of
// Settings › Notifications and its live activities' (#1834), the APNs key's row, and a paired device that has the app.
// SettingsWidgets.tsx and SettingsBodies.tsx wire them; AppPushRows.demo.tsx shows them.
import type { ReactNode } from 'react';
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { Row } from './SettingsRows.tsx';
import './Settings.css';

export type AppPushStatus = 'on' | 'off' | 'denied' | 'no-key';

const appHint = (status: AppPushStatus) =>
  status === 'on' ? t('rg.push.app.on') : status === 'off' ? t('rg.push.app.off') : status === 'denied' ? t('push.denied_app') : t('rg.push.app.no_key');

// This iPhone in the app: it rings or not, iOS refused it, or the Core has no key yet; a test once it rings.
export function AppPushView({ label, status, failing, onTest, onOn, onOff }: {
  label: string; status: AppPushStatus | null; failing?: string; onTest: () => void; onOn: () => void; onOff: () => void;
}) {
  const hint = failing ? <span className="bad">{t('push.failing', { error: failing })}</span> : status ? appHint(status) : '…';
  return (
    <Row label={label} hint={hint}>
      {status === 'on' ? <button type="button" className="ghost sm" onClick={onTest}>{t('rg.send_test')}</button> : null}
      {status === 'on' ? <button type="button" className="ghost sm" onClick={onOff}>{t('rg.turn_off')}</button> : null}
      {status === 'off' || status === 'denied' ? <button type="button" className="ghost sm" onClick={onOn}>{t('rg.turn_on')}</button> : null}
    </Row>
  );
}

export type AppLiveStatus = 'on' | 'off' | 'unsupported' | 'denied';

const liveHint = (status: AppLiveStatus) =>
  status === 'on' ? t('rg.push.app.live.on') : status === 'off' ? t('rg.push.app.live.off') : status === 'denied' ? t('rg.push.app.live.denied') : t('rg.push.app.live.unsupported');

// This iPhone's live activities (#1834): an agent at work on the lock screen and in the Dynamic Island, or not; iOS too
// old for them, or Settings › omac that turned them off.
export function AppLiveView({ status, onOn, onOff }: { status: AppLiveStatus | null; onOn: () => void; onOff: () => void }) {
  return (
    <Row label={t('rg.push.app.live')} hint={status ? liveHint(status) : '…'}>
      {status === 'on' ? <button type="button" className="ghost sm" onClick={onOff}>{t('rg.turn_off')}</button> : null}
      {status === 'off' || status === 'denied' ? <button type="button" className="ghost sm" onClick={onOn}>{t('rg.turn_on')}</button> : null}
    </Row>
  );
}

// The team's APNs key: its Key ID and the devices that have the app once kept, the .p8 never shown again.
export function ApnsKeyView({ label, keyId, devices, onSet }: { label: string; keyId: string; devices: number; onSet: () => void }) {
  return (
    <Row label={label} hint={keyId ? t('rg.apns_key.on', { key: keyId, devices: tn('rg.apns_key.devices', devices) }) : t('rg.apns_key.off')}>
      <button type="button" className="ghost sm" onClick={onSet}>{keyId ? t('rg.replace') : t('rg.set')}</button>
    </Row>
  );
}

// A paired device of Settings › Devices: its name, « iOS app » when it gets the app's notifications, when it was added
// and last used, Revoke.
export function DeviceItem({ name, app, sub, onRevoke }: { name: string; app: boolean; sub: ReactNode; onRevoke: () => void }) {
  return (
    <div className="rg-row rg-item">
      <span className="rg-lead"><Glyph name="machine" /></span>
      <div className="rg-l"><b>{name}{app ? <span className="chip rg-kind">{t('rg.appareils.app')}</span> : null}</b><span>{sub}</span></div>
      <div className="rg-c">
        <span className="rg-state good"><i />{t('rg.appareils.state')}</span>
        <button type="button" className="ghost sm" onClick={onRevoke}>{t('rg.appareils.revoke')}</button>
      </div>
    </div>
  );
}
