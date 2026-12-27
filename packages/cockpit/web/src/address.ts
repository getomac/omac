// omac — the address is what the cockpit shows (#1102): its view, the task open over it, the item open in its pane, the
// Inbox's source and mail are read from the router's location, and every click that changes them navigates. The changes
// one click makes (leaveFor then selectItem) reach the address as one entry, a new one, in place, or a step back.
import { useMemo } from 'react';
import { type AnyRouter, useRouterState } from '@tanstack/react-router';
import { DEFAULT_VIEW, type How, type Place, type Shown, hrefOf, placeOf, settled, shownAt, shownOf, trailHeard, trailStep } from './route.ts';

const KEPT_VIEW = 'omac.react.view';

// The view this browser showed last, where the PWA starts.
export function keptView(): string {
  try {
    const kept = localStorage.getItem(KEPT_VIEW);
    return kept ? (JSON.parse(kept) as string) : DEFAULT_VIEW;
  } catch {
    return DEFAULT_VIEW;
  }
}

export function keepView(view: string) {
  try {
    localStorage.setItem(KEPT_VIEW, JSON.stringify(view));
  } catch {}
}

const strongest = (left: How, right: How): How => (left === 'replace' || right === 'replace' ? 'replace' : left === 'close' || right === 'close' ? 'close' : 'push');

// Where the router goes to show $place: a project's page, or a view.
export const routeOf = (place: Place) =>
  place.project ? { to: '/project/$label', params: { label: place.project } } : { to: '/$view', params: { view: place.view } };

let router: AnyRouter | null = null;
// Without a router (the tests), the address is this value.
let detached: Shown = shownOf(keptView(), {});
let pending: Shown | null = null;
let pendingHow: How = 'push';
let asked: How = 'push';
// The entries this cockpit pushed, oldest first (route.ts).
let trail: string[] = [];

// The token stays in the fragment as omac serve gave it; an old ask (#view=, #card=) goes once heard.
export const tokenOnly = (hash = '') => hash.match(/token=[0-9a-f]+/)?.[0] ?? '';

export function attachRouter(attached: AnyRouter) {
  router = attached;
}

// What is shown now, the change a click just asked included.
export function shown(): Shown {
  if (pending) return pending;
  if (!router) return detached;
  return shownAt(router.latestLocation.pathname, router.latestLocation.searchStr);
}

// The address reached $href by itself (a reload, the back button, a link).
export function heard(href: string) {
  trail = trailHeard(trail, href);
}

// The pages gone through in a frame (the Browser tab) are in the browser's history over the entry shown: a step back would move
// the frame, not the cockpit, so what is open closes in place.
export function strayed() {
  trail = trail.slice(-1);
}

// How the next change reaches the address when its click does not say: an ask heard in the fragment replaces the entry.
export function navigateAs(how: How) {
  asked = strongest(asked, how);
  setTimeout(() => (asked = 'push'), 0);
}

export function go(change: Partial<Shown>, how: How = 'push') {
  // A thread belongs to the project it was opened in: gone with it.
  const elsewhere = change.item !== undefined || change.project !== undefined || change.view !== undefined;
  const next = settled({ ...shown(), ...(elsewhere ? { thread: '' } : {}), ...change });
  if (!router) {
    detached = next;
    return;
  }
  if (!pending) queueMicrotask(flush);
  pendingHow = strongest(pendingHow, strongest(how, asked));
  pending = next;
}

function flush() {
  const next = pending;
  const how = pendingHow;
  pending = null;
  pendingHow = 'push';
  asked = 'push';
  if (!next || !router) return;
  const place = placeOf(next);
  const href = hrefOf(place);
  const now = placeOf(shown());
  const onlySource = now.view === place.view && now.search.task === place.search.task && now.search.item === place.search.item && now.search.mail === place.search.mail && now.search.thread === place.search.thread
    && (!!place.search.item || now.search.tab === place.search.tab);
  const step = trailStep(trail, href, onlySource && how === 'push' ? 'replace' : how);
  trail = step.trail;
  if (step.went === 'none') {
    // The trail is there already, the address is not: a step back that did not take.
    if (hrefOf(now) !== href) show(place, true);
    return;
  }
  if (step.went === 'back') {
    router.history.back();
    // A frame may have taken the step (strayed): the task stayed open, and the next closings did nothing.
    setTimeout(() => {
      if (trail[trail.length - 1] === href && !pending && hrefOf(placeOf(shown())) !== href) show(place, true);
    }, BACK_MS);
  } else show(place, step.went === 'replace');
}

const BACK_MS = 250;
function show(place: Place, replace: boolean) {
  void router?.navigate({ ...routeOf(place), search: place.search as never, replace, hash: tokenOnly } as never);
}

// What the address shows, for a component.
export function useShown(): Shown {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  return useMemo(() => shownAt(pathname, searchStr), [pathname, searchStr]);
}
