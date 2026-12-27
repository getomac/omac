import { t } from './i18n.ts';

// A request of the cockpit that failed says it in OMAC's words, never the browser's (« Fetch is aborted », « Load
// failed »…, #1703): our deadline passed with the page shown all along (DeadlineError), the page was hidden or away at some
// moment of the request, which is not the user's problem (InterruptedError), or OMAC could not be reached (UnreachedError).
export class DeadlineError extends Error {
  override name = 'DeadlineError';
}
export class InterruptedError extends Error {
  override name = 'InterruptedError';
}
export class UnreachedError extends Error {
  override name = 'UnreachedError';
}

// What the request knows of the page: whether it is shown, how many times it was hidden so far, when it came back.
export type Page = { visible: () => boolean; hides: () => number; shownAt: () => number };

// One failure, as omac serve writes it in its log (POST /api/front-trace): the route without its query (no path, no
// token), the verb of an action or a setting without its arguments (#1990), how long the request lasted, the browser's error name, the page's state, and how long since it came back.
export type FetchTrace = { route: string; verb?: string; method: string; ms: number; name: string; kind: 'deadline' | 'interrupted' | 'unreached'; visibility: 'visible' | 'hidden'; shownMs: number };

export type Answer<T> = { status: number; data: T };

type Options = { method: string; deadlineMs: number; page: Page; init: RequestInit; verb?: string; onFailure?: (trace: FetchTrace) => void };

// The page hidden meanwhile comes before the deadline: a timer frozen with a sleeping iPhone goes off on return (#1973).
// PATH asked with FETCH under our own deadline, its JSON read under the same one; a 401 is given back unread.
export async function request<T>(fetchImpl: typeof fetch, path: string, { method, deadlineMs, page, init, verb, onFailure }: Options): Promise<Answer<T>> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, deadlineMs);
  const began = Date.now();
  const hidesBefore = page.hides();
  const shownBefore = page.visible();
  try {
    const response = await fetchImpl(path, { ...init, method, signal: controller.signal });
    if (response.status === 401) return { status: 401, data: undefined as T };
    return { status: response.status, data: (await response.json()) as T };
  } catch (error) {
    const name = (error as Error)?.name ?? 'Error';
    const away = !shownBefore || page.hides() !== hidesBefore || !page.visible();
    const failure = away || (name === 'AbortError' && !timedOut)
      ? new InterruptedError(t('api.interrupted'))
      : timedOut
        ? new DeadlineError(t('api.deadline'))
        : new UnreachedError(t('api.unreached'));
    const kind = failure instanceof DeadlineError ? 'deadline' : failure instanceof InterruptedError ? 'interrupted' : 'unreached';
    onFailure?.({ route: path.split('?')[0], ...(verb && { verb }), method, ms: Date.now() - began, name, kind, visibility: page.visible() ? 'visible' : 'hidden', shownMs: Date.now() - page.shownAt() });
    throw failure;
  } finally {
    clearTimeout(timer);
  }
}
