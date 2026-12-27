import type { Demo } from './ds/demos.ts';
import { AppLiveView, AppPushView, ApnsKeyView, DeviceItem } from './AppPushRows.tsx';
import { t } from './i18n.ts';

const none = () => {};
const sub = (here: boolean) => [here ? t('rg.appareils.this') : t('rg.appareils.paired'), t('share.added', { date: '2026-12-02' }), t('share.last_used', { date: '2026-12-13 09:12' })].join(' · ');

export const appPushDemos: Demo[] = [
  {
    id: 'app-push-settings', title: 'Notifications in the iOS app',
    note: "Settings › Notifications seen from the iOS app (#1830): « In the iOS app » replaces « In the cockpit »: this iPhone's APNs switch (on, off, refused by iOS, the Core without a key), with a test once it rings; the APNs key's row says its Key ID and how many devices have the app, the .p8 never shown again. A browser shows the Web Push row as before, and the key's row.",
    render: () => (
      <div className="rg-card">
        <AppPushView label={t('rg.push.app')} status="on" onTest={none} onOn={none} onOff={none} />
        <AppPushView label={t('rg.push.app')} status="off" onTest={none} onOn={none} onOff={none} />
        <AppPushView label={t('rg.push.app')} status="denied" onTest={none} onOn={none} onOff={none} />
        <AppPushView label={t('rg.push.app')} status="no-key" onTest={none} onOn={none} onOff={none} />
        <ApnsKeyView label={t('rg.apns_key')} keyId="ABC123DEFG" devices={1} onSet={none} />
        <ApnsKeyView label={t('rg.apns_key')} keyId="" devices={0} onSet={none} />
      </div>
    ),
  },
  {
    id: 'app-live-settings', title: 'Live activities in the iOS app',
    note: "Under « In the iOS app », once it rings (#1834): the live activities' switch. On, an agent at work shows on the lock screen and in the Dynamic Island and the PWA's live line keeps quiet; off; turned off in iOS's Settings › omac; an iOS older than 17.2, which cannot start one from a push.",
    render: () => (
      <div className="rg-card">
        <AppPushView label={t('rg.push.app')} status="on" onTest={none} onOn={none} onOff={none} />
        <AppLiveView status="on" onOn={none} onOff={none} />
        <AppLiveView status="off" onOn={none} onOff={none} />
        <AppLiveView status="denied" onOn={none} onOff={none} />
        <AppLiveView status="unsupported" onOn={none} onOff={none} />
      </div>
    ),
  },
  {
    id: 'app-push-devices', title: 'A device with the iOS app',
    note: 'Settings › Devices (#1830): a paired device whose token registered the iOS app is marked « iOS app »; revoking it stops its notifications too.',
    render: () => (
      <div className="rg-card">
        <DeviceItem name="iPhone" app sub={sub(true)} onRevoke={none} />
        <DeviceItem name="mac-atelier" app={false} sub={sub(false)} onRevoke={none} />
      </div>
    ),
  },
];
