import { addJob, applyJobs, applyPatch, applyState, link } from './data.ts';
import { aboutDemo, inDemo } from './demo.ts';
import { t } from './i18n.ts';
import { DeadlineError, type FetchTrace, InterruptedError, type Page, UnreachedError, request } from './request.ts';
import { refusalWords } from './refusal.ts';
import { type Asked, askFor } from './shell.ts';
import { createStore } from './store.ts';
import type { Domains, Job } from './types.ts';
import { type Followed, follow, growingWait, nextTry, onBack } from './live.ts';
import { READ_VERBS } from '@omac/base/readVerbs.ts';

export const session = createStore({ token: '', signedIn: false, loginError: '' });
export type ToastAction = { label: string; run: () => void };

export const toasts = createStore<{ text: string; bad: boolean; shown: number; action: ToastAction | null; also?: ToastAction | null }>({ text: '', bad: false, shown: 0, action: null });

let toastTimer: ReturnType<typeof setTimeout> | undefined;

// ALSO: a second, lesser action, before the first.
export function toast(text: string, bad = false, action: ToastAction | null = null, also: ToastAction | null = null) {
  toasts.set({ text, bad, shown: Date.now(), action, also });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toasts.set({ text: '', action: null, also: null }), bad || action ? 6000 : 2500);
}

const rememberToken = (token: string) => {
  try {
    localStorage.setItem('omac.token', token);
  } catch {}
};

const showToken = (token: string) => history.replaceState(null, '', `${location.pathname}${location.search}#token=${token}`);

export function readToken(): string {
  const fromAddress = location.hash.match(/token=([0-9a-f]+)/)?.[1];
  if (fromAddress) {
    rememberToken(fromAddress);
    return fromAddress;
  }
  try {
    return localStorage.getItem('omac.token') ?? '';
  } catch {
    return '';
  }
}

async function cookieToken(): Promise<string> {
  try {
    const response = await fetch('/api/session', { headers: { 'X-OMAC': 'session' }, credentials: 'same-origin', cache: 'no-store' });
    return response.ok ? ((await response.json()).token ?? '') : '';
  } catch {
    return '';
  }
}

export function logout(reason: string) {
  try {
    localStorage.removeItem('omac.token');
  } catch {}
  history.replaceState(null, '', location.pathname + location.search);
  events?.close();
  events = null;
  session.set({ token: '', signedIn: false, loginError: reason });
}

// A file sent as the request's body (an image for an agent, an issue's attachment), with the
// session's token: a 401 signs out, as for api() (#624).
export async function upload<T = any>(path: string, file: Blob, type: string): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: { Authorization: `Bearer ${session.get().token}`, 'Content-Type': type }, body: file });
  if (response.status === 401) {
    logout(t('login.revoked'));
    throw new Error('token');
  }
  return response.json();
}

// A request that does not answer in time ends as an error the page says, instead of waiting for ever (F33): the
// reads of the state in 10 s, an action in 30 s (the Core answers an action as soon as its job is written).
export const READ_DEADLINE_MS = 10000;
export const ACTION_DEADLINE_MS = 30000;
export { DeadlineError, InterruptedError, UnreachedError };

// What an action says of the request that failed: a deadline already says OMAC did not answer (#1973).
export const noAnswer = (error: unknown) => (error instanceof DeadlineError ? error.message : t('api.no_answer', { error: (error as Error).message }));

// The page as the requests see it (request.ts): a request the browser cut while the page was hidden (a locked
// iPhone, Safari in the background) is interrupted, not a failure to show (#1703).
const shownPage = { hides: 0, shownAt: Date.now() };
const page: Page = { visible: () => document.visibilityState === 'visible', hides: () => shownPage.hides, shownAt: () => shownPage.shownAt };
const pageAway = () => (shownPage.hides += 1);
const pageBack = () => (shownPage.shownAt = Date.now());
document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? pageBack() : pageAway()));
window.addEventListener('pagehide', pageAway);
window.addEventListener('pageshow', pageBack);
const whenShown = () => new Promise<void>((resolve) => {
  if (page.visible()) return resolve();
  const back = () => {
    if (!page.visible()) return;
    document.removeEventListener('visibilitychange', back);
    resolve();
  };
  document.addEventListener('visibilitychange', back);
});

// Each failed request goes to omac serve's log once the page is shown (POST /api/front-trace): where the banners come from.
const TRACE_ROUTE = '/api/front-trace';
function traceFailure(trace: FetchTrace) {
  if (trace.route === TRACE_ROUTE || !session.get().token) return;
  void whenShown().then(() => fetch(TRACE_ROUTE, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.get().token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(trace),
    keepalive: true,
  }).catch(() => {}));
}

// The routes whose failure says which verb it was (#1990).
const VERB_ROUTES = new Set(['/api/act', '/api/settings', '/api/settings/job']);

export async function api<T = any>(path: string, body?: unknown, method: 'GET' | 'POST' | 'DELETE' = body === undefined ? 'GET' : 'POST'): Promise<T> {
  if (aboutDemo(path) || (body !== undefined && aboutDemo(JSON.stringify(body)))) return { ok: false } as T;
  const answer = await request<T>(fetch, path, {
    method,
    deadlineMs: method === 'GET' ? READ_DEADLINE_MS : ACTION_DEADLINE_MS,
    page,
    verb: VERB_ROUTES.has(path) ? (body as { verb?: string }).verb : undefined,
    init: { headers: { Authorization: `Bearer ${session.get().token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) },
    onFailure: traceFailure,
  });
  if (answer.status === 401) {
    logout(t('login.revoked'));
    throw new Error('token');
  }
  return answer.data;
}

const sending = new Set<string>();
const typed = new Set(['keys', 'plan', 'reply']);
// How long, page shown, a request the page's going away cut is tried again: the time a phone's network (Tailscale) takes to
// be back. Past RESEND_WITHIN_MS it is not: the server forgets a key after a day (timings.ts, KEY_KEEP_SECONDS).
const BACK_PATIENCE_MS = 60000;
const RESEND_WITHIN_MS = 12 * 3600 * 1000;

export const actionKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');

// SEND, which must be harmless twice (a read, or a body with its key: the server gives the first answer back rather than
// acting twice, #543), done again when the page went away meanwhile (#1703): once it is shown again, until the network is
// back (#1990). DROPPED: also once when the network dropped it with the page shown.
export async function sendAgain<T>(send: () => Promise<T>, { dropped = false } = {}): Promise<T> {
  const began = Date.now();
  const wait = growingWait();
  let patientUntil = 0;
  let tries = 0;
  for (;;) {
    try {
      return await send();
    } catch (error) {
      if (error instanceof InterruptedError) {
        await whenShown();
        patientUntil = Date.now() + BACK_PATIENCE_MS;
      } else if (!(error instanceof UnreachedError || error instanceof DeadlineError)
        || !(Date.now() < patientUntil || (dropped && !tries && error instanceof UnreachedError))) throw error;
      if (Date.now() - began > RESEND_WITHIN_MS) throw error;
      tries += 1;
      await nextTry(wait.next());
    }
  }
}

const sendAction = <T>(body: { verb: string; args: string[]; key: string; chat?: boolean; thread?: string }) => sendAgain(() => api<T>('/api/act', body), { dropped: true });

// A read of the cockpit (screen, logs, ask…): no key (the server keeps no answer nor timing of
// it, #612), and quiet unless asked: a poll that fails tries again later. One asked by a gesture and cut by the page's
// going away is read again on return (#1990), and stays quiet if it cannot be (#1703).
export async function read(verb: string, args: string[], { loud = false } = {}): Promise<string | null> {
  try {
    const ask = () => api<{ ok: boolean; output?: string }>('/api/act', { verb, args });
    const result = await (loud ? sendAgain(ask) : ask());
    if (!result.ok) {
      if (loud) toast(refusalWords(verb, result.output), true);
      return null;
    }
    return result.output ?? '';
  } catch (error) {
    if (loud && (error as Error).message !== 'token' && !(error instanceof InterruptedError)) toast(noAnswer(error), true);
    return null;
  }
}

// THREAD: the companion's thread a text was written in (#2001). TAKEN hears the thread that took it, one it opened too (#2073).
export async function act(verb: string, args: string[], said?: string, { chat = false, thread, taken, refused, queued }: { chat?: boolean; thread?: string; taken?: (thread: string) => void; refused?: (reason: string) => void; queued?: (job: Job) => void } = {}): Promise<string | null> {
  if (inDemo() || args.some(aboutDemo)) {
    if (inDemo()) toast(t('ds.demo_action', { verb }));
    return null;
  }
  if (READ_VERBS.has(verb)) return read(verb, args, { loud: true });
  const what = typed.has(verb) || READ_VERBS.has(verb) ? null : JSON.stringify([verb, args, thread]);
  if (what && sending.has(what)) return null;
  if (what) sending.add(what);
  try {
    const result = await sendAction<{ ok: boolean; output?: string; thread?: string; job?: Job }>({ verb, args, key: actionKey(), ...(chat && { chat }), ...(thread && { thread }) });
    if (!result.ok) {
      toast(refusalWords(verb, result.output), true);
      refused?.(refusalWords(verb, result.output));
      return null;
    }
    if (result.job) {
      addJob(result.job);
      queued?.(result.job);
      return '';
    }
    if (result.thread) taken?.(result.thread);
    if (said) toast(said);
    return result.output ?? '';
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
    refused?.(noAnswer(error));
    return null;
  } finally {
    if (what) sending.delete(what);
  }
}

navigator.serviceWorker?.addEventListener('message', (event) => {
  if (typeof event.data?.card === 'string') askFor({ view: typeof event.data.view === 'string' ? event.data.view : '', card: event.data.card });
});

// What reads the usage the server pushes at once (panels.ts): the quotas live, not 5 min late (#615).
export const usageHeard = new Set<(data: any) => void>();

const QUIET_MS = 12000;
let events: Followed | null = null;
// A start that did not reach the server is tried again by itself, waiting longer each
// time (growingWait): a page opened during a Tailscale or Mac outage comes back
// online without a reload, which a full-screen PWA has no button for.
const starting = { busy: false, retryAt: 0, wait: growingWait() };

// The state's stream (live.ts): reopened by its rules, the live mark saying when it is away.
function listen() {
  events?.close();
  events = follow(() => `/api/events?token=${encodeURIComponent(session.get().token)}`, {
    state: (data: Partial<Domains>) => applyState(data),
    patch: (data: Partial<Domains>) => applyPatch(data),
    jobs: applyJobs,
    usage: (data: unknown) => usageHeard.forEach((heard) => heard(data)),
    beat: (data: { beat: number | null }) => applyPatch({ beat: data.beat }),
    view: (data: Asked) => askFor(data),
  }, {
    quietMs: QUIET_MS,
    onHeard: () => link.set({ online: true, unreached: false }),
    onReopen: () => link.set({ online: false }),
    // A stream the browser gave up on (a 401 after the device was revoked): asking /api/state
    // lets its 401 bring back the sign-in screen.
    onError: (source) => {
      link.set({ online: false });
      if (source.readyState === EventSource.CLOSED) api('/api/state').catch(() => {});
    },
  });
}

// Until the state's stream first opens, the start is tried again by itself, and at once when
// the page or the network comes back.
setInterval(() => {
  if (!session.get().token || document.visibilityState !== 'visible' || events) return;
  if (Date.now() >= starting.retryAt) void start(session.get().token);
}, 1000);

onBack(() => {
  if (!session.get().token || events) return;
  starting.retryAt = 0;
  void start(session.get().token);
});

export async function start(token: string) {
  if (starting.busy) return;
  starting.busy = true;
  session.set({ token, signedIn: true, loginError: '' });
  showToken(token);
  link.set({ online: false });
  try {
    await api('/api/login', {});
    applyState(await api('/api/state'));
    applyJobs(await api('/api/jobs'));
  } catch (error) {
    if ((error as Error).message !== 'token') {
      link.set({ unreached: true });
      starting.retryAt = Date.now() + starting.wait.next();
    }
    return;
  } finally {
    starting.busy = false;
  }
  starting.wait.reset();
  listen();
}

export async function signIn(value: string) {
  const token = value.trim().replace(/^.*token=/, '');
  if (!token) return;
  rememberToken(token);
  await start(token);
}

export async function boot() {
  const token = readToken() || (await cookieToken());
  if (!token) return logout('');
  rememberToken(token);
  await start(token);
}
