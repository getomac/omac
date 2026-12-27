// omac — the cockpit follows its address (#1089, #1102): TanStack Router holds /VIEW?task=…&item=… (route.ts), which the
// components read (address.ts) and every click navigates, a project's page at /project/LABEL (#1143), so a reload opens the same thing and the browser's back button
// returns to the screen before. The fragment stays the token's and the old asks' (#view=, #card=).
import { type ComponentType, createElement } from 'react';
import { type AnyRouter, createBrowserHistory, createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { domains, link } from './data.ts';
import { attachRouter, go, heard, keepView, keptView, routeOf, shown } from './address.ts';
import { type Place, hrefOf, placeOf, searchOf, shownOf, startView } from './route.ts';

const parseSearch = (text: string): Record<string, unknown> => Object.fromEntries(new URLSearchParams(text));

function stringifySearch(search: Record<string, unknown>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) if (typeof value === 'string' && value) query.set(key, value);
  const text = query.toString();
  return text ? `?${text}` : '';
}

const toPlace = (place: Place, replace: boolean) => redirect({ ...routeOf(place), search: place.search as never, replace, hash: true } as never);

const PHONE = window.matchMedia('(max-width: 899px)');
const keptPlace = () => placeOf(shownOf(startView(keptView(), PHONE.matches), {}));

export function createCockpitRouter(Cockpit: ComponentType) {
  const root = createRootRoute({ component: () => createElement(Cockpit) });
  // The PWA starts on /: a phone on the Agents, else the view kept on this browser (startView).
  const index = createRoute({
    getParentRoute: () => root,
    path: '/',
    beforeLoad: () => {
      throw toPlace(keptPlace(), true);
    },
  });
  // A view that is gone, an unknown one, a search said another way: the address of what it shows.
  const view = createRoute({
    getParentRoute: () => root,
    path: '$view',
    validateSearch: (raw: Record<string, unknown>) => searchOf(raw),
    beforeLoad: ({ params, search }) => {
      const place = placeOf(shownOf(params.view, search));
      if (hrefOf(place) !== hrefOf({ view: params.view, search })) throw toPlace(place, true);
    },
  });
  // A project's page; a search said another way reads as its address.
  const project = createRoute({
    getParentRoute: () => root,
    path: 'project/$label',
    validateSearch: (raw: Record<string, unknown>) => searchOf(raw),
    beforeLoad: ({ params, search }) => {
      const place = placeOf(shownOf('project', search, params.label));
      if (hrefOf(place) !== hrefOf({ view: 'project', project: params.label, search })) throw toPlace(place, true);
    },
  });
  const anyOther = createRoute({
    getParentRoute: () => root,
    path: '$',
    beforeLoad: () => {
      throw toPlace(keptPlace(), true);
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([index, view, project, anyOther]),
    history: createBrowserHistory(),
    parseSearch,
    stringifySearch,
  });
  followAddress(router, [view.id, project.id]);
  return router;
}

// An address reached (a reload, the back button, a link): its task opens in a tab as a click would, its view is kept
// for the next start. A task the state does not know any more (cleaned, or a link to an old one) leaves its view in sight.
function followAddress(router: AnyRouter, routes: string[]) {
  attachRouter(router);
  const heardNow = () => {
    const match = router.state.matches.find((known) => routes.includes(known.routeId));
    if (!match) return;
    const params = match.params as { view?: string; label?: string };
    const now = shownOf(params.view ?? 'project', match.search as Record<string, unknown>, params.label ?? '');
    const known = !now.task || !link.get().loaded || domains.get().tasks.some((task) => task.path === now.task);
    heard(hrefOf(placeOf(now)));
    keepView(now.view);
    if (!known) go({ task: '' }, 'replace');
  };
  router.subscribe('onResolved', heardNow);
  // Once the state is first known, a task the address opened that it does not know closes.
  const stop = link.subscribe(() => {
    if (!link.get().loaded) return;
    stop();
    const { task } = shown();
    if (task && !domains.get().tasks.some((known) => known.path === task)) go({ task: '' }, 'replace');
  });
}
