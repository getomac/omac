// The address of the Core the app opens: what the user typed (a host, an https address or the pairing link of
// `omac serve --pair`) read into the origin kept on the phone and the page to open the first time, token included.

export const DEFAULT_CORE = 'https://omac-core.example.ts.net:8443';
export const STORAGE_KEY = 'omac.core';

/** The Core's origin and the URL to open from what the user typed, or an error to show; https only. */
export function readCoreAddress(typed) {
  const text = String(typed ?? '').trim();
  if (!text) return { error: 'empty' };
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { error: 'invalid' };
  }
  if (url.protocol !== 'https:') return { error: 'insecure' };
  if (url.username || url.password || !url.hostname.includes('.')) return { error: 'invalid' };
  const token = url.hash.match(/token=[0-9a-f]+/)?.[0];
  return { origin: url.origin, open: `${url.origin}/${token ? `#${token}` : ''}` };
}

/** The origin saved on the phone, else the default Core; a saved value no longer valid falls back to the default. */
export function savedCore(storage) {
  const saved = readCoreAddress(storage?.getItem(STORAGE_KEY));
  return saved.origin ?? DEFAULT_CORE;
}
