// A tab opened before an OMAC update asks for a lazy part of the page the new build no longer has (its name carries the
// old hash): the page reloads once, on the new build, instead of failing; a second failure within a minute is left to
// the error boundary rather than reloading in a loop.
const RELOADED_AT = 'omac-stale-chunk-reload';
const RETRY_AFTER_MS = 60_000;

export function shouldReloadForStaleChunk(lastReload: number, now: number): boolean {
  return !(lastReload > 0 && now - lastReload < RETRY_AFTER_MS);
}

export function reloadOnStaleChunk() {
  window.addEventListener('vite:preloadError', (event) => {
    let last = 0;
    try { last = Number(sessionStorage.getItem(RELOADED_AT)) || 0; } catch {}
    if (!shouldReloadForStaleChunk(last, Date.now())) return;
    event.preventDefault();
    try { sessionStorage.setItem(RELOADED_AT, String(Date.now())); } catch {}
    window.location.reload();
  });
}
