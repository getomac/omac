// omac — the cockpit's service worker (docs/ARCHITECTURE.md « Tailscale »): the page opens without
// the network. Its files are asked of omac serve first, as without it (no-cache,
// revalidated by their ETag: an OMAC update shows at once), and the copy kept
// here is only for when omac serve does not answer. The API, the event stream
// and the manifest (which carries the token) never go through it.
// It also shows what Web Push brings (lib/phone.sh, core/webpush.ts), and a
// tap opens its card in the cockpit (the one open, or a new one): on a phone, its
// conversation in the Chats (#1367). A notification that rings while no page is
// in sight adds one to the red number on the home screen icon (Badging API); the
// page sets it back to what waits on you (useAppBadge, App.tsx) when it is seen.
const CACHE = "omac-page-3";
const BADGE_CACHE = "omac-badge";
const PAGE = ["/", "/app.css", "/icon.png", "/icon-256.png", "/splash.png"];
const PATIENCE_MS = 4000;
const GIVE_UP_MS = 12000;
const MATCH = { ignoreSearch: true, ignoreVary: true };

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PAGE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((name) => name !== CACHE && name !== BADGE_CACHE).map((name) => caches.delete(name))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/manifest.webmanifest" || url.pathname === "/sw.js") return;
  const demo = url.pathname === "/demo" || url.pathname === "/demo/";
  const key = request.mode === "navigate" ? (demo ? "/demo" : "/") : url.pathname;
  event.respondWith(fresh(request, key));
});

// omac serve's answer, kept; the kept one when it fails or is slower than
// PATIENCE_MS (a phone whose VPN has no network), then the answer if it comes.
// An error answer counts as a failure (#613): while omac update rebuilds web/dist,
// / and the hashed assets are 404 for a moment, and the kept app is better.
// With nothing kept, it waits GIVE_UP_MS at most (#727), then answers with an
// error, so the page can reload instead of staying on its splash.
async function fresh(request, key) {
  const cache = await caches.open(CACHE);
  const asked = fetch(request).then((response) => {
    if (!response.ok) throw response;
    cache.put(key, response.clone());
    return response;
  });
  const kept = new Promise((resolve) => {
    asked.catch(() => resolve(true));
    setTimeout(() => resolve(true), PATIENCE_MS);
  }).then(() => cache.match(key, MATCH));
  const first = await Promise.race([asked.catch(() => null), kept]);
  if (first) return first;
  const settled = asked.then((response) => ({ response }), (error) => ({ error }));
  let timer;
  const givenUp = new Promise((resolve) => { timer = setTimeout(() => resolve({}), GIVE_UP_MS); });
  const late = await Promise.race([settled, givenUp]);
  clearTimeout(timer);
  return late.response || (await cache.match(key, MATCH)) || (late.error instanceof Response ? late.error : null) || Response.error();
}

self.addEventListener("push", (event) => {
  let note = {};
  try { note = event.data ? event.data.json() : {}; } catch (_) { note = { body: event.data.text() }; }
  // A live activity (lib/phone.sh phone_live) replaces its card's notification quietly; what
  // follows it on the same card (done, waiting on you) rings again.
  const tag = note.card ? `card:${note.card}` : undefined;
  event.waitUntil(Promise.all([
    self.registration.showNotification(note.title || "OMAC", {
      body: note.body || "",
      icon: "/icon.png",
      tag,
      renotify: !!tag && !note.silent,
      silent: !!note.silent,
      data: { card: note.card || "" },
    }),
    note.silent ? null : badgeOneMore().catch(() => {}),
    note.receipt ? receipt(note.receipt).catch(() => {}) : null,
  ]));
});

// A notification tried from the computer (#2096, core/phoneLink.ts) says it arrived: signed in as the page is, by the
// cookie of this device.
async function receipt(id) {
  const answer = await fetch("/api/session", { headers: { "X-OMAC": "session" }, credentials: "same-origin", cache: "no-store" });
  if (!answer.ok) return;
  const { token } = await answer.json();
  await fetch("/api/phone-link/received", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
}

async function badgeOneMore() {
  if (!self.navigator || !self.navigator.setAppBadge) return;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (windows.some((client) => client.visibilityState === "visible")) return;
  const cache = await caches.open(BADGE_CACHE);
  const kept = await cache.match("/badge");
  const count = (Number(kept ? await kept.text() : 0) || 0) + 1;
  await cache.put("/badge", new Response(String(count)));
  await self.navigator.setAppBadge(count);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const card = (event.notification.data || {}).card || "";
  const url = new URL(card ? `/#view=agents&card=${encodeURIComponent(card)}` : "/", self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => new URL(client.url).origin === location.origin);
    if (!open) return self.clients.openWindow(url);
    if (card) open.postMessage({ card, view: "agents" });
    return open.focus();
  }));
});
