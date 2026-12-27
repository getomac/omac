// omac — the cockpit inside the iOS app (apps/ios, OmacPush.swift): its notifications come by APNs, not Web Push, which a
// WKWebView has none of. The page asks the app through the message handler `omacPush` ({id, verb, …}); the app answers
// with the window event `omacPush:answer` ({id, …}) and tells a tap with `omacPush:open` ({card}). In a browser there is
// no handler and nothing here does anything.
import { api, readToken } from './api.ts';
import { askFor } from './shell.ts';

type Handler = { postMessage: (message: unknown) => void };
export type AppPush = { permission: 'granted' | 'denied' | 'notDetermined' | string; token?: string; environment?: string; registered?: boolean };

const handler = (): Handler | undefined => (window as unknown as { webkit?: { messageHandlers?: { omacPush?: Handler } } }).webkit?.messageHandlers?.omacPush;

export const inApp = () => !!handler();

const ANSWER_MS = 15000;
let asked = 0;

function ask<T = Record<string, unknown>>(verb: string, data: Record<string, unknown> = {}): Promise<T> {
  const app = handler();
  if (!app) return Promise.reject(new Error('not in the iOS app'));
  const id = ++asked;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(() => reject(new Error('the app did not answer'))), ANSWER_MS);
    const heard = (event: Event) => {
      const detail = (event as CustomEvent).detail ?? {};
      if (detail.id === id) done(() => (detail.error ? reject(new Error(String(detail.error))) : resolve(detail as T)));
    };
    const done = (then: () => void) => {
      clearTimeout(timer);
      window.removeEventListener('omacPush:answer', heard);
      then();
    };
    window.addEventListener('omacPush:answer', heard);
    app.postMessage({ id, verb, ...data });
  });
}

// What the app's notifications are now: the permission iOS gave, and the device token when it registered.
export const appPushState = () => ask<AppPush>('state');

// Turned on: iOS asks the permission, the app registers with APNs and gives its token, the Core keeps it with this
// device, and the app keeps where the Core is and this device's token, for the buttons it sends from a notification.
export async function enableAppPush(): Promise<{ ok: boolean; output?: string; denied?: boolean }> {
  const answer = await ask<AppPush>('enable');
  if (answer.permission !== 'granted' || !answer.token) return { ok: false, denied: answer.permission === 'denied' };
  const kept = await api('/api/push/apns/subscribe', { token: answer.token, environment: answer.environment || 'production' });
  if (!kept.ok) return { ok: false, output: kept.output || kept.error };
  await ask('credentials', { origin: location.origin, token: readToken() });
  return { ok: true };
}

export async function disableAppPush(token: string) {
  await api('/api/push/apns/unsubscribe', { token });
  await ask('disable');
}

// The agents' live activities (#1834, OmacLive.swift): whether this iOS starts them from a push (17.2), whether
// Settings › omac allows them, and the switch.
export type AppLive = { supported?: boolean; allowed?: boolean; on?: boolean; start?: string };
export const appLiveState = () => ask<AppLive>('live-state');

// Turned on: iOS's push-to-start token, which the Core keeps with this device (apnsLive.ts); the app hands over the next
// ones and each activity's token itself.
export async function enableAppLive(token: string): Promise<{ ok: boolean; output?: string; unsupported?: boolean; denied?: boolean }> {
  const answer = await ask<AppLive>('live-enable');
  if (!answer.supported) return { ok: false, unsupported: true };
  if (!answer.allowed) return { ok: false, denied: true };
  if (!answer.start) return { ok: false };
  const kept = await api('/api/push/apns/live', { token, on: true, start: answer.start });
  if (kept.ok) return { ok: true };
  await ask('live-disable').catch(() => {});
  return { ok: false, output: kept.output || kept.error };
}

export async function disableAppLive(token: string) {
  await api('/api/push/apns/live', { token, on: false });
  await ask('live-disable');
}

// What waits on the user: the icon's badge, and the Core's count the next notification adds one to.
export function setAppPushBadge(count: number) {
  if (!inApp()) return;
  ask('badge', { count }).catch(() => {});
  api('/api/push/apns/badge', { count }).catch(() => {});
}

// A notification tapped opens its card, as the service worker's notificationclick does; `ready` asks the app for the one
// that launched it. Each start also gives the app where the Core is and this device's token, kept in the keychain its
// Share menu and Siri read too (#1882): they send with the app closed, notifications on or not.
export function followAppTaps() {
  if (!inApp()) return;
  const token = readToken();
  if (token && location.protocol === 'https:') ask('credentials', { origin: location.origin, token }).catch(() => {});
  window.addEventListener('omacPush:open', (event) => {
    const card = (event as CustomEvent).detail?.card;
    if (typeof card === 'string' && card) askFor({ view: 'agents', card });
  });
  ask('ready').catch(() => {});
}
