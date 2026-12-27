import { createStore } from './store.ts';

export const THEMES = ['void', 'tokyo-night', 'catppuccin', 'gruvbox', 'nord', 'rose-pine', 'indigo-light', 'latte'];
export const FONT_SETS = ['hanken', 'sans', 'inter', 'schibsted', 'atkinson', 'plex', 'onest', 'martian', 'code', 'grotesk', 'system'];
export const AVATAR_STYLES = ['initial', 'planet'];

const LOOK_KEYS = ['omac.theme', 'omac.fonts', 'omac.avatar', 'omac.chat-tools', 'omac.chat-omac'];
const SHOWN_OR_HIDDEN = ['shown', 'hidden'];

export const chatHiding = createStore({ tools: false, omac: false });
export const avatarLook = createStore({ style: 'initial' });
export const themeLook = createStore({ theme: '' });

function lookCookie(key: string) {
  const name = `${key.replace('.', '_')}=`;
  const part = document.cookie.split('; ').find((cookie) => cookie.startsWith(name));
  return part ? decodeURIComponent(part.slice(name.length)) : '';
}

export function lookChoice(key: string, choices: string[]) {
  let value = '';
  try {
    value = localStorage.getItem(key) || '';
  } catch {}
  if (!value) value = lookCookie(key);
  return choices.includes(value) ? value : choices[0];
}

type AppBar = { setOverlaysWebView: (options: { overlay: boolean }) => Promise<unknown>; setStyle: (options: { style: 'DARK' | 'LIGHT' }) => Promise<unknown> };
const appBar = () => (window as unknown as { Capacitor?: { Plugins?: { StatusBar?: AppBar } } }).Capacitor?.Plugins?.StatusBar;

// The iOS app (apps/ios): the page runs under the status bar and paints it (#main, SideNav.css). DARK is a light time, for a dark page.
export function paintAppBar(light: boolean, bar: AppBar | undefined) {
  bar?.setOverlaysWebView({ overlay: true }).catch(() => {});
  bar?.setStyle({ style: light ? 'LIGHT' : 'DARK' }).catch(() => {});
}

export function applyLook() {
  const root = document.documentElement;
  root.dataset.theme = lookChoice('omac.theme', THEMES);
  root.dataset.fonts = lookChoice('omac.fonts', FONT_SETS);
  root.dataset.avatar = lookChoice('omac.avatar', AVATAR_STYLES);
  avatarLook.set({ style: root.dataset.avatar });
  themeLook.set({ theme: root.dataset.theme });
  chatHiding.set({
    tools: lookChoice('omac.chat-tools', SHOWN_OR_HIDDEN) === 'hidden',
    omac: lookChoice('omac.chat-omac', SHOWN_OR_HIDDEN) === 'hidden',
  });
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--void').trim());
  paintAppBar(getComputedStyle(root).colorScheme === 'light', appBar());
}

export function followLook() {
  applyLook();
  window.addEventListener('storage', (event) => {
    if (event.key === null || LOOK_KEYS.includes(event.key)) applyLook();
  });
  window.addEventListener('pageshow', applyLook);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') applyLook();
  });
}

function storeLook(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
  document.cookie = `${key.replace('.', '_')}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Strict`;
}

export function setLook(key: string, value: string) {
  storeLook(key, value);
  applyLook();
}

export function keepLook(saved?: Record<string, string>) {
  if (!saved) return;
  for (const key of LOOK_KEYS) if (saved[key]) storeLook(key, saved[key]);
  applyLook();
}
