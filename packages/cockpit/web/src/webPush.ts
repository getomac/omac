// omac — this browser's Web Push subscription: asked in the settings (SettingsWidgets.tsx) and on a phone just linked.
import { api } from './api.ts';
import { t } from './i18n.ts';

export const pushSupported = () => !import.meta.env.DEV && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;

export async function pushRegistration() {
  await navigator.serviceWorker.register('/sw.js');
  return navigator.serviceWorker.ready;
}

function base64urlBytes(text: string) {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

// This device subscribed afresh, from a click (a browser asks for the permission only then): '' once kept, else why not.
export async function enableWebPush(): Promise<string> {
  try {
    if ((await Notification.requestPermission()) !== 'granted') return t('push.not_allowed');
    const key = await api('/api/push/key');
    if (!key.ok) return key.output || t('push.no_key');
    const registration = await pushRegistration();
    const old = await registration.pushManager.getSubscription();
    if (old) {
      await api('/api/push/unsubscribe', { endpoint: old.endpoint });
      await old.unsubscribe();
    }
    const fresh = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64urlBytes(key.key) });
    const kept = await api('/api/push/subscribe', fresh.toJSON());
    if (kept.ok) return '';
    await fresh.unsubscribe();
    return kept.output || t('push.not_kept');
  } catch (error) {
    return t('push.error', { error: (error as Error).message });
  }
}
